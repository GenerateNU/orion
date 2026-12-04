"""The backend's ideal lap (GET /runs/{run_id}/ideal-lap) is the pipeline's.

The lap progress step builds an ideal lap, measures every position along it, and
throws it away; the backend rebuilds it to draw it. These tests run both on the
same synthetic run and check they agree: the same line, and the same lap percents
when positions are measured along the backend's copy.
"""

import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import numpy as np
import pandas as pd
import pytest

from orion_backend.core.exceptions import NotFoundError
from orion_backend.services.ideal_lap_service import (
    IdealLapService,
    ideal_lap_response,
)
from orion_core.laps.ideal_lap import IdealLap, from_local_xy, to_local_xy
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.lap_progress_step import lap_progress_step
from orion_pipeline.steps.lap_progress_step.lap_progress_step import LapProgressStep
from orion_pipeline.steps.lap_progress_step.lap_progress_utils import (
    distance_along,
    lap_percents,
)

ORIGIN_LAT, ORIGIN_LON = 42.34, -71.09
START = datetime(2026, 1, 1, 12, 0, 0)
DT_S = 0.1

# Each lap's line: meters outside the track's centerline, as an amplitude that
# varies round the lap (zero at the line, so laps join up). The first lap starts
# in the pits (before the line) and the last stops partway round.
LAP_LINES = [0.0, 1.0, -2.0, 3.5, -1.0, 2.0, 0.5]
FIRST_LAP_FROM, LAST_LAP_TO = -0.8, 1.5  # radians round the track


def track_xy(theta: np.ndarray, offset_m: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """A lumpy loop (radius 100 m ± 15 m), `offset_m` outside its centerline."""
    r = 100.0 + 15.0 * np.cos(3 * theta) + offset_m
    return r * np.cos(theta), r * np.sin(theta)


def synthetic_run() -> tuple[pd.DataFrame, pd.DataFrame]:
    """(positions, laps) frames, shaped like the pipeline reads them."""
    thetas, offsets, lap_ids = [], [], []
    for lap_id, line in enumerate(LAP_LINES, start=1):
        theta = FIRST_LAP_FROM if lap_id == 1 else 0.0
        stop = LAST_LAP_TO if lap_id == len(LAP_LINES) else 2 * np.pi
        while theta < stop:
            # 15-25 m/s, slower in the tight parts.
            speed = 20.0 + 5.0 * np.cos(3 * theta)
            thetas.append(theta % (2 * np.pi))
            offsets.append(line * np.sin(2 * theta))
            lap_ids.append(lap_id)
            theta += speed * DT_S / 100.0
    x, y = track_xy(np.array(thetas), np.array(offsets))
    lat, lon = from_local_xy(x, y, ORIGIN_LAT, ORIGIN_LON)
    time = [START + timedelta(seconds=round(i * DT_S, 1)) for i in range(len(x))]
    positions = pd.DataFrame({"time": time, "lattitude": lat, "longitude": lon})

    by_lap = pd.DataFrame({"time": time, "lap_id": lap_ids}).groupby("lap_id")["time"]
    starts = by_lap.min()
    # Laps meet, as the lap step writes them: each ends where the next starts.
    ends = [*starts.iloc[1:], by_lap.max().iloc[-1]]
    laps = pd.DataFrame(
        {
            "run_id": "run-1",
            "lap_id": starts.index.to_numpy(),
            "start_time": starts.to_numpy(),
            "end_time": ends,
        }
    )
    return positions, laps


def pipeline_run(positions, laps, monkeypatch):
    """Run the lap progress step without a database.

    Returns (the ideal lap it measured along, the lap_progress frame it wrote).
    """
    seen: list[IdealLap] = []

    def capture(ideal, x, y):
        seen.append(ideal)
        return distance_along(ideal, x, y)

    monkeypatch.setattr(lap_progress_step, "distance_along", capture)
    reader = MagicMock()
    reader.read_frame.side_effect = [laps, positions]
    writer = MagicMock()
    LapProgressStep(reader=reader, writer=writer).run(RunContext(run_id="run-1"))
    assert len(seen) == 1
    return seen[0], writer.append.call_args.args[1]


def backend_rows(positions, laps):
    """The same run as the backend's repositories return it: row tuples, ORM laps."""
    rows = [
        (row.time.to_pydatetime(), row.lattitude, row.longitude)
        for row in positions.itertuples()
    ]
    lap_rows = [
        SimpleNamespace(
            lap_id=int(lap.lap_id),
            start_time=pd.Timestamp(lap.start_time).to_pydatetime(),
            end_time=pd.Timestamp(lap.end_time).to_pydatetime(),
        )
        for lap in laps.itertuples()
    ]
    return rows, lap_rows


def backend_ideal_xy(response, positions):
    """The backend's line in the pipeline's frame: local meters from the run's
    first position."""
    lat = np.array(
        [positions["lattitude"].iloc[0], *[p[0] for p in response.positions]]
    )
    lon = np.array(
        [positions["longitude"].iloc[0], *[p[1] for p in response.positions]]
    )
    x, y = to_local_xy(lat, lon)
    return x[1:], y[1:]


def test_backend_builds_the_same_ideal_lap_as_the_pipeline(monkeypatch):
    positions, laps = synthetic_run()
    pipeline_ideal, _ = pipeline_run(positions, laps, monkeypatch)

    response = ideal_lap_response("run-1", *backend_rows(positions, laps))

    assert response is not None
    assert response.length_m == pytest.approx(pipeline_ideal.length_m, abs=1e-9)
    assert len(response.positions) == len(pipeline_ideal.x)
    x, y = backend_ideal_xy(response, positions)
    # Same points, to well under a millimeter (only lat/lon round-off differs).
    np.testing.assert_allclose(x, pipeline_ideal.x, atol=1e-6)
    np.testing.assert_allclose(y, pipeline_ideal.y, atol=1e-6)
    np.testing.assert_allclose(
        response.lap_percent, 100.0 * pipeline_ideal.s / pipeline_ideal.length_m
    )


def test_positions_measured_along_the_backends_lap_get_the_pipelines_percents(
    monkeypatch,
):
    """The real check for the map: a lap percent on the backend's line is where the
    pipeline's positions with that percent are."""
    positions, laps = synthetic_run()
    _, written = pipeline_run(positions, laps, monkeypatch)
    response = ideal_lap_response("run-1", *backend_rows(positions, laps))
    assert response is not None

    x, y = backend_ideal_xy(response, positions)
    s = np.asarray(response.lap_percent) / 100.0 * response.length_m
    backend_ideal = IdealLap(x=x, y=y, s=s, length_m=response.length_m)
    px, py = to_local_xy(positions["lattitude"], positions["longitude"])
    lap_ids = written["lap_id"].to_numpy(dtype=np.int64)
    percents = lap_percents(
        distance_along(backend_ideal, px, py),
        pd.Series(pd.to_datetime(positions["time"])),
        lap_ids,
        response.length_m,
    )

    np.testing.assert_allclose(percents, written["lap_percent"], atol=1e-6)


def test_no_ideal_lap_with_fewer_than_three_laps():
    positions, laps = synthetic_run()
    two_laps = laps[laps["lap_id"] <= 2]
    rows, lap_rows = backend_rows(
        positions[positions["time"] < two_laps["end_time"].iloc[-1]], two_laps
    )
    assert ideal_lap_response("run-1", rows, lap_rows) is None


def ideal_lap_service(laps, positions):
    service = IdealLapService(MagicMock())
    service.runs = MagicMock()
    service.runs.list_laps = AsyncMock(return_value=laps)
    service.positions = MagicMock()
    service.positions.list_run_positions = AsyncMock(return_value=positions)
    return service


def test_service_returns_the_ideal_lap():
    rows, lap_rows = backend_rows(*synthetic_run())
    response = asyncio.run(ideal_lap_service(lap_rows, rows).get_ideal_lap("run-1"))
    assert response.run_id == "run-1"
    assert response.lap_percent[0] == 0.0
    assert 99.0 < response.lap_percent[-1] < 100.0


def test_service_404s_without_laps():
    service = ideal_lap_service([], [])
    with pytest.raises(NotFoundError):
        asyncio.run(service.get_ideal_lap("run-1"))
    service.positions.list_run_positions.assert_not_awaited()


def test_service_404s_with_fewer_than_three_laps():
    positions, laps = synthetic_run()
    rows, lap_rows = backend_rows(positions, laps)
    service = ideal_lap_service(lap_rows[:2], rows[:100])
    with pytest.raises(NotFoundError):
        asyncio.run(service.get_ideal_lap("run-1"))
