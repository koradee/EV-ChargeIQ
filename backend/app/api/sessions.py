"""Charging-session (journal) API: authenticated, owner-scoped, development only.

Dependency order for every route (FastAPI resolves router dependencies,
then route dependencies, then endpoint parameters):

1. require_session_access   development-only journal gate  -> 403, no database
2. require_auth_access      development-only auth gate + config -> 403/503, no database
3. reject_owner_overrides   user_id/owner_id query parameters -> 422, no database
4. require_csrf             POST and DELETE only              -> 403, no database
5. require_journal_user     cookie format checked first (401, no database), then
                            the session is looked up in PostgreSQL (401 if invalid)
6. the owner-scoped service call, using the same database session

The owner is always the authenticated user. Records of other users return
404 exactly like records that do not exist.
"""
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from app.core.auth_access import AuthAccess, require_auth_access, require_csrf
from app.core.identity import authenticate_token, require_session_token
from app.core.session_access import require_session_access
from app.db.session import get_db
from app.models.auth import User
from app.schemas.charging_session import SessionCreate, SessionList, SessionRead
from app.services import charging_sessions as service

OWNER_OVERRIDE_PARAMETERS = {"user_id", "owner_id", "userid", "ownerid", "user", "owner"}


def reject_owner_overrides(request: Request) -> None:
    """Ownership comes only from the session; reject attempts to supply it."""
    if any(key.lower() in OWNER_OVERRIDE_PARAMETERS for key in request.query_params):
        raise HTTPException(422, detail={
            "code": "owner_not_accepted",
            "message": "The record owner is determined by your sign-in and cannot be supplied.",
        })


def journal_session_token(request: Request, settings: AuthAccess) -> str:
    return require_session_token(request, settings)


Database = Annotated[Session, Depends(get_db)]


def require_journal_user(
    token: Annotated[str, Depends(journal_session_token)], settings: AuthAccess, db: Database,
) -> User:
    return authenticate_token(db, token, settings)


JournalUser = Annotated[User, Depends(require_journal_user)]
CSRF = [Depends(require_csrf)]

router = APIRouter(
    prefix="/api/sessions", tags=["Charging sessions (authenticated, development only)"],
    dependencies=[
        Depends(require_session_access),
        Depends(require_auth_access),
        Depends(reject_owner_overrides),
    ],
    responses={401: {"description": "Not signed in"},
               403: {"description": "Development access disabled or CSRF rejected"},
               503: {"description": "Session storage or authentication unavailable"}},
)


def not_found() -> HTTPException:
    return HTTPException(404, detail={"code": "session_not_found", "message": "Charging session not found."})


@router.post("", response_model=SessionRead, status_code=201, dependencies=CSRF)
def create_session(data: SessionCreate, user: JournalUser, db: Database) -> SessionRead:
    try:
        return service.create_session(db, user.id, data)
    except service.OwnerGone:
        # The account was deleted while this request was in flight.
        raise HTTPException(401, detail={"code": "not_authenticated", "message": "Authentication required."}) from None


@router.get("", response_model=SessionList)
def list_sessions(
    user: JournalUser,
    db: Database,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0, le=100000)] = 0,
) -> SessionList:
    return service.list_sessions(db, user.id, limit, offset)


@router.get("/{session_id}", response_model=SessionRead)
def get_session(session_id: UUID, user: JournalUser, db: Database) -> SessionRead:
    try:
        return service.get_session(db, user.id, session_id)
    except service.SessionNotFound:
        raise not_found() from None


@router.delete("/{session_id}", status_code=204, dependencies=CSRF)
def delete_session(session_id: UUID, user: JournalUser, db: Database) -> Response:
    try:
        service.delete_session(db, user.id, session_id)
    except service.SessionNotFound:
        raise not_found() from None
    return Response(status_code=204)
