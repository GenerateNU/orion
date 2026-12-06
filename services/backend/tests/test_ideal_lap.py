"""GET /runs/{run_id}/ideal-lap serves the `ideal_lap` rows the lap progress step
wrote. That those rows are the line the step measured along is tested with the step
(services/pipeline/tests/test_lap_progress_step.py)."""

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from orion_backend.core.exceptions import NotFoundError
from orion_backend.services.ideal_lap_service import IdealLapService


def ideal_lap_service(points):
    service = IdealLapService(MagicMock())
    service.ideal_lap = MagicMock()
    service.ideal_lap.list_points = AsyncMock(return_value=points)
    return service


def test_service_returns_the_stored_points_in_order():
    points = [(42.0, -71.0, 0.0), (42.1, -71.1, 50.0), (42.2, -71.2, 99.5)]
    service = ideal_lap_service(points)

    response = asyncio.run(service.get_ideal_lap("run-1"))

    service.ideal_lap.list_points.assert_awaited_once_with("run-1")
    assert response.run_id == "run-1"
    assert response.positions == [(42.0, -71.0), (42.1, -71.1), (42.2, -71.2)]
    assert response.lap_percent == [0.0, 50.0, 99.5]


def test_service_404s_without_a_stored_ideal_lap():
    # An unknown run, one the step hasn't processed, or one with fewer than 3 laps.
    service = ideal_lap_service([])
    with pytest.raises(NotFoundError):
        asyncio.run(service.get_ideal_lap("run-1"))
