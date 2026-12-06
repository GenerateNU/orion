from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_core.models.orion import PipelineRun
from orion_core.queries.orion_queries import (
    select_estimated_positions_between,
    select_gps_summary,
    select_pipeline_runs,
    select_reading_gaps,
    select_run_has_positions,
    select_run_has_readings,
    select_top_reading,
)


@dataclass(frozen=True)
class GpsSummary:
    """A run's GPS readings in brief; the box is None without any locations."""

    locations: int
    fix_modes: int
    lat_range: tuple[float, float] | None
    lon_range: tuple[float, float] | None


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

    async def has_positions(self, run_id: str) -> bool:
        return bool(await self.db.scalar(select_run_has_positions(run_id)))

    async def has_readings(self, run_id: str) -> bool:
        return bool(await self.db.scalar(select_run_has_readings(run_id)))

    async def gps_summary(
        self, run_id: str, location_sensor: str, mode_sensor: str
    ) -> GpsSummary:
        row = (
            await self.db.execute(
                select_gps_summary(run_id, location_sensor, mode_sensor)
            )
        ).one()
        locations, fix_modes, lat_lo, lat_hi, lon_lo, lon_hi = row
        has_box = None not in (lat_lo, lat_hi, lon_lo, lon_hi)
        return GpsSummary(
            locations=locations,
            fix_modes=fix_modes,
            lat_range=(lat_lo, lat_hi) if has_box else None,
            lon_range=(lon_lo, lon_hi) if has_box else None,
        )

    async def top_reading(self, run_id: str, sensor: str) -> float | None:
        """`sensor`'s largest absolute first value for the run, or None without readings."""
        return await self.db.scalar(select_top_reading(run_id, sensor))

    async def reading_gaps(
        self,
        run_id: str,
        sensor: str,
        start: datetime,
        end: datetime,
        min_gap: timedelta,
    ) -> tuple[float, datetime | None, datetime | None]:
        """(seconds of gaps over `min_gap`, first reading, last reading) in [start, end]."""
        gap_s, first, last = (
            await self.db.execute(
                select_reading_gaps(run_id, sensor, start, end, min_gap)
            )
        ).one()
        return float(gap_s), first, last

    async def latest_job(self, run_id: str) -> PipelineRun | None:
        return await self.db.scalar(select_pipeline_runs(run_id, limit=1))
