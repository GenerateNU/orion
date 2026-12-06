import math
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import InvalidParameterError
from orion_backend.repositories.lap_progress_repository import LapProgressRepository
from orion_backend.repositories.run_repository import RunRepository
from orion_backend.repositories.state_repository import GpsSummary, StateRepository
from orion_backend.schemas.state_schema import MissingReason, StateDataResponse
from orion_core.models.orion import PipelineStatus

# Cleaned GPS sensors. The GPS writes a location only while it has a fix; its
# fix mode (0 = no fix) is written either way.
GPS_LOCATION_SENSOR = "gps_location"
GPS_MODE_SENSOR = "gps_mode"
# The pipeline's state step starts once two GPS fixes at most MAX_START_TIME_S
# apart are MIN_START_DISTANCE_M apart (UKFConfig.min_heading_distance_m and
# max_heading_time in orion_pipeline). So it needs the car to go at least
# MIN_START_SPEED_MPS while the GPS has a fix.
MIN_START_DISTANCE_M = 10.0
MAX_START_TIME_S = 5.0
MIN_START_SPEED_MPS = MIN_START_DISTANCE_M / MAX_START_TIME_S
# Cleaned wheel speed, in mph.
SPEED_SENSOR = "vcu_speed"
MPS_PER_MPH = 0.44704
METERS_PER_DEGREE_LAT = 111_320.0
# A longer silence between GPS coordinates counts as no fix. The same as the
# track map's GAP_MS, which breaks the drawn road at gaps in the positions.
GPS_NO_FIX_GAP = timedelta(seconds=2)


class StateService:
    def __init__(self, orion_db: AsyncSession):
        self.repository = StateRepository(orion_db)
        self.runs = RunRepository(orion_db)
        self.lap_progress = LapProgressRepository(orion_db)

    async def get_state_data(
        self, run_id: str, start: datetime, end: datetime
    ) -> StateDataResponse:
        """Every estimated position in `[start, end]`, ascending by time.

        An unknown run or an empty range comes back with empty lists.
        """
        if start > end:
            raise InvalidParameterError("`start` must be at or before `end`")

        rows = await self.repository.list_positions(run_id, start, end)
        # `lap_progress` has one row per position, at the same time: read the laps
        # that overlap [start, end] and look each position up by its time.
        laps = await self.runs.list_laps(run_id)
        lap_ids = [
            lap.lap_id
            for lap in laps
            if lap.start_time <= end and lap.end_time >= start
        ]
        lap_rows = (
            await self.lap_progress.list_lap_percents(run_id, lap_ids, 0, 100)
            if lap_ids
            else []
        )
        percents = {row.time: row.lap_percent for row in lap_rows}
        return StateDataResponse(
            run_id=run_id,
            start=start,
            end=end,
            time=[row.time for row in rows],
            positions=[(row.latitude, row.longitude) for row in rows],
            lap_percent=[percents.get(row.time) for row in rows],
            missing_reason=None if rows else await self.missing_reason(run_id),
            gps_no_fix_s=await self.gps_no_fix_s(run_id, start, end),
        )

    async def gps_no_fix_s(self, run_id: str, start: datetime, end: datetime) -> float:
        """Seconds of [start, end] with no GPS coordinate for over GPS_NO_FIX_GAP:
        the gaps between coordinates, and before the first and after the last."""
        start, end = _naive_utc(start), _naive_utc(end)
        gap_s, first, last = await self.repository.reading_gaps(
            run_id, GPS_LOCATION_SENSOR, start, end, GPS_NO_FIX_GAP
        )
        if first is None or last is None:
            return (end - start).total_seconds()
        edges = [first - start, end - last]
        return gap_s + sum(
            edge.total_seconds() for edge in edges if edge > GPS_NO_FIX_GAP
        )

    async def missing_reason(self, run_id: str) -> MissingReason:
        """Why a request for the run came back with no positions."""
        if await self.repository.has_positions(run_id):
            return "outside_window"
        job = await self.repository.latest_job(run_id)
        if job is not None and job.status in (
            PipelineStatus.QUEUED,
            PipelineStatus.RUNNING,
        ):
            return "pipeline_running"
        if job is not None and job.status == PipelineStatus.FAILED:
            return "pipeline_failed"
        if not await self.repository.has_readings(run_id):
            return "not_processed"
        gps = await self.repository.gps_summary(
            run_id, GPS_LOCATION_SENSOR, GPS_MODE_SENSOR
        )
        if gps.locations == 0:
            return "gps_no_fix" if gps.fix_modes else "no_gps"
        top_mph = await self.repository.top_reading(run_id, SPEED_SENSOR)
        if top_mph is not None:
            # Too slow to start the estimate, or fast enough that it would have
            # started had the GPS had a fix while the car was moving.
            if top_mph * MPS_PER_MPH < MIN_START_SPEED_MPS:
                return "car_not_moving"
            return "gps_dropouts"
        # Without wheel speed, GPS locations that never spread past the start
        # distance mean a parked car.
        if _box_diagonal_m(gps) < MIN_START_DISTANCE_M:
            return "car_not_moving"
        return "gps_dropouts"


def _naive_utc(time: datetime) -> datetime:
    """`time` as naive UTC, like cleaned_data's timestamps."""
    return time if time.tzinfo is None else time.astimezone(UTC).replace(tzinfo=None)


def _box_diagonal_m(gps: GpsSummary) -> float:
    """The diagonal of the GPS locations' bounding box, in meters: no two
    locations are farther apart than this."""
    assert gps.lat_range is not None and gps.lon_range is not None
    (lat_lo, lat_hi), (lon_lo, lon_hi) = gps.lat_range, gps.lon_range
    meters_per_degree_lon = METERS_PER_DEGREE_LAT * math.cos(
        math.radians((lat_lo + lat_hi) / 2)
    )
    return math.hypot(
        (lat_hi - lat_lo) * METERS_PER_DEGREE_LAT,
        (lon_hi - lon_lo) * meters_per_degree_lon,
    )
