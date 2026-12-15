"""Authentication API (Phase 9B backend foundation, local development only).

Every route is behind require_auth_access (router dependency), and every
state-changing route also behind require_csrf, both resolved before the
database dependency. Responses carry Cache-Control: no-store (see
app.main). Bodies never contain password hashes, raw session tokens or
rate-limit identifiers.
"""
import logging
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.core.auth_access import AuthAccess, require_auth_access, require_csrf
from app.core.auth_config import AuthSettings
from app.core.clock import utcnow
from app.core.identity import authenticate_token, presented_session_token, require_session_token
from app.db.session import get_auth_db
from app.models.auth import User
from app.schemas.auth import (
    DELETE_CONFIRMATION, AcceptedResponse, ChangePasswordRequest, CurrentUserResponse, DeleteAccountRequest,
    ForgotPasswordRequest, LoginRequest, PasswordResetResponse, RegisterRequest, ResendVerificationRequest,
    ResetPasswordRequest, UserRead, VerifiedResponse, VerifyEmailRequest,
)
from app.services.auth import account, device, rate_limit, sessions, users, verification
from app.services.auth.email import (
    OutgoingEmail, get_email_sender, password_changed_email, password_reset_email, verification_email,
)
from app.services.auth.passwords import HashingBusy, PasswordPolicyError, check_policy, hash_password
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
FORGOT_ACCEPTED = "If an account exists for this email address, a password reset link has been sent."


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


def deliver(settings: AuthSettings, message: OutgoingEmail, failure: str) -> None:
    try:
        get_email_sender(settings).send(message)
    except Exception:
        # Responses stay generic; never log the message, its link/token or provider details.
        logger.warning(failure)


def send_verification(settings: AuthSettings, email: str, token: str) -> None:
    deliver(settings, verification_email(settings, email, token), "Verification email delivery failed.")


def current_password_incorrect() -> HTTPException:
    return api_error(400, "current_password_incorrect", "Your current password is incorrect.")


def credentials_changed() -> HTTPException:
    return api_error(409, "credentials_changed", "Your account changed while this request was in progress. Sign in again.")


def set_session_cookie(response: Response, settings: AuthSettings, token: str) -> None:
    cookie = settings.cookie
    response.set_cookie(
        cookie.name, token, max_age=int(settings.absolute_timeout.total_seconds()),
        path=cookie.path, domain=cookie.domain, secure=cookie.secure,
        httponly=cookie.httponly, samesite=cookie.samesite,
    )


def device_cookie_name(settings: AuthSettings) -> str:
    return "__Host-evciq_device" if settings.cookie.name.startswith("__Host-") else "evciq_device"


def set_device_cookie(response: Response, settings: AuthSettings, value: str) -> None:
    cookie = settings.cookie
    response.set_cookie(
        device_cookie_name(settings), value, max_age=int(device.DEVICE_COOKIE_MAX_AGE.total_seconds()),
        path=cookie.path, domain=cookie.domain, secure=cookie.secure, httponly=True, samesite=cookie.samesite,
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
def register(data: RegisterRequest, request: Request, background: BackgroundTasks, settings: AuthAccess, db: Database) -> AcceptedResponse:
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
        # After the response, so provider latency does not reveal whether the address was new.
        background.add_task(send_verification, settings, email, result.verification_token)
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
    data: ResendVerificationRequest, request: Request, background: BackgroundTasks, settings: AuthAccess, db: Database,
) -> AcceptedResponse:
    count(db, settings, rate_limit.RESEND_IP, client_ip(request))
    try:
        email = users.normalize_email(data.email)
    except users.InvalidEmail:
        raise api_error(422, "invalid_email", "Enter a valid email address.") from None
    count(db, settings, rate_limit.RESEND_ACCOUNT, email)
    token = verification.resend(db, email, utcnow())
    if token:
        background.add_task(send_verification, settings, email, token)
    return AcceptedResponse(message=RESEND_ACCEPTED)


@router.post("/login", response_model=CurrentUserResponse, dependencies=CSRF)
def login(
    data: LoginRequest, request: Request, response: Response, settings: AuthAccess, db: Database,
) -> CurrentUserResponse:
    ip = client_ip(request)
    count(db, settings, rate_limit.LOGIN_IP, ip)
    # Reserve failure slots before verifying, so concurrent guesses cannot
    # exceed a limit; a successful login refunds them. Keyed on the submitted
    # address whether or not an account exists (no existence disclosure).
    #  - per account and source: a targeted attacker only locks out themselves;
    #  - account-wide (or per known device): caps distributed guessing, while a
    #    browser that has signed in to this account before keeps working.
    account_key = data.email.strip().lower()
    known_device = device.verify(settings.rate_limit_secret, account_key, request.cookies.get(device_cookie_name(settings)))
    reserved = [count(db, settings, rate_limit.LOGIN_ACCOUNT_IP_FAILURES, f"{account_key}\x1f{ip}")]
    if known_device:
        reserved.append(count(db, settings, rate_limit.LOGIN_DEVICE_FAILURES, f"{account_key}\x1f{known_device}"))
    else:
        reserved.append(count(db, settings, rate_limit.LOGIN_ACCOUNT_FAILURES, account_key))
    try:
        credentials = users.verify_credentials(db, data.email, data.password, utcnow())
    except HashingBusy:
        raise busy() from None
    if credentials is None:
        raise api_error(401, "invalid_credentials", "Email or password is incorrect.")
    user = credentials.user
    for hit in reserved:
        rate_limit.refund(db, hit)
    if user.email_verified_at is None:
        raise api_error(403, "email_verification_required", "Verify your email address before signing in.")
    # Session fixation: revoke any session the browser presented, then issue
    # a brand-new token.
    old_token = presented_token(request, settings)
    if old_token:
        sessions.revoke(db, old_token)
    try:
        # Only while the password just verified is still the current one.
        token = sessions.create(db, user.id, utcnow(), settings, expected_password_hash=credentials.password_hash)
    except sessions.StaleCredentials:
        raise api_error(401, "invalid_credentials", "Email or password is incorrect.") from None
    set_session_cookie(response, settings, token)
    if not known_device:
        set_device_cookie(response, settings, device.issue(settings.rate_limit_secret, account_key))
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


@router.post("/forgot-password", status_code=202, response_model=AcceptedResponse, dependencies=CSRF)
def forgot_password(
    data: ForgotPasswordRequest, request: Request, background: BackgroundTasks, settings: AuthAccess, db: Database,
) -> AcceptedResponse:
    count(db, settings, rate_limit.FORGOT_IP, client_ip(request))
    try:
        email = users.normalize_email(data.email)
    except users.InvalidEmail:
        raise api_error(422, "invalid_email", "Enter a valid email address.") from None
    # Keyed on the address whether or not an account exists.
    count(db, settings, rate_limit.FORGOT_ACCOUNT, email)
    requested = account.request_password_reset(db, email, utcnow())
    if requested:
        # Sent after the response, so provider latency does not reveal that the account exists.
        background.add_task(deliver, settings, password_reset_email(settings, requested.email, requested.token),
                            "Password reset email delivery failed.")
    return AcceptedResponse(message=FORGOT_ACCEPTED)


def invalid_reset_token() -> HTTPException:
    return api_error(400, "invalid_reset_token", "This password reset link is invalid, has expired, or was already used.")


@router.post("/reset-password", response_model=PasswordResetResponse, dependencies=CSRF)
def reset_password(
    data: ResetPasswordRequest, request: Request, background: BackgroundTasks, settings: AuthAccess, db: Database,
) -> PasswordResetResponse:
    count(db, settings, rate_limit.RESET_IP, client_ip(request))
    token = parse_token(data.token)
    email = account.reset_target(db, token, utcnow()) if token else None
    if email is None:
        raise invalid_reset_token()
    try:
        check_policy(data.password, email)
        new_hash = hash_password(data.password)
    except PasswordPolicyError as error:
        raise api_error(422, error.code, error.message) from None
    except HashingBusy:
        raise busy() from None
    try:
        email = account.reset_password(db, token, new_hash, utcnow())
    except account.InvalidResetToken:
        raise invalid_reset_token() from None
    background.add_task(deliver, settings, password_changed_email(settings, email), "Password change notification failed.")
    # No automatic sign-in: every session was revoked, including any on this browser.
    return PasswordResetResponse()


@router.post("/change-password", status_code=204, dependencies=CSRF)
def change_password(
    data: ChangePasswordRequest, user: CurrentUser, background: BackgroundTasks, settings: AuthAccess, db: Database,
) -> Response:
    reserved = count(db, settings, rate_limit.CHANGE_PASSWORD_FAILURES, str(user.id))
    try:
        email = account.change_password(db, user.id, data.current_password, data.new_password, utcnow())
    except account.WrongPassword:
        raise current_password_incorrect() from None
    except PasswordPolicyError as error:
        rate_limit.refund(db, reserved)  # the current password was right
        raise api_error(422, error.code, error.message) from None
    except account.CredentialsChanged:
        raise credentials_changed() from None
    except HashingBusy:
        raise busy() from None
    rate_limit.refund(db, reserved)
    background.add_task(deliver, settings, password_changed_email(settings, email), "Password change notification failed.")
    # Every session (this one included) was revoked: sign in again with the new password.
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response


@router.delete("/account", status_code=204, dependencies=CSRF)
def delete_account(data: DeleteAccountRequest, user: CurrentUser, settings: AuthAccess, db: Database) -> Response:
    if data.confirmation != DELETE_CONFIRMATION:
        raise api_error(422, "deletion_not_confirmed", 'Type "DELETE" to confirm.')
    count(db, settings, rate_limit.DELETE_ACCOUNT_FAILURES, str(user.id))
    try:
        account.delete_account(db, user.id, data.password, utcnow())
    except account.WrongPassword:
        raise current_password_incorrect() from None
    except account.CredentialsChanged:
        raise credentials_changed() from None
    except HashingBusy:
        raise busy() from None
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response
