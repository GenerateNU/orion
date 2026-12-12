from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.models.orion import ReferenceLap
from orion_core.queries.orion_queries import (
    select_reference_lap,
    upsert_requested_lap_id,
)


class ReferenceLapRepository:
    """OrionDB `reference_lap` through the shared query builders. Never commits."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get(self, run_id: str) -> ReferenceLap | None:
        """None if the run has no row yet: never picked, and not processed by the
        lap progress step since the table was added."""
        return (await self.db.scalars(select_reference_lap(run_id))).one_or_none()

    async def set_requested_lap_id(
        self, run_id: str, lap_id: int | None
    ) -> ReferenceLap:
        """The saved row. The run must exist (`reference_lap.run_id` references it)."""
        row = await self.db.scalar(upsert_requested_lap_id(run_id, lap_id))
        assert row is not None  # an upsert always returns its row
        return row
