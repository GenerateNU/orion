import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from orion_backend.repositories.state_repository import GpsSummary
from orion_backend.services.state_service import StateService
from orion_core.models.orion import PipelineStatus

START = datetime(2026, 8, 15, 17, 0, tzinfo=UTC)
END = datetime(2026, 8, 15, 18, 0, tzinfo=UTC)

NO_GPS = GpsSummary(locations=0, fix_modes=0, lat_range=None, lon_range=None)
NO_FIX = GpsSummary(locations=0, fix_modes=300, lat_range=None, lon_range=None)
# ~6 m across: GPS jitter around a parked car.
PARKED = GpsSummary(
    locations=500,
    fix_modes=500,
    lat_range=(42.49100, 42.49104),
    lon_range=(-71.13426, -71.13424),
)
# ~30 m across: a parked car's GPS drifting over a long run.
PARKED_DRIFT = GpsSummary(
    locations=5000,
    fix_modes=5000,
    lat_range=(42.49100, 42.49120),
    lon_range=(-71.13426, -71.13410),
)
# ~2 m across: a fix only briefly, while the car drove off without one.
BRIEF_FIX = GpsSummary(
    locations=5,
    fix_modes=900,
    lat_range=(42.491000, 42.491010),
    lon_range=(-71.134260, -71.134250),
)
# ~160 m across: the car drove, but the fixes were too gappy to start the estimate.
DROPOUTS = GpsSummary(
    locations=50,
    fix_modes=900,
    lat_range=(42.4900, 42.4914),
    lon_range=(-71.1355, -71.1340),
)


class FakeStateRepository:
    def __init__(
        self,
        *,
        rows=(),
        positions=False,
        job=None,
        readings=True,
        gps=NO_GPS,
        gaps=None,
        top_mph=None,
    ):
        self.rows = list(rows)
        # (seconds of gaps, first, last) of GPS coordinates; None: no coordinates.
        self.gaps = gaps or (0.0, None, None)
        self.gap_args = None
        self.positions = positions
        self.job = None if job is None else SimpleNamespace(status=job)
        self.readings = readings
        self.gps = gps
        # Top wheel speed (mph); None: no speed readings.
        self.top_mph = top_mph

    async def list_positions(self, run_id, start, end):
        return self.rows

    async def has_positions(self, run_id):
        return self.positions

    async def has_readings(self, run_id):
        return self.readings

    async def gps_summary(self, run_id, location_sensor, mode_sensor):
        return self.gps

    async def top_reading(self, run_id, sensor):
        return self.top_mph

    async def reading_gaps(self, run_id, sensor, start, end, min_gap):
        self.gap_args = (start, end)
        return self.gaps

    async def latest_job(self, run_id):
        return self.job


class NoLaps:
    async def list_laps(self, run_id):
        return []


def get_state(start=START, end=END, **repository):
    service = StateService.__new__(StateService)
    service.repository = FakeStateRepository(**repository)  # type: ignore[assignment]
    service.runs = NoLaps()  # type: ignore[assignment]
    return asyncio.run(service.get_state_data("run-1", start, end))


DONE = PipelineStatus.SUCCEEDED


@pytest.mark.parametrize(
    ("repository", "reason"),
    [
        ({"positions": True}, "outside_window"),
        ({"job": PipelineStatus.RUNNING}, "pipeline_running"),
        ({"job": PipelineStatus.QUEUED}, "pipeline_running"),
        ({"job": PipelineStatus.FAILED, "gps": DROPOUTS}, "pipeline_failed"),
        ({"readings": False}, "not_processed"),
        ({"job": DONE, "gps": NO_GPS}, "no_gps"),
        ({"job": DONE, "gps": NO_FIX}, "gps_no_fix"),
        # Without wheel speed, the spread of the GPS locations decides.
        ({"job": DONE, "gps": PARKED}, "car_not_moving"),
        ({"job": DONE, "gps": DROPOUTS}, "gps_dropouts"),
        # With it, the top speed does: under 2 m/s (~4.5 mph) can't start a track.
        ({"job": DONE, "gps": PARKED, "top_mph": 0.0}, "car_not_moving"),
        ({"job": DONE, "gps": PARKED_DRIFT, "top_mph": 0.3}, "car_not_moving"),
        ({"job": DONE, "gps": DROPOUTS, "top_mph": 4.0}, "car_not_moving"),
        ({"job": DONE, "gps": BRIEF_FIX, "top_mph": 35.0}, "gps_dropouts"),
        ({"job": DONE, "gps": DROPOUTS, "top_mph": 35.0}, "gps_dropouts"),
    ],
)
def test_empty_response_says_why(repository, reason):
    response = get_state(**repository)
    assert response.positions == []
    assert response.missing_reason == reason


def test_response_with_positions_has_no_reason():
    row = SimpleNamespace(time=START, latitude=42.49, longitude=-71.13)
    response = get_state(rows=[row], job=PipelineStatus.FAILED)
    assert response.positions == [(42.49, -71.13)]
    assert response.missing_reason is None


NAIVE_START = START.replace(tzinfo=None)
NAIVE_END = END.replace(tzinfo=None)
ROW = SimpleNamespace(time=START, latitude=42.49, longitude=-71.13)


def at(seconds: float) -> datetime:
    return NAIVE_START + timedelta(seconds=seconds)


@pytest.mark.parametrize(
    ("gaps", "no_fix_s"),
    [
        # Coordinates the whole window: no time without a fix.
        ((0.0, at(0), at(3600)), 0.0),
        # Gaps inside the window count as they are.
        ((245.0, at(1), at(3599)), 245.0),
        # So do a late first fix and an early last one, past 2 s...
        ((10.0, at(30), at(3540)), 10.0 + 30 + 60),
        # ...but not edges of 2 s or less.
        ((0.0, at(2), at(3598)), 0.0),
        # No coordinates at all: the whole window.
        ((0.0, None, None), 3600.0),
    ],
)
def test_gps_no_fix_seconds(gaps, no_fix_s):
    assert get_state(rows=[ROW], gaps=gaps).gps_no_fix_s == pytest.approx(no_fix_s)


def test_gps_gaps_are_queried_in_naive_utc():
    service = StateService.__new__(StateService)
    repository = FakeStateRepository()
    service.repository = repository  # type: ignore[assignment]
    asyncio.run(service.gps_no_fix_s("run-1", START, END))
    assert repository.gap_args == (NAIVE_START, NAIVE_END)
