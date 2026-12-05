"""runs: add name

User-chosen display name, unique ignoring case. NULL = unnamed.

Revision ID: c7a4e1d9b2f6
Revises: 9c4e7b2a5d18
Create Date: 2026-11-23 00:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c7a4e1d9b2f6"
down_revision: str | None = "9c4e7b2a5d18"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("runs", sa.Column("name", sa.String(), nullable=True))
    op.create_index("uq_runs_name_lower", "runs", [sa.text("lower(name)")], unique=True)


def downgrade() -> None:
    op.drop_index("uq_runs_name_lower", table_name="runs")
    op.drop_column("runs", "name")
