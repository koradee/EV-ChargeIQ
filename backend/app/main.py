import logging
import os

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.api.auth import router as auth_router
from app.api.health import router as health_router
from app.api.stations import router as stations_router
from app.api.sessions import router as sessions_router
from app.core.http_security import (
    BodySizeLimitMiddleware, NoStoreMiddleware, RequestIdMiddleware, SecurityHeadersMiddleware,
    install_access_log_filter, request_id, security_headers,
)
from app.core.proxy import TrustedProxyMiddleware

AUTH_PREFIX = "/api/auth"
logger = logging.getLogger("app.errors")


def is_auth_path(path: str) -> bool:
    return path == AUTH_PREFIX or path.startswith(AUTH_PREFIX + "/")


def create_app() -> FastAPI:
    production = os.environ.get("APP_ENV") == "production"
    application = FastAPI(
        title="EV ChargeIQ API",
        version="0.1.0",
        description="Backend API for EV ChargeIQ.",
        # The interactive docs and schema are development aids only.
        docs_url=None if production else "/docs",
        redoc_url=None if production else "/redoc",
        openapi_url=None if production else "/openapi.json",
    )

    @application.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError):
        """Auth validation errors keep FastAPI's shape but never echo submitted
        values (which could be passwords or tokens). Other routes are unchanged."""
        if is_auth_path(request.url.path):
            errors = [{"type": e.get("type"), "loc": e.get("loc"), "msg": e.get("msg")} for e in exc.errors()]
            return JSONResponse(status_code=422, content={"detail": errors})
        return await request_validation_exception_handler(request, exc)

    @application.exception_handler(Exception)
    async def unexpected_error_handler(request: Request, exc: Exception):
        """Sanitized 500: no exception text (which can contain SQL or values),
        just a request id to correlate with the server log."""
        rid = request_id(request.scope)
        logger.error("Unhandled %s on %s %s (request %s)", type(exc).__name__, request.method, request.url.path, rid)
        return JSONResponse(
            status_code=500,
            content={"detail": {"code": "internal_error", "message": "Something went wrong.", "request_id": rid}},
            headers={"Cache-Control": "no-store", "X-Request-ID": rid or "", **security_headers(request.scope)},
        )

    # Starlette wraps in reverse order: the last added runs first. Effective
    # order: request id -> trusted proxy -> security headers -> body limit -> no-store.
    application.add_middleware(NoStoreMiddleware)
    application.add_middleware(BodySizeLimitMiddleware)
    application.add_middleware(SecurityHeadersMiddleware)
    application.add_middleware(TrustedProxyMiddleware)
    application.add_middleware(RequestIdMiddleware)
    application.include_router(health_router)
    application.include_router(stations_router)
    application.include_router(sessions_router)
    application.include_router(auth_router)
    install_access_log_filter()
    return application


app = create_app()
