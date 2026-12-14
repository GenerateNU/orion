"""add graph_tab_profiles table

Named dashboard graph setups, unique by name ignoring case.

Revision ID: 5d7e2b9c1a43
Revises: d4b8f2a6c1e3
Create Date: 2026-12-14 00:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "5d7e2b9c1a43"
down_revision: str | None = "d4b8f2a6c1e3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "graph_tab_profiles",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("tabs", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_graph_tab_profiles")),
    )
    op.create_index(
        "uq_graph_tab_profiles_name_lower",
        "graph_tab_profiles",
        [sa.text("lower(name)")],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_graph_tab_profiles_name_lower", table_name="graph_tab_profiles")
    op.drop_table("graph_tab_profiles")
