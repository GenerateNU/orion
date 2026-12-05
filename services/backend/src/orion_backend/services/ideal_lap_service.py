import asyncio
from collections.abc import Sequence
from datetime import datetime

import pandas as pd
from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import NotFoundError
from orion_backend.repositories.run_repository import RunRepository
from orion_backend.repositories.state_repository import StateRepository
from orion_backend.schemas.ideal_lap_schema import IdealLapResponse
from orion_core.laps.ideal_lap import from_local_xy, ideal_lap_for_run, label_positions_by_lap
from orion_core.models.orion import Lap


def ideal_lap_response(
    run_id: str,
    positions: Sequence[Row[datetime, float, float]],
    laps: Sequence[Lap],
) -> IdealLapResponse | None:
    """The run's ideal lap, built exactly as the pipeline's lap progress step builds
    it: the same rows (`select_estimated_positions`, `select_laps`), as the same
    frames, through the same `label_positions_by_lap` and `ideal_lap_for_run`. None with fewer than 3 laps."""
    positions_frame = pd.DataFrame(
        [tuple(row) for row in positions], columns=["time", "lattitude", "longitude"]
    )
    laps_frame = pd.DataFrame(
        [(lap.lap_id, lap.start_time, lap.end_time) for lap in laps],
        columns=["lap_id", "start_time", "end_time"],
    )
    if positions_frame.empty or laps_frame.empty:
        return None
    run = ideal_lap_for_run(label_positions_by_lap(positions_frame, laps_frame))
    if run is None:
        return None
    ideal = run.ideal
    lat, lon = from_local_xy(ideal.x, ideal.y, run.origin_lat, run.origin_lon)
    return IdealLapResponse(
        run_id=run_id,
        length_m=ideal.length_m,
        positions=list(zip(lat.tolist(), lon.tolist(), strict=True)),
        lap_percent=(100.0 * ideal.s / ideal.length_m).tolist(),
    )


class IdealLapService:
    def __init__(self, orion_db: AsyncSession):
        self.runs = RunRepository(orion_db)
        self.positions = StateRepository(orion_db)

    async def get_ideal_lap(self, run_id: str) -> IdealLapResponse:
        """The run's ideal lap. 404 if it has none: an unknown run, one the lap
        step hasn't processed, or one with fewer than 3 laps."""
        laps = await self.runs.list_laps(run_id)
        if not laps:
            raise NotFoundError("Ideal lap", run_id)
        positions = await self.positions.list_run_positions(run_id)
        # Builds from every position of the run (100 Hz): off the event loop.
        response = await asyncio.to_thread(ideal_lap_response, run_id, positions, laps)
        if response is None:
            raise NotFoundError("Ideal lap", run_id)
        return response
