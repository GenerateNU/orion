"""add graph_tab_shares table

Frozen copies of graph setups, named by share links.

Revision ID: b3c9e5a7f210
Revises: 8a1f6c3e9d52
Create Date: 2026-12-14 00:00:02.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b3c9e5a7f210"
down_revision: str | None = "8a1f6c3e9d52"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "graph_tab_shares",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("tabs", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_graph_tab_shares")),
    )


def downgrade() -> None:
    op.drop_table("graph_tab_shares")
