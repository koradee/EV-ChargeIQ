from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.charging_session import ChargingSession
from app.schemas.charging_session import SessionCreate, SessionList, SessionRead


class SessionNotFound(Exception):
    pass


def create_session(db: Session, data: SessionCreate) -> SessionRead:
    with db.begin():
        record = ChargingSession(**data.model_dump())
        db.add(record)
        db.flush()
        result = SessionRead.model_validate(record)
    return result


def get_session(db: Session, session_id: UUID) -> SessionRead:
    record = db.get(ChargingSession, session_id)
    if record is None:
        raise SessionNotFound()
    return SessionRead.model_validate(record)


def list_sessions(db: Session, limit: int, offset: int) -> SessionList:
    records = db.scalars(select(ChargingSession).order_by(
        ChargingSession.charged_at.desc(), ChargingSession.created_at.desc(),
        ChargingSession.id.desc(),
    ).limit(limit).offset(offset)).all()
    sessions = [SessionRead.model_validate(record) for record in records]
    return SessionList(sessions=sessions, count=len(sessions), limit=limit, offset=offset)


def delete_session(db: Session, session_id: UUID) -> None:
    with db.begin():
        record = db.get(ChargingSession, session_id)
        if record is None:
            raise SessionNotFound()
        db.delete(record)
