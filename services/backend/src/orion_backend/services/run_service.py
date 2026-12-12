import asyncio
import logging
from datetime import datetime

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import (
    AlreadyExistsError,
    ConflictError,
    DomainError,
    NotFoundError,
    UpstreamError,
)
from orion_backend.repositories.penelope_run_repository import PenelopeRunRepository
from orion_backend.repositories.reference_lap_repository import ReferenceLapRepository
from orion_backend.repositories.run_repository import RunRepository
from orion_backend.schemas.run_schema import (
    LapResponse,
    RunCreateRequest,
    RunLapsResponse,
    RunLapSummaryResponse,
    RunRenameRequest,
    RunResponse,
    RunUpdateRequest,
)

logger = logging.getLogger(__name__)

# Penelope run times are a nice-to-have on the run list. Off VPN a connect attempt can
# hang for a long time, so give up quickly and return the list without them.
PENELOPE_LABEL_TIMEOUT_S = 3


class RunService:
    """Business rules live here: e.g. turning "no row" into a NotFoundError."""

    def __init__(self, db: AsyncSession, penelope_db: AsyncSession | None = None):
        self.repository = RunRepository(db)
        self.reference_laps = ReferenceLapRepository(db)
        self.penelope_repository = (
            PenelopeRunRepository(penelope_db) if penelope_db is not None else None
        )

    async def list_runs(self, processed: bool = False) -> list[RunResponse]:
        """Every run (or only processed ones), labelled from Penelope when reachable."""
        runs = await (
            self.repository.list_processed_runs()
            if processed
            else self.repository.list_runs()
        )
        return await self._with_penelope_labels(
            [RunResponse.model_validate(run) for run in runs]
        )

    async def _with_penelope_labels(self, runs: list[RunResponse]) -> list[RunResponse]:
        """Fill `run_time` from Penelope. Leaves it `null` if Penelope isn't
        configured, is unreachable, or doesn't answer in time."""
        if self.penelope_repository is None or not runs:
            return runs
        try:
            async with asyncio.timeout(PENELOPE_LABEL_TIMEOUT_S):
                rows = await self.penelope_repository.list_runs_by_ids(
                    [run.run_id for run in runs]
                )
        except (UpstreamError, TimeoutError) as exc:
            logger.warning("listing runs without Penelope labels: %r", exc)
            return runs
        times = {row.run_id: row.time for row in rows}
        return [
            run.model_copy(update={"run_time": times[run.run_id]})
            if run.run_id in times
            else run
            for run in runs
        ]

    async def get_run(self, run_id: str) -> RunResponse:
        run = await self.repository.get_run(run_id)
        if run is None:
            raise NotFoundError("Run", run_id)
        return RunResponse.model_validate(run)

    async def rename_run(self, run_id: str, body: RunRenameRequest) -> RunResponse:
        """Set (or clear, with `null`) a run's display name. 409 if another run
        already has that name, ignoring case."""
        if body.name is not None and await self.repository.name_taken(body.name, run_id):
            raise ConflictError(f"A run named '{body.name}' already exists")
        try:
            run = await self.repository.rename_run(run_id, body.name)
        except IntegrityError as exc:
            # Lost a race with a concurrent rename to the same name.
            raise ConflictError(f"A run named '{body.name}' already exists") from exc
        if run is None:
            raise NotFoundError("Run", run_id)
        return RunResponse.model_validate(run)

    async def get_laps(self, run_id: str) -> RunLapsResponse:
        """Every lap of the run, in order. A run the lap step hasn't processed has
        none; an unknown run is a NotFoundError."""
        if await self.repository.get_run(run_id) is None:
            raise NotFoundError("Run", run_id)
        laps = await self.repository.list_laps(run_id)
        return RunLapsResponse(
            run_id=run_id,
            laps=[
                LapResponse(lap_id=lap.lap_id, start_time=lap.start_time, end_time=lap.end_time)
                for lap in laps
            ],
        )

    async def get_lap_summary(self, run_id: str) -> RunLapSummaryResponse:
        """Lap count, fastest lap, and the lap the ideal lap is built from. A run the
        lap step hasn't processed has no laps (count 0, best `null`); an unknown run
        is a NotFoundError."""
        if await self.repository.get_run(run_id) is None:
            raise NotFoundError("Run", run_id)
        laps = await self.repository.list_laps(run_id)
        # Laps come in lap order, so min() keeps the earliest lap on a tie.
        best = min(laps, key=lambda lap: lap.end_time - lap.start_time, default=None)
        reference = await self.reference_laps.get(run_id)
        return RunLapSummaryResponse(
            run_id=run_id,
            lap_count=len(laps),
            best_lap_id=best.lap_id if best else None,
            best_lap_time_s=(
                (best.end_time - best.start_time).total_seconds() if best else None
            ),
            requested_lap_id=reference.requested_lap_id if reference else None,
            used_lap_id=reference.used_lap_id if reference else None,
        )

    # ------------------------------------------------------------------------
    # DEPRECATED: User currently has no reason to create or update run
    # information. This is handled by pipeline
    # ------------------------------------------------------------------------
    async def create_run(self, body: RunCreateRequest) -> RunResponse:
        _check_bounds(body.start_time, body.end_time)
        run = await self.repository.create_run(
            body.run_id, body.start_time, body.end_time
        )
        if run is None:
            raise AlreadyExistsError("Run", body.run_id)
        return RunResponse.model_validate(run)

    # ------------------------------------------------------------------------
    # DEPRECATED: User currently has no reason to create or update run
    # information. This is handled by pipeline
    # ------------------------------------------------------------------------
    async def update_run(self, run_id: str, body: RunUpdateRequest) -> RunResponse:
        run = await self.repository.get_run(run_id)
        if run is None:
            raise NotFoundError("Run", run_id)
        values = body.model_dump(exclude_unset=True)
        if not values:
            return RunResponse.model_validate(run)
        _check_bounds(
            values.get("start_time", run.start_time),
            values.get("end_time", run.end_time),
        )
        return RunResponse.model_validate(
            await self.repository.update_run(run_id, **values)
        )

    async def delete_run(self, run_id: str) -> None:
        if await self.repository.has_pipeline_runs(run_id):
            raise DomainError(f"Run '{run_id}' has pipeline jobs and cannot be deleted")
        if not await self.repository.delete_run(run_id):
            raise NotFoundError("Run", run_id)


def _check_bounds(start_time: datetime | None, end_time: datetime | None) -> None:
    if start_time is not None and end_time is not None and end_time < start_time:
        raise DomainError("end_time must not be before start_time")
