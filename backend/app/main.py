from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.auth import router as auth_router
from app.api.health import router as health_router
from app.api.stations import router as stations_router
from app.api.sessions import router as sessions_router

AUTH_PREFIX = "/api/auth"


def is_auth_path(path: str) -> bool:
    return path == AUTH_PREFIX or path.startswith(AUTH_PREFIX + "/")


class NoStoreAuthResponses:
    """Add Cache-Control: no-store to every /api/auth response, errors included.

    Pure ASGI and path-scoped: other routes pass through untouched.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not is_auth_path(scope["path"]):
            await self.app(scope, receive, send)
            return

        async def send_with_no_store(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Cache-Control"] = "no-store"
                headers["Pragma"] = "no-cache"
            await send(message)

        await self.app(scope, receive, send_with_no_store)


app = FastAPI(
    title="EV ChargeIQ API",
    version="0.1.0",
    description="Backend API for EV ChargeIQ.",
)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    """Auth validation errors keep FastAPI's shape but never echo submitted
    values (which could be passwords or tokens). Other routes are unchanged."""
    if is_auth_path(request.url.path):
        errors = [{"type": e.get("type"), "loc": e.get("loc"), "msg": e.get("msg")} for e in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": errors})
    return await request_validation_exception_handler(request, exc)


app.add_middleware(NoStoreAuthResponses)
app.include_router(health_router)
app.include_router(stations_router)
app.include_router(sessions_router)
app.include_router(auth_router)
