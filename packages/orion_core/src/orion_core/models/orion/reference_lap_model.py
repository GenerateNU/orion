from sqlalchemy import ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class ReferenceLap(Base):
    """Which lap a run's ideal lap is built from (see docs/lap_progress.md).

    Each column has one writer, so the backend and the pipeline never overwrite
    each other:
    - `requested_lap_id`: the user's pick, written by the backend. NULL means
      automatic (the lap progress step picks the most typical lap).
    - `used_lap_id`: the lap the lap progress step actually used, written by it.
      It differs from `requested_lap_id` when the picked lap no longer exists
      (laps renumbered by a later lap step), and the step fell back to automatic.

    No foreign key to `laps`: the lap step deletes and re-inserts a run's laps on
    every re-run, which would take the user's pick with them.
    """

    __tablename__ = "reference_lap"

    run_id: Mapped[str] = mapped_column(
        String, ForeignKey("runs.run_id", ondelete="CASCADE"), primary_key=True
    )
    # NULL until the user manually override the lap to use
    requested_lap_id: Mapped[int | None] = mapped_column(Integer)
    # NULL until the lap progress step has run since the row was created, or when
    # the run has no lap to build an ideal lap from.
    used_lap_id: Mapped[int | None] = mapped_column(Integer)
