import pytest

from orion_core.models import PipelineRun
from orion_pipeline.worker.pipeline_worker import PipelineWorker


class StopWorker(Exception):
    """Raised by FakeQueue to end run_forever's loop."""


class FakeQueue:
    """Hands out one job, then stops the worker."""

    def __init__(self, job: PipelineRun):
        self.jobs = [job]
        self.finished: list[int] = []
        self.calls: list[str] = []

    def fail_orphaned(self) -> int:
        self.calls.append("fail_orphaned")
        return 0

    def claim_next(self) -> PipelineRun:
        self.calls.append("claim_next")
        if not self.jobs:
            raise StopWorker
        return self.jobs.pop()

    def finish(self, job_id: int, error: str | None = None) -> None:
        self.finished.append(job_id)


class FakeRunner:
    """Records what the worker asked the runner to run."""

    def __init__(self):
        self.calls: list[tuple[str, str | None]] = []

    def run(self, run_id: str, start_step: str | None = None) -> None:
        self.calls.append((run_id, start_step))


def run_one_job(step: str | None) -> list[tuple[str, str | None]]:
    """Have the worker process one job, then return the runner calls it made."""
    queue = FakeQueue(PipelineRun(id=1, run_id="run-1", step=step))
    runner = FakeRunner()
    with pytest.raises(StopWorker):
        PipelineWorker(queue, runner).run_forever()  # type: ignore[arg-type]
    assert queue.finished == [1]
    return runner.calls


def test_job_with_a_step_runs_from_that_step():
    assert run_one_job("state_step") == [("run-1", "state_step")]


def test_job_without_a_step_runs_the_whole_pipeline():
    assert run_one_job(None) == [("run-1", None)]


def test_worker_fails_orphaned_jobs_before_claiming():
    queue = FakeQueue(PipelineRun(id=1, run_id="run-1", step=None))
    with pytest.raises(StopWorker):
        PipelineWorker(queue, FakeRunner()).run_forever()  # type: ignore[arg-type]
    assert queue.calls[:2] == ["fail_orphaned", "claim_next"]
    assert queue.calls.count("fail_orphaned") == 1
