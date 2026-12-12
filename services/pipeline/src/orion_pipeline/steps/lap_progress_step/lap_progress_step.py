import logging
from collections.abc import Iterator

import numpy as np
import pandas as pd

from orion_core.queries.orion_queries import (
    select_estimated_positions,
    select_laps,
    select_requested_lap_id,
)
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.geo import to_lat_lon, to_local_xy
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.base_step import PipelineStep
from orion_pipeline.steps.lap_progress_step.lap_progress_utils import (
    assign_lap_ids,
    build_ideal_lap,
    distance_along,
    lap_percents,
)
from orion_pipeline.steps.step_registry import register_step

logger = logging.getLogger(__name__)


@register_step
class LapProgressStep(PipelineStep):
    """Orion[estimated_car_state, laps, reference_lap] -> Orion[lap_progress,
    ideal_lap, reference_lap.used_lap_id]: % around the ideal lap, the ideal lap
    itself for the dashboard to draw (runs with 3+ laps only), and the lap it was
    built from: the user's pick in `reference_lap` if the run has that lap, else
    one picked automatically."""

    name = "lap_progress_step"
    depends_on = ("lap_step",)
    reads_from = "oriondb"
    output_table = "lap_progress"

    reader: OrionDBClient
    # The lap the user picked to build the ideal lap from, read by `extract`;
    # None for automatic.
    requested_lap_id: int | None
    # The ideal lap `transform` built, and the lap it was built from, written to
    # `ideal_lap` and `reference_lap` alongside the page.
    ideal_lap_rows: pd.DataFrame
    used_lap_id: int | None

    def prepare(self, ctx: RunContext) -> None:
        super().prepare(ctx)
        self.writer.delete_for_run("ideal_lap", ctx.run_id)
        # With the old ideal lap gone, no lap is in use. The user's pick stays.
        self.writer.set_used_lap_id(ctx.run_id, None)
        self.requested_lap_id = None
        self.ideal_lap_rows = pd.DataFrame()
        self.used_lap_id = None

    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        """The run's positions as one page, each tagged with its `lap_id`."""
        laps = self.reader.read_frame(select_laps(ctx.run_id))
        if laps.empty:
            return
        self.requested_lap_id = self._read_requested_lap_id(ctx.run_id)
        for positions in self._read_whole_run(select_estimated_positions(ctx.run_id)):
            yield positions.assign(lap_id=assign_lap_ids(positions["time"], laps))

    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame:
        """Build the ideal lap, then measure every position along it.

        The ideal lap is kept in `self.ideal_lap_rows` for `write`, but only when
        it's a closed loop (3+ laps): the dashboard draws it as one, so an open
        path would get a false line from its end back to its start.

        Args:
            df: The run's positions in time order, each with its `lap_id`.
            ctx: The job being run.

        Returns:
            One `lap_progress` row per position. All 0% if the car never drove
            more than a few meters, since then there's no lap to measure along.
        """
        origin = (float(df["latitude"].iloc[0]), float(df["longitude"].iloc[0]))
        x, y = to_local_xy(df["latitude"], df["longitude"], origin)
        lap_ids = df["lap_id"].to_numpy(dtype=np.int64)
        time_s = (df["time"] - df["time"].iloc[0]).dt.total_seconds().to_numpy()

        picked = build_ideal_lap(x, y, lap_ids, time_s, self.requested_lap_id)
        if picked is None:
            percent = np.zeros(len(df))
        else:
            ideal, self.used_lap_id = picked
            if ideal.closed:
                lat, lon = to_lat_lon(ideal.x, ideal.y, origin)
                self.ideal_lap_rows = pd.DataFrame(
                    {
                        "run_id": ctx.run_id,
                        "point": np.arange(len(ideal.s)),
                        "latitude": lat,
                        "longitude": lon,
                        "lap_percent": 100.0 * ideal.s / ideal.length_m,
                    }
                )
            s = distance_along(ideal, x, y)
            percent = lap_percents(s, time_s, lap_ids, ideal.length_m)

        return pd.DataFrame(
            {
                "run_id": ctx.run_id,
                "time": df["time"].to_numpy(),
                "lap_id": lap_ids,
                "lap_percent": percent,
            }
        )

    def write(self, df: pd.DataFrame, ctx: RunContext) -> None:
        super().write(df, ctx)
        self.writer.append("ideal_lap", self.ideal_lap_rows)
        self.writer.set_used_lap_id(ctx.run_id, self.used_lap_id)
        if self.requested_lap_id not in (None, self.used_lap_id):
            logger.warning(
                "run %s: picked lap %s can't be used, so lap %s was picked instead",
                ctx.run_id,
                self.requested_lap_id,
                self.used_lap_id,
            )

    def _read_requested_lap_id(self, run_id: str) -> int | None:
        """The lap the user picked, or None for automatic (also with no row)."""
        rows = self.reader.read_frame(select_requested_lap_id(run_id))
        if rows.empty or pd.isna(rows["requested_lap_id"].iloc[0]):
            return None
        return int(rows["requested_lap_id"].iloc[0])
