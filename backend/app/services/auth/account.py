"""Password reset, password change and account deletion.

Concurrency rules (no schema change is needed for any of this):

- Every credential change first locks the user row (SELECT ... FOR UPDATE),
  always before touching token or session rows, so the lock order is the same
  everywhere and transactions cannot deadlock each other.
- Password change and account deletion re-read the stored hash under that
  lock and compare it with the hash the current password was verified
  against. If another change committed in between, they stop with
  CredentialsChanged instead of silently overwriting it.
- Changes delete every session and every outstanding email token of the user
  in the same transaction. A reset link requested before a password change
  therefore stops working, and a concurrent reset cannot succeed afterwards.
- Login creates its session only while the verified hash is still current
  (sessions.create with expected_password_hash, under a share lock), so a
  login that checked the old password cannot outlive a change.
"""
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.core.auth_config import PASSWORD_RESET_TOKEN_TTL
from app.models.auth import PASSWORD_RESET, AuthEmailToken, AuthSession, User
from app.models.charging_session import ChargingSession
from app.services.auth import passwords
from app.services.auth.tokens import hash_token, new_token


class InvalidResetToken(Exception):
    """Unknown, expired, already used, wrong-purpose or malformed reset token."""


class WrongPassword(Exception):
    """The current password did not match."""


class CredentialsChanged(Exception):
    """The account changed (password or deletion) while this request was in flight."""


@dataclass(frozen=True)
class ResetRequest:
    user_id: UUID
    email: str
    token: str


def _revoke_sessions_and_tokens(db: Session, user_id: UUID) -> None:
    db.execute(delete(AuthSession).where(AuthSession.user_id == user_id))
    db.execute(delete(AuthEmailToken).where(AuthEmailToken.user_id == user_id, AuthEmailToken.consumed_at.is_(None)))


def request_password_reset(db: Session, email: str, now: datetime) -> ResetRequest | None:
    """Issue a 30-minute reset token for an existing account, replacing older ones.

    Returns None when no account exists; the caller answers identically.
    """
    user = db.execute(select(User.id, User.email).where(User.email == email).with_for_update()).one_or_none()
    if user is None:
        db.rollback()
        return None
    db.execute(delete(AuthEmailToken).where(
        AuthEmailToken.user_id == user.id, AuthEmailToken.purpose == PASSWORD_RESET, AuthEmailToken.consumed_at.is_(None),
    ))
    token = new_token()
    db.add(AuthEmailToken(
        user_id=user.id, purpose=PASSWORD_RESET, token_hash=hash_token(token),
        created_at=now, expires_at=now + PASSWORD_RESET_TOKEN_TTL,
    ))
    db.commit()
    return ResetRequest(user.id, user.email, token)


def reset_target(db: Session, token: str, now: datetime) -> str | None:
    """Cheap pre-check before the expensive hash: the account email for a usable token."""
    email = db.scalar(
        select(User.email).join(AuthEmailToken, AuthEmailToken.user_id == User.id).where(
            AuthEmailToken.token_hash == hash_token(token), AuthEmailToken.purpose == PASSWORD_RESET,
            AuthEmailToken.consumed_at.is_(None), AuthEmailToken.expires_at > now,
        )
    )
    db.commit()
    return email


def reset_password(db: Session, token: str, password_hash: str, now: datetime) -> str:
    """Consume the token, set the new password and sign out everywhere, atomically.

    Concurrent attempts with the same token serialize on the user row lock;
    only the first can consume it. Returns the account email for the
    notification. Resetting also proves control of the address, so an
    unverified account becomes verified.
    """
    hashed = hash_token(token)
    try:
        user_id = db.scalar(select(AuthEmailToken.user_id).where(
            AuthEmailToken.token_hash == hashed, AuthEmailToken.purpose == PASSWORD_RESET,
        ))
        email = db.scalar(select(User.email).where(User.id == user_id).with_for_update()) if user_id else None
        consumed = db.scalar(
            update(AuthEmailToken)
            .where(
                AuthEmailToken.token_hash == hashed, AuthEmailToken.purpose == PASSWORD_RESET,
                AuthEmailToken.consumed_at.is_(None), AuthEmailToken.expires_at > now,
            )
            .values(consumed_at=now)
            .returning(AuthEmailToken.id)
        ) if email else None
        if consumed is None:
            db.rollback()
            raise InvalidResetToken()
        db.execute(update(User).where(User.id == user_id).values(
            password_hash=password_hash, updated_at=now,
            email_verified_at=func.coalesce(User.email_verified_at, now),
        ))
        _revoke_sessions_and_tokens(db, user_id)
        db.commit()
        return email
    except InvalidResetToken:
        raise
    except Exception:
        db.rollback()
        raise


def _verified_hash(db: Session, user_id: UUID, password: str) -> tuple[str, str]:
    """Check `password` against the stored hash. Returns (email, hash that was verified)."""
    row = db.execute(select(User.email, User.password_hash).where(User.id == user_id)).one_or_none()
    db.commit()  # release the connection while hashing
    if row is None:
        raise CredentialsChanged()
    valid, _ = passwords.verify_password(password, row.password_hash)
    if not valid:
        raise WrongPassword()
    return row.email, row.password_hash


def _lock_unchanged(db: Session, user_id: UUID, verified_hash: str) -> None:
    current = db.scalar(select(User.password_hash).where(User.id == user_id).with_for_update())
    if current != verified_hash:
        db.rollback()
        raise CredentialsChanged()


def change_password(db: Session, user_id: UUID, current_password: str, new_password: str, now: datetime) -> str:
    """Verify the current password, apply the policy, store the new hash and
    revoke every session. Returns the account email for the notification.

    Raises WrongPassword, passwords.PasswordPolicyError, passwords.HashingBusy
    or CredentialsChanged.
    """
    email, verified = _verified_hash(db, user_id, current_password)
    passwords.check_policy(new_password, email)
    if passwords.prepare(new_password) == passwords.prepare(current_password):
        raise passwords.PasswordPolicyError("password_unchanged", "Choose a password different from your current one.")
    new_hash = passwords.hash_password(new_password)
    try:
        _lock_unchanged(db, user_id, verified)
        db.execute(update(User).where(User.id == user_id).values(password_hash=new_hash, updated_at=now))
        _revoke_sessions_and_tokens(db, user_id)
        db.commit()
    except CredentialsChanged:
        raise
    except Exception:
        db.rollback()
        raise
    return email


def _delete_journal(db: Session, user_id: UUID) -> int:
    # Only this user's records: legacy archive rows have no owner and are never touched.
    return len(db.scalars(delete(ChargingSession).where(ChargingSession.user_id == user_id).returning(ChargingSession.id)).all())


def _delete_identity(db: Session, user_id: UUID) -> None:
    db.execute(delete(AuthSession).where(AuthSession.user_id == user_id))
    db.execute(delete(AuthEmailToken).where(AuthEmailToken.user_id == user_id))
    db.execute(delete(User).where(User.id == user_id))


def delete_account(db: Session, user_id: UUID, password: str, now: datetime) -> int:
    """Delete the user's journal, sessions, tokens and account in ONE transaction.

    charging_sessions.user_id is ON DELETE RESTRICT, so the journal is removed
    explicitly first. Holding the user row lock blocks concurrent journal
    inserts (their foreign-key check waits on the row) and logins (share
    lock), so nothing can be added halfway. Any failure rolls everything back.
    Returns the number of journal records deleted.
    """
    _, verified = _verified_hash(db, user_id, password)
    try:
        _lock_unchanged(db, user_id, verified)
        removed = _delete_journal(db, user_id)
        _delete_identity(db, user_id)
        db.commit()
        return removed
    except CredentialsChanged:
        raise
    except Exception:
        db.rollback()
        raise
