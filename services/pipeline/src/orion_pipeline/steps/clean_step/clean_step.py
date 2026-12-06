from collections.abc import Iterator
from datetime import datetime

import pandas as pd

from orion_core.db.sensor_catalog import lagged_sensors
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.clients.penelope_client import PenelopeClient
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.base_step import PipelineStep
from orion_pipeline.steps.clean_step.clean_utils import (
    map_sensor_names,
    shift_sensor_time,
)
from orion_pipeline.steps.step_registry import register_step


class NoSensorDataError(Exception):
    """None of the run's readings are from a mapped sensor, so there's nothing to
    show or process. The message is stored as the job's error, shown on the run."""


@register_step
class CleanStep(PipelineStep):
    """Penelope[data] -> Orion[cleaned_data]: map raw tags to sensor names, fix GPS lag."""

    name = "clean_step"
    reads_from = "penelope"
    output_table = "cleaned_data"
    pagination_key = ("time", "raw_tag")

    reader: PenelopeClient

    def __init__(self, reader: PenelopeClient, writer: OrionDBClient):
        super().__init__(reader, writer)
        self.sensor_map: dict[str, str] = {}
        # Earliest and latest cleaned reading time across every page written.
        self.start_time: datetime | None = None
        self.end_time: datetime | None = None

    def prepare(self, ctx: RunContext) -> None:
        super().prepare(ctx)
        # Bounds are set only once every page is written, so they mean the run's
        # cleaned data is complete and can be opened. Clear them with the old data,
        # so a re-run that fails partway doesn't leave them behind.
        self.writer.set_run_bounds(ctx.run_id, None, None)
        self.start_time = None
        self.end_time = None
        # sensor_sources lives in OrionDB, so it's read through the writer.
        # TODO: move to the step's own OrionDB access once steps own their DB clients.
        self.sensor_map = self.writer.read_sensor_map()
        if not self.sensor_map:
            raise ValueError("sensor_sources is empty; nothing to clean")

    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        # Only pulls tags we can map, unmapped tags never leave Penelope.
        return self.reader.iter_readings(
            ctx.run_id, self.pagination_key, data_type_names=self.sensor_map.keys()
        )

    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame:
        cleaned = map_sensor_names(df, self.sensor_map, ctx.run_id)
        return shift_sensor_time(cleaned, lagged_sensors(), ctx.gps_time_offset_s)

    def write(self, df: pd.DataFrame, ctx: RunContext) -> None:
        self._widen_bounds(df)
        super().write(df, ctx)

    def run(self, ctx: RunContext) -> None:
        """Clean every page, then save the run's bounds. Raises NoSensorDataError
        if no reading was cleaned (its bounds stay NULL, so it can't be opened)."""
        super().run(ctx)
        if self.start_time is None:
            raise NoSensorDataError(
                "No sensor data: none of this run's readings are from car sensors"
            )
        self.writer.set_run_bounds(ctx.run_id, self.start_time, self.end_time)

    def _widen_bounds(self, df: pd.DataFrame) -> None:
        """Stretch the run's time bounds to cover this cleaned page."""
        # The GPS shift can move rows past a page edge, so check every page.
        if df.empty:
            return
        page_start, page_end = df["time"].min(), df["time"].max()
        if self.start_time is None or page_start < self.start_time:
            self.start_time = page_start
        if self.end_time is None or page_end > self.end_time:
            self.end_time = page_end
