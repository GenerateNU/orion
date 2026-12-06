from typing import cast

from sqlalchemy import Table, create_engine, select
from sqlalchemy.orm import Session

from orion_core.models import PipelineRun, PipelineStatus, Run
from orion_pipeline.jobs.job_queue import ORPHANED_JOB_ERROR, JobQueue


def test_fail_orphaned_fails_only_running_jobs():
    engine = create_engine("sqlite://")
    cast(Table, Run.__table__).create(engine)
    cast(Table, PipelineRun.__table__).create(engine)
    with Session(engine) as session, session.begin():
        session.add(Run(run_id="run-1"))
        session.add_all(
            PipelineRun(id=i, run_id="run-1", status=status)
            for i, status in enumerate(PipelineStatus)
        )

    assert JobQueue(engine).fail_orphaned() == 1

    with Session(engine) as session:
        jobs = session.execute(
            select(PipelineRun.status, PipelineRun.error).order_by(PipelineRun.id)
        ).all()
    assert jobs == [
        (PipelineStatus.QUEUED, None),
        (PipelineStatus.FAILED, ORPHANED_JOB_ERROR),  # was running
        (PipelineStatus.SUCCEEDED, None),
        (PipelineStatus.FAILED, None),
    ]
