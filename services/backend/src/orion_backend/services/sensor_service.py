from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import InvalidParameterError
from orion_backend.repositories.cleaned_data_repository import CleanedDataRepository
from orion_backend.repositories.sensor_repository import SensorRepository
from orion_backend.schemas.sensor_schema import (
    SensorDataResponse,
    SensorResponse,
    SensorSeries,
)
from orion_core.db.sensor_catalog import lagged_sensor_by_raw_tag
from orion_core.settings import get_settings


def naive_utc(t: datetime) -> datetime:
    """`cleaned_data.time` is naive UTC; a naive input is taken to already be UTC."""
    return t.astimezone(UTC).replace(tzinfo=None) if t.tzinfo else t


class SensorService:
    def __init__(self, penelope_db: AsyncSession, orion_db: AsyncSession):
        self.repository = SensorRepository(penelope_db)
        self.cleaned = CleanedDataRepository(orion_db)
        # Only for runs the clean step hasn't processed: one constant lag for the run.
        # Cleaned runs use the clean step's tracked, time-varying lag instead.
        self.default_lag = timedelta(seconds=get_settings().gps_time_offset_s)
        self.lagged = lagged_sensor_by_raw_tag()

    async def list_sensors(self) -> list[SensorResponse]:
        rows = await self.repository.list_data_types()
        return [SensorResponse.model_validate(row) for row in rows]

    async def get_sensor_data(
        self,
        run_id: str,
        sensors: list[str],
        start: datetime,
        end: datetime,
        gps_offset_on: bool = True,
    ) -> SensorDataResponse:
        """Every reading of `sensors` in `[start, end]`, one series per sensor.

        With `gps_offset_on`, lagged sensors (see `sensor_catalog`) get corrected
        times, and the window applies to the corrected times:
        - If the run has been cleaned, they come from `cleaned_data`, so they match
          the clean step's sliding-window GPS lag exactly.
        - Otherwise, `gps_time_offset_s` is subtracted from their Penelope times.
        Every other sensor comes from Penelope as stored. A sensor with no rows in
        the range (or an unknown run) comes back empty.
        """
        sensors = list(dict.fromkeys(sensors))
        if not sensors:
            raise InvalidParameterError("`sensors` must name at least one sensor")
        if start > end:
            raise InvalidParameterError("`start` must be at or before `end`")

        series = {name: SensorSeries(time=[], values=[]) for name in sensors}
        lagged = (
            [name for name in sensors if name in self.lagged] if gps_offset_on else []
        )

        if lagged and await self.cleaned.run_is_cleaned(run_id):
            raw_tag_of = {self.lagged[name]: name for name in lagged}
            rows = await self.cleaned.list_readings(
                run_id, list(raw_tag_of), naive_utc(start), naive_utc(end)
            )
            for row in rows:
                s = series[raw_tag_of[row.sensor]]
                s.time.append(row.time.replace(tzinfo=UTC))
                s.values.append(row.values)
            from_penelope = [
                name for name in sensors if name not in raw_tag_of.values()
            ]
            shifted, lag = frozenset[str](), timedelta(0)
        else:
            from_penelope, shifted, lag = sensors, frozenset(lagged), self.default_lag

        if from_penelope:
            rows = await self.repository.list_readings(
                run_id, from_penelope, start, end, shifted, -lag
            )
            for row in rows:
                reading = row._mapping
                time = reading["time"]
                if reading["raw_tag"] in shifted:
                    time -= lag
                series[reading["raw_tag"]].time.append(time)
                series[reading["raw_tag"]].values.append(reading["values"])

        return SensorDataResponse(run_id=run_id, start=start, end=end, series=series)
