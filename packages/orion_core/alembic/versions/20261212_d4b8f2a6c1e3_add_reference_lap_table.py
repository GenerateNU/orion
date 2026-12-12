"""add reference_lap table

Revision ID: d4b8f2a6c1e3
Revises: c7a4e1d9b2f6
Create Date: 2026-12-12 00:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d4b8f2a6c1e3"
down_revision: str | None = "c7a4e1d9b2f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "reference_lap",
        sa.Column("run_id", sa.String(), nullable=False),
        sa.Column("requested_lap_id", sa.Integer(), nullable=True),
        sa.Column("used_lap_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["run_id"],
            ["runs.run_id"],
            name=op.f("fk_reference_lap_run_id_runs"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("run_id", name=op.f("pk_reference_lap")),
    )


def downgrade() -> None:
    op.drop_table("reference_lap")
