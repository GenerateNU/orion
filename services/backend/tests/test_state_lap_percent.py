import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from orion_backend.services.state_service import StateService

START = datetime(2026, 8, 15, 20, 0, tzinfo=UTC)


def at(seconds):
    return START + timedelta(seconds=seconds)


def state_service(positions, laps, lap_rows):
    service = StateService(MagicMock())
    service.repository = MagicMock()
    service.repository.list_positions = AsyncMock(return_value=positions)
    service.runs = MagicMock()
    service.runs.list_laps = AsyncMock(return_value=laps)
    service.lap_progress = MagicMock()
    service.lap_progress.list_lap_percents = AsyncMock(return_value=lap_rows)
    return service


def position(seconds):
    return SimpleNamespace(time=at(seconds), lattitude=42.0, longitude=-71.0)


def test_positions_get_their_lap_percent_by_time():
    positions = [position(0), position(1), position(2)]
    laps = [
        SimpleNamespace(lap_id=1, start_time=at(0), end_time=at(1.5)),
        SimpleNamespace(lap_id=2, start_time=at(1.5), end_time=at(60)),
        # Outside the requested range: not looked up.
        SimpleNamespace(lap_id=3, start_time=at(100), end_time=at(160)),
    ]
    rows = [
        SimpleNamespace(lap_id=1, time=at(0), lap_percent=97.5),
        SimpleNamespace(lap_id=2, time=at(2), lap_percent=1.2),
    ]
    service = state_service(positions, laps, rows)

    result = asyncio.run(service.get_state_data("run-1", at(0), at(2)))

    service.lap_progress.list_lap_percents.assert_awaited_once_with(
        "run-1", [1, 2], 0, 100
    )
    # The position at 1 s has no lap_progress row (e.g. off track): null.
    assert result.lap_percent == [97.5, None, 1.2]


def test_no_laps_means_null_lap_percents():
    service = state_service([position(0)], [], [])

    result = asyncio.run(service.get_state_data("run-1", at(0), at(1)))

    service.lap_progress.list_lap_percents.assert_not_awaited()
    assert result.lap_percent == [None]
