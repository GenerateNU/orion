"""A run's laps, from OrionDB (read-only)."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.database import get_orion_db
from orion_backend.core.openapi import error_responses
from orion_backend.schemas.lap_schema import IdealLapResponse, LapResponse
from orion_backend.services.lap_service import LapService

router = APIRouter(tags=["laps"])


def get_lap_service(db: AsyncSession = Depends(get_orion_db)) -> LapService:
    return LapService(db)


@router.get(
    "/runs/{run_id}/laps",
    response_model=list[LapResponse],
    summary="List a run's laps",
    responses=error_responses(404),
)
async def list_laps(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    service: LapService = Depends(get_lap_service),
) -> list[LapResponse]:
    """Every lap the lap step detected, in lap order, with its start, end and
    duration. Empty if the lap step hasn't run; 404 if OrionDB has never seen the
    run."""
    return await service.list_laps(run_id)


@router.get(
    "/runs/{run_id}/laps/ideal",
    response_model=IdealLapResponse,
    summary="Get a run's ideal lap",
    responses=error_responses(404),
)
async def get_ideal_lap(
    run_id: Annotated[str, Path(description="Penelope run id.")],
    service: LapService = Depends(get_lap_service),
) -> IdealLapResponse:
    """The lap every `lap_percent` is measured along: the most typical of the run's
    middle laps, lightly smoothed (docs/lap_progress.md), as one point a meter from
    the start/finish line. Rebuilt on each request, nothing is stored.

    404 if the run has fewer than 3 laps or the pipeline hasn't processed it.
    """
    return await service.get_ideal_lap(run_id)
