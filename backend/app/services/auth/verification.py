"""Single-use, 24-hour email-verification tokens (stored as SHA-256)."""
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.core.auth_config import VERIFICATION_TOKEN_TTL
from app.models.auth import EMAIL_VERIFICATION, AuthEmailToken, User
from app.services.auth.tokens import hash_token, new_token


def issue(db: Session, user_id: UUID, now: datetime) -> str:
    """Replace any outstanding verification token with a new one.

    Does not commit: the caller commits together with related changes.
    """
    db.execute(
        delete(AuthEmailToken).where(
            AuthEmailToken.user_id == user_id,
            AuthEmailToken.purpose == EMAIL_VERIFICATION,
            AuthEmailToken.consumed_at.is_(None),
        )
    )
    token = new_token()
    db.add(AuthEmailToken(
        user_id=user_id, purpose=EMAIL_VERIFICATION, token_hash=hash_token(token),
        created_at=now, expires_at=now + VERIFICATION_TOKEN_TTL,
    ))
    db.flush()
    return token


def consume(db: Session, token: str, now: datetime) -> bool:
    """Atomically consume the token and mark the account verified.

    The conditional UPDATE takes a row lock; a concurrent attempt waits,
    re-checks `consumed_at IS NULL`, and matches nothing, so at most one
    attempt can succeed.
    """
    user_id = db.execute(
        update(AuthEmailToken)
        .where(
            AuthEmailToken.token_hash == hash_token(token),
            AuthEmailToken.purpose == EMAIL_VERIFICATION,
            AuthEmailToken.consumed_at.is_(None),
            AuthEmailToken.expires_at > now,
        )
        .values(consumed_at=now)
        .returning(AuthEmailToken.user_id)
    ).scalar_one_or_none()
    if user_id is None:
        db.rollback()
        return False
    db.execute(
        update(User)
        .where(User.id == user_id, User.email_verified_at.is_(None))
        .values(email_verified_at=now, updated_at=now)
    )
    db.commit()
    return True


def resend(db: Session, email: str, now: datetime) -> str | None:
    """Issue a fresh token for an existing unverified account, else None."""
    user_id = db.scalars(
        select(User.id).where(User.email == email, User.email_verified_at.is_(None)).with_for_update()
    ).one_or_none()
    if user_id is None:
        db.rollback()
        return None
    token = issue(db, user_id, now)
    db.commit()
    return token
