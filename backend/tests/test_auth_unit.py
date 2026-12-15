"""Unit tests for the auth foundation that need no database.

Every HTTP test here replaces the engine with one that fails loudly, which
proves the checks under test run before any database access.
"""
import logging
import unicodedata
from datetime import datetime, timedelta, timezone
from io import StringIO
from unittest.mock import MagicMock

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.core import auth_config
from app.core.auth_access import CSRF_HEADER
from app.core.config import ConfigurationError
from app.db import session as database
from app.main import app
from app.services.auth import email as email_service
from app.services.auth import passwords, rate_limit, tokens, users

CSRF = {CSRF_HEADER: "1"}
ORIGIN = "http://localhost:5173"
MUTATIONS = [
    ("/api/auth/register", {"email": "a@example.com", "password": "x" * 20}),
    ("/api/auth/login", {"email": "a@example.com", "password": "x" * 20}),
    ("/api/auth/verify-email", {"token": "A" * 43}),
    ("/api/auth/resend-verification", {"email": "a@example.com"}),
    ("/api/auth/logout", None),
    ("/api/auth/logout-all", None),
]
ALL_ROUTES = [("post", path, body) for path, body in MUTATIONS] + [("get", "/api/auth/me", None)]


def local_client(host="localhost", client_host="127.0.0.1"):
    return TestClient(app, base_url=f"http://{host}", client=(client_host, 50000))


# --- configuration -------------------------------------------------------

def test_valid_development_settings(auth_env):
    settings = auth_config.get_auth_settings()
    assert settings.app_origin == ORIGIN
    assert settings.idle_timeout == timedelta(days=7)
    assert settings.absolute_timeout == timedelta(days=30)
    assert settings.cookie == auth_config.CookieSettings(name="evciq_session", secure=False)
    assert "secret" not in repr(settings)


@pytest.mark.parametrize("key,value", [
    ("APP_ENV", "production"), ("APP_ENV", "staging"), ("APP_ENV", ""),
    ("AUTH_APP_ORIGIN", ""), ("AUTH_APP_ORIGIN", "localhost:5173"), ("AUTH_APP_ORIGIN", "ftp://localhost"),
    ("AUTH_APP_ORIGIN", "http://localhost:5173/path"), ("AUTH_APP_ORIGIN", "http://user@localhost"),
    ("AUTH_APP_ORIGIN", "http://localhost:99999"), ("AUTH_APP_ORIGIN", "http://public.example"),
    ("AUTH_RATE_LIMIT_SECRET", ""), ("AUTH_RATE_LIMIT_SECRET", "short"),
    ("AUTH_RATE_LIMIT_SECRET", "replace-with-a-long-random-secret-value-here"),
    ("AUTH_EMAIL_ADAPTER", ""), ("AUTH_EMAIL_ADAPTER", "smtp"), ("AUTH_EMAIL_ADAPTER", "resend"),
    ("AUTH_SESSION_IDLE_DAYS", "8"), ("AUTH_SESSION_IDLE_DAYS", "0"), ("AUTH_SESSION_IDLE_DAYS", "x"),
    ("AUTH_SESSION_ABSOLUTE_DAYS", "31"), ("AUTH_SESSION_ABSOLUTE_DAYS", "3"),
])
def test_invalid_settings_fail_closed_without_leaking(auth_env, monkeypatch, key, value):
    monkeypatch.setenv(key, value)
    with pytest.raises(ConfigurationError) as error:
        auth_config.get_auth_settings()
    if value and len(value) > 3:
        assert value not in str(error.value)


@pytest.mark.parametrize("raw,expected", [
    ("http://LOCALHOST:5173", "http://localhost:5173"), ("http://localhost:80", "http://localhost"),
    ("https://app.example:443/", "https://app.example"), ("http://[::1]:5173", "http://[::1]:5173"),
])
def test_origin_normalization(raw, expected):
    assert auth_config.normalize_origin(raw) == expected


def test_https_origin_uses_host_prefixed_production_cookie():
    cookie = auth_config.cookie_settings_for("https://app.example", "development")
    assert cookie.name == "__Host-evciq_session" and cookie.secure and cookie.path == "/" and cookie.domain is None
    assert cookie.httponly and cookie.samesite == "strict"


def test_insecure_cookie_only_for_loopback_development():
    with pytest.raises(ConfigurationError):
        auth_config.cookie_settings_for("http://public.example", "development")
    with pytest.raises(ConfigurationError):
        auth_config.cookie_settings_for("http://localhost:5173", "production")


@pytest.mark.parametrize("cookie", [
    auth_config.CookieSettings(name="__Host-evciq_session", secure=False),
    auth_config.CookieSettings(name="evciq_session", secure=False, path="/api"),
    auth_config.CookieSettings(name="evciq_session", secure=False, httponly=False),
    auth_config.CookieSettings(name="other", secure=True),
])
def test_cookie_validation_rejects_unsafe_combinations(cookie):
    with pytest.raises(ConfigurationError):
        auth_config.validate_cookie_settings(cookie)


def test_production_rejects_development_email_adapters_even_with_https(auth_env, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AUTH_APP_ORIGIN", "https://app.example")
    for adapter in ("memory", "dev_outbox"):
        monkeypatch.setenv("AUTH_EMAIL_ADAPTER", adapter)
        with pytest.raises(ConfigurationError):
            auth_config.get_auth_settings()


# --- access policy and CSRF (no database) --------------------------------

@pytest.mark.parametrize("environment,enabled", [
    (None, None), ("production", "true"), ("staging", "true"), ("development", "false"), ("development", None),
])
def test_auth_disabled_outside_explicit_development(auth_env, monkeypatch, no_database, environment, enabled):
    for key, value in [("APP_ENV", environment), ("ENABLE_DEV_AUTH_API", enabled)]:
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    with local_client() as client:
        for method, path, body in ALL_ROUTES:
            response = client.request(method.upper(), path, json=body, headers={**CSRF, "Origin": ORIGIN})
            assert response.status_code == 403, path
            assert response.json()["detail"]["code"] == "auth_api_disabled"
            assert response.headers["cache-control"] == "no-store"


def test_production_auth_disabled_even_with_production_cookie_config(auth_env, monkeypatch, no_database):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AUTH_APP_ORIGIN", "https://app.example")
    with local_client() as client:
        assert client.get("/api/auth/me").status_code == 403


def test_session_flag_does_not_enable_auth(auth_env, monkeypatch, no_database):
    monkeypatch.delenv("ENABLE_DEV_AUTH_API")
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    with local_client() as client:
        assert client.get("/api/auth/me").status_code == 403


@pytest.mark.parametrize("host,client_host,origin", [
    ("public.example", "127.0.0.1", None), ("localhost", "203.0.113.1", None),
    ("localhost", "127.0.0.1", "https://public.example"), ("localhost", "127.0.0.1", "null"),
])
def test_non_local_requests_blocked(auth_env, no_database, host, client_host, origin):
    with local_client(host, client_host) as client:
        headers = {**CSRF, **({"Origin": origin} if origin else {})}
        assert client.post("/api/auth/login", json=MUTATIONS[1][1], headers=headers).status_code == 403


def test_forwarded_headers_do_not_grant_access(auth_env, no_database):
    with local_client(client_host="203.0.113.9") as client:
        headers = {**CSRF, "X-Forwarded-For": "127.0.0.1", "X-Real-IP": "127.0.0.1", "Forwarded": "for=127.0.0.1"}
        assert client.post("/api/auth/login", json=MUTATIONS[1][1], headers=headers).status_code == 403


def test_misconfigured_auth_returns_503_before_database(auth_env, monkeypatch, no_database):
    monkeypatch.delenv("AUTH_RATE_LIMIT_SECRET")
    with local_client() as client:
        response = client.get("/api/auth/me")
    assert response.status_code == 503
    assert response.json() == {"detail": {"code": "auth_not_configured", "message": "Authentication is not configured."}}


@pytest.mark.parametrize("path,body", MUTATIONS)
@pytest.mark.parametrize("headers", [
    {},                                                    # no custom header
    {CSRF_HEADER: "0"},                                    # wrong value
    {**CSRF, "Origin": "http://localhost:3000"},           # other loopback origin
    {**CSRF, "Origin": "http://127.0.0.1:5173"},           # same host, different origin string
    {**CSRF, "Origin": ORIGIN, "Sec-Fetch-Site": "cross-site"},
    {**CSRF, "Origin": ORIGIN, "Sec-Fetch-Site": "same-site"},
    {**CSRF, "Sec-Fetch-Site": "none"},
])
def test_csrf_rejections_before_database(auth_env, no_database, path, body, headers):
    with local_client() as client:
        response = client.post(path, json=body, headers=headers)
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "csrf_rejected"


@pytest.mark.parametrize("path,body", MUTATIONS)
@pytest.mark.parametrize("origin", ["null", "https://evil.example"])
def test_foreign_and_null_origins_rejected(auth_env, no_database, path, body, origin):
    # The development gate already rejects non-loopback origins (403 auth_api_disabled);
    # either way the request is refused before the database.
    with local_client() as client:
        response = client.post(path, json=body, headers={**CSRF, "Origin": origin})
    assert response.status_code == 403
    assert response.json()["detail"]["code"] in {"auth_api_disabled", "csrf_rejected"}


def test_no_cors_headers_granted(auth_env, no_database):
    with local_client() as client:
        response = client.options("/api/auth/login", headers={
            "Origin": ORIGIN, "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": CSRF_HEADER,
        })
    assert "access-control-allow-origin" not in response.headers


def test_validation_errors_never_echo_input(auth_env, monkeypatch):
    # FastAPI builds the (lazy) database session before validating the body;
    # a session object that is never used proves no query was attempted.
    db = MagicMock()
    monkeypatch.setattr(database, "open_database_session", lambda *_: iter([db]))
    secret = "my secret password value that should never be echoed"
    with local_client() as client:
        response = client.post("/api/auth/login", json={"email": "a@example.com", "password": secret, "extra": secret},
                               headers={**CSRF, "Origin": ORIGIN})
        too_long = client.post("/api/auth/register", json={"email": "a@example.com", "password": "p" * 2000},
                               headers={**CSRF, "Origin": ORIGIN})
    assert response.status_code == 422 and too_long.status_code == 422
    assert secret not in response.text and "ppppp" not in too_long.text
    assert response.headers["cache-control"] == "no-store"
    assert set(response.json()["detail"][0]) == {"type", "loc", "msg"}
    assert db.method_calls == []


def test_other_routes_keep_default_validation_and_no_cache_header(monkeypatch):
    monkeypatch.setenv("OPEN_CHARGE_MAP_API_KEY", "test-key")
    with local_client() as client:
        response = client.get("/api/stations?latitude=999&longitude=0")
        health = client.get("/health")
    assert response.status_code == 422 and "input" in response.json()["detail"][0]
    assert "cache-control" not in health.headers and health.json() == {"status": "ok"}


# --- journal guard regression ---------------------------------------------

def test_journal_guard_still_runs_before_database_with_auth_enabled(auth_env, monkeypatch, no_database):
    monkeypatch.delenv("ENABLE_DEV_SESSION_API", raising=False)
    with local_client() as client:
        for method, path in [("GET", "/api/sessions"), ("POST", "/api/sessions"), ("DELETE", "/api/sessions/00000000-0000-0000-0000-000000000000")]:
            response = client.request(method, path, json={} if method == "POST" else None)
            assert response.status_code == 403
            assert response.json()["detail"]["code"] == "session_api_disabled"


def test_auth_cookie_does_not_open_journal(auth_env, monkeypatch, no_database):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    with local_client() as client:
        client.cookies.set("evciq_session", "A" * 43)
        assert client.get("/api/sessions").status_code == 403


def test_journal_and_auth_use_separate_database_policies():
    import inspect
    from app.core.auth_access import require_auth_access
    from app.core.session_access import require_session_access
    assert inspect.signature(database.get_db).parameters["access"].annotation.__metadata__[0].dependency is require_session_access
    assert inspect.signature(database.get_auth_db).parameters["settings"].annotation.__metadata__[0].dependency is require_auth_access


# --- passwords -------------------------------------------------------------

@pytest.mark.parametrize("password,code", [
    ("short", "password_too_short"), ("x" * 14, "password_too_short"),
    ("y" * 129, "password_too_long"), ("aaaaaaaaaaaaaaaaaaaa", "password_too_common"),
    ("1234567890123456", "password_too_common"), ("QWERTYUIOPASDFGHJKL", "password_too_common"),
    ("person@example.com", "password_too_common"),
])
def test_password_policy_rejections(password, code):
    with pytest.raises(passwords.PasswordPolicyError) as error:
        passwords.check_policy(password, "person@example.com")
    assert error.value.code == code
    assert password not in error.value.message


@pytest.mark.parametrize("password", [
    "correct horse battery staple",            # spaces
    "  leading and trailing spaces  ",
    "पासवर्ड बहुत लंबा और सुरक्षित है",          # Unicode
    "🔋⚡🚗 charging every evening",
    "Xk7#qP2!vR9@mL4$wN6^",                     # generator output
    "z" * 14 + "y",                             # exactly 15
    "abcdefghij" * 12 + "klmnopqr",              # exactly 128
])
def test_password_policy_accepts_long_passphrases_without_composition_rules(password):
    passwords.check_policy(password, "person@example.com")


def test_password_length_counts_normalized_characters_not_bytes():
    fifteen = "éàüöçñøåßłžšđħı"[:14] + "ē"
    assert len(fifteen) == 15 and len(fifteen.encode()) == 30
    passwords.check_policy(fifteen)
    decomposed = unicodedata.normalize("NFD", fifteen[:14])  # 28 code points before NFKC
    assert len(decomposed) > 15
    with pytest.raises(passwords.PasswordPolicyError) as error:
        passwords.check_policy(decomposed)
    assert error.value.code == "password_too_short"


def test_hash_verify_no_truncation_and_normalization():
    password = "a long passphrase " + "z" * 100 + "END"
    stored = passwords.hash_password(password)
    assert stored.startswith("$argon2id$v=19$m=65536,t=3,p=4$")
    assert password not in stored
    assert passwords.verify_password(password, stored) == (True, None)
    assert passwords.verify_password(password[:-1], stored)[0] is False
    assert passwords.verify_password(password + " ", stored)[0] is False
    nfc = "café passphrase long enough"
    assert passwords.verify_password(unicodedata.normalize("NFD", nfc), passwords.hash_password(nfc))[0]


def test_outdated_hash_parameters_are_rehashed():
    from pwdlib.hashers.argon2 import Argon2Hasher
    old = Argon2Hasher(time_cost=2, memory_cost=19456, parallelism=1).hash(passwords.prepare("a passphrase that is long"))
    valid, replacement = passwords.verify_password("a passphrase that is long", old)
    assert valid and replacement and replacement.startswith("$argon2id$v=19$m=65536,t=3,p=4$")


def test_malformed_hash_fails_closed():
    assert passwords.verify_password("anything long enough here", "not-a-hash") == (False, None)
    # The placeholder hash used by migration/claim test fixtures can never authenticate.
    assert passwords.verify_password("anything long enough here", "$argon2id$v=19$m=65536,t=3,p=4$placeholder") == (False, None)


def test_dummy_verification_runs_real_argon2(monkeypatch):
    calls = []
    original = passwords._hasher.verify
    monkeypatch.setattr(passwords._hasher, "verify", lambda *a: calls.append(1) or original(*a))
    passwords.verify_dummy("unknown user password here")
    assert calls == [1]


def test_hashing_concurrency_is_bounded(monkeypatch):
    import threading
    import time
    active, peak, lock = 0, 0, threading.Lock()

    def slow(*_):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        time.sleep(0.05)
        with lock:
            active -= 1
        return "$argon2id$fake"
    monkeypatch.setattr(passwords._hasher, "hash", slow)
    threads = [threading.Thread(target=passwords.hash_password, args=("p" * 20,)) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert peak == passwords.HASHING_SLOTS


def test_hashing_busy_when_slots_exhausted(monkeypatch):
    monkeypatch.setattr(passwords, "SLOT_TIMEOUT_SECONDS", 0.01)
    acquired = [passwords._slots.acquire() for _ in range(passwords.HASHING_SLOTS)]
    try:
        with pytest.raises(passwords.HashingBusy):
            passwords.hash_password("p" * 20)
    finally:
        for _ in acquired:
            passwords._slots.release()


def test_blocklist_loaded_and_source_documented():
    assert len(passwords._blocklist()) > 10000
    assert all(len(entry) >= 15 for entry in list(passwords._blocklist())[:500])
    notice = (passwords.BLOCKLIST_PATH.parent / "README.md").read_text(encoding="utf-8")
    assert "SecLists" in notice and "MIT" in notice


# --- tokens, emails, rate-limit math -----------------------------------------

def test_tokens_are_random_32_bytes_and_hashed():
    values = {tokens.new_token() for _ in range(200)}
    assert len(values) == 200
    token = values.pop()
    assert len(token) == 43 and tokens.parse_token(token) == token
    assert len(tokens.hash_token(token)) == 32 and tokens.hash_token(token) != token.encode()


@pytest.mark.parametrize("raw", [None, "", "A" * 42, "A" * 44, "A" * 42 + "=", "A" * 42 + "/", 123, "A" * 42 + "\n"])
def test_malformed_tokens_rejected(raw):
    assert tokens.parse_token(raw) is None


@pytest.mark.parametrize("raw,expected", [
    ("  Person@Example.COM ", "person@example.com"), ("a.b+tag@sub.example.co", "a.b+tag@sub.example.co"),
])
def test_email_normalization(raw, expected):
    assert users.normalize_email(raw) == expected


@pytest.mark.parametrize("raw", [
    "", "no-at-sign", "a@b", "a@@example.com", "a b@example.com", "a@exa mple.com", ".a@example.com",
    "a.@example.com", "a..b@example.com", "a@-example.com", "ü@example.com", "a@exämple.com",
    "a" * 65 + "@example.com", "a@" + "b" * 250 + ".com", None, 5,
])
def test_invalid_emails(raw):
    with pytest.raises(users.InvalidEmail):
        users.normalize_email(raw)


def test_rate_limit_keys_are_keyed_hashes_not_raw_values():
    first = rate_limit.key_hash(b"secret-one" * 4, "login_ip", "127.0.0.1")
    assert len(first) == 32 and b"127.0.0.1" not in first
    assert first != rate_limit.key_hash(b"secret-two" * 4, "login_ip", "127.0.0.1")
    assert first != rate_limit.key_hash(b"secret-one" * 4, "register_ip", "127.0.0.1")


def test_rate_limit_windows_align():
    now = datetime(2026, 12, 13, 10, 7, 31, tzinfo=timezone.utc)
    assert rate_limit.window_start(now, timedelta(minutes=15)) == datetime(2026, 12, 13, 10, 0, tzinfo=timezone.utc)
    assert rate_limit.window_start(now, timedelta(hours=1)) == datetime(2026, 12, 13, 10, 0, tzinfo=timezone.utc)


def test_approved_rate_limits():
    # Phase 9F: 5 failures per account *and source*; the account-wide cap is higher and
    # skipped for known devices (lockout mitigation, see test_login_lockout_postgres.py).
    assert (rate_limit.LOGIN_ACCOUNT_IP_FAILURES.max_requests, rate_limit.LOGIN_ACCOUNT_IP_FAILURES.window) == (5, timedelta(minutes=15))
    assert (rate_limit.LOGIN_ACCOUNT_FAILURES.max_requests, rate_limit.LOGIN_ACCOUNT_FAILURES.window) == (30, timedelta(hours=1))
    assert (rate_limit.LOGIN_DEVICE_FAILURES.max_requests, rate_limit.LOGIN_DEVICE_FAILURES.window) == (10, timedelta(minutes=15))
    assert (rate_limit.LOGIN_IP.max_requests, rate_limit.LOGIN_IP.window) == (20, timedelta(minutes=15))
    assert (rate_limit.REGISTER_IP.max_requests, rate_limit.REGISTER_IP.window) == (5, timedelta(hours=1))
    assert (rate_limit.RESEND_ACCOUNT.max_requests, rate_limit.RESEND_IP.max_requests) == (3, 10)
    assert rate_limit.VERIFY_IP.max_requests == 20


def test_verification_email_uses_trusted_origin_and_fragment(auth_env):
    settings = auth_config.get_auth_settings()
    message = email_service.verification_email(settings, "a@example.com", "T" * 43)
    assert f"{ORIGIN}/verify-email#token={'T' * 43}" in message.text
    assert "T" * 43 not in repr(message)


def test_dev_outbox_writes_private_files(auth_env, tmp_path, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setenv("AUTH_EMAIL_ADAPTER", "dev_outbox")
    monkeypatch.setattr(email_service, "OUTBOX_DIR", tmp_path / "outbox")
    settings = auth_config.get_auth_settings()
    sender = email_service.get_email_sender(settings)
    assert isinstance(sender, email_service.DevOutboxEmailSender)
    sender.send(email_service.verification_email(settings, "a@example.com", "Q" * 43))
    files = list((tmp_path / "outbox").iterdir())
    assert len(files) == 1 and "#token=" + "Q" * 43 in files[0].read_text(encoding="utf-8")
    assert "Q" * 43 not in caplog.text


def test_outbox_directory_is_git_ignored():
    from pathlib import Path
    ignore = (Path(__file__).resolve().parents[2] / ".gitignore").read_text(encoding="utf-8")
    assert ".dev-outbox/" in ignore
    assert email_service.OUTBOX_DIR.name == ".dev-outbox"


def test_offline_migration_sql_for_auth_tables():
    output = StringIO()
    # Only the 0002 step: it must not alter charging_sessions (0003 does that).
    command.upgrade(Config("alembic.ini", output_buffer=output), "0001_charging_sessions:0002_auth_foundation", sql=True)
    sql = output.getvalue()
    for expected in [
        "CREATE TABLE users", "CREATE TABLE auth_sessions", "CREATE TABLE auth_email_tokens",
        "CREATE TABLE auth_rate_limits", "uq_users_email", "uq_auth_sessions_token_hash",
        "pk_auth_rate_limits", "ix_auth_rate_limits_window_start", "ON DELETE CASCADE",
    ]:
        assert expected in sql
    assert "ALTER TABLE charging_sessions" not in sql and "DROP TABLE charging_sessions" not in sql
