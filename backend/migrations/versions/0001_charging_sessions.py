"""Create manually recorded charging sessions."""
from alembic import op
import sqlalchemy as sa

revision = "0001_charging_sessions"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "charging_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("station_name", sa.String(200), nullable=False),
        sa.Column("external_station_id", sa.Integer(), nullable=True),
        sa.Column("charged_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("energy_kwh", sa.Numeric(12, 3), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("total_cost_inr", sa.Numeric(12, 2), nullable=False),
        sa.Column("notes", sa.String(2000), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint("station_name ~ '[^[:space:]]'", name="ck_sessions_station_name"),
        sa.CheckConstraint("external_station_id > 0", name="ck_sessions_external_id"),
        sa.CheckConstraint("energy_kwh > 0 AND energy_kwh < 'Infinity'::numeric", name="ck_sessions_energy"),
        sa.CheckConstraint("duration_minutes > 0", name="ck_sessions_duration"),
        sa.CheckConstraint("total_cost_inr >= 0 AND total_cost_inr < 'Infinity'::numeric", name="ck_sessions_cost"),
        sa.CheckConstraint("isfinite(charged_at)", name="ck_sessions_charged_at"),
        sa.CheckConstraint("isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at", name="ck_sessions_timestamps"),
    )
    op.create_index("ix_sessions_newest", "charging_sessions", ["charged_at", "created_at", "id"])


def downgrade() -> None:
    op.drop_index("ix_sessions_newest", table_name="charging_sessions")
    op.drop_table("charging_sessions")
