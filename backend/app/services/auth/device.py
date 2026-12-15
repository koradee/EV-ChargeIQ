"""Known-device cookies: lockout mitigation for login throttling (OWASP "device cookies").

After a successful sign-in the browser receives an HttpOnly cookie
`<nonce>.<HMAC(secret, nonce, email)>`. It is not a credential: it never
authenticates anyone. It only tells the login throttle that this browser has
signed in to this account before, so an attacker who trips the account-wide
failure limit from many addresses cannot lock the real user out of a browser
they already use. Forged or other-account cookies are simply ignored.

Stateless (no table), keyed with AUTH_RATE_LIMIT_SECRET under a distinct
purpose label, compared in constant time.
"""
import base64
import hashlib
import hmac
import re
import secrets
from datetime import timedelta

DEVICE_COOKIE_MAX_AGE = timedelta(days=180)
_FORMAT = re.compile(r"[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}")


def _mac(secret: bytes, nonce: str, email: str) -> str:
    digest = hmac.new(secret, f"known-device\x1f{nonce}\x1f{email}".encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def issue(secret: bytes, email: str) -> str:
    nonce = secrets.token_urlsafe(16)
    return f"{nonce}.{_mac(secret, nonce, email)}"


def verify(secret: bytes, email: str, value: object) -> str | None:
    """The cookie's nonce if it was issued for this email, else None."""
    if not isinstance(value, str) or not _FORMAT.fullmatch(value):
        return None
    nonce, mac = value.split(".", 1)
    return nonce if hmac.compare_digest(mac, _mac(secret, nonce, email)) else None
