from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.models.orion import GraphTabShare
from orion_core.queries.orion_queries import insert_graph_tab_share, select_graph_tab_share


class GraphTabShareRepository:
    """OrionDB `graph_tab_shares` through the shared query builders. Never commits."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def create_share(self, share_id: str, tabs: list[dict[str, Any]]) -> GraphTabShare:
        share = await self.db.scalar(insert_graph_tab_share(share_id, tabs))
        assert share is not None
        return share

    async def get_share(self, share_id: str) -> GraphTabShare | None:
        return await self.db.scalar(select_graph_tab_share(share_id))
