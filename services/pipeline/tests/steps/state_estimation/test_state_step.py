from unittest.mock import Mock

import numpy as np
import pandas as pd

from orion_core.models.orion import EstimatedCarState
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.state_estimation.state_step import StateStep

T0 = pd.Timestamp("2026-01-01")
LAT0, LON0 = 42.0, -71.0
METERS_PER_DEGREE_LAT = 6_371_000.0 * np.pi / 180


def gps(ms: int, north_m: float) -> tuple:
    lat = LAT0 + north_m / METERS_PER_DEGREE_LAT
    return (T0 + pd.Timedelta(milliseconds=ms), "gps_location", [lat, LON0])


def transform(*rows: tuple) -> pd.DataFrame:
    readings = pd.DataFrame(rows, columns=["time", "sensor", "values"])
    return StateStep(Mock(), Mock()).transform(readings, RunContext(run_id="run"))


def test_transform_makes_estimated_car_state_rows():
    # Two fixes 15 m apart start the filter at the second one
    rows = transform(gps(0, 0.0), gps(1000, 15.0))

    assert set(rows.columns) == {c.name for c in EstimatedCarState.__table__.columns}
    assert list(rows["run_id"]) == ["run"]
    assert list(rows["time"]) == [T0 + pd.Timedelta(milliseconds=1000)]
    assert np.allclose(rows["lattitude"], LAT0 + 15.0 / METERS_PER_DEGREE_LAT)
    assert np.allclose(rows["longitude"], LON0)


def test_transform_writes_nothing_before_the_filter_starts():
    rows = transform(gps(0, 0.0))

    assert rows.empty
    assert set(rows.columns) == {c.name for c in EstimatedCarState.__table__.columns}


def test_extract_yields_nothing_for_a_run_without_readings():
    reader = Mock()
    reader.read_frame.return_value = pd.DataFrame(columns=["time", "sensor", "values"])

    assert list(StateStep(reader, Mock()).extract(RunContext(run_id="run"))) == []
