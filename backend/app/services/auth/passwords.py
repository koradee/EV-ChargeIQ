"""Password policy and Argon2id hashing (pwdlib).

Hashing parameters (see backend/README.md, "Password hashing"):
Argon2id, memory 64 MiB, 3 iterations, parallelism 4, 16-byte salt,
32-byte hash. This is the RFC 9106 "second recommended option" and the
argon2-cffi / pwdlib default, and exceeds the OWASP minimums.

Hashing is CPU and memory heavy, so at most HASHING_SLOTS run at once
(bounding peak memory to about HASHING_SLOTS x 64 MiB). Callers run in
FastAPI's thread pool (synchronous routes), so the event loop is never
blocked. Passwords and hashes are never logged.
"""
import threading
import unicodedata
from functools import lru_cache
from pathlib import Path

from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

MIN_LENGTH = 15
MAX_LENGTH = 128
ARGON2_TIME_COST = 3
ARGON2_MEMORY_COST_KIB = 65536
ARGON2_PARALLELISM = 4
HASHING_SLOTS = 2
SLOT_TIMEOUT_SECONDS = 10
BLOCKLIST_PATH = Path(__file__).with_name("data") / "common-passwords.txt"

_hasher = PasswordHash((
    Argon2Hasher(
        time_cost=ARGON2_TIME_COST,
        memory_cost=ARGON2_MEMORY_COST_KIB,
        parallelism=ARGON2_PARALLELISM,
    ),
))
_slots = threading.BoundedSemaphore(HASHING_SLOTS)
_dummy_lock = threading.Lock()
_dummy_hash: str | None = None


class PasswordPolicyError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(code)
        self.code = code
        self.message = message


class HashingBusy(Exception):
    """All hashing slots stayed busy; the request should be retried later."""


def prepare(password: str) -> str:
    """NFKC-normalize so equivalent Unicode input hashes identically.

    No trimming and no truncation: spaces and all Unicode are significant.
    """
    return unicodedata.normalize("NFKC", password)


@lru_cache(maxsize=1)
def _blocklist() -> frozenset[str]:
    with BLOCKLIST_PATH.open(encoding="utf-8") as handle:
        return frozenset(line.rstrip("\n") for line in handle if line.strip())


def check_policy(password: str, email: str | None = None) -> None:
    """Length, blocklist and context checks; no composition rules."""
    if not isinstance(password, str):
        raise PasswordPolicyError("password_invalid", "Password must be text.")
    value = prepare(password)
    if len(value) < MIN_LENGTH:
        raise PasswordPolicyError("password_too_short", f"Password must be at least {MIN_LENGTH} characters.")
    if len(value) > MAX_LENGTH:
        raise PasswordPolicyError("password_too_long", f"Password must be at most {MAX_LENGTH} characters.")
    folded = value.lower()
    compact = "".join(folded.split())
    blocklist = _blocklist()
    if folded in blocklist or compact in blocklist or len(set(compact)) <= 1:
        raise PasswordPolicyError("password_too_common", "This password is too common. Choose a less predictable one.")
    if email:
        local = email.split("@", 1)[0]
        if compact in {email.lower(), local.lower()}:
            raise PasswordPolicyError("password_too_common", "Password must not be your email address.")


def _with_slot(function, *args):
    if not _slots.acquire(timeout=SLOT_TIMEOUT_SECONDS):
        raise HashingBusy()
    try:
        return function(*args)
    finally:
        _slots.release()


def hash_password(password: str) -> str:
    return _with_slot(_hasher.hash, prepare(password))


def verify_password(password: str, password_hash: str) -> tuple[bool, str | None]:
    """Return (valid, replacement_hash). replacement_hash is set when the
    stored hash uses outdated parameters and should be upgraded."""
    try:
        return _with_slot(_hasher.verify_and_update, prepare(password), password_hash)
    except HashingBusy:
        raise
    except Exception:  # malformed stored hash: treat as a failed verification
        return False, None


def _get_dummy_hash() -> str:
    global _dummy_hash
    with _dummy_lock:
        if _dummy_hash is None:
            import secrets
            _dummy_hash = _with_slot(_hasher.hash, secrets.token_urlsafe(32))
        return _dummy_hash


def verify_dummy(password: str) -> None:
    """Spend the same work as a real verification for unknown accounts."""
    dummy = _get_dummy_hash()
    try:
        _with_slot(_hasher.verify, prepare(password), dummy)
    except HashingBusy:
        raise
    except Exception:
        pass
