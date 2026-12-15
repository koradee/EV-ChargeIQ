"""Access policy for /api/auth: environment gate, configuration, CSRF.

Order on every auth request (all before any database access):
1. environment gate -> 403
   - development: APP_ENV=development, ENABLE_DEV_AUTH_API=true, loopback
     client, loopback Host, loopback Origin if present
   - production (off by default): APP_ENV=production AND
     AUTH_PRODUCTION_ENABLED=true
2. fail-closed configuration validation -> 503
3. production only: the Host header must equal the configured origin's
   host and the request must have arrived over HTTPS (directly, or via a
   proxy listed in TRUSTED_PROXIES) -> 403
4. for state-changing requests: CSRF checks -> 403
"""
import os
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, HTTPException, Request

from app.core.auth_config import AuthSettings, get_auth_settings, production_auth_enabled
from app.core.config import ConfigurationError
from app.core.local_access import require_local_development

CSRF_HEADER = "X-EVCIQ-CSRF"
CSRF_HEADER_VALUE = "1"


def configured_settings() -> AuthSettings:
    try:
        return get_auth_settings()
    except ConfigurationError:
        raise HTTPException(503, detail={
            "code": "auth_not_configured",
            "message": "Authentication is not configured.",
        }) from None


def _expected_host(origin: str) -> str:
    return urlsplit(origin).netloc.lower()


def require_production_request(request: Request, settings: AuthSettings) -> None:
    """Production requests must target the configured host over HTTPS."""
    host = request.headers.get("host", "").lower().removesuffix(":443")
    if host != _expected_host(settings.app_origin):
        raise HTTPException(403, detail={"code": "host_not_allowed", "message": "This host is not allowed."})
    if request.url.scheme != "https":
        raise HTTPException(403, detail={"code": "https_required", "message": "HTTPS is required."})


def require_environment_access(request: Request, *, flag: str, code: str, message: str) -> AuthSettings | None:
    """Shared by the auth and journal routers. Returns settings in production."""
    if os.environ.get("APP_ENV") == "production":
        if not production_auth_enabled():
            raise HTTPException(403, detail={"code": code, "message": message})
        settings = configured_settings()
        require_production_request(request, settings)
        return settings
    require_local_development(request, flag=flag, code=code, message=message)
    return None


def require_auth_access(request: Request) -> AuthSettings:
    settings = require_environment_access(
        request, flag="ENABLE_DEV_AUTH_API", code="auth_api_disabled", message="Authentication is disabled.",
    )
    return settings or configured_settings()


AuthAccess = Annotated[AuthSettings, Depends(require_auth_access)]


def _csrf_rejected() -> HTTPException:
    return HTTPException(403, detail={
        "code": "csrf_rejected",
        "message": "The request was rejected by cross-site request protection.",
    })


def require_csrf(request: Request, settings: AuthAccess) -> None:
    """Same-origin protection for state-changing authentication requests.

    - A custom header is required. Browsers cannot add it cross-origin without
      a CORS preflight, and the API grants no CORS at all.
    - When Origin is present it must equal the configured origin exactly;
      'null' and foreign origins are rejected.
    - When Fetch Metadata is present, only same-origin requests are allowed.
    """
    if request.headers.get(CSRF_HEADER) != CSRF_HEADER_VALUE:
        raise _csrf_rejected()
    origin = request.headers.get("origin")
    if origin is not None and origin != settings.app_origin:
        raise _csrf_rejected()
    fetch_site = request.headers.get("sec-fetch-site")
    if fetch_site is not None and fetch_site != "same-origin":
        raise _csrf_rejected()
