from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Index, Integer, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class GraphTabProfile(Base):
    """A named dashboard graph setup: the frontend's `GraphTab[]` list in tab-bar
    order. Anyone can pick, edit, rename or delete any profile."""

    __tablename__ = "graph_tab_profiles"
    __table_args__ = (
        # Names are unique ignoring case, so "Henry" and "henry" clash.
        Index("uq_graph_tab_profiles_name_lower", text("lower(name)"), unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String)
    tabs: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
