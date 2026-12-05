from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import NotFoundError
from orion_backend.repositories.ideal_lap_repository import IdealLapRepository
from orion_backend.schemas.ideal_lap_schema import IdealLapResponse


class IdealLapService:
    def __init__(self, orion_db: AsyncSession):
        self.ideal_lap = IdealLapRepository(orion_db)

    async def get_ideal_lap(self, run_id: str) -> IdealLapResponse:
        """The run's ideal lap, as the lap progress step stored it. 404 if it has
        none: an unknown run, one the step hasn't processed, or one with fewer than
        3 laps."""
        points = await self.ideal_lap.list_points(run_id)
        if not points:
            raise NotFoundError("Ideal lap", run_id)
        return IdealLapResponse(
            run_id=run_id,
            positions=[(lat, lon) for lat, lon, _ in points],
            lap_percent=[percent for _, _, percent in points],
        )
