from collections.abc import Collection, Sequence
from datetime import datetime

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.queries.orion_queries import (
    select_cleaned_readings_between,
    select_run_is_cleaned,
)


class CleanedDataRepository:
    """Reads OrionDB `cleaned_data` through the shared query builders."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def run_is_cleaned(self, run_id: str) -> bool:
        return bool((await self.db.execute(select_run_is_cleaned(run_id))).scalar())

    async def list_readings(
        self, run_id: str, sensors: Collection[str], start: datetime, end: datetime
    ) -> Sequence[Row[datetime, str, list[float]]]:
        """`start` / `end` are naive UTC, like `cleaned_data.time`."""
        return (
            await self.db.execute(
                select_cleaned_readings_between(run_id, sensors, start, end)
            )
        ).all()
