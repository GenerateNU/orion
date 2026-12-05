from collections.abc import Iterator

import numpy as np
import pandas as pd

from orion_core.laps.ideal_lap import (
    from_local_xy,
    ideal_lap_for_run,
    label_positions_by_lap,
)
from orion_core.queries.orion_queries import select_estimated_positions, select_laps
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.base_step import PipelineStep
from orion_pipeline.steps.lap_progress_step.lap_progress_utils import (
    distance_along,
    lap_percents,
)
from orion_pipeline.steps.step_registry import register_step


@register_step
class LapProgressStep(PipelineStep):
    """Gives every estimated position a percentage around the run's ideal lap,
    and stores that ideal lap for the dashboard to draw.

    DB TABLES: FROM Orion[estimated_car_state, laps] -> TO Orion[lap_progress, ideal_lap]

    Schema: FROM [time, lattitude, longitude], [lap_id, start_time, end_time]
    -> TO [run_id, time, lap_id, lap_percent],
    [run_id, point, lattitude, longitude, lap_percent]

    Like the lap step, it reads the whole run at once: the ideal lap needs every
    lap. See docs/lap_progress.md.
    """

    name = "lap_progress_step"
    depends_on = ("lap_step",)
    reads_from = "oriondb"
    output_table = "lap_progress"
    # Required by PipelineStep, but unused: `extract` reads the run in one frame.
    pagination_key = ("time",)

    reader: OrionDBClient
    ideal_lap_rows: pd.DataFrame = pd.DataFrame()

    def prepare(self, ctx: RunContext) -> None:
        super().prepare(ctx)
        self.writer.delete_for_run("ideal_lap", ctx.run_id)
        self.ideal_lap_rows = pd.DataFrame()

    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        """The run's positions as one frame, each with the `lap_id` it falls in.

        Yields nothing if the run has no laps (so no positions either).
        """
        laps = self.reader.read_frame(select_laps(ctx.run_id))
        if laps.empty:
            return
        positions = self.reader.read_frame(select_estimated_positions(ctx.run_id))
        yield label_positions_by_lap(positions, laps)

    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame:
        """Build the ideal lap, then measure every position along it.

        Args:
            df: The run's positions in time order, each with its `lap_id`.
            ctx: The job being run.

        Returns:
            One `lap_progress` row per position. Empty if the run has fewer than
            3 laps, since then there's no complete lap to measure along. The ideal
            lap itself is kept in `self.ideal_lap_rows` for `write`.
        """
        run = ideal_lap_for_run(df)
        if run is None:
            return pd.DataFrame()
        ideal = run.ideal
        lat, lon = from_local_xy(ideal.x, ideal.y, run.origin_lat, run.origin_lon)
        self.ideal_lap_rows = pd.DataFrame(
            {
                "run_id": ctx.run_id,
                "point": np.arange(len(ideal.s)),
                "lattitude": lat,
                "longitude": lon,
                "lap_percent": 100.0 * ideal.s / ideal.length_m,
            }
        )
        s = distance_along(run.ideal, run.x, run.y)
        percent = lap_percents(s, df["time"], run.lap_ids, run.ideal.length_m)

        return pd.DataFrame(
            {
                "run_id": ctx.run_id,
                "time": df["time"].to_numpy(),
                "lap_id": run.lap_ids,
                "lap_percent": percent,
            }
        )

    def write(self, df: pd.DataFrame, ctx: RunContext) -> None:
        super().write(df, ctx)
        self.writer.append("ideal_lap", self.ideal_lap_rows)
