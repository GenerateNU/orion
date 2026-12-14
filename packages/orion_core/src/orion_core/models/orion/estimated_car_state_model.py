from datetime import datetime

from sqlalchemy import FLOAT, DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class EstimatedCarState(Base):
    """One estimated car position of one run, every 10 ms while the filter runs.
    Written by the state step."""

    __tablename__ = "estimated_car_state"

    run_id: Mapped[str] = mapped_column(
        String, ForeignKey("runs.run_id", ondelete="CASCADE"), primary_key=True
    )
    time: Mapped[datetime] = mapped_column(DateTime, primary_key=True)
    latitude: Mapped[float] = mapped_column(FLOAT)
    longitude: Mapped[float] = mapped_column(FLOAT)
