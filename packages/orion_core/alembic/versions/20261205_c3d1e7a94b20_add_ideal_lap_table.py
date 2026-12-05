"""add ideal_lap table

Revision ID: c3d1e7a94b20
Revises: 9c4e7b2a5d18
Create Date: 2026-12-05 00:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c3d1e7a94b20"
down_revision: str | None = "9c4e7b2a5d18"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ideal_lap",
        sa.Column("run_id", sa.String(), nullable=False),
        sa.Column("point", sa.Integer(), nullable=False),
        sa.Column("lattitude", sa.FLOAT(), nullable=False),
        sa.Column("longitude", sa.FLOAT(), nullable=False),
        sa.Column("lap_percent", sa.FLOAT(), nullable=False),
        sa.ForeignKeyConstraint(
            ["run_id"],
            ["runs.run_id"],
            name=op.f("fk_ideal_lap_run_id_runs"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("run_id", "point", name=op.f("pk_ideal_lap")),
    )


def downgrade() -> None:
    op.drop_table("ideal_lap")
