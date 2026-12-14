"""Graph tab profiles: named dashboard graph setups that anyone can pick, edit,
rename or delete. Names are unique ignoring case."""

from typing import Annotated

from fastapi import APIRouter, Body, Depends, Path, status
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.database import get_orion_db
from orion_backend.core.openapi import error_responses
from orion_backend.schemas.graph_tab_schema import (
    MAX_TABS,
    GraphTabRequest,
    ProfileCreateRequest,
    ProfileNameRequest,
    ProfileResponse,
    ProfileSummaryResponse,
)
from orion_backend.services.graph_tab_profile_service import GraphTabProfileService

router = APIRouter(prefix="/graph-tab-profiles", tags=["graph-tab-profiles"])

ProfileId = Annotated[int, Path(description="Profile id.")]


def get_graph_tab_profile_service(
    db: AsyncSession = Depends(get_orion_db),
) -> GraphTabProfileService:
    return GraphTabProfileService(db)


@router.get("", response_model=list[ProfileSummaryResponse], summary="List profiles")
async def list_profiles(
    service: GraphTabProfileService = Depends(get_graph_tab_profile_service),
) -> list[ProfileSummaryResponse]:
    """Every profile, without its tabs, ordered by name."""
    return await service.list_profiles()


@router.post(
    "",
    response_model=ProfileResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a profile",
    responses=error_responses(409, 422),
)
async def create_profile(
    body: ProfileCreateRequest,
    service: GraphTabProfileService = Depends(get_graph_tab_profile_service),
) -> ProfileResponse:
    """Create a profile with `tabs`. 409 if the name is taken (ignoring case); 422 on
    duplicate tab or graph ids."""
    return await service.create_profile(body)


@router.get(
    "/{profile_id}",
    response_model=ProfileResponse,
    summary="Get a profile",
    responses=error_responses(404),
)
async def get_profile(
    profile_id: ProfileId,
    service: GraphTabProfileService = Depends(get_graph_tab_profile_service),
) -> ProfileResponse:
    """One profile with its tabs, in tab-bar order."""
    return await service.get_profile(profile_id)


@router.patch(
    "/{profile_id}",
    response_model=ProfileSummaryResponse,
    summary="Rename a profile",
    responses=error_responses(404, 409, 422),
)
async def rename_profile(
    profile_id: ProfileId,
    body: ProfileNameRequest,
    service: GraphTabProfileService = Depends(get_graph_tab_profile_service),
) -> ProfileSummaryResponse:
    """409 if another profile already has the name (ignoring case)."""
    return await service.rename_profile(profile_id, body)


@router.put(
    "/{profile_id}/tabs",
    response_model=ProfileResponse,
    summary="Save a profile's tabs",
    responses=error_responses(404, 422),
)
async def save_profile_tabs(
    profile_id: ProfileId,
    tabs: Annotated[list[GraphTabRequest], Body(max_length=MAX_TABS)],
    service: GraphTabProfileService = Depends(get_graph_tab_profile_service),
) -> ProfileResponse:
    """Replace every tab in the profile with `tabs`. The last save wins. 422 on
    duplicate tab or graph ids."""
    return await service.save_tabs(profile_id, tabs)


@router.delete(
    "/{profile_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a profile",
    responses=error_responses(404),
)
async def delete_profile(
    profile_id: ProfileId,
    service: GraphTabProfileService = Depends(get_graph_tab_profile_service),
) -> None:
    await service.delete_profile(profile_id)
