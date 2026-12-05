from sqlalchemy import FLOAT, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class IdealLapPoint(Base):
    """One point of a run's ideal lap: the line every `lap_progress` percent is
    measured along. Written by the lap progress step, one row per meter round the
    loop, and deleted with its run. See docs/lap_progress.md."""

    __tablename__ = "ideal_lap"

    run_id: Mapped[str] = mapped_column(
        String, ForeignKey("runs.run_id", ondelete="CASCADE"), primary_key=True
    )
    point: Mapped[int] = mapped_column(Integer, primary_key=True)
    lattitude: Mapped[float] = mapped_column(FLOAT)
    longitude: Mapped[float] = mapped_column(FLOAT)
    lap_percent: Mapped[float] = mapped_column(FLOAT)
