"""ReferenceLapService.set_requested_lap and the lap summary's reference lap. The
repositories are faked, so nothing here touches a database.

Saving a pick only saves it: the frontend queues the lap progress step in a second
request, once this one has committed.
"""

import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from orion_backend.core.exceptions import InvalidParameterError, NotFoundError
from orion_backend.schemas.run_schema import ReferenceLapRequest, ReferenceLapResponse
from orion_backend.services.reference_lap_service import ReferenceLapService
from orion_backend.services.run_service import RunService
from orion_core.models.orion import Lap, ReferenceLap, Run

START = datetime(2026, 10, 1, 12, 0, 0, tzinfo=UTC)


class Fakes:
    """One run with laps 1-5 and its `reference_lap` row. Writes are logged to
    `writes`."""

    def __init__(self) -> None:
        self.writes: list[int | None] = []
        self.run = Run(run_id="a", created_at=START)
        self.laps = [
            Lap(
                run_id="a",
                lap_id=i,
                start_time=START + timedelta(seconds=40 * i),
                end_time=START + timedelta(seconds=40 * i + 39),
            )
            for i in range(1, 6)
        ]
        self.reference: ReferenceLap | None = None

    # RunRepository
    async def get_run(self, run_id: str) -> Run | None:
        return self.run if run_id == "a" else None

    async def list_laps(self, run_id: str) -> list[Lap]:
        return self.laps if run_id == "a" else []

    # ReferenceLapRepository
    async def get(self, run_id: str) -> ReferenceLap | None:
        return self.reference

    async def set_requested_lap_id(
        self, run_id: str, lap_id: int | None
    ) -> ReferenceLap:
        self.writes.append(lap_id)
        if self.reference is None:
            self.reference = ReferenceLap(run_id=run_id, used_lap_id=None)
        self.reference.requested_lap_id = lap_id
        return self.reference


def pick(fakes: Fakes, lap_id: int | None, run_id: str = "a") -> ReferenceLapResponse:
    service = ReferenceLapService(SimpleNamespace())  # type: ignore[arg-type]
    service.runs = fakes  # type: ignore[assignment]
    service.reference_laps = fakes  # type: ignore[assignment]
    body = ReferenceLapRequest(requested_lap_id=lap_id)
    return asyncio.run(service.set_requested_lap(run_id, body))


def test_saves_the_pick_and_returns_the_row():
    fakes = Fakes()
    fakes.reference = ReferenceLap(run_id="a", requested_lap_id=None, used_lap_id=2)
    saved = pick(fakes, 3)

    assert fakes.writes == [3]
    # The lap used is the pipeline's, unchanged until the step runs again.
    assert saved == ReferenceLapResponse(run_id="a", requested_lap_id=3, used_lap_id=2)


def test_the_first_pick_creates_the_row():
    saved = pick(Fakes(), 3)

    assert saved == ReferenceLapResponse(
        run_id="a", requested_lap_id=3, used_lap_id=None
    )


@pytest.mark.parametrize("lap_id", [1, 5])
def test_the_first_and_last_laps_can_be_picked(lap_id):
    assert pick(Fakes(), lap_id).requested_lap_id == lap_id


def test_null_goes_back_to_automatic():
    fakes = Fakes()
    pick(fakes, 3)

    assert pick(fakes, None).requested_lap_id is None
    assert fakes.writes == [3, None]


def test_unknown_run_is_not_found_and_nothing_is_written():
    fakes = Fakes()
    with pytest.raises(NotFoundError):
        pick(fakes, 3, run_id="missing")

    assert fakes.writes == []


@pytest.mark.parametrize("lap_id", [0, 6, 99])
def test_a_lap_the_run_doesnt_have_is_rejected_and_nothing_is_written(lap_id):
    fakes = Fakes()
    with pytest.raises(InvalidParameterError, match=f"no lap {lap_id}"):
        pick(fakes, lap_id)

    assert fakes.writes == []


# ---- The lap summary reports the pick and the lap used ----------------------


def lap_summary(fakes: Fakes) -> Any:
    service = RunService(SimpleNamespace())  # type: ignore[arg-type]
    service.repository = fakes  # type: ignore[assignment]
    service.reference_laps = fakes  # type: ignore[assignment]
    return asyncio.run(service.get_lap_summary("a"))


def test_lap_summary_reports_the_pick_and_the_lap_used():
    fakes = Fakes()
    fakes.reference = ReferenceLap(run_id="a", requested_lap_id=6, used_lap_id=3)
    summary = lap_summary(fakes)

    assert summary.lap_count == 5
    assert (summary.requested_lap_id, summary.used_lap_id) == (6, 3)


def test_lap_summary_without_a_reference_lap_row_is_automatic_and_unknown():
    summary = lap_summary(Fakes())

    assert (summary.requested_lap_id, summary.used_lap_id) == (None, None)
