"""Posicions idempotents: una sola posició per usuari i instant

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-04
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Elimina duplicats existents (es queda la primera rebuda)
    op.execute(
        """
        DELETE FROM positions a USING positions b
        WHERE a.user_id = b.user_id AND a.recorded_at = b.recorded_at AND a.id > b.id
        """
    )
    op.drop_index("ix_positions_user_time", table_name="positions")
    op.create_index("ux_positions_user_time", "positions", ["user_id", "recorded_at"], unique=True)


def downgrade() -> None:
    op.drop_index("ux_positions_user_time", table_name="positions")
    op.create_index("ix_positions_user_time", "positions", ["user_id", "recorded_at"])
