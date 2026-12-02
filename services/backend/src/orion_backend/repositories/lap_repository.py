from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.models.orion import Lap, Run
from orion_core.queries.orion_queries import (
    select_estimated_positions,
    select_laps,
    select_run,
)


class LapRepository:
    """Reads a run's laps and positions from OrionDB through the shared query
    builders."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_run(self, run_id: str) -> Run | None:
        return (await self.db.scalars(select_run(run_id))).one_or_none()

    async def list_laps(self, run_id: str) -> Sequence[Lap]:
        return (await self.db.scalars(select_laps(run_id))).all()

    async def list_positions(self, run_id: str) -> Sequence[Row[datetime, float, float]]:
        """Every estimated position of the run, in time order."""
        return (await self.db.execute(select_estimated_positions(run_id))).all()
