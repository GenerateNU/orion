from datetime import datetime

from sqlalchemy import (
    FLOAT,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    String,
)
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class LapProgress(Base):
    """How far round the lap each estimated position of one run was. Written by
    the lap progress step, one row per `estimated_car_state` row.
    See docs/lap_progress.md.

    Rows are deleted with their run, lap or position, so re-running an earlier
    step never leaves progress pointing at rows that are gone.
    """

    __tablename__ = "lap_progress"
    __table_args__ = (
        ForeignKeyConstraint(
            ["run_id", "lap_id"],
            ["laps.run_id", "laps.lap_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["run_id", "time"],
            ["estimated_car_state.run_id", "estimated_car_state.time"],
            ondelete="CASCADE",
        ),
    )

    run_id: Mapped[str] = mapped_column(
        String, ForeignKey("runs.run_id", ondelete="CASCADE"), primary_key=True
    )
    time: Mapped[datetime] = mapped_column(DateTime, primary_key=True)
    # The `laps` row this position falls in.
    lap_id: Mapped[int] = mapped_column(Integer)
    # 0-100 around the run's ideal lap.
    lap_percent: Mapped[float] = mapped_column(FLOAT)
