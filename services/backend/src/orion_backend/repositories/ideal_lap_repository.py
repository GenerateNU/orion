from collections.abc import Sequence

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.queries.orion_queries import select_ideal_lap


class IdealLapRepository:
    """Reads OrionDB `ideal_lap` through the shared query builders."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def list_points(self, run_id: str) -> Sequence[Row[float, float, float]]:
        return (await self.db.execute(select_ideal_lap(run_id))).all()
