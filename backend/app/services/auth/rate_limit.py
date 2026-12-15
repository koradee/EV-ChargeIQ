"""PostgreSQL-backed fixed-window rate limiting.

Each hit is one atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`, so
concurrent requests always receive distinct, correct counts. Rows store only
an HMAC-SHA256 of the identifier (email or client IP) keyed with
AUTH_RATE_LIMIT_SECRET, never the raw value. Every window is short, so there
is no permanent lockout, and expired windows are deleted by cleanup.
"""
import hashlib
import hmac
import math
import random
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select, tuple_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models.auth import AuthRateLimit

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
CLEANUP_PROBABILITY = 0.01
CLEANUP_BATCH = 1000


@dataclass(frozen=True)
class Limit:
    bucket: str
    max_requests: int
    window: timedelta


LOGIN_IP = Limit("login_ip", 20, timedelta(minutes=15))
# Phase 9F lockout mitigation (see app/api/auth.py login):
# - failures for one account from one source: blocks only that source
LOGIN_ACCOUNT_IP_FAILURES = Limit("login_account_ip_failures", 5, timedelta(minutes=15))
# - failures for one account from all sources without a known-device cookie: caps distributed guessing
LOGIN_ACCOUNT_FAILURES = Limit("login_account_failures", 30, timedelta(hours=1))
# - failures for one account from one known device (that device bypasses the account-wide cap)
LOGIN_DEVICE_FAILURES = Limit("login_device_failures", 10, timedelta(minutes=15))
REGISTER_IP = Limit("register_ip", 5, timedelta(hours=1))
RESEND_ACCOUNT = Limit("resend_account", 3, timedelta(hours=1))
RESEND_IP = Limit("resend_ip", 10, timedelta(hours=1))
VERIFY_IP = Limit("verify_ip", 20, timedelta(hours=1))
FORGOT_ACCOUNT = Limit("forgot_account", 3, timedelta(hours=1))
FORGOT_IP = Limit("forgot_ip", 10, timedelta(hours=1))
RESET_IP = Limit("reset_ip", 20, timedelta(hours=1))
CHANGE_PASSWORD_FAILURES = Limit("change_password_failures", 5, timedelta(minutes=15))
DELETE_ACCOUNT_FAILURES = Limit("delete_account_failures", 5, timedelta(minutes=15))
ALL_LIMITS = (
    LOGIN_IP, LOGIN_ACCOUNT_IP_FAILURES, LOGIN_ACCOUNT_FAILURES, LOGIN_DEVICE_FAILURES,
    REGISTER_IP, RESEND_ACCOUNT, RESEND_IP, VERIFY_IP,
    FORGOT_ACCOUNT, FORGOT_IP, RESET_IP, CHANGE_PASSWORD_FAILURES, DELETE_ACCOUNT_FAILURES,
)
LONGEST_WINDOW = max(limit.window for limit in ALL_LIMITS)


class RateLimited(Exception):
    def __init__(self, retry_after: int) -> None:
        super().__init__("rate limited")
        self.retry_after = retry_after


@dataclass(frozen=True)
class Hit:
    limit: Limit
    key_hash: bytes
    window_start: datetime
    count: int


def key_hash(secret: bytes, bucket: str, identifier: str) -> bytes:
    return hmac.new(secret, f"{bucket}\x1f{identifier}".encode("utf-8"), hashlib.sha256).digest()


def window_start(now: datetime, window: timedelta) -> datetime:
    seconds = int(window.total_seconds())
    elapsed = int((now - EPOCH).total_seconds())
    return EPOCH + timedelta(seconds=elapsed - elapsed % seconds)


def hit(db: Session, secret: bytes, limit: Limit, identifier: str, now: datetime) -> Hit:
    """Count one request and commit it; raise RateLimited when over the limit."""
    start = window_start(now, limit.window)
    hashed = key_hash(secret, limit.bucket, identifier)
    statement = insert(AuthRateLimit).values(
        bucket=limit.bucket, key_hash=hashed, window_start=start, request_count=1,
    )
    statement = statement.on_conflict_do_update(
        index_elements=[AuthRateLimit.bucket, AuthRateLimit.key_hash, AuthRateLimit.window_start],
        set_={"request_count": AuthRateLimit.request_count + 1},
    ).returning(AuthRateLimit.request_count)
    count = db.execute(statement).scalar_one()
    db.commit()
    if random.random() < CLEANUP_PROBABILITY:
        cleanup_expired_windows(db, now)
    if count > limit.max_requests:
        remaining = (start + limit.window - now).total_seconds()
        raise RateLimited(retry_after=max(1, math.ceil(remaining)))
    return Hit(limit, hashed, start, count)


def refund(db: Session, recorded: Hit) -> None:
    """Undo one counted attempt (used when a login turns out to be valid)."""
    db.execute(
        update(AuthRateLimit)
        .where(
            AuthRateLimit.bucket == recorded.limit.bucket,
            AuthRateLimit.key_hash == recorded.key_hash,
            AuthRateLimit.window_start == recorded.window_start,
            AuthRateLimit.request_count > 0,
        )
        .values(request_count=AuthRateLimit.request_count - 1)
    )
    db.commit()


def cleanup_expired_windows(db: Session, now: datetime, batch: int = CLEANUP_BATCH) -> int:
    """Delete counters whose window can no longer apply. Batched to stay cheap."""
    columns = (AuthRateLimit.bucket, AuthRateLimit.key_hash, AuthRateLimit.window_start)
    expired = select(*columns).where(AuthRateLimit.window_start < now - LONGEST_WINDOW).limit(batch)
    result = db.execute(delete(AuthRateLimit).where(tuple_(*columns).in_(expired)))
    db.commit()
    return result.rowcount or 0
