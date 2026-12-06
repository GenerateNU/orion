"""RunService.rename_run. The repository is faked, so nothing here touches a
database.

Names are optional, trimmed, and unique across runs ignoring case. The service
checks first for a clear 409, and turns the database's IntegrityError (two renames
racing) into a 409 too.
"""

import asyncio
from datetime import UTC, datetime
from unittest.mock import MagicMock

import pytest
from sqlalchemy.exc import IntegrityError

from orion_backend.core.exceptions import ConflictError, NotFoundError
from orion_backend.schemas.run_schema import RunRenameRequest
from orion_backend.services.run_service import RunService
from orion_core.models.orion import Run

CREATED = datetime(2026, 10, 1, 12, 0, 0, tzinfo=UTC)


class FakeRunRepository:
    """The two RunRepository methods rename_run uses, over a dict, enforcing the
    same case-insensitive uniqueness as the database index."""

    def __init__(self, *run_ids: str):
        self.runs = {
            run_id: Run(
                run_id=run_id, created_at=CREATED, start_time=None, end_time=None
            )
            for run_id in run_ids
        }
        # Set to simulate losing a race: the pre-check passes, the write then hits
        # the unique index.
        self.raise_on_write = False

    async def name_taken(self, name: str, exclude_run_id: str) -> bool:
        return any(
            run.name is not None and run.name.lower() == name.lower()
            for run_id, run in self.runs.items()
            if run_id != exclude_run_id
        )

    async def rename_run(self, run_id: str, name: str | None) -> Run | None:
        if self.raise_on_write:
            raise IntegrityError("UPDATE runs ...", {}, Exception("uq_runs_name_lower"))
        run = self.runs.get(run_id)
        if run is not None:
            run.name = name
        return run


def make_service(*run_ids: str) -> tuple[RunService, FakeRunRepository]:
    service = RunService(MagicMock())
    repository = FakeRunRepository(*run_ids)
    service.repository = repository  # type: ignore[assignment]
    return service, repository


def rename(service: RunService, run_id: str, name: str | None):
    return asyncio.run(service.rename_run(run_id, RunRenameRequest(name=name)))


def test_rename_sets_and_returns_the_trimmed_name():
    service, repository = make_service("a")
    response = rename(service, "a", "  Endurance 1 ")
    assert response.run_id == "a"
    assert response.name == "Endurance 1"
    assert repository.runs["a"].name == "Endurance 1"


@pytest.mark.parametrize("blank", ["", "   ", None])
def test_rename_to_blank_clears_the_name(blank):
    service, repository = make_service("a")
    rename(service, "a", "Endurance 1")
    assert rename(service, "a", blank).name is None
    assert repository.runs["a"].name is None


def test_a_run_can_change_the_case_of_its_own_name():
    service, _ = make_service("a")
    rename(service, "a", "Endurance 1")
    assert rename(service, "a", "ENDURANCE 1").name == "ENDURANCE 1"


@pytest.mark.parametrize("clash", ["Endurance 1", "endurance 1", "ENDURANCE 1"])
def test_another_runs_name_is_a_conflict_ignoring_case(clash):
    service, repository = make_service("a", "b")
    rename(service, "a", "Endurance 1")
    with pytest.raises(ConflictError, match="already exists"):
        rename(service, "b", clash)
    assert repository.runs["b"].name is None


def test_any_number_of_runs_can_be_unnamed():
    service, _ = make_service("a", "b")
    assert rename(service, "a", None).name is None
    assert rename(service, "b", None).name is None


def test_a_freed_name_can_be_reused():
    service, _ = make_service("a", "b")
    rename(service, "a", "Endurance 1")
    rename(service, "a", None)
    assert rename(service, "b", "Endurance 1").name == "Endurance 1"


def test_losing_a_race_to_the_unique_index_is_a_conflict():
    service, repository = make_service("a")
    repository.raise_on_write = True
    with pytest.raises(ConflictError, match="already exists"):
        rename(service, "a", "Endurance 1")


def test_unknown_run_is_not_found():
    service, _ = make_service("a")
    with pytest.raises(NotFoundError):
        rename(service, "missing", "Endurance 1")
