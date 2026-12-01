"""merge heads

Revision ID: 47ff6e5dc19d
Revises: fc64dd6b6745, 6e4a1c9d3b72
Create Date: 2026-11-30 23:30:00.000000+00:00

"""

from collections.abc import Sequence

revision: str = "47ff6e5dc19d"
down_revision: str | None = ("fc64dd6b6745", "6e4a1c9d3b72")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
