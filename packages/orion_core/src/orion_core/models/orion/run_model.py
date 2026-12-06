from datetime import datetime

from sqlalchemy import DateTime, String, func
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class Run(Base):
    """One Penelope run (`runId`): the pipeline's unit of work.

    Every per-run table references this row. Deleting a run deletes the pipeline's
    output for it (those FKs cascade), but not while pipeline jobs reference it.
    """

    __tablename__ = "runs"

    run_id: Mapped[str] = mapped_column(String, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    # Penelope `run.time`: when the run was recorded. Copied from Penelope so the run
    # list doesn't need Penelope to show it. NULL until the run has been synced.
    run_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Bounds of the run's readings, written by the clean step. NULL until it has run.
    start_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    end_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
