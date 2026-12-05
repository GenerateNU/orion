from collections.abc import Iterator

import numpy as np
import pandas as pd

from orion_core.queries.orion_queries import select_cleaned_readings
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.geo import to_lat_lon
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.base_step import PipelineStep
from orion_pipeline.steps.state_estimation.state import PX, PY
from orion_pipeline.steps.state_estimation.state_model_config import (
    SENSORS,
    UKFConfig,
)
from orion_pipeline.steps.state_estimation.ukf_runner import UKFRunner
from orion_pipeline.steps.state_estimation.urts_smoother import smooth
from orion_pipeline.steps.step_registry import register_step


@register_step
class StateStep(PipelineStep):
    """Orion[cleaned_data] -> Orion[estimated_car_state]: UKF + smoother positions."""

    name = "state_step"
    depends_on = ("clean_step",)
    reads_from = "oriondb"
    output_table = "estimated_car_state"

    reader: OrionDBClient

    def __init__(
        self,
        reader: OrionDBClient,
        writer: OrionDBClient,
        config: UKFConfig | None = None,
    ) -> None:
        super().__init__(reader, writer)
        self.config = config or UKFConfig()

    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        # Smoothing needs the whole run, so it's read as one page.
        query = select_cleaned_readings(ctx.run_id, SENSORS)
        return self._read_whole_run(query.order_by(None).order_by("time", "sensor"))

    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame:
        estimate = self._estimate_positions(df)
        if estimate is None:
            return pd.DataFrame(columns=["run_id", "time", "lattitude", "longitude"])
        times, lat, lon = estimate
        return pd.DataFrame(
            {"run_id": ctx.run_id, "time": times, "lattitude": lat, "longitude": lon}
        )

    def _estimate_positions(
        self, df: pd.DataFrame
    ) -> tuple[list[pd.Timestamp], np.ndarray, np.ndarray] | None:
        """Filter and smooth the readings into (times, lat, lon), or None if it never started."""
        ukf = UKFRunner(self.config)
        ticks = ukf.push(df) + ukf.flush()
        if not ticks:
            return None
        assert ukf.origin is not None  # set by the first GPS fix
        states = np.array(smooth(ticks))
        lat, lon = to_lat_lon(states[:, PX], states[:, PY], ukf.origin)
        return [t.time for t in ticks], lat, lon
