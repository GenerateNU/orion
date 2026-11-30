"""merge heads

Revision ID: fc64dd6b6745
Revises: 06afef2868d4, a0b83adc3141
Create Date: 2026-11-30 23:04:10.173122+00:00

"""

from collections.abc import Sequence

revision: str = "fc64dd6b6745"
down_revision: str | None = ("06afef2868d4", "a0b83adc3141")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
