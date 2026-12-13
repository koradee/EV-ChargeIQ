"""Create the backend authentication foundation tables.

Adds users, auth_sessions, auth_email_tokens and auth_rate_limits.
The existing charging_sessions table and its records are not touched.
"""
from alembic import op
import sqlalchemy as sa

revision = "0002_auth_foundation"
down_revision = "0001_charging_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("password_hash", sa.String(512), nullable=False),
        sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email", name="uq_users_email"),
        sa.CheckConstraint("email = lower(email) AND char_length(email) BETWEEN 3 AND 254", name="ck_users_email_normalized"),
        sa.CheckConstraint("password_hash LIKE '$argon2id$%'", name="ck_users_password_hash_argon2id"),
        sa.CheckConstraint("email_verified_at IS NULL OR isfinite(email_verified_at)", name="ck_users_verified_at"),
        sa.CheckConstraint("isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at", name="ck_users_timestamps"),
    )

    op.create_table(
        "auth_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE", name="fk_auth_sessions_user_id"),
        sa.UniqueConstraint("token_hash", name="uq_auth_sessions_token_hash"),
        sa.CheckConstraint("octet_length(token_hash) = 32", name="ck_auth_sessions_token_hash"),
        sa.CheckConstraint(
            "isfinite(created_at) AND isfinite(last_seen_at) AND isfinite(expires_at)"
            " AND last_seen_at >= created_at AND expires_at > created_at",
            name="ck_auth_sessions_timestamps",
        ),
    )
    op.create_index("ix_auth_sessions_user_id", "auth_sessions", ["user_id"])
    op.create_index("ix_auth_sessions_expires_at", "auth_sessions", ["expires_at"])
    op.create_index("ix_auth_sessions_last_seen_at", "auth_sessions", ["last_seen_at"])

    op.create_table(
        "auth_email_tokens",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("purpose", sa.String(32), nullable=False),
        sa.Column("token_hash", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE", name="fk_auth_email_tokens_user_id"),
        sa.UniqueConstraint("token_hash", name="uq_auth_email_tokens_token_hash"),
        sa.CheckConstraint("octet_length(token_hash) = 32", name="ck_auth_email_tokens_token_hash"),
        sa.CheckConstraint("purpose IN ('email_verification', 'password_reset')", name="ck_auth_email_tokens_purpose"),
        sa.CheckConstraint(
            "isfinite(created_at) AND isfinite(expires_at) AND expires_at > created_at"
            " AND (consumed_at IS NULL OR (isfinite(consumed_at) AND consumed_at >= created_at))",
            name="ck_auth_email_tokens_timestamps",
        ),
    )
    op.create_index("ix_auth_email_tokens_user_purpose", "auth_email_tokens", ["user_id", "purpose"])
    op.create_index("ix_auth_email_tokens_expires_at", "auth_email_tokens", ["expires_at"])

    op.create_table(
        "auth_rate_limits",
        sa.Column("bucket", sa.String(64), nullable=False),
        sa.Column("key_hash", sa.LargeBinary(), nullable=False),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("request_count", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("bucket", "key_hash", "window_start", name="pk_auth_rate_limits"),
        sa.CheckConstraint("octet_length(key_hash) = 32", name="ck_auth_rate_limits_key_hash"),
        sa.CheckConstraint("request_count >= 0", name="ck_auth_rate_limits_count"),
        sa.CheckConstraint("char_length(bucket) BETWEEN 1 AND 64", name="ck_auth_rate_limits_bucket"),
        sa.CheckConstraint("isfinite(window_start)", name="ck_auth_rate_limits_window"),
    )
    op.create_index("ix_auth_rate_limits_window_start", "auth_rate_limits", ["window_start"])


def downgrade() -> None:
    # Drops only authentication tables; charging_sessions is left untouched.
    op.drop_index("ix_auth_rate_limits_window_start", table_name="auth_rate_limits")
    op.drop_table("auth_rate_limits")
    op.drop_index("ix_auth_email_tokens_expires_at", table_name="auth_email_tokens")
    op.drop_index("ix_auth_email_tokens_user_purpose", table_name="auth_email_tokens")
    op.drop_table("auth_email_tokens")
    op.drop_index("ix_auth_sessions_last_seen_at", table_name="auth_sessions")
    op.drop_index("ix_auth_sessions_expires_at", table_name="auth_sessions")
    op.drop_index("ix_auth_sessions_user_id", table_name="auth_sessions")
    op.drop_table("auth_sessions")
    op.drop_table("users")
