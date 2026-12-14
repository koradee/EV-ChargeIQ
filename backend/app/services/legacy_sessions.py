"""Move archived (unowned) charging records to an explicitly chosen verified user.

Used only by the local command-line tool app/cli/claim_legacy_sessions.py.
There is deliberately no HTTP endpoint for the archive.

Each claim runs in one transaction:
  - the archive rows are locked (SELECT ... FOR UPDATE), so two concurrent
    claims cannot both take the same record;
  - every requested id must still be in the archive, otherwise nothing changes;
  - the rows are inserted into charging_sessions with the same id and values
    plus user_id, then deleted from the archive, and both counts are checked.
A claimed record has left the archive, so it cannot be claimed again.
Dry runs perform the same checks and then roll back.
"""
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import delete, func, insert, literal, select
from sqlalchemy.orm import Session

from app.models.auth import User
from app.models.charging_session import ChargingSession
from app.models.legacy_charging_session import LegacyChargingSession
from app.services.auth.users import InvalidEmail, normalize_email

COPIED_COLUMNS = (
    "id", "station_name", "external_station_id", "charged_at", "energy_kwh",
    "duration_minutes", "total_cost_inr", "notes", "created_at", "updated_at",
)


class ClaimError(Exception):
    """A claim was refused. The message is safe to show: counts and ids only."""


@dataclass(frozen=True)
class ClaimResult:
    user_id: UUID
    selected: int
    claimed: int
    archive_remaining: int
    applied: bool


def resolve_verified_user(db: Session, user: str) -> UUID:
    """Accept a user UUID or an email address; the account must be verified."""
    try:
        condition = User.id == UUID(user)
    except ValueError:
        try:
            condition = User.email == normalize_email(user)
        except InvalidEmail:
            raise ClaimError("The user must be an existing account's UUID or email address.") from None
    row = db.execute(select(User.id, User.email_verified_at).where(condition)).one_or_none()
    if row is None:
        raise ClaimError("No account matches that user.")
    if row.email_verified_at is None:
        raise ClaimError("That account has not verified its email address; claims require a verified user.")
    return row.id


def parse_ids(raw_ids: list[str]) -> list[UUID]:
    ids: list[UUID] = []
    invalid: list[str] = []
    for raw in raw_ids:
        try:
            ids.append(UUID(raw.strip()))
        except ValueError:
            invalid.append(raw)
    if invalid:
        raise ClaimError(f"{len(invalid)} value(s) are not valid record UUIDs; nothing was changed.")
    if not ids:
        raise ClaimError("No record ids were given.")
    return list(dict.fromkeys(ids))


def claim(
    db: Session, *, user: str, ids: list[UUID] | None, claim_all: bool, apply: bool,
) -> ClaimResult:
    if claim_all == (ids is not None):
        raise ClaimError("Choose exactly one of: specific record ids, or all archived records.")
    try:
        owner_id = resolve_verified_user(db, user)
        locked = select(LegacyChargingSession.id).with_for_update()
        if ids is not None:
            locked = locked.where(LegacyChargingSession.id.in_(ids))
        selected = list(db.scalars(locked).all())
        if ids is not None:
            missing = set(ids) - set(selected)
            if missing:
                raise ClaimError(
                    f"{len(missing)} of {len(ids)} id(s) are not in the archive (unknown or already"
                    f" claimed): {', '.join(sorted(str(item) for item in missing))}. Nothing was changed."
                )
        if not selected:
            raise ClaimError("The archive has no records to claim.")

        claimed = 0
        if apply:
            source = select(
                *(getattr(LegacyChargingSession, column) for column in COPIED_COLUMNS),
                literal(owner_id, ChargingSession.user_id.type),
            ).where(LegacyChargingSession.id.in_(selected))
            inserted = set(db.scalars(
                insert(ChargingSession)
                .from_select([*COPIED_COLUMNS, "user_id"], source)
                .returning(ChargingSession.id)
            ).all())
            removed = set(db.scalars(
                delete(LegacyChargingSession)
                .where(LegacyChargingSession.id.in_(selected))
                .returning(LegacyChargingSession.id)
            ).all())
            if inserted != set(selected) or removed != set(selected):
                raise ClaimError("Claim verification failed; nothing was changed.")
            claimed = len(inserted)
        # After --apply this excludes the claimed rows; a dry run leaves the archive unchanged.
        remaining = db.scalar(select(func.count()).select_from(LegacyChargingSession))
        if apply:
            db.commit()
        else:
            db.rollback()
        return ClaimResult(owner_id, len(selected), claimed, remaining, apply)
    except Exception:
        db.rollback()
        raise
