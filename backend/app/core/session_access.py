from fastapi import Request

from app.core.auth_access import require_environment_access
from app.core.local_access import LOOPBACK_HOSTS

__all__ = ["LOOPBACK_HOSTS", "require_session_access"]


def require_session_access(request: Request) -> None:
    """Journal gate: loopback-only development, or explicitly enabled production
    (same switch, host and HTTPS checks as authentication). Not ownership:
    every journal route also requires a signed-in user."""
    require_environment_access(
        request,
        flag="ENABLE_DEV_SESSION_API",
        code="session_api_disabled",
        message="Charging session access is disabled.",
    )
