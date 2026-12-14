import secrets

from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import NotFoundError
from orion_backend.repositories.graph_tab_share_repository import GraphTabShareRepository
from orion_backend.schemas.graph_tab_schema import GraphTabRequest, ShareResponse
from orion_backend.services.graph_tab_profile_service import check_tab_ids


class GraphTabShareService:
    """Frozen copies of graph setups, for share links. Never edited or expired."""

    def __init__(self, db: AsyncSession):
        self.repository = GraphTabShareRepository(db)

    async def create_share(self, tabs: list[GraphTabRequest]) -> ShareResponse:
        """422 on duplicate tab or graph ids."""
        check_tab_ids(tabs)
        # 64 random bits: a collision is not a practical concern.
        share = await self.repository.create_share(
            secrets.token_urlsafe(8), [tab.model_dump() for tab in tabs]
        )
        return ShareResponse.model_validate(share)

    async def get_share(self, share_id: str) -> ShareResponse:
        share = await self.repository.get_share(share_id)
        if share is None:
            raise NotFoundError("Shared setup", share_id)
        return ShareResponse.model_validate(share)
