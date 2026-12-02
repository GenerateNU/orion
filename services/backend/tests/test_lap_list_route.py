from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from orion_backend.core.database import get_orion_db
from orion_backend.main import app
from orion_backend.repositories.lap_repository import LapRepository

START = datetime(2026, 1, 1, 12, 0, 0)


def lap(lap_id: int, start_s: float, end_s: float) -> SimpleNamespace:
    return SimpleNamespace(
        lap_id=lap_id,
        start_time=START + timedelta(seconds=start_s),
        end_time=START + timedelta(seconds=end_s),
    )


@pytest.fixture
def client():
    app.dependency_overrides[get_orion_db] = lambda: MagicMock()
    yield TestClient(app)
    app.dependency_overrides.clear()


def serve(monkeypatch, run: object | None, laps: list[SimpleNamespace]):
    async def get_run(self, run_id):
        return run

    async def list_laps(self, run_id):
        return laps

    monkeypatch.setattr(LapRepository, "get_run", get_run)
    monkeypatch.setattr(LapRepository, "list_laps", list_laps)


def test_lists_laps_in_order_with_durations(client, monkeypatch):
    serve(monkeypatch, object(), [lap(1, 0, 41.5), lap(2, 41.5, 81.25)])
    response = client.get("/api/v1/runs/run/laps")

    assert response.status_code == 200
    body = response.json()
    assert [row["lap_id"] for row in body] == [1, 2]
    assert [row["duration_s"] for row in body] == [41.5, 39.75]
    assert set(body[0]) == {"lap_id", "start_time", "end_time", "duration_s"}


def test_unprocessed_run_has_no_laps(client, monkeypatch):
    serve(monkeypatch, object(), [])
    response = client.get("/api/v1/runs/run/laps")
    assert (response.status_code, response.json()) == (200, [])


def test_unknown_run_is_404(client, monkeypatch):
    serve(monkeypatch, None, [])
    assert client.get("/api/v1/runs/run/laps").status_code == 404
