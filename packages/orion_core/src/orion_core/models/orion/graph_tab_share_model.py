from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from orion_core.models.orion.base import Base


class GraphTabShare(Base):
    """A frozen copy of a dashboard graph setup, made when someone clicks Share. A
    share link names it in `?setup=`, so the link keeps showing what was shared
    even after the sharer's profile changes. Never edited or expired."""

    __tablename__ = "graph_tab_shares"

    # Random and URL-safe (secrets.token_urlsafe), so links can't be guessed.
    id: Mapped[str] = mapped_column(String, primary_key=True)
    tabs: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
