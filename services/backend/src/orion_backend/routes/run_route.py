"""Browse sessions: route → service → repository → model, over OrionDB."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.database import OrionDb, get_optional_penelope_db
from orion_backend.core.openapi import error_responses
from orion_backend.schemas.ideal_lap_schema import IdealLapResponse
from orion_backend.schemas.run_schema import (
    ReferenceLapRequest,
    ReferenceLapResponse,
    RunLapsResponse,
    RunLapSummaryResponse,
    RunRenameRequest,
    RunResponse,
)
from orion_backend.services.ideal_lap_service import IdealLapService
from orion_backend.services.reference_lap_service import ReferenceLapService
from orion_backend.services.run_service import RunService

router = APIRouter(prefix="/runs", tags=["runs"])


def get_run_service(
    db: OrionDb,
    penelope_db: AsyncSession | None = Depends(get_optional_penelope_db),
) -> RunService:
    return RunService(db, penelope_db)


@router.get("", response_model=list[RunResponse], summary="List runs")
async def list_runs(
    processed: Annotated[
        bool,
        Query(
            description=(
                "Only runs that can be opened: cleaned by the pipeline, even if "
                "a later step failed."
            )
        ),
    ] = False,
    service: RunService = Depends(get_run_service),
) -> list[RunResponse]:
    """Every run OrionDB knows about, newest first. `run_time` comes from Penelope and is
    `null` when it's unreachable."""
    return await service.list_runs(processed)


@router.get(
    "/{run_id}",
    response_model=RunResponse,
    summary="Get a run",
    responses=error_responses(404),
)
async def get_run(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    service: RunService = Depends(get_run_service),
) -> RunResponse:
    """One run by id. 404 if OrionDB has never seen it."""
    return await service.get_run(run_id)


@router.patch(
    "/{run_id}",
    response_model=RunResponse,
    summary="Rename a run",
    responses=error_responses(404, 409, 422),
)
async def rename_run(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    body: RunRenameRequest,
    service: RunService = Depends(get_run_service),
) -> RunResponse:
    """Set a run's display name, or clear it with `null`. 409 if another run already
    has that name (ignoring case). 404 if OrionDB has never seen the run."""
    return await service.rename_run(run_id, body)


@router.get(
    "/{run_id}/laps",
    response_model=RunLapsResponse,
    summary="List a run's laps",
    responses=error_responses(404),
)
async def list_run_laps(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    service: RunService = Depends(get_run_service),
) -> RunLapsResponse:
    """Every lap of the run with its start and end time, from OrionDB `laps`. Empty
    until the lap step has run. 404 if OrionDB has never seen the run."""
    return await service.get_laps(run_id)


@router.get(
    "/{run_id}/laps/summary",
    response_model=RunLapSummaryResponse,
    summary="Get a run's lap summary",
    responses=error_responses(404),
)
async def get_run_lap_summary(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    service: RunService = Depends(get_run_service),
) -> RunLapSummaryResponse:
    """How many laps the run has and which was fastest, from OrionDB `laps`. A run the
    lap step hasn't processed comes back with `lap_count: 0`. 404 if OrionDB has never
    seen the run."""
    return await service.get_lap_summary(run_id)


def get_ideal_lap_service(db: OrionDb) -> IdealLapService:
    return IdealLapService(db)


@router.get(
    "/{run_id}/ideal-lap",
    response_model=IdealLapResponse,
    summary="Get a run's ideal lap",
    responses=error_responses(404),
)
async def get_ideal_lap(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    service: IdealLapService = Depends(get_ideal_lap_service),
) -> IdealLapResponse:
    """The line every lap percent is measured along (docs/lap_progress.md), from
    OrionDB `ideal_lap`, written by the lap progress step. 404 if the run has none:
    unknown, not processed by the lap progress step, or fewer than 3 laps."""
    return await service.get_ideal_lap(run_id)


def get_reference_lap_service(db: OrionDb) -> ReferenceLapService:
    return ReferenceLapService(db)


@router.put(
    "/{run_id}/reference-lap",
    response_model=ReferenceLapResponse,
    summary="Pick the lap a run's ideal lap is built from",
    responses=error_responses(404, 422),
)
async def set_reference_lap(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    body: ReferenceLapRequest,
    service: ReferenceLapService = Depends(get_reference_lap_service),
) -> ReferenceLapResponse:
    """Save which lap to build the ideal lap from (`null` for automatic). 404 if
    the run is unknown, 422 if it has no such lap. To apply it, then queue
    `lap_progress_step` with `POST /pipeline/runs`."""
    return await service.set_requested_lap(run_id, body)


@router.delete(
    "/{run_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a run",
    responses=error_responses(400, 404),
)
async def delete_run(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    service: RunService = Depends(get_run_service),
) -> None:
    """Remove a run from OrionDB. 400 if pipeline jobs still reference it."""
    await service.delete_run(run_id)
