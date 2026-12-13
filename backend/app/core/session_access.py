from fastapi import Request

from app.core.local_access import LOOPBACK_HOSTS, require_local_development

__all__ = ["LOOPBACK_HOSTS", "require_session_access"]


def require_session_access(request: Request) -> None:
    """A local-development gate, not authentication or proof of ownership."""
    require_local_development(
        request,
        flag="ENABLE_DEV_SESSION_API",
        code="session_api_disabled",
        message="Charging session access is disabled.",
    )
