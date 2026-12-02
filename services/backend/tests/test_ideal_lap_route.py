from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pytest
from fastapi.testclient import TestClient

from orion_backend.core.database import get_orion_db
from orion_backend.main import app
from orion_backend.repositories.lap_repository import LapRepository
from orion_core.geometry import from_local_xy, to_local_xy

ORIGIN_LAT, ORIGIN_LON = 42.34, -71.09
START = datetime(2026, 1, 1, 12, 0, 0)
RADIUS_M = 50.0
LOOP_M = 2 * np.pi * RADIUS_M
POINTS_PER_LAP = 400
DT_S = 0.1


def circle_run(lap_count: int):
    """`lap_count` laps of a circle through the origin, heading east at the start;
    returns (positions, laps) as the repository gives them."""
    theta = np.linspace(0, 2 * np.pi * lap_count, POINTS_PER_LAP * lap_count, endpoint=False)
    x, y = RADIUS_M * np.sin(theta), RADIUS_M - RADIUS_M * np.cos(theta)
    lat, lon = from_local_xy(x, y, ORIGIN_LAT, ORIGIN_LON)
    times = [START + timedelta(seconds=i * DT_S) for i in range(len(theta))]
    positions = list(zip(times, lat.tolist(), lon.tolist(), strict=True))
    lap_s = POINTS_PER_LAP * DT_S
    laps = [
        SimpleNamespace(
            lap_id=i + 1,
            start_time=START + timedelta(seconds=i * lap_s),
            end_time=START + timedelta(seconds=(i + 1) * lap_s),
        )
        for i in range(lap_count)
    ]
    return positions, laps


@pytest.fixture
def client():
    app.dependency_overrides[get_orion_db] = lambda: MagicMock()
    yield TestClient(app)
    app.dependency_overrides.clear()


def serve(monkeypatch, lap_count: int):
    positions, laps = circle_run(lap_count)

    async def list_laps(self, run_id):
        return laps

    async def list_positions(self, run_id):
        return positions

    monkeypatch.setattr(LapRepository, "list_laps", list_laps)
    monkeypatch.setattr(LapRepository, "list_positions", list_positions)


def test_ideal_lap_follows_the_track_from_the_line(client, monkeypatch):
    serve(monkeypatch, lap_count=5)
    response = client.get("/api/v1/runs/run/laps/ideal")

    assert response.status_code == 200
    body = response.json()
    assert body["length_m"] == pytest.approx(LOOP_M, rel=0.01)
    lat, lon = np.array(body["positions"]).T
    x, y = to_local_xy(np.append(ORIGIN_LAT, lat), np.append(ORIGIN_LON, lon))
    # Every point is on the circle, and the first is at the start/finish line.
    assert np.hypot(x[1:], y[1:] - RADIUS_M) == pytest.approx(RADIUS_M, abs=1.0)
    assert np.hypot(x[1], y[1]) < 1.0
    percent = body["lap_percent"]
    assert len(percent) == len(body["positions"])
    assert percent[0] == 0.0
    assert all(a < b for a, b in zip(percent, percent[1:], strict=False))
    assert percent[-1] < 100.0


def test_too_few_laps_is_404(client, monkeypatch):
    serve(monkeypatch, lap_count=2)
    assert client.get("/api/v1/runs/run/laps/ideal").status_code == 404


def test_unprocessed_run_is_404(client, monkeypatch):
    serve(monkeypatch, lap_count=0)
    assert client.get("/api/v1/runs/run/laps/ideal").status_code == 404
