from collections.abc import Sequence
from typing import Any, cast

from sqlalchemy import CursorResult, Engine, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from orion_core.models import PipelineRun, PipelineStatus, Run
from orion_core.queries.orion_queries import (
    select_active_pipeline_run,
    select_next_queued_job,
    select_pipeline_runs,
)

ORPHANED_JOB_ERROR = "The worker stopped before this job finished. Queue the run again."


class JobAlreadyActiveError(Exception):
    """The run already has a queued or running job."""

    def __init__(self, job: PipelineRun):
        self.job = job
        super().__init__(
            f"Run '{job.run_id}' already has a {job.status} pipeline job ({job.id})"
        )


class JobQueue:
    """The `pipeline_runs` table used as a job queue (no Redis/Celery needed)."""

    def __init__(self, engine: Engine):
        self.engine = engine

    def enqueue(self, run_id: str, step: str | None = None) -> PipelineRun:
        """Queue a job for `run_id` from `step` (or all steps); raises if one is active."""
        with Session(self.engine, expire_on_commit=False) as session, session.begin():
            active = session.scalar(select_active_pipeline_run(run_id))
            if active is not None:
                raise JobAlreadyActiveError(active)
            session.execute(insert(Run).values(run_id=run_id).on_conflict_do_nothing())
            job = PipelineRun(run_id=run_id, step=step)
            session.add(job)
        return job

    def get(self, job_id: int) -> PipelineRun | None:
        with Session(self.engine) as session:
            return session.get(PipelineRun, job_id)

    def list(
        self, run_id: str | None = None, status: str | None = None, limit: int = 50
    ) -> Sequence[PipelineRun]:
        """Jobs, newest first, optionally for one run and/or one status."""
        with Session(self.engine) as session:
            return session.scalars(select_pipeline_runs(run_id, status, limit)).all()

    def claim_next(self) -> PipelineRun | None:
        """Take the oldest queued job and mark it running."""
        with Session(self.engine, expire_on_commit=False) as session, session.begin():
            job = session.scalar(select_next_queued_job())
            if job is not None:
                job.status = PipelineStatus.RUNNING
        return job

    def fail_orphaned(self) -> int:
        """Fail every job still marked running, and return how many there were.

        Call it when the worker starts, before it claims anything: a job left
        running then belongs to a worker that died mid-job (the process was
        killed, the database ran out of disk, ...). Left alone it would stay
        running forever, and `enqueue` would refuse every new job for its run.
        Only safe while one worker serves the queue.
        """
        with Session(self.engine) as session, session.begin():
            # An UPDATE gives a CursorResult, which counts its rows; execute's
            # signature only promises a Result.
            result = cast(
                CursorResult[Any],
                session.execute(
                    update(PipelineRun)
                    .where(PipelineRun.status == PipelineStatus.RUNNING)
                    .values(status=PipelineStatus.FAILED, error=ORPHANED_JOB_ERROR)
                ),
            )
        return result.rowcount

    def finish(self, job_id: int, error: str | None = None) -> None:
        with Session(self.engine) as session, session.begin():
            job = session.get_one(PipelineRun, job_id)
            job.status = PipelineStatus.FAILED if error else PipelineStatus.SUCCEEDED
            job.error = error
