"""Phase 9F PostgreSQL security tests: login-lockout mitigation, known-device
cookies, trusted-proxy rate-limit keys, distributed guessing under
concurrency, and the complete production profile (HTTPS, __Host- cookies,
HSTS, CSRF, ownership) in an isolated disposable schema.
"""
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from app.core import proxy
from app.core.auth_access import CSRF_HEADER
from app.db import session as database
from app.main import app
from app.services.auth import email as email_service
from app.services.auth import rate_limit
from tests.auth_helpers import PASSWORD, make_client, sign_up_and_in, verification_token
from tests.conftest import migrate

pytestmark = pytest.mark.postgres

VICTIM = "victim@example.com"
PROD_ORIGIN = "https://app.evchargeiq.test"
RECORD = {"station_name": "Prod-profile station", "charged_at": "2026-11-01T10:30:00+05:30",
          "energy_kwh": "10.000", "duration_minutes": 30, "total_cost_inr": "100.00"}


@pytest.fixture
def victim(pg_schema, auth_env, monkeypatch):
    engine, config = pg_schema
    migrate(engine, config)
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 0)
    with make_client() as setup:
        sign_up_and_in(setup, auth_env, VICTIM)
    yield engine, auth_env


def client_from(peer, **headers):
    return TestClient(app, base_url="http://localhost", client=(peer, 50000),
                      headers={CSRF_HEADER: "1", "Origin": "http://localhost:5173", **headers})


def attempt(c, password="definitely a wrong guess"):
    return c.post("/api/auth/login", json={"email": VICTIM, "password": password})


# --- targeted lockout mitigation --------------------------------------------------

def test_an_attacker_locks_out_only_their_own_source(victim):
    with client_from("127.0.0.1") as attacker, client_from("::1") as real_user:
        assert [attempt(attacker).status_code for _ in range(5)] == [401] * 5
        blocked = attempt(attacker, PASSWORD)  # even the right password, from the attacking source
        assert blocked.status_code == 429 and 1 <= int(blocked.headers["retry-after"]) <= 900
        assert attempt(real_user, PASSWORD).status_code == 200


def test_account_wide_cap_stops_distributed_guessing_but_not_known_devices(victim, monkeypatch):
    monkeypatch.setattr(rate_limit, "LOGIN_ACCOUNT_FAILURES", replace(rate_limit.LOGIN_ACCOUNT_FAILURES, max_requests=6))
    with client_from("::1") as known:
        response = attempt(known, PASSWORD)  # the real user signs in once: this browser becomes known
        device_cookie = response.cookies.get("evciq_device")
        assert device_cookie and "httponly" in response.headers["set-cookie"].lower()
        known.post("/api/auth/logout")
    with client_from("127.0.0.1") as attacker_a, client_from("::1") as attacker_b:
        failures = [attempt(attacker_a).status_code for _ in range(3)] + [attempt(attacker_b).status_code for _ in range(3)]
        assert failures == [401] * 6
        assert attempt(attacker_b, PASSWORD).status_code == 429  # account-wide cap: new devices are paused
    with client_from("::1") as known:
        known.cookies.set("evciq_device", device_cookie, domain="localhost.local")
        assert attempt(known, PASSWORD).status_code == 200      # the known browser still gets in
    with client_from("::1") as forger:
        forger.cookies.set("evciq_device", device_cookie[:-2] + "AA", domain="localhost.local")
        assert attempt(forger, PASSWORD).status_code == 429     # forged cookie = unknown device


def test_a_device_cookie_for_another_account_does_not_help(victim, monkeypatch):
    engine, outbox = victim
    monkeypatch.setattr(rate_limit, "LOGIN_ACCOUNT_FAILURES", replace(rate_limit.LOGIN_ACCOUNT_FAILURES, max_requests=1))
    with make_client() as other:
        sign_up_and_in(other, outbox, "other@example.com")
        other_cookie = other.cookies.get("evciq_device")
    with client_from("127.0.0.1") as c:
        assert attempt(c).status_code == 401
        c.cookies.set("evciq_device", other_cookie, domain="localhost.local")
        assert attempt(c, PASSWORD).status_code == 429


def test_dev_gate_refuses_public_clients_forwarded_by_a_trusted_proxy(victim, monkeypatch):
    monkeypatch.setenv("TRUSTED_PROXIES", "127.0.0.1")
    proxy.parse_trusted_proxies.cache_clear()
    barrier = threading.Barrier(12)

    def guess(index):
        # Twelve different public sources behind a trusted local proxy.
        with client_from("127.0.0.1", **{"X-Forwarded-For": f"203.0.113.{index + 1}"}) as c:
            barrier.wait()
            return attempt(c).status_code
    with ThreadPoolExecutor(12) as pool:
        # A co-located proxy cannot make public traffic look local: once it is
        # trusted, the real public client is checked and every request is refused.
        statuses = list(pool.map(guess, range(12)))
    assert statuses == [403] * 12


# --- production profile -----------------------------------------------------------

@pytest.fixture
def production(pg_schema, auth_env, monkeypatch):
    engine, config = pg_schema
    migrate(engine, config)
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 0)
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AUTH_PRODUCTION_ENABLED", "true")
    monkeypatch.setenv("AUTH_APP_ORIGIN", PROD_ORIGIN)
    monkeypatch.setenv("AUTH_EMAIL_ADAPTER", "resend")
    monkeypatch.setenv("AUTH_EMAIL_FROM", "EV ChargeIQ <noreply@mail.evchargeiq.test>")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_only_never_used_123456")
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://app:pw@db.internal:5432/evciq?sslmode=verify-full")
    monkeypatch.delenv("TRUSTED_PROXIES", raising=False)
    proxy.parse_trusted_proxies.cache_clear()
    # Never reach the real provider: capture messages in memory instead (the
    # router holds its own reference, so patch that one).
    import app.api.auth as auth_api
    monkeypatch.setattr(auth_api, "get_email_sender", lambda settings: email_service.MEMORY_SENDER)
    yield engine, auth_env


def prod_client(peer="198.51.100.20", base_url=PROD_ORIGIN, **headers):
    return TestClient(app, base_url=base_url, client=(peer, 50000), headers={CSRF_HEADER: "1", "Origin": PROD_ORIGIN, **headers})


def test_production_profile_end_to_end(production):
    _, outbox = production
    with prod_client() as browser:
        assert browser.post("/api/auth/register", json={"email": VICTIM, "password": PASSWORD}).status_code == 202
        assert browser.post("/api/auth/verify-email", json={"token": verification_token(outbox, VICTIM)}).status_code == 200
        login = browser.post("/api/auth/login", json={"email": VICTIM, "password": PASSWORD})
        assert login.status_code == 200
        assert login.headers["strict-transport-security"] == "max-age=31536000"
        cookies = {c.split("=", 1)[0]: c.lower() for c in login.headers.get_list("set-cookie")}
        for name in ("__Host-evciq_session", "__Host-evciq_device"):
            attrs = [part.strip() for part in cookies[name].split(";")]
            assert {"secure", "httponly", "samesite=strict", "path=/"} <= set(attrs)
            assert not any(part.startswith("domain") for part in attrs)
        assert browser.post("/api/sessions", json=RECORD).status_code == 201
        assert browser.get("/api/sessions").json()["count"] == 1
        assert browser.get("/api/sessions").headers["cache-control"] == "no-store"
        logout = browser.post("/api/auth/logout")
        assert logout.status_code == 204 and "__host-evciq_session=" in logout.headers["set-cookie"].lower()
        assert "secure" in logout.headers["set-cookie"].lower() and "max-age=0" in logout.headers["set-cookie"].lower()
        assert browser.get("/api/sessions").status_code == 401
    with prod_client() as stranger:
        sign_up_and_in(stranger, outbox, "stranger@example.com")
        assert stranger.get("/api/sessions").json()["count"] == 0  # ownership holds in production too


def test_production_rejects_the_wrong_host_and_plain_http_before_any_login(production):
    with prod_client(base_url="https://evil.example") as wrong_host:
        assert wrong_host.post("/api/auth/login", json={"email": VICTIM, "password": PASSWORD}).json()["detail"]["code"] == "host_not_allowed"
    with prod_client(base_url="http://app.evchargeiq.test", **{"X-Forwarded-Proto": "https"}) as forged:
        assert forged.post("/api/auth/login", json={"email": VICTIM, "password": PASSWORD}).json()["detail"]["code"] == "https_required"


def test_trusted_proxy_gives_each_client_its_own_rate_limit_key(production, monkeypatch):
    monkeypatch.setenv("TRUSTED_PROXIES", "10.0.0.0/8")
    proxy.parse_trusted_proxies.cache_clear()

    def via_proxy(client_ip):
        return prod_client(peer="10.1.2.3", base_url="http://app.evchargeiq.test",
                           **{"X-Forwarded-Proto": "https", "X-Forwarded-For": f"6.6.6.6, {client_ip}"})
    with via_proxy("203.0.113.10") as one:
        statuses = [one.post("/api/auth/login", json={"email": f"x{i}@example.com", "password": "wrong guess here"}).status_code for i in range(21)]
    assert statuses == [401] * 20 + [429]  # the spoofed "6.6.6.6" prefix was not used as the key
    with via_proxy("203.0.113.11") as two:
        assert two.post("/api/auth/login", json={"email": "y@example.com", "password": "wrong guess here"}).status_code == 401


def test_without_trusted_proxies_forged_ips_share_the_peer_limit(production):
    statuses = []
    for i in range(21):
        with prod_client(**{"X-Forwarded-For": f"203.0.113.{i + 1}"}) as c:
            statuses.append(c.post("/api/auth/login", json={"email": f"z{i}@example.com", "password": "wrong guess here"}).status_code)
    assert statuses == [401] * 20 + [429]


def test_distributed_guesses_behind_a_trusted_proxy_respect_the_account_cap(production, monkeypatch):
    _, outbox = production
    with prod_client() as owner:
        owner.post("/api/auth/register", json={"email": VICTIM, "password": PASSWORD})
        owner.post("/api/auth/verify-email", json={"token": verification_token(outbox, VICTIM)})
    monkeypatch.setattr(rate_limit, "LOGIN_ACCOUNT_FAILURES", replace(rate_limit.LOGIN_ACCOUNT_FAILURES, max_requests=6))
    monkeypatch.setenv("TRUSTED_PROXIES", "10.0.0.0/8")
    proxy.parse_trusted_proxies.cache_clear()
    barrier = threading.Barrier(12)

    def guess(index):
        with prod_client(peer="10.0.0.9", base_url="http://app.evchargeiq.test",
                         **{"X-Forwarded-Proto": "https", "X-Forwarded-For": f"203.0.113.{index + 1}"}) as c:
            barrier.wait()
            return c.post("/api/auth/login", json={"email": VICTIM, "password": "a distributed guess"}).status_code
    with ThreadPoolExecutor(12) as pool:
        statuses = list(pool.map(guess, range(12)))
    assert sorted(statuses) == [401] * 6 + [429] * 6
