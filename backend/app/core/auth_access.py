"""Access policy for /api/auth: development gate, configuration, CSRF.

Order on every auth request (all before any database access):
1. local-development gate (APP_ENV=development, ENABLE_DEV_AUTH_API=true,
   loopback client, loopback Host, loopback Origin if present) -> 403
2. fail-closed configuration validation -> 503
3. for state-changing requests: CSRF checks -> 403
"""
from typing import Annotated

from fastapi import Depends, HTTPException, Request

from app.core.auth_config import AuthSettings, get_auth_settings
from app.core.config import ConfigurationError
from app.core.local_access import require_local_development

CSRF_HEADER = "X-EVCIQ-CSRF"
CSRF_HEADER_VALUE = "1"


def require_auth_access(request: Request) -> AuthSettings:
    require_local_development(
        request,
        flag="ENABLE_DEV_AUTH_API",
        code="auth_api_disabled",
        message="Authentication is disabled.",
    )
    try:
        return get_auth_settings()
    except ConfigurationError:
        raise HTTPException(503, detail={
            "code": "auth_not_configured",
            "message": "Authentication is not configured.",
        }) from None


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
