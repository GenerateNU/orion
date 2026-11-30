import asyncio
from datetime import UTC, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest
from sqlalchemy import create_engine, text

from orion_backend.services import sensor_service
from orion_backend.services.sensor_service import SensorService, naive_utc
from orion_core.db.sensor_catalog import lagged_raw_tags, lagged_sensor_by_raw_tag
from orion_core.queries.orion_queries import (
    select_cleaned_readings_between,
    select_run_is_cleaned,
)
from orion_core.queries.penelope_queries import select_readings_between

GPS = "TPU/GPS/Location"
OTHER = "BMS/Pack/SoC"
OFFSET = timedelta(seconds=2)
START = datetime(2026, 10, 1, 12, 0, 0, tzinfo=UTC)
END = START + timedelta(minutes=1)


def test_catalog_flags_gps_fix_sensors_but_not_pps():
    assert lagged_raw_tags() == {
        f"TPU/GPS/{name}" for name in ("Altitude", "GroundSpeed", "Location", "Mode")
    }
    assert set(lagged_sensor_by_raw_tag()) == lagged_raw_tags()


# Readings 1 µs inside and outside each edge, matched on corrected time for GPS.
@pytest.mark.parametrize(
    ("tag", "raw_time", "included"),
    [
        (GPS, START - OFFSET, True),
        (GPS, END - OFFSET, True),
        (GPS, START - OFFSET - timedelta(microseconds=1), False),
        (GPS, END - OFFSET + timedelta(microseconds=1), False),
        (OTHER, START, True),
        (OTHER, END, True),
        (OTHER, START - timedelta(microseconds=1), False),
        (OTHER, END + timedelta(microseconds=1), False),
    ],
)
def test_query_window_edges(tag, raw_time, included):
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(
            text('CREATE TABLE data (time, "dataTypeName", "runId", "values")')
        )
        conn.execute(
            text("INSERT INTO data VALUES (:t, :tag, 'run', NULL)"),
            {"t": raw_time.strftime("%Y-%m-%d %H:%M:%S.%f"), "tag": tag},
        )
        stmt = select_readings_between("run", [GPS, OTHER], START, END, {GPS}, OFFSET)
        assert len(conn.execute(stmt).all()) == int(included)


def get_data(monkeypatch, offset_s=OFFSET.total_seconds(), cleaned=None, **kwargs):
    """Run get_sensor_data with fake repos. `cleaned`: the run's cleaned_data rows,
    or None if the run hasn't been cleaned. Returns (response, calls)."""
    monkeypatch.setattr(
        sensor_service,
        "get_settings",
        lambda: SimpleNamespace(gps_time_offset_s=offset_s),
    )
    rows = [
        {"raw_tag": GPS, "time": START, "values": [1.0, 2.0]},
        {"raw_tag": OTHER, "time": START, "values": [80.0]},
    ]
    calls: dict[str, Any] = {"penelope": [], "cleaned": [], "is_cleaned": 0}

    async def list_readings(run_id, names, *args):
        calls["penelope"].append((run_id, names, *args))
        return [SimpleNamespace(_mapping=r) for r in rows if r["raw_tag"] in names]

    async def run_is_cleaned(run_id):
        calls["is_cleaned"] += 1
        return cleaned is not None

    async def list_cleaned(run_id, sensors, start, end):
        calls["cleaned"].append((run_id, sensors, start, end))
        return [r for r in cleaned or [] if r.sensor in sensors]

    service = SensorService(MagicMock(), MagicMock())
    monkeypatch.setattr(service.repository, "list_readings", list_readings)
    monkeypatch.setattr(service.cleaned, "run_is_cleaned", run_is_cleaned)
    monkeypatch.setattr(service.cleaned, "list_readings", list_cleaned)
    sensors = kwargs.pop("sensors", [GPS, OTHER])
    response = asyncio.run(
        service.get_sensor_data("run", sensors, START, END, **kwargs)
    )
    return response, calls


def test_uncleaned_run_shifts_only_lagged_sensors(monkeypatch):
    response, calls = get_data(monkeypatch)
    assert response.series[GPS].time == [START - OFFSET]
    assert response.series[OTHER].time == [START]
    ((_, names, *rest),) = calls["penelope"]
    assert names == [GPS, OTHER]
    assert rest[-2:] == [frozenset({GPS}), -OFFSET]


@pytest.mark.parametrize(
    ("offset_s", "kwargs"), [(2.0, {"gps_offset_on": False}), (0.0, {})]
)
def test_correction_can_be_turned_off(monkeypatch, offset_s, kwargs):
    response, calls = get_data(monkeypatch, offset_s, **kwargs)
    assert response.series[GPS].time == [START]
    lagged, offset = calls["penelope"][0][-2:]
    assert not lagged or offset == timedelta(0)


def test_offset_off_never_reads_cleaned_data(monkeypatch):
    cleaned = [
        SimpleNamespace(
            time=START.replace(tzinfo=None), sensor="gps_location", values=[9.0]
        )
    ]
    response, calls = get_data(monkeypatch, cleaned=cleaned, gps_offset_on=False)
    assert response.series[GPS].values == [[1.0, 2.0]]
    assert calls["is_cleaned"] == 0 and not calls["cleaned"]


def test_cleaned_run_serves_gps_from_cleaned_data(monkeypatch):
    """The clean step's per-segment lag (here 4.25 s, not the 2 s default) is what
    the backend returns, so the dashboard matches cleaned_data."""
    corrected = START + timedelta(seconds=10) - timedelta(seconds=4.25)
    cleaned = [
        SimpleNamespace(
            time=corrected.replace(tzinfo=None),
            sensor="gps_location",
            values=[1.0, 2.0],
        )
    ]
    response, calls = get_data(monkeypatch, cleaned=cleaned)

    assert response.series[GPS].time == [corrected]
    assert response.series[GPS].time[0].tzinfo == UTC
    assert response.series[GPS].values == [[1.0, 2.0]]
    # GPS isn't read from Penelope; other sensors are, unshifted
    ((_, names, *rest),) = calls["penelope"]
    assert names == [OTHER]
    assert rest[-2:] == [frozenset(), timedelta(0)]
    assert response.series[OTHER].time == [START]
    # cleaned_data is queried by generic sensor name, with naive UTC bounds
    ((_, sensors, start, end),) = calls["cleaned"]
    assert sensors == ["gps_location"]
    assert (start, end) == (START.replace(tzinfo=None), END.replace(tzinfo=None))


def test_cleaned_run_with_only_gps_skips_penelope(monkeypatch):
    _, calls = get_data(monkeypatch, cleaned=[], sensors=[GPS])
    assert not calls["penelope"]


def test_non_gps_request_skips_cleaned_lookup(monkeypatch):
    response, calls = get_data(monkeypatch, cleaned=[], sensors=[OTHER])
    assert calls["is_cleaned"] == 0
    assert response.series[OTHER].time == [START]


def test_naive_utc():
    est = timezone(timedelta(hours=-5))
    assert naive_utc(datetime(2026, 10, 1, 7, tzinfo=est)) == datetime(2026, 10, 1, 12)
    assert naive_utc(datetime(2026, 10, 1, 12)) == datetime(2026, 10, 1, 12)


def test_cleaned_query_window_and_order():
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(text('CREATE TABLE cleaned_data (run_id, time, sensor, "values")'))
        for t, run, sensor in [
            (END, "run", "gps_location"),
            (START, "run", "gps_location"),
            (START - timedelta(microseconds=1), "run", "gps_location"),
            (END + timedelta(microseconds=1), "run", "gps_location"),
            (START, "other", "gps_location"),
            (START, "run", "vcu_speed"),
        ]:
            conn.execute(
                text("INSERT INTO cleaned_data VALUES (:run, :t, :sensor, NULL)"),
                {"run": run, "t": t.strftime("%Y-%m-%d %H:%M:%S.%f"), "sensor": sensor},
            )
        naive = [t.replace(tzinfo=None) for t in (START, END)]
        stmt = select_cleaned_readings_between("run", ["gps_location"], *naive)
        assert [r.time for r in conn.execute(stmt)] == naive
        assert conn.execute(select_run_is_cleaned("run")).scalar()
        assert not conn.execute(select_run_is_cleaned("nope")).scalar()
