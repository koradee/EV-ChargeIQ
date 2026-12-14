"""Access-control tests for the charging-session API that need no database.

Most tests use the `no_database` fixture, which fails if anything asks for
the database engine: that proves each rejection happens before any database
access.
"""
from uuid import uuid4

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.api import sessions as sessions_api
from app.core.auth_access import CSRF_HEADER, require_auth_access, require_csrf
from app.core.session_access import require_session_access
from app.db.session import get_db
from app.main import app

ORIGIN = "http://localhost:5173"
CSRF = {CSRF_HEADER: "1"}
HEADERS = {**CSRF, "Origin": ORIGIN}
PAYLOAD = {
    "station_name": "Station", "charged_at": "2026-11-01T10:30:00+05:30",
    "energy_kwh": "10.5", "duration_minutes": 30, "total_cost_inr": "120.00",
}
ROUTES = [
    ("POST", "/api/sessions", PAYLOAD), ("GET", "/api/sessions", None),
    ("GET", f"/api/sessions/{uuid4()}", None), ("DELETE", f"/api/sessions/{uuid4()}", None),
]
MUTATIONS = [route for route in ROUTES if route[0] in {"POST", "DELETE"}]


@pytest.fixture
def journal_env(auth_env, monkeypatch):
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")


def client(host="localhost", client_host="127.0.0.1"):
    return TestClient(app, base_url=f"http://{host}", client=(client_host, 50000))


def calls(dependant) -> list:
    found = []
    for dependency in dependant.dependencies:
        found.append(dependency.call)
        found.extend(calls(dependency))
    return found


def api_routes(routes=None) -> list[APIRoute]:
    """Every APIRoute in the app, including those inside included routers
    (FastAPI wraps included routers; their routes keep the router-level
    dependencies in their dependant)."""
    found = []
    for route in app.routes if routes is None else routes:
        if isinstance(route, APIRoute):
            found.append(route)
        elif hasattr(route, "original_router"):
            found.extend(api_routes(route.original_router.routes))
    return found


def journal_routes() -> list[APIRoute]:
    return [r for r in api_routes() if r.path.startswith("/api/sessions")]


# --- route inspection: fails if a future journal endpoint skips a check ------

def missing_journal_checks(route: APIRoute) -> list[str]:
    """Return the security checks a journal route lacks (empty when compliant)."""
    problems = []
    tree = calls(route.dependant)
    for required in (require_session_access, require_auth_access, sessions_api.reject_owner_overrides,
                     sessions_api.require_journal_user):
        if required not in tree:
            problems.append(f"missing {required.__name__}")
    if route.methods - {"GET", "HEAD", "OPTIONS"} and require_csrf not in tree:
        problems.append("missing require_csrf")
    top = [dependency.call for dependency in route.dependant.dependencies]
    if sessions_api.require_journal_user in top:
        user_position = top.index(sessions_api.require_journal_user)
        for check in (require_session_access, require_auth_access, sessions_api.reject_owner_overrides, require_csrf):
            if check in top and top.index(check) > user_position:
                problems.append(f"{check.__name__} resolves after authentication")
        if get_db in top and top.index(get_db) < user_position:
            problems.append("database opened before authentication")
    return problems


def test_every_journal_route_requires_guard_authentication_and_csrf():
    routes = journal_routes()
    assert {(method, r.path) for r in routes for method in r.methods} >= {
        ("POST", "/api/sessions"), ("GET", "/api/sessions"),
        ("GET", "/api/sessions/{session_id}"), ("DELETE", "/api/sessions/{session_id}"),
    }
    for route in routes:
        assert missing_journal_checks(route) == [], (route.path, route.methods)


def test_route_inspection_flags_an_unprotected_endpoint():
    """The inspection above must fail for a future route that skips checks."""
    from typing import Annotated

    from fastapi import APIRouter, Depends
    from sqlalchemy.orm import Session

    rogue = APIRouter(prefix="/api/sessions")

    @rogue.post("/export")
    def export(db: Annotated[Session, Depends(get_db)]) -> None:  # no auth, no CSRF
        return None

    half = APIRouter(prefix="/api/sessions", dependencies=[Depends(require_session_access), Depends(require_auth_access)])

    @half.delete("/purge")
    def purge(user: sessions_api.JournalUser) -> None:  # authenticated, but no CSRF
        return None

    assert set(missing_journal_checks(rogue.routes[0])) >= {
        "missing require_journal_user", "missing require_csrf", "missing require_auth_access",
    }
    assert set(missing_journal_checks(half.routes[0])) == {"missing reject_owner_overrides", "missing require_csrf"}


def test_journal_user_checks_cookie_before_opening_the_database():
    user_dependencies = [d.call for d in next(
        d for d in journal_routes()[0].dependant.dependencies if d.call is sessions_api.require_journal_user
    ).dependencies]
    assert user_dependencies.index(sessions_api.journal_session_token) < user_dependencies.index(get_db)


def test_journal_database_is_never_used_without_authentication():
    routes = api_routes()
    assert len(routes) >= 11
    for route in routes:
        if get_db in calls(route.dependant):
            assert sessions_api.require_journal_user in calls(route.dependant), route.path


def test_archive_is_not_exposed_over_http():
    paths = [r.path for r in api_routes()]
    assert not any("legacy" in path or "archive" in path for path in paths)
    assert "legacy" not in str(app.openapi()).lower()


# --- guards, each independently ---------------------------------------------

@pytest.mark.parametrize("method,path,body", ROUTES)
def test_production_journal_blocked_before_database(journal_env, monkeypatch, no_database, method, path, body):
    monkeypatch.setenv("APP_ENV", "production")
    with client() as c:
        c.cookies.set("evciq_session", "A" * 43, domain="localhost.local")
        response = c.request(method, path, json=body, headers=HEADERS)
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "session_api_disabled"


def test_journal_flag_required_even_with_auth_enabled(auth_env, monkeypatch, no_database):
    monkeypatch.delenv("ENABLE_DEV_SESSION_API", raising=False)
    with client() as c:
        assert c.get("/api/sessions").json()["detail"]["code"] == "session_api_disabled"


def test_auth_flag_required_for_journal(journal_env, monkeypatch, no_database):
    monkeypatch.setenv("ENABLE_DEV_AUTH_API", "false")
    with client() as c:
        response = c.get("/api/sessions")
    assert response.status_code == 403 and response.json()["detail"]["code"] == "auth_api_disabled"


def test_misconfigured_auth_blocks_journal_before_database(journal_env, monkeypatch, no_database):
    monkeypatch.delenv("AUTH_RATE_LIMIT_SECRET")
    with client() as c:
        response = c.get("/api/sessions")
    assert response.status_code == 503 and response.json()["detail"]["code"] == "auth_not_configured"


@pytest.mark.parametrize("host,client_host,origin", [
    ("public.example", "127.0.0.1", ORIGIN), ("localhost", "203.0.113.1", ORIGIN),
    ("localhost", "127.0.0.1", "https://evil.example"), ("localhost", "127.0.0.1", "null"),
])
def test_non_local_journal_requests_blocked_before_database(journal_env, no_database, host, client_host, origin):
    with client(host, client_host) as c:
        response = c.post("/api/sessions", json=PAYLOAD, headers={**CSRF, "Origin": origin})
    assert response.status_code == 403


# --- authentication ----------------------------------------------------------

@pytest.mark.parametrize("method,path,body", ROUTES)
@pytest.mark.parametrize("cookie", [None, "", "short", "A" * 44, "../" * 15])
def test_missing_or_malformed_cookie_is_401_before_database(journal_env, no_database, method, path, body, cookie):
    with client() as c:
        if cookie is not None:
            c.cookies.set("evciq_session", cookie, domain="localhost.local")
        response = c.request(method, path, json=body, headers=HEADERS)
    assert response.status_code == 401
    assert response.json() == {"detail": {"code": "not_authenticated", "message": "Authentication required."}}


def test_get_does_not_need_csrf_header(journal_env, no_database):
    with client() as c:
        assert c.get("/api/sessions").status_code == 401  # auth, not CSRF, rejects it


def test_absent_origin_is_allowed_by_csrf_policy(journal_env, no_database):
    with client() as c:
        assert c.post("/api/sessions", json=PAYLOAD, headers=CSRF).status_code == 401


# --- CSRF on create and delete ---------------------------------------------------

@pytest.mark.parametrize("method,path,body", MUTATIONS)
@pytest.mark.parametrize("headers", [
    {"Origin": ORIGIN},                                         # custom header missing
    {CSRF_HEADER: "true", "Origin": ORIGIN},                    # wrong value
    {**CSRF, "Origin": "http://localhost:3000"},                # other loopback origin
    {**CSRF, "Origin": "http://127.0.0.1:5173"},                # not the exact configured origin
    {**HEADERS, "Sec-Fetch-Site": "cross-site"},
    {**HEADERS, "Sec-Fetch-Site": "same-site"},
    {**CSRF, "Sec-Fetch-Site": "none"},
])
def test_csrf_rejections_on_journal_mutations(journal_env, no_database, method, path, body, headers):
    with client() as c:
        c.cookies.set("evciq_session", "A" * 43, domain="localhost.local")
        response = c.request(method, path, json=body, headers=headers)
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "csrf_rejected"


@pytest.mark.parametrize("method,path,body", MUTATIONS)
def test_same_origin_fetch_metadata_passes_csrf(journal_env, no_database, method, path, body):
    with client() as c:
        response = c.request(method, path, json=body, headers={**HEADERS, "Sec-Fetch-Site": "same-origin"})
    assert response.status_code == 401  # past CSRF; rejected only for missing sign-in


# --- owner cannot be supplied by the client --------------------------------------

@pytest.mark.parametrize("method,path,body", ROUTES)
@pytest.mark.parametrize("parameter", ["user_id", "owner_id", "USER_ID", "userId", "owner"])
def test_owner_query_parameters_rejected(journal_env, no_database, method, path, body, parameter):
    with client() as c:
        c.cookies.set("evciq_session", "A" * 43, domain="localhost.local")
        response = c.request(method, f"{path}?{parameter}={uuid4()}", json=body, headers=HEADERS)
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "owner_not_accepted"
