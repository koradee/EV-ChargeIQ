"""Resolve the authenticated user from the session cookie.

Shared by the auth router (/api/auth/me, logout-all) and the charging-session
router. The cookie is checked *before* any database session is opened, so
anonymous or malformed requests are rejected without touching PostgreSQL.
The returned user is always email-verified (sessions.authenticate enforces it).
"""
from fastapi import HTTPException, Request
from sqlalchemy.orm import Session

from app.core.auth_config import AuthSettings
from app.core.clock import utcnow
from app.models.auth import User
from app.services.auth import sessions
from app.services.auth.tokens import parse_token


def not_authenticated() -> HTTPException:
    return HTTPException(401, detail={"code": "not_authenticated", "message": "Authentication required."})


def presented_session_token(request: Request, settings: AuthSettings) -> str | None:
    return parse_token(request.cookies.get(settings.cookie.name))


def require_session_token(request: Request, settings: AuthSettings) -> str:
    token = presented_session_token(request, settings)
    if token is None:
        raise not_authenticated()
    return token


def authenticate_token(db: Session, token: str, settings: AuthSettings) -> User:
    user = sessions.authenticate(db, token, utcnow(), settings)
    if user is None:
        raise not_authenticated()
    return user
