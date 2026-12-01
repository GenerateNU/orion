"""empty message

Revision ID: c5efd9dc0669
Revises: 6e4a1c9d3b72, fc64dd6b6745
Create Date: 2026-12-01 04:08:36.474337+00:00

"""

from collections.abc import Sequence

revision: str = "c5efd9dc0669"
down_revision: str | None = ("6e4a1c9d3b72", "fc64dd6b6745")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
