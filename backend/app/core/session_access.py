import os
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}


def require_session_access(request: Request) -> None:
    """A local-development gate, not authentication or proof of ownership."""
    origin = request.headers.get("origin")
    try:
        origin_allowed = not origin or urlsplit(origin).hostname in LOOPBACK_HOSTS
    except ValueError:
        origin_allowed = False
    if (
        os.environ.get("APP_ENV") != "development"
        or os.environ.get("ENABLE_DEV_SESSION_API") != "true"
        or request.client is None
        or request.client.host not in {"127.0.0.1", "::1"}
        or request.url.hostname not in LOOPBACK_HOSTS
        or not origin_allowed
    ):
        raise HTTPException(403, detail={
            "code": "session_api_disabled",
            "message": "Charging session access is disabled.",
        })
