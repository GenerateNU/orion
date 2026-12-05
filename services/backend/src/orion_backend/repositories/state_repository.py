from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.queries.orion_queries import (
    select_estimated_positions,
    select_estimated_positions_between,
)


class StateRepository:
    """Reads OrionDB `estimated_car_state` through the shared query builders."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def list_positions(
        self, run_id: str, start: datetime, end: datetime
    ) -> Sequence[Row[datetime, float, float]]:
        return (
            await self.db.execute(
                select_estimated_positions_between(run_id, start, end)
            )
        ).all()

    async def list_run_positions(
        self, run_id: str
    ) -> Sequence[Row[datetime, float, float]]:
        """Every position of the run, in time order: what the lap progress step
        reads to build the ideal lap."""
        return (await self.db.execute(select_estimated_positions(run_id))).all()
