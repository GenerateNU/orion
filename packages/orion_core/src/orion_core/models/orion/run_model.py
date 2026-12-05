from datetime import datetime

from sqlalchemy import DateTime, Index, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class Run(Base):
    """One Penelope run (`runId`): the pipeline's unit of work.

    Every per-run table references this row. Deleting a run deletes the pipeline's
    output for it (those FKs cascade), but not while pipeline jobs reference it.
    """

    __tablename__ = "runs"
    __table_args__ = (
        # Names are unique ignoring case, so "Endurance 1" and "endurance 1" clash.
        # NULLs don't collide, so any number of runs can be unnamed.
        Index("uq_runs_name_lower", text("lower(name)"), unique=True),
    )

    run_id: Mapped[str] = mapped_column(String, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    # Bounds of the run's readings, written by the clean step. NULL until it has run.
    start_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    end_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # User-chosen display name. NULL means unnamed (the UI falls back to the id).
    name: Mapped[str | None] = mapped_column(String)
