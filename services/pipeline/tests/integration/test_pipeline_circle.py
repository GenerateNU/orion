"""End-to-end smoke test: every pipeline step, in order, on a synthetic drive.

The car drives counter-clockwise around a 50 m circle at a constant 7 m/s, so
every step's output is known in advance (positions on the circle, laps of
2*pi*R/v seconds, lap progress sweeping 0-100%). The checks are loose on
purpose, in meters and seconds, so retuning the filter doesn't break them. They
catch a step that crashes, writes nothing, or writes nonsense.

No database: the steps read and write through the in-memory fakes below.
"""

from collections.abc import Collection, Iterator
from datetime import datetime
from typing import Any

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import Select

from orion_core.db.sensor_catalog import SENSOR_CATALOG
from orion_pipeline import steps  # noqa: F401  (importing registers every step)
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.clients.penelope_client import PenelopeClient
from orion_pipeline.geo import to_lat_lon, to_local_xy
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.state_estimation.state_model_config import (
    GYRO_CLIP_MDPS,
    GYRO_YAW_BIAS_RADPS,
    IMU_UP,
    MPS_PER_MPH,
    RADPS_PER_MDPS,
)
from orion_pipeline.steps.step_registry import ordered_steps

RUN_ID = "circle-run"
T0 = pd.Timestamp("2026-01-01 12:00:00")
ORIGIN_LAT, ORIGIN_LON = 42.34, -71.09

RADIUS_M = 50.0
SPEED_MPS = 7.0
# 0.14 rad/s: under the gyro's clip (GYRO_CLIP_MDPS) on every axis.
YAW_RATE_RADPS = SPEED_MPS / RADIUS_M
LAP_S = 2 * np.pi * RADIUS_M / SPEED_MPS  # ~44.9 s
LOOPS = 4.5
DURATION_S = LOOPS * LAP_S

GPS_HZ, VCU_HZ = 10, 100

ORIGIN = (ORIGIN_LAT, ORIGIN_LON)


# --- synthetic drive ---------------------------------------------------------


def circle_xy(t: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Meters east/north of the start at t seconds: starts heading east and
    turns left around the center (0, RADIUS_M)."""
    angle = YAW_RATE_RADPS * t
    return RADIUS_M * np.sin(angle), RADIUS_M * (1 - np.cos(angle))


def readings(
    tag: str, t: np.ndarray, values: list[list[float]], shift_s: float = 0.0
) -> pd.DataFrame:
    """Penelope rows for one tag. `shift_s` moves the raw timestamps."""
    return pd.DataFrame(
        {
            "time": T0 + pd.to_timedelta(t + shift_s, unit="s"),
            "raw_tag": tag,
            "values": values,
        }
    )


def circle_drive(gps_time_offset_s: float) -> pd.DataFrame:
    """Penelope `data` rows for the drive: GPS fixes, wheel speed, and gyro.

    GPS is logged `gps_time_offset_s` late on the car, so its raw timestamps are
    written that much early here; the clean step's shift puts them back.
    """
    gps_t = np.arange(0, DURATION_S, 1 / GPS_HZ)
    vcu_t = np.arange(0, DURATION_S, 1 / VCU_HZ)
    lat, lon = to_lat_lon(*circle_xy(gps_t), ORIGIN)

    speed_mph = SPEED_MPS / MPS_PER_MPH
    # The gyro vector whose projection onto UP, minus the bias, is the yaw rate.
    gyro_mdps = (
        IMU_UP
        * (YAW_RATE_RADPS + GYRO_YAW_BIAS_RADPS)
        / RADPS_PER_MDPS
        / IMU_UP.dot(IMU_UP)
    )
    assert np.abs(gyro_mdps).max() < GYRO_CLIP_MDPS

    return pd.concat(
        [
            readings(
                "TPU/GPS/Location",
                gps_t,
                [[a, b] for a, b in zip(lat, lon, strict=True)],
                shift_s=-gps_time_offset_s,
            ),
            readings("VCU/CarState/speed", vcu_t, [[speed_mph]] * len(vcu_t)),
            readings("VCU/IMU/Gyro", vcu_t, [list(gyro_mdps)] * len(vcu_t)),
        ],
        ignore_index=True,
    )


# --- in-memory clients -------------------------------------------------------


class FakePenelope(PenelopeClient):
    """Serves the fixture readings as a single page."""

    def __init__(self, data: pd.DataFrame):
        self.data = data

    def iter_readings(
        self,
        run_id: str,
        key: tuple[str, ...],
        data_type_names: Collection[str] | None = None,
    ) -> Iterator[pd.DataFrame]:
        df = self.data
        if data_type_names is not None:
            df = df[df["raw_tag"].isin(list(data_type_names))]
        yield df.sort_values(list(key), ignore_index=True)


class FakeOrionDB(OrionDBClient):
    """OrionDB tables as DataFrames.

    `read_frame` only understands the steps' queries: it picks the table,
    keeps the run's rows and the selected columns, and orders them the way the
    query does. Other WHERE clauses are ignored, which is fine here because
    the fixture only has the sensors the UKF reads.
    """

    ORDER = {
        "cleaned_data": ["time", "sensor"],
        "estimated_car_state": ["time"],
        "laps": ["lap_id"],
    }

    def __init__(self) -> None:
        self.tables: dict[str, pd.DataFrame] = {}
        self.bounds: tuple[datetime | None, datetime | None] | None = None

    def read_sensor_map(self) -> dict[str, str]:
        return {e["raw_tag"]: e["sensor"] for e in SENSOR_CATALOG}

    def set_run_bounds(
        self, run_id: str, start_time: datetime | None, end_time: datetime | None
    ) -> None:
        self.bounds = (start_time, end_time)

    def delete_for_run(self, table: str, run_id: str) -> None:
        if table in self.tables:
            df = self.tables[table]
            self.tables[table] = df[df["run_id"] != run_id]

    def append(self, table: str, df: pd.DataFrame) -> None:
        if df.empty:
            return
        old = self.tables.get(table)
        self.tables[table] = (
            df.copy() if old is None else pd.concat([old, df], ignore_index=True)
        )

    def read_frame(self, stmt: Select[*tuple[Any, ...]]) -> pd.DataFrame:
        table = stmt.get_final_froms()[0].name  # type: ignore[attr-defined]
        columns = list(stmt.selected_columns.keys())
        df = self.tables.get(table)
        if df is None:
            return pd.DataFrame(columns=columns)
        df = df[df["run_id"] == RUN_ID]
        return df.sort_values(self.ORDER[table], ignore_index=True)[columns]


# --- the run -----------------------------------------------------------------


@pytest.fixture(scope="module")
def db() -> FakeOrionDB:
    """Every registered step, in dependency order, on the circle drive."""
    ctx = RunContext(run_id=RUN_ID)
    penelope = FakePenelope(circle_drive(ctx.gps_time_offset_s))
    oriondb = FakeOrionDB()
    for step_cls in ordered_steps():
        reader = penelope if step_cls.reads_from == "penelope" else oriondb
        step_cls(reader=reader, writer=oriondb).run(ctx)
    return oriondb


def test_every_step_writes_rows(db: FakeOrionDB):
    for step_cls in ordered_steps():
        assert not db.tables.get(step_cls.output_table, pd.DataFrame()).empty, (
            f"{step_cls.name} wrote nothing to {step_cls.output_table}"
        )


def test_clean_step_maps_every_reading_and_sets_bounds(db: FakeOrionDB):
    cleaned = db.tables["cleaned_data"]
    assert set(cleaned["sensor"]) == {"gps_location", "vcu_speed", "vcu_imu_gyro"}
    assert len(cleaned) == len(
        circle_drive(RunContext(run_id=RUN_ID).gps_time_offset_s)
    )
    # The GPS shift lines every sensor up on the same start.
    assert cleaned.groupby("sensor")["time"].min().eq(T0).all()

    assert db.bounds is not None
    start, end = db.bounds
    assert start == T0
    assert end is not None
    assert (end - start).total_seconds() == pytest.approx(DURATION_S, abs=0.1)


def test_state_step_follows_the_circle(db: FakeOrionDB):
    est = db.tables["estimated_car_state"]
    assert not est[["lattitude", "longitude"]].isna().any().any()
    # The filter starts within a couple of seconds and runs to the end.
    span_s = (est["time"].iloc[-1] - est["time"].iloc[0]).total_seconds()
    assert span_s > DURATION_S - 3

    x, y = to_local_xy(est["lattitude"], est["longitude"], ORIGIN)
    radius = np.hypot(x, y - RADIUS_M)
    assert np.abs(radius - RADIUS_M).max() < 3.0


def test_lap_step_cuts_one_lap_per_loop(db: FakeOrionDB):
    laps = db.tables["laps"].sort_values("lap_id", ignore_index=True)
    # 4.5 loops: a partial first lap, full middle laps, a partial last lap.
    assert len(laps) in (5, 6)
    assert laps["lap_id"].tolist() == list(range(1, len(laps) + 1))
    # Contiguous: each lap starts where the previous one ended.
    assert laps["start_time"].iloc[1:].tolist() == laps["end_time"].iloc[:-1].tolist()

    middle = laps.iloc[1:-1]
    lap_s = (middle["end_time"] - middle["start_time"]).dt.total_seconds()
    assert lap_s.to_numpy() == pytest.approx(LAP_S, abs=1.0)


def test_lap_progress_sweeps_each_middle_lap(db: FakeOrionDB):
    progress = db.tables["lap_progress"]
    assert len(progress) == len(db.tables["estimated_car_state"])
    assert progress["lap_percent"].between(0, 100).all()

    lap_ids = sorted(progress["lap_id"].unique())
    for lap_id in lap_ids[1:-1]:
        pct = progress.loc[progress["lap_id"] == lap_id, "lap_percent"].to_numpy()
        assert pct[0] < 5 and pct[-1] > 95, f"lap {lap_id}: {pct[0]} -> {pct[-1]}"
        assert (np.diff(pct) >= 0).all(), f"lap {lap_id} went backwards"
