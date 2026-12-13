from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint, DateTime, ForeignKey, Index, Integer, LargeBinary,
    PrimaryKeyConstraint, String, UniqueConstraint, Uuid, func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

EMAIL_VERIFICATION = "email_verification"
PASSWORD_RESET = "password_reset"  # reserved; no endpoints in Phase 9B


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("email", name="uq_users_email"),
        CheckConstraint("email = lower(email) AND char_length(email) BETWEEN 3 AND 254", name="ck_users_email_normalized"),
        CheckConstraint("password_hash LIKE '$argon2id$%'", name="ck_users_password_hash_argon2id"),
        CheckConstraint("email_verified_at IS NULL OR isfinite(email_verified_at)", name="ck_users_verified_at"),
        CheckConstraint("isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at", name="ck_users_timestamps"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(512), nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class AuthSession(Base):
    __tablename__ = "auth_sessions"
    __table_args__ = (
        UniqueConstraint("token_hash", name="uq_auth_sessions_token_hash"),
        CheckConstraint("octet_length(token_hash) = 32", name="ck_auth_sessions_token_hash"),
        CheckConstraint(
            "isfinite(created_at) AND isfinite(last_seen_at) AND isfinite(expires_at)"
            " AND last_seen_at >= created_at AND expires_at > created_at",
            name="ck_auth_sessions_timestamps",
        ),
        Index("ix_auth_sessions_user_id", "user_id"),
        Index("ix_auth_sessions_expires_at", "expires_at"),
        Index("ix_auth_sessions_last_seen_at", "last_seen_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE", name="fk_auth_sessions_user_id"), nullable=False)
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class AuthEmailToken(Base):
    __tablename__ = "auth_email_tokens"
    __table_args__ = (
        UniqueConstraint("token_hash", name="uq_auth_email_tokens_token_hash"),
        CheckConstraint("octet_length(token_hash) = 32", name="ck_auth_email_tokens_token_hash"),
        CheckConstraint(f"purpose IN ('{EMAIL_VERIFICATION}', '{PASSWORD_RESET}')", name="ck_auth_email_tokens_purpose"),
        CheckConstraint(
            "isfinite(created_at) AND isfinite(expires_at) AND expires_at > created_at"
            " AND (consumed_at IS NULL OR (isfinite(consumed_at) AND consumed_at >= created_at))",
            name="ck_auth_email_tokens_timestamps",
        ),
        Index("ix_auth_email_tokens_user_purpose", "user_id", "purpose"),
        Index("ix_auth_email_tokens_expires_at", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE", name="fk_auth_email_tokens_user_id"), nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AuthRateLimit(Base):
    __tablename__ = "auth_rate_limits"
    __table_args__ = (
        PrimaryKeyConstraint("bucket", "key_hash", "window_start", name="pk_auth_rate_limits"),
        CheckConstraint("octet_length(key_hash) = 32", name="ck_auth_rate_limits_key_hash"),
        CheckConstraint("request_count >= 0", name="ck_auth_rate_limits_count"),
        CheckConstraint("char_length(bucket) BETWEEN 1 AND 64", name="ck_auth_rate_limits_bucket"),
        CheckConstraint("isfinite(window_start)", name="ck_auth_rate_limits_window"),
        Index("ix_auth_rate_limits_window_start", "window_start"),
    )

    bucket: Mapped[str] = mapped_column(String(64), nullable=False)
    key_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    request_count: Mapped[int] = mapped_column(Integer, nullable=False)
