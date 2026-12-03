"""Esquema inicial: unitats, usuaris i posicions

Revision ID: 0001
Revises:
Create Date: 2026-12-03
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0001"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "units",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("callsign", sa.String(32), nullable=False),
        sa.Column("name", sa.String(120)),
        sa.Column("kind", sa.String(20), nullable=False, server_default="binomi"),
        sa.Column("color", sa.String(9), nullable=False, server_default="#2563eb"),
        sa.Column("status", sa.String(20), nullable=False, server_default="disponible"),
        sa.Column("status_changed_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("notes", sa.Text()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", TS, nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("callsign", name="uq_units_callsign"),
    )

    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("username", sa.String(64), nullable=False),
        sa.Column("full_name", sa.String(120), nullable=False),
        sa.Column("phone", sa.String(32)),
        sa.Column("role", sa.String(16), nullable=False, server_default="volunteer"),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("unit_id", sa.Integer(), sa.ForeignKey("units.id", ondelete="SET NULL", name="fk_users_unit_id")),
        sa.Column("is_unit_leader", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("tracker_token", sa.String(64), nullable=False),
        sa.Column("on_duty", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("duty_changed_at", TS),
        sa.Column("last_lat", sa.Float()),
        sa.Column("last_lon", sa.Float()),
        sa.Column("last_accuracy", sa.Float()),
        sa.Column("last_speed", sa.Float()),
        sa.Column("last_heading", sa.Float()),
        sa.Column("last_altitude", sa.Float()),
        sa.Column("last_battery", sa.Float()),
        sa.Column("last_source", sa.String(16)),
        sa.Column("last_seen_at", TS),
        sa.Column("created_at", TS, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", TS, nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("username", name="uq_users_username"),
        sa.UniqueConstraint("tracker_token", name="uq_users_tracker_token"),
        sa.CheckConstraint("role IN ('admin','operator','volunteer')", name="ck_users_role"),
    )
    op.create_index("ix_users_unit_id", "users", ["unit_id"])

    op.create_table(
        "positions",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE", name="fk_positions_user_id"), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lon", sa.Float(), nullable=False),
        sa.Column("accuracy", sa.Float()),
        sa.Column("speed", sa.Float()),
        sa.Column("heading", sa.Float()),
        sa.Column("altitude", sa.Float()),
        sa.Column("battery", sa.Float()),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("recorded_at", TS, nullable=False),
        sa.Column("received_at", TS, nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_positions_user_time", "positions", ["user_id", "recorded_at"])
    op.create_index("ix_positions_recorded_at", "positions", ["recorded_at"])


def downgrade() -> None:
    op.drop_table("positions")
    op.drop_table("users")
    op.drop_table("units")
