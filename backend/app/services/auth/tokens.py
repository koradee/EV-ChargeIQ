"""Random bearer tokens: 32 bytes from `secrets`, stored only as SHA-256.

Lookups are by hash, so the raw token is never compared against stored data
and never reaches the database. Malformed input is rejected before any query.
"""
import hashlib
import re
import secrets

TOKEN_BYTES = 32
_TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}")  # base64url of 32 bytes, unpadded


def new_token() -> str:
    return secrets.token_urlsafe(TOKEN_BYTES)


def hash_token(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


def parse_token(raw: object) -> str | None:
    if isinstance(raw, str) and _TOKEN_PATTERN.fullmatch(raw):
        return raw
    return None
