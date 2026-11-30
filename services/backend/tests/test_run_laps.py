import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from orion_backend.core.exceptions import NotFoundError
from orion_backend.services.run_service import RunService

START = datetime(2026, 8, 15, 20, 0, tzinfo=UTC)


def service_with(run, laps):
    service = RunService(MagicMock())
    repository = MagicMock()
    repository.get_run = AsyncMock(return_value=run)
    repository.list_laps = AsyncMock(return_value=laps)
    service.repository = repository
    return service


def test_get_laps_returns_every_lap_in_order():
    laps = [
        SimpleNamespace(
            lap_id=i,
            start_time=START + timedelta(seconds=40 * (i - 1)),
            end_time=START + timedelta(seconds=40 * i),
        )
        for i in (1, 2)
    ]
    result = asyncio.run(service_with(object(), laps).get_laps("run-1"))
    assert result.run_id == "run-1"
    assert [lap.lap_id for lap in result.laps] == [1, 2]
    assert result.laps[1].start_time == START + timedelta(seconds=40)


def test_get_laps_is_empty_before_the_lap_step():
    assert asyncio.run(service_with(object(), []).get_laps("run-1")).laps == []


def test_get_laps_unknown_run_is_not_found():
    with pytest.raises(NotFoundError):
        asyncio.run(service_with(None, []).get_laps("nope"))
