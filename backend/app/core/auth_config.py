"""Central, fail-closed authentication configuration.

Every value is read from the environment on each call (like the station
settings) and validated here; nothing outside this module decides cookie
names, cookie security or which email adapter is allowed. Error messages
never include environment values.
"""
import os
from dataclasses import dataclass, field
import re
from datetime import timedelta
from typing import Literal
from urllib.parse import urlsplit

from app.core.config import ConfigurationError
from app.core.local_access import LOOPBACK_HOSTS

DEV_COOKIE_NAME = "evciq_session"
PRODUCTION_COOKIE_NAME = "__Host-evciq_session"
VERIFICATION_TOKEN_TTL = timedelta(hours=24)
PASSWORD_RESET_TOKEN_TTL = timedelta(minutes=30)
MAX_IDLE_DAYS = 7
MAX_ABSOLUTE_DAYS = 30
MIN_RATE_LIMIT_SECRET_LENGTH = 32
DEVELOPMENT_EMAIL_ADAPTERS = {"dev_outbox", "memory"}
PRODUCTION_EMAIL_ADAPTERS = {"resend"}
EMAIL_ADAPTERS = DEVELOPMENT_EMAIL_ADAPTERS | PRODUCTION_EMAIL_ADAPTERS
PLACEHOLDER_PREFIX = "replace-"


@dataclass(frozen=True)
class CookieSettings:
    name: str
    secure: bool
    path: str = "/"
    httponly: bool = True
    samesite: Literal["strict"] = "strict"
    domain: None = None


@dataclass(frozen=True)
class AuthSettings:
    app_origin: str
    idle_timeout: timedelta
    absolute_timeout: timedelta
    rate_limit_secret: bytes
    email_adapter: str
    cookie: CookieSettings
    # Only for the "resend" adapter: the sender ("Name <address>") and API key.
    email_from: str | None = None
    resend_api_key: str | None = field(default=None, repr=False)

    def __repr__(self) -> str:  # never print secrets
        return f"AuthSettings(app_origin={self.app_origin!r}, cookie={self.cookie.name!r}, email_adapter={self.email_adapter!r})"


def normalize_origin(raw: str) -> str:
    """Return an exact 'scheme://host[:port]' origin or raise ValueError."""
    parts = urlsplit(raw.strip())
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise ValueError("origin")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("origin")
    if parts.path not in {"", "/"}:
        raise ValueError("origin")
    host = parts.hostname.lower()
    port = parts.port  # raises ValueError when invalid
    if ":" in host:
        host = f"[{host}]"
    default_port = 443 if parts.scheme == "https" else 80
    suffix = f":{port}" if port and port != default_port else ""
    return f"{parts.scheme}://{host}{suffix}"


def cookie_settings_for(origin: str, app_env: str | None) -> CookieSettings:
    """Derive cookie attributes from the trusted origin.

    HTTPS origins use the production '__Host-' profile. Plain HTTP is accepted
    only for loopback origins during explicitly enabled local development.
    """
    parts = urlsplit(origin)
    if parts.scheme == "https":
        cookie = CookieSettings(name=PRODUCTION_COOKIE_NAME, secure=True)
    elif app_env == "development" and parts.hostname in LOOPBACK_HOSTS:
        cookie = CookieSettings(name=DEV_COOKIE_NAME, secure=False)
    else:
        raise ConfigurationError("Authentication cookies require HTTPS outside loopback development.")
    validate_cookie_settings(cookie)
    return cookie


def validate_cookie_settings(cookie: CookieSettings) -> None:
    if not cookie.httponly or cookie.samesite != "strict" or cookie.path != "/" or cookie.domain is not None:
        raise ConfigurationError("Authentication cookie configuration is invalid.")
    if cookie.name.startswith("__Host-") and not cookie.secure:
        raise ConfigurationError("Authentication cookie configuration is invalid.")
    if cookie.name not in {DEV_COOKIE_NAME, PRODUCTION_COOKIE_NAME}:
        raise ConfigurationError("Authentication cookie configuration is invalid.")


_ADDRESS = r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+"
_SENDER = re.compile(rf"(?:[^<>\r\n\x00]{{1,64}} <{_ADDRESS}>|{_ADDRESS})")


def validate_email_adapter(adapter: str, app_env: str | None) -> None:
    """Development adapters (memory, dev_outbox) never run outside development;
    production may only use a real provider."""
    if adapter not in EMAIL_ADAPTERS:
        raise ConfigurationError("Authentication email adapter is invalid.")
    if app_env != "development" and adapter not in PRODUCTION_EMAIL_ADAPTERS:
        raise ConfigurationError("Development email adapters are not allowed here.")


def provider_email_settings() -> tuple[str, str]:
    """Sender and API key for the Resend adapter, validated without echoing values."""
    sender = os.environ.get("AUTH_EMAIL_FROM", "").strip()
    key = os.environ.get("RESEND_API_KEY", "").strip()
    if not _SENDER.fullmatch(sender) or "example.com" in sender.lower():
        raise ConfigurationError("Production email sender address is invalid.")
    if len(key) < 10 or key.startswith(PLACEHOLDER_PREFIX) or not key.isascii() or not key.isprintable() or " " in key:
        raise ConfigurationError("Production email provider key is invalid.")
    return sender, key


def _days(name: str, default: int, maximum: int) -> timedelta:
    raw = os.environ.get(name, str(default)).strip()
    if not raw.isdigit() or not 1 <= int(raw) <= maximum:
        raise ConfigurationError("Authentication session lifetime is invalid.")
    return timedelta(days=int(raw))


TLS_SSLMODES = {"require", "verify-ca", "verify-full"}


def production_auth_enabled() -> bool:
    """Production authentication needs BOTH settings; neither alone enables it."""
    return os.environ.get("APP_ENV") == "production" and os.environ.get("AUTH_PRODUCTION_ENABLED") == "true"


def validate_production_database() -> None:
    """Remote production databases must be reached over TLS."""
    from app.db.session import get_database_url  # local import: app.db imports this module

    url = get_database_url()
    host = (url.host or "").lower()
    remote = bool(host) and host not in LOOPBACK_HOSTS and not host.startswith("/")
    if remote and url.query.get("sslmode") not in TLS_SSLMODES:
        raise ConfigurationError("Production database connections must use TLS.")


def get_auth_settings() -> AuthSettings:
    app_env = os.environ.get("APP_ENV")
    if app_env == "development":
        production = False
    elif production_auth_enabled():
        production = True
    else:
        # Disabled unless explicitly enabled; a production cookie profile or
        # email provider alone never enables authentication.
        raise ConfigurationError("Authentication is not enabled in this environment.")

    try:
        origin = normalize_origin(os.environ.get("AUTH_APP_ORIGIN", ""))
    except ValueError:
        raise ConfigurationError("Authentication application origin is invalid.") from None
    if production:
        if urlsplit(origin).scheme != "https" or urlsplit(origin).hostname in LOOPBACK_HOSTS:
            raise ConfigurationError("Production authentication requires a public HTTPS origin.")
        validate_production_database()
        from app.core.proxy import trusted_proxies
        trusted_proxies()  # invalid TRUSTED_PROXIES fails closed

    idle = _days("AUTH_SESSION_IDLE_DAYS", MAX_IDLE_DAYS, MAX_IDLE_DAYS)
    absolute = _days("AUTH_SESSION_ABSOLUTE_DAYS", MAX_ABSOLUTE_DAYS, MAX_ABSOLUTE_DAYS)
    if idle > absolute:
        raise ConfigurationError("Authentication session lifetime is invalid.")

    secret = os.environ.get("AUTH_RATE_LIMIT_SECRET", "")
    if (
        len(secret) < MIN_RATE_LIMIT_SECRET_LENGTH
        or secret.startswith(PLACEHOLDER_PREFIX)
        or not secret.isascii()
        or not secret.isprintable()
    ):
        raise ConfigurationError("Authentication rate-limit secret is invalid.")

    adapter = os.environ.get("AUTH_EMAIL_ADAPTER", "").strip()
    validate_email_adapter(adapter, app_env)
    email_from = resend_api_key = None
    if adapter == "resend":
        email_from, resend_api_key = provider_email_settings()

    return AuthSettings(
        app_origin=origin,
        idle_timeout=idle,
        absolute_timeout=absolute,
        rate_limit_secret=secret.encode("ascii"),
        email_adapter=adapter,
        cookie=cookie_settings_for(origin, app_env),
        email_from=email_from,
        resend_api_key=resend_api_key,
    )
