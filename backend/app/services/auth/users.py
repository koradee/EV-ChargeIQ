"""Registration, email normalization and credential verification."""
import re
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models.auth import User
from app.services.auth import passwords, verification

MAX_EMAIL_LENGTH = 254
# Deliberately conservative: ASCII only (no homograph look-alikes), one '@',
# a dotted domain of letters, digits and hyphens.
_LOCAL = r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}"
_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_EMAIL_PATTERN = re.compile(rf"{_LOCAL}@{_LABEL}(?:\.{_LABEL})+")


class InvalidEmail(Exception):
    pass


@dataclass(frozen=True)
class Credentials:
    user: User
    # The stored hash that the password was verified against (after any rehash).
    password_hash: str


@dataclass(frozen=True)
class Registration:
    created: bool
    user_id: UUID | None
    verification_token: str | None


def normalize_email(raw: object) -> str:
    """Trim and lower-case; reject anything outside the accepted shape."""
    if not isinstance(raw, str):
        raise InvalidEmail()
    email = raw.strip().lower()
    if (
        len(email) > MAX_EMAIL_LENGTH
        or not email.isascii()
        or not _EMAIL_PATTERN.fullmatch(email)
        or ".." in email
        or email.startswith(".")
        or email.split("@", 1)[0].endswith(".")
    ):
        raise InvalidEmail()
    return email


def register(db: Session, email: str, password: str, now: datetime) -> Registration:
    """Create an unverified user, or do nothing if the email is taken.

    The password is hashed before the insert in both cases, so new and
    duplicate registrations do the same expensive work. `ON CONFLICT DO
    NOTHING` makes concurrent duplicate registrations safe.
    """
    password_hash = passwords.hash_password(password)
    user_id = db.execute(
        insert(User)
        .values(id=uuid4(), email=email, password_hash=password_hash, created_at=now, updated_at=now)
        .on_conflict_do_nothing(index_elements=[User.email])
        .returning(User.id)
    ).scalar_one_or_none()
    if user_id is None:
        db.rollback()
        return Registration(created=False, user_id=None, verification_token=None)
    token = verification.issue(db, user_id, now)
    db.commit()
    return Registration(created=True, user_id=user_id, verification_token=token)


def verify_credentials(db: Session, raw_email: str, password: str, now: datetime) -> Credentials | None:
    """Return the user for valid credentials, else None, with similar cost
    for unknown accounts (dummy hash) and wrong passwords."""
    try:
        email = normalize_email(raw_email)
    except InvalidEmail:
        email = None
    user = db.scalars(select(User).where(User.email == email)).one_or_none() if email else None
    db.commit()  # release the connection while hashing
    if user is None:
        passwords.verify_dummy(password)
        return None
    valid, replacement = passwords.verify_password(password, user.password_hash)
    if not valid:
        return None
    verified = user.password_hash
    if replacement is not None:
        # Optimistic: only replace the exact hash that was verified.
        result = db.execute(
            update(User)
            .where(User.id == user.id, User.password_hash == user.password_hash)
            .values(password_hash=replacement, updated_at=now)
        )
        db.commit()
        if result.rowcount:
            verified = replacement
    return Credentials(user=user, password_hash=verified)
