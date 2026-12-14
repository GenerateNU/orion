"""Shared graph setups: frozen copies of the tabs, made when someone clicks Share.
A share link names one in `?setup=`, and opens it as an unsaved setup."""

from typing import Annotated

from fastapi import APIRouter, Body, Depends, Path, status
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.database import get_orion_db
from orion_backend.core.openapi import error_responses
from orion_backend.schemas.graph_tab_schema import (
    MAX_TABS,
    SHARE_ID_PATTERN,
    GraphTabRequest,
    ShareResponse,
)
from orion_backend.services.graph_tab_share_service import GraphTabShareService

router = APIRouter(prefix="/graph-tab-shares", tags=["graph-tab-shares"])


def get_graph_tab_share_service(
    db: AsyncSession = Depends(get_orion_db),
) -> GraphTabShareService:
    return GraphTabShareService(db)


@router.post(
    "",
    response_model=ShareResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Share a graph setup",
    responses=error_responses(422),
)
async def create_share(
    tabs: Annotated[list[GraphTabRequest], Body(max_length=MAX_TABS)],
    service: GraphTabShareService = Depends(get_graph_tab_share_service),
) -> ShareResponse:
    """Store a frozen copy of `tabs` and return its id, for a link's `?setup=`. 422 on
    duplicate tab or graph ids."""
    return await service.create_share(tabs)


@router.get(
    "/{share_id}",
    response_model=ShareResponse,
    summary="Get a shared graph setup",
    responses=error_responses(404, 422),
)
async def get_share(
    share_id: Annotated[str, Path(description="Share id.", pattern=SHARE_ID_PATTERN)],
    service: GraphTabShareService = Depends(get_graph_tab_share_service),
) -> ShareResponse:
    return await service.get_share(share_id)
