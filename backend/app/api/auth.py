"""Authentication API (Phase 9B backend foundation, local development only).

Every route is behind require_auth_access (router dependency), and every
state-changing route also behind require_csrf, both resolved before the
database dependency. Responses carry Cache-Control: no-store (see
app.main). Bodies never contain password hashes, raw session tokens or
rate-limit identifiers.
"""
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.core.auth_access import AuthAccess, require_auth_access, require_csrf
from app.core.auth_config import AuthSettings
from app.core.clock import utcnow
from app.core.identity import authenticate_token, presented_session_token, require_session_token
from app.db.session import get_auth_db
from app.models.auth import User
from app.schemas.auth import (
    AcceptedResponse, CurrentUserResponse, LoginRequest, RegisterRequest,
    ResendVerificationRequest, UserRead, VerifiedResponse, VerifyEmailRequest,
)
from app.services.auth import rate_limit, sessions, users, verification
from app.services.auth.email import get_email_sender, verification_email
from app.services.auth.passwords import HashingBusy, PasswordPolicyError, check_policy
from app.services.auth.tokens import parse_token

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/auth", tags=["Authentication (development only)"],
    dependencies=[Depends(require_auth_access)],
    responses={
        403: {"description": "Authentication disabled, CSRF rejected or email not verified"},
        429: {"description": "Rate limited; see Retry-After"},
        503: {"description": "Authentication unconfigured, busy or storage unavailable"},
    },
)
Database = Annotated[Session, Depends(get_auth_db)]
CSRF = [Depends(require_csrf)]

REGISTER_ACCEPTED = "If this email address can be registered, a verification email has been sent."
RESEND_ACCEPTED = "If this email address has an unverified account, a new verification email has been sent."


def api_error(status: int, code: str, message: str, headers: dict[str, str] | None = None) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message}, headers=headers)


def client_ip(request: Request) -> str:
    # Direct peer only. Forwarded-IP headers are ignored until a trusted
    # proxy configuration exists (see backend/README.md).
    return request.client.host if request.client else "unknown"


def count(db: Session, settings: AuthSettings, limit: rate_limit.Limit, identifier: str) -> rate_limit.Hit:
    try:
        return rate_limit.hit(db, settings.rate_limit_secret, limit, identifier, utcnow())
    except rate_limit.RateLimited as error:
        raise api_error(
            429, "rate_limited", "Too many attempts. Try again later.",
            headers={"Retry-After": str(error.retry_after)},
        ) from None


def busy() -> HTTPException:
    return api_error(503, "auth_busy", "Authentication is busy. Try again shortly.", headers={"Retry-After": "5"})


def send_verification(settings: AuthSettings, email: str, token: str) -> None:
    try:
        get_email_sender(settings).send(verification_email(settings, email, token))
    except Exception:
        # The response stays generic; never log the message or the token.
        logger.warning("Verification email delivery failed.")


def set_session_cookie(response: Response, settings: AuthSettings, token: str) -> None:
    cookie = settings.cookie
    response.set_cookie(
        cookie.name, token, max_age=int(settings.absolute_timeout.total_seconds()),
        path=cookie.path, domain=cookie.domain, secure=cookie.secure,
        httponly=cookie.httponly, samesite=cookie.samesite,
    )


def clear_session_cookie(response: Response, settings: AuthSettings) -> None:
    cookie = settings.cookie
    response.delete_cookie(
        cookie.name, path=cookie.path, domain=cookie.domain, secure=cookie.secure,
        httponly=cookie.httponly, samesite=cookie.samesite,
    )


def presented_token(request: Request, settings: AuthSettings) -> str | None:
    return presented_session_token(request, settings)


def session_token(request: Request, settings: AuthAccess) -> str:
    """401 for a missing or malformed cookie, before any database access."""
    return require_session_token(request, settings)


def current_user(token: Annotated[str, Depends(session_token)], settings: AuthAccess, db: Database) -> User:
    return authenticate_token(db, token, settings)


CurrentUser = Annotated[User, Depends(current_user)]


@router.post("/register", status_code=202, response_model=AcceptedResponse, dependencies=CSRF)
def register(data: RegisterRequest, request: Request, settings: AuthAccess, db: Database) -> AcceptedResponse:
    count(db, settings, rate_limit.REGISTER_IP, client_ip(request))
    try:
        email = users.normalize_email(data.email)
    except users.InvalidEmail:
        raise api_error(422, "invalid_email", "Enter a valid email address.") from None
    try:
        check_policy(data.password, email)
    except PasswordPolicyError as error:
        raise api_error(422, error.code, error.message) from None
    try:
        result = users.register(db, email, data.password, utcnow())
    except HashingBusy:
        raise busy() from None
    if result.verification_token:
        send_verification(settings, email, result.verification_token)
    return AcceptedResponse(message=REGISTER_ACCEPTED)


@router.post("/verify-email", response_model=VerifiedResponse, dependencies=CSRF)
def verify_email(data: VerifyEmailRequest, request: Request, settings: AuthAccess, db: Database) -> VerifiedResponse:
    count(db, settings, rate_limit.VERIFY_IP, client_ip(request))
    token = parse_token(data.token)
    if token is None or not verification.consume(db, token, utcnow()):
        raise api_error(400, "invalid_verification_token", "This verification link is invalid or has expired.")
    return VerifiedResponse()


@router.post("/resend-verification", status_code=202, response_model=AcceptedResponse, dependencies=CSRF)
def resend_verification(
    data: ResendVerificationRequest, request: Request, settings: AuthAccess, db: Database,
) -> AcceptedResponse:
    count(db, settings, rate_limit.RESEND_IP, client_ip(request))
    try:
        email = users.normalize_email(data.email)
    except users.InvalidEmail:
        raise api_error(422, "invalid_email", "Enter a valid email address.") from None
    count(db, settings, rate_limit.RESEND_ACCOUNT, email)
    token = verification.resend(db, email, utcnow())
    if token:
        send_verification(settings, email, token)
    return AcceptedResponse(message=RESEND_ACCEPTED)


@router.post("/login", response_model=CurrentUserResponse, dependencies=CSRF)
def login(
    data: LoginRequest, request: Request, response: Response, settings: AuthAccess, db: Database,
) -> CurrentUserResponse:
    count(db, settings, rate_limit.LOGIN_IP, client_ip(request))
    # Reserve a failure slot before verifying, so concurrent guesses cannot
    # exceed the limit; a successful login refunds it. Keyed on the submitted
    # address whether or not an account exists.
    account_key = data.email.strip().lower()
    reserved = count(db, settings, rate_limit.LOGIN_ACCOUNT_FAILURES, account_key)
    try:
        user = users.verify_credentials(db, data.email, data.password, utcnow())
    except HashingBusy:
        raise busy() from None
    if user is None:
        raise api_error(401, "invalid_credentials", "Email or password is incorrect.")
    rate_limit.refund(db, reserved)
    if user.email_verified_at is None:
        raise api_error(403, "email_verification_required", "Verify your email address before signing in.")
    # Session fixation: revoke any session the browser presented, then issue
    # a brand-new token.
    old_token = presented_token(request, settings)
    if old_token:
        sessions.revoke(db, old_token)
    token = sessions.create(db, user.id, utcnow(), settings)
    set_session_cookie(response, settings, token)
    return CurrentUserResponse(user=UserRead.model_validate(user))


@router.post("/logout", status_code=204, dependencies=CSRF)
def logout(request: Request, settings: AuthAccess, db: Database) -> Response:
    token = presented_token(request, settings)
    if token:
        sessions.revoke(db, token)
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response


@router.post("/logout-all", status_code=204, dependencies=CSRF)
def logout_all(user: CurrentUser, settings: AuthAccess, db: Database) -> Response:
    sessions.revoke_all(db, user.id)
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response


@router.get("/me", response_model=CurrentUserResponse)
def me(user: CurrentUser) -> CurrentUserResponse:
    return CurrentUserResponse(user=UserRead.model_validate(user))
