"""rename lattitude to latitude

Revision ID: e8a2f4c61d9b
Revises: c3d1e7a94b20
Create Date: 2026-12-05 00:00:00.000000+00:00

"""

from collections.abc import Sequence

from alembic import op

revision: str = "e8a2f4c61d9b"
down_revision: str | None = "c3d1e7a94b20"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("estimated_car_state", "ideal_lap")


def upgrade() -> None:
    for table in TABLES:
        op.alter_column(table, "lattitude", new_column_name="latitude")


def downgrade() -> None:
    for table in TABLES:
        op.alter_column(table, "latitude", new_column_name="lattitude")
