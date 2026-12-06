from collections.abc import Iterator

import numpy as np
import pandas as pd

from orion_core.queries.orion_queries import select_estimated_positions, select_laps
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


@register_step
class LapProgressStep(PipelineStep):
    """Orion[estimated_car_state, laps] -> Orion[lap_progress, ideal_lap]: % around
    the ideal lap, and the ideal lap itself for the dashboard to draw (runs with
    3+ laps only)."""

    name = "lap_progress_step"
    depends_on = ("lap_step",)
    reads_from = "oriondb"
    output_table = "lap_progress"

    reader: OrionDBClient
    # The ideal lap `transform` built, written to `ideal_lap` alongside the page.
    ideal_lap_rows: pd.DataFrame

    def prepare(self, ctx: RunContext) -> None:
        super().prepare(ctx)
        self.writer.delete_for_run("ideal_lap", ctx.run_id)
        self.ideal_lap_rows = pd.DataFrame()

    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        """The run's positions as one page, each tagged with its `lap_id`."""
        laps = self.reader.read_frame(select_laps(ctx.run_id))
        if laps.empty:
            return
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

        ideal = build_ideal_lap(x, y, lap_ids, time_s)
        if ideal is None:
            percent = np.zeros(len(df))
        else:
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
