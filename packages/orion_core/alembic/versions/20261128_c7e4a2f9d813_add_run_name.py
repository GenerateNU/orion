"""runs: add name

Revision ID: c7e4a2f9d813
Revises: b5e2d8c4f1a9
Create Date: 2026-11-28 00:00:00.000000+00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c7e4a2f9d813"
down_revision: str | None = "b5e2d8c4f1a9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable: a run shows its default name ("Run" + the start of run_id) until a
    # user renames it.
    op.add_column("runs", sa.Column("name", sa.String(length=80), nullable=True))


def downgrade() -> None:
    op.drop_column("runs", "name")
