from collections.abc import Iterator

import numpy as np
import pandas as pd

from orion_core.queries.orion_queries import select_cleaned_readings
from orion_pipeline.clients.base_client import BaseClient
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
    """Filter the cleaned GPS, speed and gyro readings with the UKF, smooth them,
    and write the smoothed positions.
    DB TABLES: FROM Orion[cleaned_data] -> TO Orion[estimated_car_state]
    """

    name = "state_step"
    depends_on = ("clean_step",)
    reads_from = "oriondb"
    output_table = "estimated_car_state"

    def __init__(
        self, reader: BaseClient, writer: OrionDBClient, config: UKFConfig | None = None
    ) -> None:
        super().__init__(reader, writer)
        self.config = config or UKFConfig()

    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        """The run's readings as one page, since smoothing needs the whole run."""
        query = select_cleaned_readings(ctx.run_id, SENSORS)
        readings = self.reader.read_frame(
            query.order_by(None).order_by("time", "sensor")
        )
        if not readings.empty:
            yield readings

    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame:
        """Readings -> smoothed estimated_car_state rows."""
        ukf = UKFRunner(self.config)
        ticks = ukf.push(df) + ukf.flush()
        if not ticks:
            return pd.DataFrame(columns=["run_id", "time", "lattitude", "longitude"])
        assert ukf.origin is not None  # set by the first GPS fix

        states = np.array(smooth(ticks))
        lat, lon = to_lat_lon(states[:, PX], states[:, PY], ukf.origin)
        return pd.DataFrame(
            {
                "run_id": ctx.run_id,
                "time": [t.time for t in ticks],
                "lattitude": lat,
                "longitude": lon,
            }
        )
