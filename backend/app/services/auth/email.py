"""Email delivery: development adapters and a production-capable Resend adapter.

- `memory`: kept in process memory, for automated tests.
- `dev_outbox`: one file per message in backend/.dev-outbox/ (git-ignored),
  for manual local verification.
- `resend`: HTTPS POST to Resend's documented email API (no SDK needed; the
  existing httpx client is enough). Configured by AUTH_EMAIL_FROM and
  RESEND_API_KEY. Not configured or used live in this phase.

Configuration rejects the development adapters outside APP_ENV=development.
Message bodies (which may contain verification or reset links), API keys and
provider responses are never logged. Delivery failures surface only as a
sanitized EmailDeliveryError.
"""
import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol
from uuid import uuid4

import httpx

from app.core.auth_config import AuthSettings, PASSWORD_RESET_TOKEN_TTL, VERIFICATION_TOKEN_TTL
from app.core.clock import utcnow
from app.core.config import ConfigurationError

OUTBOX_DIR = Path(__file__).resolve().parents[3] / ".dev-outbox"
RESEND_ENDPOINT = "https://api.resend.com/emails"
RESEND_TIMEOUT = httpx.Timeout(10.0, connect=5.0)
USER_AGENT = "ev-chargeiq/0.1"  # Resend rejects requests without a User-Agent
# Bounded retries for temporary failures only. Every attempt reuses the
# message's Idempotency-Key, so a retry after an unseen success cannot send twice.
MAX_ATTEMPTS = 3
RETRY_DELAYS = (0.5, 2.0)  # seconds before attempts 2 and 3
MAX_RETRY_AFTER = 10.0
RETRYABLE_STATUSES = {429, 500, 502, 503, 504}


@dataclass(frozen=True)
class OutgoingEmail:
    to: str
    subject: str
    text: str
    # Lets the provider de-duplicate an accidental resend of the same message.
    idempotency_key: str = field(default_factory=lambda: uuid4().hex)

    def __repr__(self) -> str:  # body may hold a bearer token
        return f"OutgoingEmail(subject={self.subject!r})"


class EmailDeliveryError(Exception):
    """The provider could not accept the message. Never carries secrets or bodies."""


class EmailSender(Protocol):
    def send(self, message: OutgoingEmail) -> None: ...


class MemoryEmailSender:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.messages: list[OutgoingEmail] = []

    def send(self, message: OutgoingEmail) -> None:
        with self._lock:
            self.messages.append(message)

    def clear(self) -> None:
        with self._lock:
            self.messages.clear()


class DevOutboxEmailSender:
    def __init__(self, directory: Path) -> None:
        self.directory = directory

    def send(self, message: OutgoingEmail) -> None:
        self.directory.mkdir(mode=0o700, exist_ok=True)
        name = f"{utcnow().strftime('%Y%m%dT%H%M%S%fZ')}-{uuid4().hex[:8]}.txt"
        content = f"To: {message.to}\nSubject: {message.subject}\n\n{message.text}\n"
        descriptor = os.open(self.directory / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(content)


class ResendEmailSender:
    """Sends through Resend (https://resend.com/docs/api-reference/emails/send-email)."""

    def __init__(self, api_key: str, sender: str, transport: httpx.BaseTransport | None = None,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self._api_key = api_key
        self.sender = sender
        self._transport = transport
        self._sleep = sleep

    def __repr__(self) -> str:  # never print the key
        return f"ResendEmailSender(sender={self.sender!r})"

    def send(self, message: OutgoingEmail) -> None:
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "User-Agent": USER_AGENT,
            "Idempotency-Key": message.idempotency_key,
        }
        payload = {"from": self.sender, "to": [message.to], "subject": message.subject, "text": message.text}
        with httpx.Client(timeout=RESEND_TIMEOUT, transport=self._transport, follow_redirects=False) as client:
            for attempt in range(1, MAX_ATTEMPTS + 1):
                delay = RETRY_DELAYS[min(attempt - 1, len(RETRY_DELAYS) - 1)]
                try:
                    response = client.post(RESEND_ENDPOINT, json=payload, headers=headers)
                except httpx.HTTPError:
                    failure, retryable = "The email provider could not be reached.", True
                else:
                    if 200 <= response.status_code < 300:
                        return
                    failure = f"The email provider rejected the message (HTTP {response.status_code})."
                    retryable = response.status_code in RETRYABLE_STATUSES
                    retry_after = response.headers.get("retry-after", "")
                    if response.status_code == 429 and retry_after.isdigit():
                        delay = min(max(delay, float(retry_after)), MAX_RETRY_AFTER)
                if not retryable or attempt == MAX_ATTEMPTS:
                    raise EmailDeliveryError(failure)
                self._sleep(delay)


MEMORY_SENDER = MemoryEmailSender()


def get_email_sender(settings: AuthSettings) -> EmailSender:
    if settings.email_adapter == "memory":
        return MEMORY_SENDER
    if settings.email_adapter == "dev_outbox":
        return DevOutboxEmailSender(OUTBOX_DIR)
    if settings.email_adapter == "resend" and settings.resend_api_key and settings.email_from:
        return ResendEmailSender(settings.resend_api_key, settings.email_from)
    raise ConfigurationError("Authentication email adapter is invalid.")


def _minutes(ttl) -> int:
    return int(ttl.total_seconds() // 60)


def verification_email(settings: AuthSettings, to: str, token: str) -> OutgoingEmail:
    # Built from the configured trusted origin, never the request Host header.
    # The token sits in the URL fragment, so browsers never send it to servers
    # or put it in Referer headers or access logs.
    link = f"{settings.app_origin}/verify-email#token={token}"
    hours = int(VERIFICATION_TOKEN_TTL.total_seconds() // 3600)
    text = (
        "Confirm your email address for EV ChargeIQ by opening this link:\n\n"
        f"{link}\n\n"
        f"The link expires in {hours} hours and can be used once.\n"
        "If you did not create an account, you can ignore this message."
    )
    return OutgoingEmail(to=to, subject="Confirm your EV ChargeIQ email address", text=text)


def password_reset_email(settings: AuthSettings, to: str, token: str) -> OutgoingEmail:
    link = f"{settings.app_origin}/reset-password#token={token}"
    text = (
        "Someone asked to reset the password for your EV ChargeIQ account.\n\n"
        f"To choose a new password, open this link:\n\n{link}\n\n"
        f"The link expires in {_minutes(PASSWORD_RESET_TOKEN_TTL)} minutes and can be used once. "
        "Resetting your password signs you out everywhere.\n"
        "If you didn't ask for this, ignore this message: your password stays the same."
    )
    return OutgoingEmail(to=to, subject="Reset your EV ChargeIQ password", text=text)


def password_changed_email(settings: AuthSettings, to: str) -> OutgoingEmail:
    text = (
        "The password for your EV ChargeIQ account was just changed, and every device was signed out.\n\n"
        "If this was you, there's nothing else to do.\n"
        f"If it wasn't, reset your password now: {settings.app_origin}/forgot-password"
    )
    return OutgoingEmail(to=to, subject="Your EV ChargeIQ password was changed", text=text)
