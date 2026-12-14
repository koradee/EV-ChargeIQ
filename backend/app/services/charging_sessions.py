"""Owner-scoped charging-session operations.

Every query filters by owner in the database itself: records are never
loaded unscoped and checked afterwards. A record owned by someone else is
indistinguishable from one that does not exist (SessionNotFound -> 404).
owner_id must come from the authenticated identity, never from the client.
"""
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models.charging_session import ChargingSession
from app.schemas.charging_session import SessionCreate, SessionList, SessionRead


class SessionNotFound(Exception):
    pass


def create_session(db: Session, owner_id: UUID, data: SessionCreate) -> SessionRead:
    with db.begin():
        record = ChargingSession(**data.model_dump(), user_id=owner_id)
        db.add(record)
        db.flush()
        result = SessionRead.model_validate(record)
    return result


def get_session(db: Session, owner_id: UUID, session_id: UUID) -> SessionRead:
    record = db.scalars(
        select(ChargingSession).where(
            ChargingSession.id == session_id, ChargingSession.user_id == owner_id,
        )
    ).one_or_none()
    if record is None:
        raise SessionNotFound()
    return SessionRead.model_validate(record)


def list_sessions(db: Session, owner_id: UUID, limit: int, offset: int) -> SessionList:
    records = db.scalars(
        select(ChargingSession)
        .where(ChargingSession.user_id == owner_id)
        .order_by(
            ChargingSession.charged_at.desc(), ChargingSession.created_at.desc(),
            ChargingSession.id.desc(),
        )
        .limit(limit).offset(offset)
    ).all()
    sessions = [SessionRead.model_validate(record) for record in records]
    return SessionList(sessions=sessions, count=len(sessions), limit=limit, offset=offset)


def delete_session(db: Session, owner_id: UUID, session_id: UUID) -> None:
    """One atomic owner-scoped DELETE; nothing is read first."""
    with db.begin():
        deleted = db.execute(
            delete(ChargingSession)
            .where(ChargingSession.id == session_id, ChargingSession.user_id == owner_id)
            .returning(ChargingSession.id)
        ).scalar_one_or_none()
        if deleted is None:
            raise SessionNotFound()
