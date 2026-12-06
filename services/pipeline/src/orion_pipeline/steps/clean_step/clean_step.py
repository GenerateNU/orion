import logging
from collections.abc import Iterator
from datetime import datetime

import pandas as pd

from orion_core.db.sensor_catalog import lagged_raw_tags
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.clients.penelope_client import PenelopeClient
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.base_step import PipelineStep
from orion_pipeline.steps.clean_step.clean_utils import (
    correct_gps_time,
    first_values,
    map_sensor_names,
    to_epoch_s,
)
from orion_pipeline.steps.clean_step.gps_lag import (
    LagResult,
    Segment,
    track_gps_lag,
)
from orion_pipeline.steps.clean_step.gps_lag_config import MS_TO_MPH, LagTrackerConfig
from orion_pipeline.steps.step_registry import register_step

logger = logging.getLogger(__name__)

# Reference speed: on the same timeline as the rest of the car data.
VCU_SPEED_TAG = "VCU/CarState/speed"  # mph
# Logged in m/s, whatever the sensor catalog says.
GPS_SPEED_TAG = "TPU/GPS/GroundSpeed"


def estimate_run_gps_lag(readings: pd.DataFrame, cfg: LagTrackerConfig) -> LagResult:
    """Track the GPS delay over a whole run's VCU speed and GroundSpeed readings.
    No I/O, so tests and scripts run exactly this."""
    vcu = readings[readings["raw_tag"] == VCU_SPEED_TAG]
    gps = readings[readings["raw_tag"] == GPS_SPEED_TAG]
    return track_gps_lag(
        to_epoch_s(vcu["time"]),
        first_values(vcu["values"]),
        to_epoch_s(gps["time"]),
        first_values(gps["values"]) * MS_TO_MPH,
        cfg,
    )


def log_gps_lag(run_id: str, result: LagResult) -> None:
    """Log the segment table. Diagnostics only."""
    logger.info(
        "run %s: GPS lag over %d segment(s), scale %.3f",
        run_id,
        len(result.segments),
        result.scale,
    )
    for i, seg in enumerate(result.segments):
        logger.info(
            "  segment %d: %.1f s long, lag %.2f s, %s, %d samples",
            i,
            seg.end_t - seg.start_t,
            seg.lag_s,
            seg.quality,
            seg.n_samples,
        )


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
        self.gps_segments: list[Segment] = []
        # (time, sensor) of GPS rows already written that a later page's GPS rows
        # could still be shifted onto. See `drop_duplicates`.
        self.recent_gps_keys: set[tuple[pd.Timestamp, str]] = set()
        # Earliest and latest cleaned reading time across every page written.
        self.start_time: datetime | None = None
        self.end_time: datetime | None = None

    def prepare(self, ctx: RunContext) -> None:
        # Everything that can fail runs before super().prepare() deletes the run's
        # old output, so a failed re-run leaves the previous cleaned_data in place.
        # sensor_sources lives in OrionDB, so it's read through the writer.
        # TODO: move to the step's own OrionDB access once steps own their DB clients.
        self.sensor_map = self.writer.read_sensor_map()
        if not self.sensor_map:
            raise ValueError("sensor_sources is empty; nothing to clean")
        self.gps_segments = self.estimate_gps_lag(ctx)
        super().prepare(ctx)
        # Bounds are set only once every page is written, so they mean the run's
        # cleaned data is complete and can be opened. Clear them with the old data,
        # so a re-run that fails partway doesn't leave them behind.
        self.writer.set_run_bounds(ctx.run_id, None, None)
        self.recent_gps_keys = set()
        self.start_time = None
        self.end_time = None

    def estimate_gps_lag(self, ctx: RunContext) -> list[Segment]:
        """Track the GPS delay over the WHOLE run, before any page is cleaned.

        Never estimated per page: a page can be all parked or all GPS outage, and
        the delay would change with the page size. `transform` only looks up the
        result.
        """
        readings = self.reader.read_run_readings(
            ctx.run_id, [VCU_SPEED_TAG, GPS_SPEED_TAG]
        )
        cfg = LagTrackerConfig(default_lag_s=ctx.gps_time_offset_s)
        result = estimate_run_gps_lag(readings, cfg)
        log_gps_lag(ctx.run_id, result)
        return result.segments

    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        # Only pulls tags we can map, unmapped tags never leave Penelope.
        return self.reader.iter_readings(
            ctx.run_id, self.pagination_key, data_type_names=self.sensor_map.keys()
        )

    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame:
        cleaned = map_sensor_names(df, self.sensor_map, ctx.run_id)
        shifted = df["raw_tag"].isin(lagged_raw_tags())
        # GPS rows are stamped late: move them back by the run's tracked lag.
        corrected = correct_gps_time(cleaned, shifted, self.gps_segments)
        return self.drop_duplicates(corrected, shifted, df["time"].max(), ctx)

    def drop_duplicates(
        self,
        corrected: pd.DataFrame,
        shifted: pd.Series,
        page_raw_end: pd.Timestamp,
        ctx: RunContext,
    ) -> pd.DataFrame:
        """Drop rows whose (time, sensor) is already in this page or an earlier one.

        Each segment gets one constant lag, so where a later segment's lag is bigger
        its rows move back over the previous segment's, and two rows of one sensor
        can land on the same corrected time. cleaned_data's primary key rejects that,
        and each page is its own COPY, so a duplicate across pages would fail the
        step halfway through the run. The first row written at a time is kept.

        Only GPS rows move, so only their keys are remembered across pages, and only
        while a later page could still reach them: later rows are stamped at or
        after this page's last raw time, so their corrected time is at least that
        minus the run's largest lag.
        """
        keys = pd.Series(
            list(zip(corrected["time"], corrected["sensor"], strict=True)),
            index=corrected.index,
        )
        dup = keys.duplicated() | keys.isin(self.recent_gps_keys)
        if dup.any():
            logger.warning(
                "run %s: dropped %d row(s) with duplicate (time, sensor) after GPS correction",
                ctx.run_id,
                int(dup.sum()),
            )

        self.recent_gps_keys.update(keys[shifted & ~dup])
        if self.gps_segments and pd.notna(page_raw_end):
            reach = page_raw_end - pd.Timedelta(
                seconds=max(seg.lag_s for seg in self.gps_segments)
            )
            self.recent_gps_keys = {k for k in self.recent_gps_keys if k[0] >= reach}
        return corrected[~dup]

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
