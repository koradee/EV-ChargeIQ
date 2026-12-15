"""Phase 9F security regression tests that need no database.

Covers trusted-proxy handling, the production access policy, request body
limits, security headers, private-response caching, request ids, sanitized
errors, log redaction, readiness, station abuse protection, email retries,
known-device cookies, CORS and method restrictions.
"""
import logging
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core import auth_config, proxy
from app.core.auth_access import CSRF_HEADER
from app.core.config import ConfigurationError
from app.core.http_security import MAX_API_BODY_BYTES, AccessLogQueryFilter
from app.db import session as database
from app.main import app, create_app
from app.services import open_charge_map
from app.services import station_protection as protection
from app.services.auth import device
from app.services.auth import email as email_service

ORIGIN = "http://localhost:5173"
PROD_ORIGIN = "https://app.evchargeiq.test"
CSRF = {CSRF_HEADER: "1", "Origin": ORIGIN}
SECRET_KEY = "re_unit_test_key_never_logged_1234"
LOGIN = {"email": "a@example.com", "password": "x" * 20}


def client(base_url="http://localhost", peer="127.0.0.1", target=app):
    return TestClient(target, base_url=base_url, client=(peer, 50000))


@pytest.fixture
def production_env(auth_env, monkeypatch):
    """A complete, valid production configuration (nothing here is real)."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AUTH_PRODUCTION_ENABLED", "true")
    monkeypatch.setenv("AUTH_APP_ORIGIN", PROD_ORIGIN)
    monkeypatch.setenv("AUTH_EMAIL_ADAPTER", "resend")
    monkeypatch.setenv("AUTH_EMAIL_FROM", "EV ChargeIQ <noreply@mail.evchargeiq.test>")
    monkeypatch.setenv("RESEND_API_KEY", SECRET_KEY)
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://app:pw@db.internal:5432/evciq?sslmode=verify-full")
    monkeypatch.delenv("TRUSTED_PROXIES", raising=False)


# --- trusted proxies ----------------------------------------------------------

NETS = proxy.parse_trusted_proxies("10.0.0.0/8, 127.0.0.1")


@pytest.mark.parametrize("peer,chain,expected", [
    ("198.51.100.7", ["1.2.3.4"], "198.51.100.7"),                      # untrusted peer: header ignored
    ("10.0.0.5", ["203.0.113.9"], "203.0.113.9"),                        # one trusted proxy
    ("10.0.0.5", ["6.6.6.6", "203.0.113.9"], "203.0.113.9"),             # client-prepended value ignored
    ("10.0.0.5", ["203.0.113.9", "10.0.0.9"], "203.0.113.9"),            # chain of trusted proxies
    ("10.0.0.5", ["203.0.113.9", "not-an-ip"], "10.0.0.5"),              # malformed chain: use the peer
    ("10.0.0.5", [], "10.0.0.5"),
    ("10.0.0.5", ["10.0.0.7", "10.0.0.9"], "10.0.0.7"),                  # all trusted: left-most
])
def test_client_ip_resolution(peer, chain, expected):
    assert proxy.resolve_client(peer, chain, NETS) == expected


@pytest.mark.parametrize("raw", ["not-an-ip", "10.0.0.0/33", "0.0.0.0/0", "::/0"])
def test_invalid_or_wildcard_trusted_proxies_fail_closed(raw):
    proxy.parse_trusted_proxies.cache_clear()
    with pytest.raises(ConfigurationError):
        proxy.parse_trusted_proxies(raw)


def test_forwarded_headers_are_ignored_by_default(auth_env, no_database, monkeypatch):
    monkeypatch.delenv("TRUSTED_PROXIES", raising=False)
    with client() as c:
        # The loopback peer stays the client: the forged header neither helps nor hurts.
        response = c.get("/api/auth/me", headers={"X-Forwarded-For": "203.0.113.9", "X-Forwarded-Proto": "https"})
    assert response.status_code == 401


def test_trusted_proxy_forwards_the_real_client(auth_env, no_database, monkeypatch):
    monkeypatch.setenv("TRUSTED_PROXIES", "127.0.0.1")
    with client() as c:
        # The local proxy says the client is public: the loopback-only dev gate now refuses.
        response = c.get("/api/auth/me", headers={"X-Forwarded-For": "203.0.113.9"})
    assert response.status_code == 403 and response.json()["detail"]["code"] == "auth_api_disabled"


# --- production access policy -----------------------------------------------------

@pytest.mark.parametrize("path,code", [("/api/auth/me", "auth_api_disabled"), ("/api/sessions", "session_api_disabled")])
def test_production_is_disabled_unless_explicitly_enabled(production_env, monkeypatch, no_database, path, code):
    monkeypatch.delenv("AUTH_PRODUCTION_ENABLED")
    with client(PROD_ORIGIN) as c:
        response = c.get(path)
    assert response.status_code == 403 and response.json()["detail"]["code"] == code


@pytest.mark.parametrize("key,value", [
    ("AUTH_APP_ORIGIN", "http://app.evchargeiq.test"), ("AUTH_APP_ORIGIN", "https://localhost"),
    ("AUTH_EMAIL_ADAPTER", "dev_outbox"), ("AUTH_EMAIL_ADAPTER", "memory"), ("RESEND_API_KEY", ""),
    ("AUTH_RATE_LIMIT_SECRET", "short"), ("DATABASE_URL", "postgresql+psycopg://app:pw@db.internal/evciq"),
    ("DATABASE_URL", "postgresql+psycopg://app:pw@db.internal/evciq?sslmode=prefer"), ("TRUSTED_PROXIES", "0.0.0.0/0"),
])
def test_incomplete_production_configuration_fails_closed_before_database(production_env, monkeypatch, no_database, key, value):
    monkeypatch.setenv(key, value)
    proxy.parse_trusted_proxies.cache_clear()
    with pytest.raises(ConfigurationError):
        auth_config.get_auth_settings()
    with client(PROD_ORIGIN) as c:
        response = c.get("/api/auth/me")
    assert response.status_code == 503 and response.json()["detail"]["code"] == "auth_not_configured"
    assert SECRET_KEY not in response.text


def test_valid_production_configuration_uses_host_prefixed_secure_cookies(production_env):
    settings = auth_config.get_auth_settings()
    assert settings.cookie == auth_config.CookieSettings(name="__Host-evciq_session", secure=True)
    assert settings.email_adapter == "resend" and SECRET_KEY not in repr(settings)


def test_local_production_database_does_not_need_tls(production_env, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://app:pw@127.0.0.1:5432/evciq")
    auth_config.get_auth_settings()


@pytest.mark.parametrize("base_url,peer,headers,proxies,expected", [
    ("https://evil.example", "203.0.113.5", {}, "", "host_not_allowed"),                     # wrong Host
    ("http://app.evchargeiq.test", "203.0.113.5", {}, "", "https_required"),                 # plain HTTP
    ("http://app.evchargeiq.test", "203.0.113.5", {"X-Forwarded-Proto": "https"}, "", "https_required"),  # forged proto
    ("http://app.evchargeiq.test", "10.0.0.2", {"X-Forwarded-Proto": "https"}, "10.0.0.0/8", None),      # trusted proxy
    ("https://app.evchargeiq.test", "203.0.113.5", {}, "", None),                            # direct TLS
])
def test_production_requests_must_use_the_configured_host_over_https(production_env, monkeypatch, no_database, base_url, peer, headers, proxies, expected):
    monkeypatch.setenv("TRUSTED_PROXIES", proxies)
    proxy.parse_trusted_proxies.cache_clear()
    with client(base_url, peer) as c:
        response = c.get("/api/auth/me", headers=headers)
    if expected:
        assert response.status_code == 403 and response.json()["detail"]["code"] == expected
    else:
        assert response.status_code == 401  # past every gate; only the sign-in is missing


def test_production_csrf_requires_the_exact_https_origin(production_env, no_database):
    with client(PROD_ORIGIN) as c:
        for origin in ("http://app.evchargeiq.test", "https://evil.example", "null"):
            response = c.post("/api/auth/login", json=LOGIN, headers={CSRF_HEADER: "1", "Origin": origin})
            assert response.status_code == 403 and response.json()["detail"]["code"] == "csrf_rejected"


def test_production_hides_api_docs(production_env):
    with client(PROD_ORIGIN, target=create_app()) as c:
        assert [c.get(path).status_code for path in ("/docs", "/redoc", "/openapi.json")] == [404, 404, 404]


# --- request limits, methods and CORS ---------------------------------------------

@pytest.mark.parametrize("path", ["/api/auth/login", "/api/auth/register", "/api/sessions", "/api/auth/reset-password"])
def test_oversized_bodies_are_rejected_before_parsing(auth_env, no_database, path):
    body = '{"padding": "' + "x" * (MAX_API_BODY_BYTES + 1) + '"}'
    with client() as c:
        response = c.post(path, content=body, headers={**CSRF, "Content-Type": "application/json"})
    assert response.status_code == 413 and response.json()["detail"]["code"] == "request_too_large"


def test_streamed_oversized_bodies_are_rejected(auth_env, no_database):
    def chunks():
        for _ in range(40):
            yield b"x" * 1024
    with client() as c:
        response = c.post("/api/auth/login", content=chunks(), headers={**CSRF, "Content-Type": "application/json"})
    assert response.status_code == 413


def test_normal_requests_are_unaffected_by_the_limit(auth_env, no_database):
    # A large-but-legal body passes the size check and reaches the CSRF check.
    with client() as c:
        response = c.post("/api/auth/login", json={"email": "a@example.com", "password": "p" * 1024, "pad": "x" * 8000},
                          headers={"Origin": ORIGIN})
    assert response.status_code == 403 and response.json()["detail"]["code"] == "csrf_rejected"


@pytest.mark.parametrize("method,path", [("GET", "/api/auth/login"), ("PUT", "/api/sessions"), ("PATCH", "/api/auth/account"), ("POST", "/api/stations")])
def test_wrong_methods_are_refused(auth_env, no_database, method, path):
    with client() as c:
        assert c.request(method, path, headers=CSRF).status_code == 405


@pytest.mark.parametrize("path", ["/api/auth/login", "/api/sessions", "/api/stations"])
def test_no_credentialed_cors(auth_env, no_database, path):
    with client() as c:
        response = c.options(path, headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-credentials" not in response.headers


# --- headers, caching, request ids, errors, logs --------------------------------------

def test_api_security_headers(auth_env, no_database):
    with client() as c:
        for response in (c.get("/health"), c.get("/api/auth/me"), c.get("/api/sessions")):
            assert response.headers["x-content-type-options"] == "nosniff"
            assert response.headers["referrer-policy"] == "no-referrer"
            assert response.headers["x-frame-options"] == "DENY"
            assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
            assert "strict-transport-security" not in response.headers  # never on plain HTTP


def test_hsts_only_on_production_https(production_env, no_database):
    with client(PROD_ORIGIN) as c:
        assert c.get("/health").headers["strict-transport-security"] == "max-age=31536000"
    with client("http://app.evchargeiq.test") as c:
        assert "strict-transport-security" not in c.get("/health").headers


def test_development_docs_keep_working(auth_env):
    with client() as c:
        docs = c.get("/docs")
    assert docs.status_code == 200 and "content-security-policy" not in docs.headers
    assert docs.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("path", ["/api/sessions", "/api/auth/me"])
def test_private_responses_are_never_cached(auth_env, no_database, path):
    with client() as c:
        assert c.get(path).headers["cache-control"] == "no-store"


@pytest.mark.parametrize("incoming,kept", [(None, False), ("abc12345-req", True), ("bad id", False), ("x" * 65, False), ("evil\r\nX: y", False)])
def test_request_ids(incoming, kept):
    with client() as c:
        response = c.get("/health", headers={"X-Request-ID": incoming} if incoming and "\n" not in incoming else {})
    rid = response.headers["x-request-id"]
    assert len(rid) >= 8
    if kept:
        assert rid == incoming


def test_unexpected_errors_are_sanitized_and_correlated(caplog):
    caplog.set_level(logging.DEBUG)
    broken = create_app()

    def boom():
        raise RuntimeError("SECRET connection string postgresql://u:pw@db/x")
    broken.add_api_route("/boom", boom)
    with TestClient(broken, raise_server_exceptions=False) as c:
        response = c.get("/boom?token=SECRET", headers={"X-Request-ID": "trace-12345"})
    assert response.status_code == 500
    assert response.json() == {"detail": {"code": "internal_error", "message": "Something went wrong.", "request_id": "trace-12345"}}
    assert response.headers["x-content-type-options"] == "nosniff" and response.headers["cache-control"] == "no-store"
    server_logs = "\n".join(r.getMessage() for r in caplog.records if not r.name.startswith(("httpx", "httpcore")))
    assert "SECRET" not in response.text and "SECRET" not in server_logs
    assert "RuntimeError" in server_logs and "trace-12345" in server_logs


def test_access_log_query_strings_are_redacted():
    record = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
                               ("127.0.0.1:5000", "GET", "/api/stations?latitude=18.52&longitude=73.85", "1.1", 200), None)
    AccessLogQueryFilter().filter(record)
    assert record.getMessage() == '127.0.0.1:5000 - "GET /api/stations HTTP/1.1" 200'
    assert any(isinstance(f, AccessLogQueryFilter) for f in logging.getLogger("uvicorn.access").filters)


def test_readiness_reveals_nothing(monkeypatch):
    def unreachable():
        raise ConfigurationError("Database is not configured.")
    monkeypatch.setattr(database, "get_engine", unreachable)
    with client() as c:
        response = c.get("/health/ready")
    assert response.status_code == 503 and response.json() == {"status": "unavailable"}
    engine = MagicMock()
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    with client() as c:
        assert c.get("/health/ready").json() == {"status": "ready"}


# --- public station endpoint --------------------------------------------------------

@pytest.fixture
def stations_api(monkeypatch):
    monkeypatch.setenv("OPEN_CHARGE_MAP_API_KEY", "test-key")
    calls = []
    behaviour = {"status": 200}

    def handler(request):
        calls.append(request)
        return httpx.Response(behaviour["status"], json=[] if behaviour["status"] == 200 else {})

    async def mock_client():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
            yield http_client
    app.dependency_overrides[open_charge_map.get_http_client] = mock_client
    try:
        yield calls, behaviour
    finally:
        app.dependency_overrides.pop(open_charge_map.get_http_client, None)


def test_identical_searches_are_cached_and_labelled(stations_api):
    calls, _ = stations_api
    with client() as c:
        first = c.get("/api/stations?latitude=18.52&longitude=73.85")
        second = c.get("/api/stations?latitude=18.52&longitude=73.85")
        other = c.get("/api/stations?latitude=18.52&longitude=73.85&radius_km=5")
    assert len(calls) == 2
    assert (first.headers["x-cache"], second.headers["x-cache"], other.headers["x-cache"]) == ("MISS", "HIT", "MISS")
    assert second.json() == first.json() == {"stations": [], "count": 0} and "age" in second.headers


def test_provider_failures_are_not_cached(stations_api):
    calls, behaviour = stations_api
    behaviour["status"] = 503
    with client() as c:
        assert c.get("/api/stations?latitude=1&longitude=1").status_code >= 500
        behaviour["status"] = 200
        assert c.get("/api/stations?latitude=1&longitude=1").status_code == 200
    assert len(calls) == 2


def test_station_searches_are_rate_limited_per_client(stations_api):
    with client() as c, client(peer="::1") as other:
        statuses = [c.get(f"/api/stations?latitude={i}&longitude=1").status_code for i in range(11)]
        assert statuses == [200] * 10 + [429]
        limited = c.get("/api/stations?latitude=50&longitude=1")
        assert int(limited.headers["retry-after"]) >= 1 and limited.json()["detail"]["code"] == "rate_limited"
        assert other.get("/api/stations?latitude=1&longitude=1").status_code == 200  # separate bucket


def test_concurrent_provider_calls_are_capped(stations_api, monkeypatch):
    monkeypatch.setattr(protection.PROVIDER_GATE, "limit", 0)
    with client() as c:
        response = c.get("/api/stations?latitude=1&longitude=1")
    assert response.status_code == 503 and response.json()["detail"]["code"] == "station_search_busy"
    assert response.headers["retry-after"] == "2"


def test_token_bucket_refills_and_bounds_memory():
    now = [0.0]
    limiter = protection.TokenBucketLimiter(capacity=2, refill_per_second=1, max_clients=3, clock=lambda: now[0])
    assert [limiter.allow("a")[0] for _ in range(3)] == [True, True, False]
    assert limiter.allow("a") == (False, 1)
    now[0] = 1.0
    assert limiter.allow("a")[0] is True
    for key in "bcde":
        limiter.allow(key)
    assert len(limiter._buckets) == 3


def test_cache_expires_and_is_bounded():
    now = [0.0]
    cache = protection.TTLCache(ttl_seconds=10, max_entries=2, clock=lambda: now[0])
    cache.set(("a",), 1)
    cache.set(("b",), 2)
    cache.set(("c",), 3)
    assert cache.get(("a",)) is None and len(cache) == 2
    now[0] = 10.0
    assert cache.get(("b",)) is None


# --- email retries ---------------------------------------------------------------

def resend(statuses, sleeps):
    seen = []

    def handler(request):
        seen.append(request.headers["idempotency-key"])
        status = statuses[min(len(seen) - 1, len(statuses) - 1)]
        if status == "timeout":
            raise httpx.ReadTimeout("slow")
        return httpx.Response(status, headers={"Retry-After": "7"} if status == 429 else {}, json={})
    sender = email_service.ResendEmailSender(SECRET_KEY, "EV <noreply@mail.evchargeiq.test>", transport=httpx.MockTransport(handler), sleep=sleeps.append)
    return sender, seen


@pytest.mark.parametrize("statuses,attempts,delays", [
    ([503, 200], 2, [0.5]),
    (["timeout", "timeout", 200], 3, [0.5, 2.0]),
    ([429, 200], 2, [7.0]),
])
def test_temporary_provider_failures_are_retried_with_one_idempotency_key(statuses, attempts, delays):
    sleeps = []
    sender, seen = resend(statuses, sleeps)
    sender.send(email_service.OutgoingEmail(to="a@example.com", subject="s", text="t"))
    assert len(seen) == attempts and len(set(seen)) == 1 and sleeps == delays


@pytest.mark.parametrize("statuses,attempts", [([503], 3), ([400], 1), ([401], 1), ([422], 1)])
def test_retries_are_bounded_and_permanent_failures_are_not_retried(statuses, attempts):
    sleeps = []
    sender, seen = resend(statuses, sleeps)
    with pytest.raises(email_service.EmailDeliveryError) as error:
        sender.send(email_service.OutgoingEmail(to="a@example.com", subject="s", text="#token=SECRET"))
    assert len(seen) == attempts and "SECRET" not in str(error.value) and SECRET_KEY not in str(error.value)


# --- known-device cookies -------------------------------------------------------------

def test_device_cookies_are_bound_to_one_account_and_unforgeable():
    secret = b"k" * 40
    value = device.issue(secret, "a@example.com")
    nonce = device.verify(secret, "a@example.com", value)
    assert nonce and value.startswith(nonce)
    assert device.verify(secret, "b@example.com", value) is None          # another account
    assert device.verify(b"z" * 40, "a@example.com", value) is None       # another server secret
    assert device.verify(secret, "a@example.com", value[:-1] + ("A" if value[-1] != "A" else "B")) is None
    for junk in (None, "", "abc", "a.b", value + "x", 42):
        assert device.verify(secret, "a@example.com", junk) is None
