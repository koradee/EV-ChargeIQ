"""Email delivery abstraction with development-only adapters.

- `memory`: kept in process memory, for automated tests.
- `dev_outbox`: one file per message in backend/.dev-outbox/ (git-ignored),
  for manual local verification.

No external provider exists yet, and configuration rejects both adapters
outside APP_ENV=development. Message bodies (which contain verification
links) are never logged.
"""
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol
from uuid import uuid4

from app.core.auth_config import AuthSettings, VERIFICATION_TOKEN_TTL
from app.core.clock import utcnow
from app.core.config import ConfigurationError

OUTBOX_DIR = Path(__file__).resolve().parents[3] / ".dev-outbox"


@dataclass(frozen=True)
class OutgoingEmail:
    to: str
    subject: str
    text: str

    def __repr__(self) -> str:  # body holds a bearer token
        return f"OutgoingEmail(subject={self.subject!r})"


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


MEMORY_SENDER = MemoryEmailSender()


def get_email_sender(settings: AuthSettings) -> EmailSender:
    if settings.email_adapter == "memory":
        return MEMORY_SENDER
    if settings.email_adapter == "dev_outbox":
        return DevOutboxEmailSender(OUTBOX_DIR)
    raise ConfigurationError("Authentication email adapter is invalid.")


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
