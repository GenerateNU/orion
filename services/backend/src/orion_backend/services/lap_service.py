import asyncio
from collections.abc import Sequence
from datetime import datetime

import pandas as pd
from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import NotFoundError
from orion_backend.repositories.lap_repository import LapRepository
from orion_backend.schemas.lap_schema import IdealLapResponse, LapResponse
from orion_core.geometry import FloatArray, from_local_xy, to_local_xy
from orion_core.ideal_lap import IdealLap, assign_lap_ids, build_ideal_lap
from orion_core.models.orion import Lap


class LapService:
    def __init__(self, orion_db: AsyncSession):
        self.repository = LapRepository(orion_db)

    async def list_laps(self, run_id: str) -> list[LapResponse]:
        """The run's laps in lap order. Empty until the lap step has run;
        NotFoundError if OrionDB has never seen the run."""
        if await self.repository.get_run(run_id) is None:
            raise NotFoundError("Run", run_id)
        return [
            LapResponse(
                lap_id=lap.lap_id,
                start_time=lap.start_time,
                end_time=lap.end_time,
                duration_s=(lap.end_time - lap.start_time).total_seconds(),
            )
            for lap in await self.repository.list_laps(run_id)
        ]

    async def get_ideal_lap(self, run_id: str) -> IdealLapResponse:
        """The run's ideal lap, rebuilt from its positions and laps exactly as the
        lap progress step builds it, so it's the same ruler its `lap_percent`s were
        measured along.

        Raises NotFoundError if there's none: the run has fewer than 3 laps, or the
        pipeline hasn't processed it.
        """
        laps = await self.repository.list_laps(run_id)
        if not laps:
            raise NotFoundError("Ideal lap", run_id)
        positions = await self.repository.list_positions(run_id)
        # Seconds of CPU for a long run: keep it off the event loop.
        result = await asyncio.to_thread(ideal_lap_positions, positions, laps)
        if result is None:
            raise NotFoundError("Ideal lap", run_id)
        ideal, lat, lon = result
        return IdealLapResponse(
            run_id=run_id,
            length_m=ideal.length_m,
            positions=list(zip(lat.tolist(), lon.tolist(), strict=True)),
            lap_percent=(100.0 * ideal.s / ideal.length_m).tolist(),
        )


def ideal_lap_positions(
    positions: Sequence[Row[datetime, float, float]], laps: Sequence[Lap]
) -> tuple[IdealLap, FloatArray, FloatArray] | None:
    """The ideal lap through `positions` (in time order), and its points as
    latitude and longitude. None if the run has fewer than 3 laps."""
    if not positions:
        return None
    frame = pd.DataFrame(positions, columns=["time", "lattitude", "longitude"])
    lap_frame = pd.DataFrame(
        {
            "lap_id": [lap.lap_id for lap in laps],
            "start_time": [lap.start_time for lap in laps],
        }
    )
    lap_ids = assign_lap_ids(frame["time"], lap_frame)
    # Local meters from the run's first position, as the lap progress step uses.
    x, y = to_local_xy(frame["lattitude"], frame["longitude"])
    ideal = build_ideal_lap(x, y, lap_ids)
    if ideal is None:
        return None
    lat, lon = from_local_xy(
        ideal.x, ideal.y, float(frame["lattitude"].iloc[0]), float(frame["longitude"].iloc[0])
    )
    return ideal, lat, lon
