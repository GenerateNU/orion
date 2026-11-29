import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from pydantic import ValidationError

from orion_backend.core.exceptions import NotFoundError
from orion_backend.schemas.run_schema import RunRenameRequest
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


def rename_service(run):
    service = RunService(MagicMock())
    repository = MagicMock()
    repository.rename_run = AsyncMock(return_value=run)
    service.repository = repository
    return service


def renamed_run(name):
    return SimpleNamespace(
        run_id="run-1",
        name=name,
        start_time=None,
        end_time=None,
        created_at=START,
    )


def test_rename_run_trims_and_returns_the_new_name():
    service = rename_service(renamed_run("Skidpad"))
    result = asyncio.run(
        service.rename_run("run-1", RunRenameRequest(name="  Skidpad  "))
    )
    service.repository.rename_run.assert_awaited_once_with("run-1", "Skidpad")
    assert result.name == "Skidpad"


def test_rename_run_empty_name_resets_to_default():
    service = rename_service(renamed_run(None))
    asyncio.run(service.rename_run("run-1", RunRenameRequest(name="   ")))
    service.repository.rename_run.assert_awaited_once_with("run-1", None)


def test_rename_run_rejects_long_names():
    with pytest.raises(ValidationError):
        RunRenameRequest(name="x" * 81)


def test_rename_unknown_run_is_not_found():
    with pytest.raises(NotFoundError):
        asyncio.run(rename_service(None).rename_run("nope", RunRenameRequest(name="A")))
