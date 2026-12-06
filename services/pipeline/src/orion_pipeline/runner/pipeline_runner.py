import logging

from orion_core.db.engines import make_sync_engine
from orion_core.settings import Settings
from orion_pipeline import steps  # noqa: F401  (importing registers every step)
from orion_pipeline.clients.base_client import BaseClient
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.clients.penelope_client import PenelopeClient
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.base_step import PipelineStep
from orion_pipeline.steps.step_registry import ordered_steps

logger = logging.getLogger(__name__)


class PipelineRunner:
    """Runs the registered steps for one run_id, in dependency order."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.oriondb = OrionDBClient(
            make_sync_engine(settings.orion_database_url),
            page_size=settings.pipeline_page_size,
        )
        self.penelope = (
            PenelopeClient(
                make_sync_engine(settings.penelope_database_url, read_only=True),
                page_size=settings.pipeline_page_size,
            )
            if settings.penelope_database_url
            else None
        )

    def run(self, run_id: str, start_step: str | None = None) -> None:
        """Run every step, or `start_step` and every step after it."""
        order = ordered_steps()
        if start_step is not None:
            order = order[[s.name for s in order].index(start_step) :]
        ctx = RunContext(
            run_id=run_id, gps_time_offset_s=self.settings.gps_time_offset_s
        )
        for step_cls in order:
            self._run(step_cls, ctx)

    def _run(self, step_cls: type[PipelineStep], ctx: RunContext) -> None:
        logger.info("run %s: %s", ctx.run_id, step_cls.name)
        step_cls(reader=self._reader_for(step_cls), writer=self.oriondb).run(ctx)

    def _reader_for(self, step_cls: type[PipelineStep]) -> BaseClient:
        # TODO: Switch ownership of DB to be in the step implementation directly.
        if step_cls.reads_from == "oriondb":
            return self.oriondb
        if self.penelope is None:
            raise RuntimeError(
                f"{step_cls.name} reads from Penelope, "
                "but PENELOPE_DATABASE_URL is not set"
            )
        return self.penelope
