from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import InvalidParameterError, NotFoundError
from orion_backend.repositories.reference_lap_repository import ReferenceLapRepository
from orion_backend.repositories.run_repository import RunRepository
from orion_backend.schemas.run_schema import ReferenceLapRequest, ReferenceLapResponse


class ReferenceLapService:
    """Picks which lap a run's ideal lap is built from (docs/lap_progress.md)."""

    def __init__(self, db: AsyncSession):
        self.runs = RunRepository(db)
        self.reference_laps = ReferenceLapRepository(db)

    async def set_requested_lap(
        self, run_id: str, body: ReferenceLapRequest
    ) -> ReferenceLapResponse:
        """Save the user's pick. 404 for an unknown run, 422 for a lap the run
        doesn't have.

        Only saves it: the caller then queues the lap progress step, in a separate
        request so this one has committed the pick before the job can read it.
        """
        if await self.runs.get_run(run_id) is None:
            raise NotFoundError("Run", run_id)
        lap_id = body.requested_lap_id
        if lap_id is not None:
            lap_ids = {lap.lap_id for lap in await self.runs.list_laps(run_id)}
            if lap_id not in lap_ids:
                raise InvalidParameterError(f"Run '{run_id}' has no lap {lap_id}")
        row = await self.reference_laps.set_requested_lap_id(run_id, lap_id)
        return ReferenceLapResponse.model_validate(row)
