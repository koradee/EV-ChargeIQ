"""Server-side authentication sessions.

The cookie carries a random 32-byte token; only its SHA-256 hash is stored.
Idle (default 7 days) and absolute (default 30 days) expiry are enforced
here on every lookup, whatever the browser does with the cookie.
Revocation deletes the row, so a revoked token can never authenticate.
"""
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.auth_config import AuthSettings
from app.models.auth import AuthSession, User
from app.services.auth.tokens import hash_token, new_token

TOUCH_INTERVAL = timedelta(minutes=5)  # limits last_seen_at write traffic
MAX_SESSIONS_PER_USER = 10


class StaleCredentials(Exception):
    """The password changed or the account was deleted after it was verified."""


def create(db: Session, user_id: UUID, now: datetime, settings: AuthSettings, expected_password_hash: str | None = None) -> str:
    """Always generate a new token (never adopt a client-supplied one).

    With `expected_password_hash` (login), the session is created only if that
    hash is still the stored one, checked under a share lock on the user row.
    A concurrent password change or deletion (which takes FOR UPDATE) either
    finishes first, making this raise StaleCredentials, or waits for this
    session to commit and then revokes it.
    """
    if expected_password_hash is not None:
        current = db.scalar(select(User.password_hash).where(User.id == user_id).with_for_update(read=True))
        if current != expected_password_hash:
            db.rollback()
            raise StaleCredentials()
    token = new_token()
    db.add(AuthSession(
        user_id=user_id, token_hash=hash_token(token), created_at=now,
        last_seen_at=now, expires_at=now + settings.absolute_timeout,
    ))
    db.flush()
    # Keep at most MAX_SESSIONS_PER_USER sessions: drop the oldest.
    keep = (
        select(AuthSession.id).where(AuthSession.user_id == user_id)
        .order_by(AuthSession.created_at.desc(), AuthSession.id.desc())
        .limit(MAX_SESSIONS_PER_USER)
    )
    db.execute(delete(AuthSession).where(AuthSession.user_id == user_id, AuthSession.id.not_in(keep)))
    db.commit()
    return token


def authenticate(db: Session, token: str, now: datetime, settings: AuthSettings) -> User | None:
    token_hash = hash_token(token)
    row = db.execute(
        select(AuthSession.id, AuthSession.last_seen_at, User)
        .join(User, User.id == AuthSession.user_id)
        .where(
            AuthSession.token_hash == token_hash,
            AuthSession.expires_at > now,
            AuthSession.last_seen_at > now - settings.idle_timeout,
            User.email_verified_at.is_not(None),
        )
    ).one_or_none()
    if row is None:
        # Remove the row if it exists but has expired; harmless otherwise.
        db.execute(delete(AuthSession).where(
            AuthSession.token_hash == token_hash,
            or_(AuthSession.expires_at <= now, AuthSession.last_seen_at <= now - settings.idle_timeout),
        ))
        db.commit()
        return None
    session_id, last_seen_at, user = row
    if now - last_seen_at >= TOUCH_INTERVAL:
        # GREATEST keeps last_seen_at monotonic under concurrent requests;
        # a concurrently revoked session simply matches no row.
        db.execute(
            update(AuthSession)
            .where(AuthSession.id == session_id)
            .values(last_seen_at=func.greatest(AuthSession.last_seen_at, now))
        )
    db.commit()
    return user


def revoke(db: Session, token: str) -> None:
    db.execute(delete(AuthSession).where(AuthSession.token_hash == hash_token(token)))
    db.commit()


def revoke_all(db: Session, user_id: UUID) -> int:
    result = db.execute(delete(AuthSession).where(AuthSession.user_id == user_id))
    db.commit()
    return result.rowcount or 0
