from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

# Generous transport bounds only; the real email and password rules live in
# the services so they can return structured errors without echoing input.
MAX_EMAIL_INPUT = 320
MAX_PASSWORD_INPUT = 1024


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)


class RegisterRequest(_Strict):
    email: str = Field(max_length=MAX_EMAIL_INPUT)
    password: str = Field(max_length=MAX_PASSWORD_INPUT, repr=False)


class LoginRequest(_Strict):
    email: str = Field(max_length=MAX_EMAIL_INPUT)
    password: str = Field(max_length=MAX_PASSWORD_INPUT, repr=False)


class VerifyEmailRequest(_Strict):
    token: str = Field(max_length=128, repr=False)


class ResendVerificationRequest(_Strict):
    email: str = Field(max_length=MAX_EMAIL_INPUT)


class ForgotPasswordRequest(_Strict):
    email: str = Field(max_length=MAX_EMAIL_INPUT)


class ResetPasswordRequest(_Strict):
    token: str = Field(max_length=128, repr=False)
    password: str = Field(max_length=MAX_PASSWORD_INPUT, repr=False)


class ChangePasswordRequest(_Strict):
    current_password: str = Field(max_length=MAX_PASSWORD_INPUT, repr=False)
    new_password: str = Field(max_length=MAX_PASSWORD_INPUT, repr=False)


DELETE_CONFIRMATION = "DELETE"


class DeleteAccountRequest(_Strict):
    password: str = Field(max_length=MAX_PASSWORD_INPUT, repr=False)
    # Must be exactly "DELETE": a deliberate, typed confirmation.
    confirmation: str = Field(max_length=32)


class PasswordResetResponse(BaseModel):
    status: str = "password_reset"


class AcceptedResponse(BaseModel):
    status: str = "accepted"
    message: str


class VerifiedResponse(BaseModel):
    status: str = "verified"


class UserRead(BaseModel):
    """Public user fields only: never the password hash or session data."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: str
    email_verified_at: datetime | None
    created_at: datetime


class CurrentUserResponse(BaseModel):
    user: UserRead
