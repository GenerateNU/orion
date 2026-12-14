from collections.abc import Sequence
from typing import Any

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.models.orion import GraphTabProfile
from orion_core.queries.orion_queries import (
    delete_graph_tab_profile,
    insert_graph_tab_profile,
    select_graph_tab_profile,
    select_graph_tab_profile_named,
    select_graph_tab_profiles,
    update_graph_tab_profile_name,
    update_graph_tab_profile_tabs,
)


class GraphTabProfileRepository:
    """OrionDB `graph_tab_profiles` through the shared query builders. Never commits.
    Writes with a clashing name raise IntegrityError."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def list_profiles(self) -> Sequence[Row[Any]]:
        """id, name and updated_at of every profile, ordered by name."""
        return (await self.db.execute(select_graph_tab_profiles())).all()

    async def get_profile(self, profile_id: int) -> GraphTabProfile | None:
        return await self.db.scalar(select_graph_tab_profile(profile_id))

    async def name_taken(self, name: str, exclude_id: int | None = None) -> bool:
        """True if a profile other than `exclude_id` is already called `name`
        (ignoring case)."""
        return await self.db.scalar(select_graph_tab_profile_named(name, exclude_id)) is not None

    async def create_profile(self, name: str, tabs: list[dict[str, Any]]) -> GraphTabProfile:
        profile = await self.db.scalar(insert_graph_tab_profile(name, tabs))
        assert profile is not None
        return profile

    async def rename_profile(self, profile_id: int, name: str) -> GraphTabProfile | None:
        """None if the profile doesn't exist."""
        return await self.db.scalar(update_graph_tab_profile_name(profile_id, name))

    async def save_tabs(
        self, profile_id: int, tabs: list[dict[str, Any]]
    ) -> GraphTabProfile | None:
        """None if the profile doesn't exist."""
        return await self.db.scalar(update_graph_tab_profile_tabs(profile_id, tabs))

    async def delete_profile(self, profile_id: int) -> bool:
        """False if the profile doesn't exist."""
        return await self.db.scalar(delete_graph_tab_profile(profile_id)) is not None
