from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest

from orion_core.models.orion import EstimatedCarState
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.state_estimation.state_step import (
    StateEstimationError,
    StateStep,
)

T0 = pd.Timestamp("2026-01-01")
LAT0, LON0 = 42.0, -71.0
METERS_PER_DEGREE_LAT = 6_371_000.0 * np.pi / 180


def gps(ms: int, north_m: float) -> tuple:
    lat = LAT0 + north_m / METERS_PER_DEGREE_LAT
    return (T0 + pd.Timedelta(milliseconds=ms), "gps_location", [lat, LON0])


def transform(*rows: tuple) -> pd.DataFrame:
    readings = pd.DataFrame(rows, columns=["time", "sensor", "values"])
    return StateStep(Mock(), Mock()).transform(
        readings, RunContext(run_id="run", gps_time_offset_s=0)
    )


def test_transform_makes_estimated_car_state_rows():
    # Two fixes 15 m apart start the filter at the second one
    rows = transform(gps(0, 0.0), gps(1000, 15.0))

    assert set(rows.columns) == {c.name for c in EstimatedCarState.__table__.columns}
    assert list(rows["run_id"]) == ["run"]
    assert list(rows["time"]) == [T0 + pd.Timedelta(milliseconds=1000)]
    assert np.allclose(rows["latitude"], LAT0 + 15.0 / METERS_PER_DEGREE_LAT)
    assert np.allclose(rows["longitude"], LON0)


def speed(ms: int, mph: float) -> tuple:
    return (T0 + pd.Timedelta(milliseconds=ms), "vcu_speed", [mph])


def test_transform_fails_without_gps_fixes():
    with pytest.raises(StateEstimationError, match="didn't record any locations"):
        transform(speed(0, 30.0), speed(10, 30.0))


def test_transform_fails_on_a_run_with_no_readings():
    with pytest.raises(StateEstimationError, match="didn't record any locations"):
        transform()


def test_transform_fails_when_fixes_are_too_far_apart_in_time():
    # Each fix is stale by the next, so no two can give a heading
    with pytest.raises(StateEstimationError, match=r"too rarely \(more than 5 seconds"):
        transform(gps(0, 0.0), gps(6000, 20.0), gps(12000, 40.0))


def test_transform_fails_when_the_car_never_moves_far_enough():
    with pytest.raises(
        StateEstimationError, match=r"slower than about 4\.5 mph.*still open it"
    ):
        transform(gps(0, 0.0), gps(1000, 2.0), gps(2000, 4.0))
