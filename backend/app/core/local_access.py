import os
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}
LOOPBACK_CLIENTS = {"127.0.0.1", "::1"}


def is_local_development_request(request: Request, flag: str) -> bool:
    """True only for loopback requests while APP_ENV=development and <flag>=true.

    This is a local-development gate, not authentication. It runs before any
    database access, and never trusts forwarded-IP headers.
    """
    origin = request.headers.get("origin")
    try:
        origin_allowed = not origin or urlsplit(origin).hostname in LOOPBACK_HOSTS
    except ValueError:
        origin_allowed = False
    return (
        os.environ.get("APP_ENV") == "development"
        and os.environ.get(flag) == "true"
        and request.client is not None
        and request.client.host in LOOPBACK_CLIENTS
        and request.url.hostname in LOOPBACK_HOSTS
        and origin_allowed
    )


def require_local_development(request: Request, flag: str, code: str, message: str) -> None:
    if not is_local_development_request(request, flag):
        raise HTTPException(403, detail={"code": code, "message": message})
