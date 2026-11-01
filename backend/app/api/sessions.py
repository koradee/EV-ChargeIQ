from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.core.session_access import require_session_access
from app.db.session import get_db
from app.schemas.charging_session import SessionCreate, SessionList, SessionRead
from app.services import charging_sessions as service

router = APIRouter(
    prefix="/api/sessions", tags=["Development charging sessions"],
    dependencies=[Depends(require_session_access)],
    responses={403: {"description": "Development access disabled"},
               503: {"description": "Session storage unavailable"}},
)
Database = Annotated[Session, Depends(get_db)]


def not_found() -> HTTPException:
    return HTTPException(404, detail={"code": "session_not_found", "message": "Charging session not found."})


@router.post("", response_model=SessionRead, status_code=201)
def create_session(data: SessionCreate, db: Database) -> SessionRead:
    return service.create_session(db, data)


@router.get("", response_model=SessionList)
def list_sessions(
    db: Database,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0, le=100000)] = 0,
) -> SessionList:
    return service.list_sessions(db, limit, offset)


@router.get("/{session_id}", response_model=SessionRead)
def get_session(session_id: UUID, db: Database) -> SessionRead:
    try:
        return service.get_session(db, session_id)
    except service.SessionNotFound:
        raise not_found() from None


@router.delete("/{session_id}", status_code=204)
def delete_session(session_id: UUID, db: Database) -> Response:
    try:
        service.delete_session(db, session_id)
    except service.SessionNotFound:
        raise not_found() from None
    return Response(status_code=204)
