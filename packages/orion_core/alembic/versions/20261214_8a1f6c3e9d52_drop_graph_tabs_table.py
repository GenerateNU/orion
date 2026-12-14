"""drop graph_tabs table

Graph tabs now live in named profiles (`graph_tab_profiles`). The old team-wide
list is discarded, not copied into a profile.

Revision ID: 8a1f6c3e9d52
Revises: 5d7e2b9c1a43
Create Date: 2026-12-14 00:00:01.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "8a1f6c3e9d52"
down_revision: str | None = "5d7e2b9c1a43"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_table("graph_tabs")


def downgrade() -> None:
    # Recreated empty: the dropped tabs aren't restored.
    op.create_table(
        "graph_tabs",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("tabs", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_graph_tabs")),
    )
