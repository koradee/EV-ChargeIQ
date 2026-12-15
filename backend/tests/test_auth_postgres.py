"""PostgreSQL integration tests for the authentication foundation.

Each test runs in its own random schema inside the dedicated *_test
database (see conftest.pg_schema) and never touches the application DB.
"""
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from alembic import command
from alembic.script import ScriptDirectory
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.auth_access import CSRF_HEADER
from app.core.auth_config import get_auth_settings
from app.core.clock import utcnow
from app.db import session as database
from app.main import app
from app.models.auth import AuthEmailToken, AuthRateLimit, AuthSession, User
from app.services.auth import maintenance, passwords, rate_limit, sessions, users, verification
from app.services.auth.tokens import hash_token
from tests.conftest import migrate

pytestmark = pytest.mark.postgres

ORIGIN = "http://localhost:5173"
HEADERS = {CSRF_HEADER: "1", "Origin": ORIGIN}
PASSWORD = "plug in, charge up, drive far"
EMAIL = "driver@example.com"
COOKIE = "evciq_session"


@pytest.fixture
def auth_db(pg_schema, auth_env, monkeypatch):
    engine, config = pg_schema
    migrate(engine, config)
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 0)
    yield engine, config, auth_env


@pytest.fixture
def api(auth_db):
    engine, config, outbox = auth_db
    with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000)) as client:
        yield client, engine, outbox


def new_client():
    return TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000))


def post(client, path, body=None):
    return client.post(path, json=body, headers=HEADERS)


def last_token(outbox):
    return outbox.messages[-1].text.split("#token=", 1)[1].split()[0]


def register_and_verify(client, outbox, email=EMAIL, password=PASSWORD):
    assert post(client, "/api/auth/register", {"email": email, "password": password}).status_code == 202
    assert post(client, "/api/auth/verify-email", {"token": last_token(outbox)}).status_code == 200


def login(client, email=EMAIL, password=PASSWORD):
    return post(client, "/api/auth/login", {"email": email, "password": password})


def scalar(engine, sql, **params):
    with engine.connect() as connection:
        return connection.execute(text(sql), params).scalar()


# --- registration ----------------------------------------------------------

def test_registration_stores_argon2id_hash_and_sends_fragment_link(api):
    client, engine, outbox = api
    response = post(client, "/api/auth/register", {"email": " Driver@Example.com ", "password": PASSWORD})
    assert response.status_code == 202
    assert response.json() == {"status": "accepted", "message": "If this email address can be registered, a verification email has been sent."}
    assert response.headers["cache-control"] == "no-store"
    with engine.connect() as connection:
        row = connection.execute(text("SELECT email, password_hash, email_verified_at FROM users")).one()
    assert row.email == EMAIL and row.email_verified_at is None
    assert row.password_hash.startswith("$argon2id$v=19$m=65536,t=3,p=4$") and PASSWORD not in row.password_hash
    assert len(outbox.messages) == 1 and outbox.messages[0].to == EMAIL
    assert f"{ORIGIN}/verify-email#token=" in outbox.messages[0].text
    stored = scalar(engine, "SELECT token_hash FROM auth_email_tokens")
    assert bytes(stored) == hash_token(last_token(outbox))


def test_duplicate_and_normalized_duplicate_are_indistinguishable(api):
    client, engine, outbox = api
    first = post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD})
    second = post(client, "/api/auth/register", {"email": "DRIVER@example.COM", "password": "a different long password"})
    assert first.status_code == second.status_code == 202
    assert first.json() == second.json()
    assert scalar(engine, "SELECT count(*) FROM users") == 1
    assert len(outbox.messages) == 1


def test_concurrent_duplicate_registration_creates_one_user(auth_db):
    engine, _, _ = auth_db
    barrier = threading.Barrier(6)

    def attempt(_):
        with Session(engine, expire_on_commit=False) as db:
            barrier.wait()
            return users.register(db, EMAIL, PASSWORD, utcnow()).created
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(attempt, range(6)))
    assert results.count(True) == 1
    assert scalar(engine, "SELECT count(*) FROM users") == 1
    assert scalar(engine, "SELECT count(*) FROM auth_email_tokens") == 1


@pytest.mark.parametrize("body,code", [
    ({"email": "not-an-email", "password": PASSWORD}, "invalid_email"),
    ({"email": EMAIL, "password": "too short"}, "password_too_short"),
    ({"email": EMAIL, "password": "x" * 129}, "password_too_long"),
    ({"email": EMAIL, "password": "1234567890123456"}, "password_too_common"),
])
def test_invalid_registration_rejected_without_rows(api, body, code):
    client, engine, outbox = api
    response = post(client, "/api/auth/register", body)
    assert response.status_code == 422 and response.json()["detail"]["code"] == code
    assert body["password"] not in response.text
    assert scalar(engine, "SELECT count(*) FROM users") == 0 and outbox.messages == []


def test_registration_rate_limit_per_ip(api):
    client, _, _ = api
    for index in range(5):
        assert post(client, "/api/auth/register", {"email": f"u{index}@example.com", "password": PASSWORD}).status_code == 202
    response = post(client, "/api/auth/register", {"email": "u9@example.com", "password": PASSWORD})
    assert response.status_code == 429
    assert response.json()["detail"]["code"] == "rate_limited"
    assert 1 <= int(response.headers["retry-after"]) <= 3600


# --- email verification ----------------------------------------------------

def test_verification_success_then_reuse_rejected(api):
    client, engine, outbox = api
    post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD})
    token = last_token(outbox)
    response = post(client, "/api/auth/verify-email", {"token": token})
    assert response.status_code == 200 and response.json() == {"status": "verified"}
    assert scalar(engine, "SELECT email_verified_at IS NOT NULL FROM users")
    reused = post(client, "/api/auth/verify-email", {"token": token})
    assert reused.status_code == 400 and reused.json()["detail"]["code"] == "invalid_verification_token"


@pytest.mark.parametrize("token", ["A" * 43, "short", "A" * 43 + "x", "../../etc/passwd"])
def test_invalid_verification_tokens(api, token):
    client, _, _ = api
    response = post(client, "/api/auth/verify-email", {"token": token})
    assert response.status_code == 400 and response.json()["detail"]["code"] == "invalid_verification_token"


def test_expired_verification_token(api):
    client, engine, outbox = api
    post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD})
    with engine.begin() as connection:
        connection.execute(text("UPDATE auth_email_tokens SET created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour'"))
    assert post(client, "/api/auth/verify-email", {"token": last_token(outbox)}).status_code == 400
    assert scalar(engine, "SELECT email_verified_at FROM users") is None


def test_verification_tokens_expire_after_24_hours(api):
    client, engine, _ = api
    post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD})
    assert scalar(engine, "SELECT expires_at - created_at FROM auth_email_tokens") == timedelta(hours=24)


def test_concurrent_token_consumption_succeeds_once(auth_db):
    engine, _, _ = auth_db
    with Session(engine, expire_on_commit=False) as db:
        token = users.register(db, EMAIL, PASSWORD, utcnow()).verification_token
    barrier = threading.Barrier(8)

    def attempt(_):
        with Session(engine, expire_on_commit=False) as db:
            barrier.wait()
            return verification.consume(db, token, utcnow())
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(attempt, range(8)))
    assert results.count(True) == 1
    assert scalar(engine, "SELECT count(*) FROM auth_email_tokens WHERE consumed_at IS NOT NULL") == 1


def test_resend_replaces_old_token_and_is_generic(api):
    client, engine, outbox = api
    post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD})
    old = last_token(outbox)
    unknown = post(client, "/api/auth/resend-verification", {"email": "nobody@example.com"})
    response = post(client, "/api/auth/resend-verification", {"email": EMAIL})
    assert response.status_code == unknown.status_code == 202 and response.json() == unknown.json()
    assert len(outbox.messages) == 2
    new = last_token(outbox)
    assert new != old
    assert post(client, "/api/auth/verify-email", {"token": old}).status_code == 400
    assert post(client, "/api/auth/verify-email", {"token": new}).status_code == 200
    # Already verified: still generic, no email.
    assert post(client, "/api/auth/resend-verification", {"email": EMAIL}).status_code == 202
    assert len(outbox.messages) == 2


def test_resend_rate_limits(api):
    client, _, _ = api
    statuses = [post(client, "/api/auth/resend-verification", {"email": EMAIL}).status_code for _ in range(4)]
    assert statuses == [202, 202, 202, 429]
    ip_statuses = [post(client, "/api/auth/resend-verification", {"email": f"x{i}@example.com"}).status_code for i in range(7)]
    assert ip_statuses == [202] * 6 + [429]  # 10 per IP per hour in total


def test_verification_submission_rate_limit(api):
    client, _, _ = api
    statuses = [post(client, "/api/auth/verify-email", {"token": "B" * 43}).status_code for _ in range(21)]
    assert statuses == [400] * 20 + [429]


def test_unverified_login_rejected_without_session(api):
    client, engine, _ = api
    post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD})
    response = login(client)
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "email_verification_required"
    assert "set-cookie" not in response.headers
    assert scalar(engine, "SELECT count(*) FROM auth_sessions") == 0


# --- sessions ----------------------------------------------------------------

def test_login_sets_strict_httponly_cookie_and_me_works(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    response = login(client)
    assert response.status_code == 200
    body = response.json()
    assert set(body["user"]) == {"id", "email", "email_verified_at", "created_at"}
    cookie = response.headers["set-cookie"]
    attributes = [part.strip().lower() for part in cookie.split(";")]
    token = cookie.split(";", 1)[0].split("=", 1)[1]
    assert cookie.startswith(f"{COOKIE}=") and len(token) == 43
    assert "httponly" in attributes and "samesite=strict" in attributes and "path=/" in attributes
    assert f"max-age={30 * 24 * 3600}" in attributes
    assert "secure" not in attributes and not any(a.startswith("domain") for a in attributes)
    assert token not in response.text
    assert bytes(scalar(engine, "SELECT token_hash FROM auth_sessions")) == hash_token(token)
    me = client.get("/api/auth/me")
    assert me.status_code == 200 and me.json() == body
    assert me.headers["cache-control"] == "no-store"
    for forbidden in ["password", "hash", "token", "argon2"]:
        assert forbidden not in me.text.lower()


def test_wrong_password_and_unknown_email_are_identical(api):
    client, _, outbox = api
    register_and_verify(client, outbox)
    wrong = login(client, password="not the right password at all")
    unknown = login(client, email="ghost@example.com")
    malformed = login(client, email="not an email")
    for response in (wrong, unknown, malformed):
        assert response.status_code == 401
        assert response.json() == {"detail": {"code": "invalid_credentials", "message": "Email or password is incorrect."}}
        assert "set-cookie" not in response.headers


@pytest.mark.parametrize("cookie", [None, "", "garbage", "A" * 42, "A" * 43, "A" * 43 + ";"])
def test_missing_malformed_or_unknown_cookie_is_401(api, cookie):
    client, _, _ = api
    if cookie is not None:
        client.cookies.set(COOKIE, cookie, domain="localhost.local")
    response = client.get("/api/auth/me")
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "not_authenticated"


def test_idle_expiration(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    login(client)
    with engine.begin() as connection:
        connection.execute(text("UPDATE auth_sessions SET created_at = now() - interval '9 days', last_seen_at = now() - interval '7 days 1 minute'"))
    assert client.get("/api/auth/me").status_code == 401
    assert scalar(engine, "SELECT count(*) FROM auth_sessions") == 0


def test_absolute_expiration_despite_recent_activity(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    login(client)
    with engine.begin() as connection:
        connection.execute(text("UPDATE auth_sessions SET created_at = now() - interval '31 days', last_seen_at = now(), expires_at = now() - interval '1 day'"))
    assert client.get("/api/auth/me").status_code == 401


def test_activity_extends_idle_window_but_not_absolute(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    login(client)
    with engine.begin() as connection:
        connection.execute(text("UPDATE auth_sessions SET created_at = now() - interval '6 days', last_seen_at = now() - interval '6 days'"))
    expires = scalar(engine, "SELECT expires_at FROM auth_sessions")
    assert client.get("/api/auth/me").status_code == 200
    assert scalar(engine, "SELECT now() - last_seen_at < interval '1 minute' FROM auth_sessions")
    assert scalar(engine, "SELECT expires_at FROM auth_sessions") == expires


def test_session_fixation_prevented(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    planted = "P" * 43
    client.cookies.set(COOKIE, planted, domain="localhost.local")
    first = login(client)
    first_token = client.cookies.get(COOKIE)
    assert first.status_code == 200 and first_token != planted
    assert scalar(engine, "SELECT count(*) FROM auth_sessions WHERE token_hash = :h", h=hash_token(planted)) == 0
    login(client)  # logging in again revokes the previously presented session
    second_token = client.cookies.get(COOKIE)
    assert second_token != first_token
    assert scalar(engine, "SELECT count(*) FROM auth_sessions") == 1
    with new_client() as other:
        other.cookies.set(COOKIE, first_token, domain="localhost.local")
        assert other.get("/api/auth/me").status_code == 401


def test_logout_revokes_immediately_and_is_idempotent(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    login(client)
    token = client.cookies.get(COOKIE)
    response = post(client, "/api/auth/logout")
    assert response.status_code == 204
    deletion = response.headers["set-cookie"].lower()
    assert deletion.startswith(f"{COOKIE}=") and "max-age=0" in deletion
    assert "path=/" in deletion and "httponly" in deletion and "samesite=strict" in deletion
    assert scalar(engine, "SELECT count(*) FROM auth_sessions") == 0
    with new_client() as replay:
        replay.cookies.set(COOKIE, token, domain="localhost.local")
        assert replay.get("/api/auth/me").status_code == 401
        assert post(replay, "/api/auth/logout").status_code == 204
    assert post(client, "/api/auth/logout").status_code == 204


def test_logout_all_revokes_every_session_of_the_user_only(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    register_and_verify(client, outbox, email="other@example.com")
    login(client)
    with new_client() as laptop, new_client() as other_user:
        assert login(laptop).status_code == 200
        assert login(other_user, email="other@example.com").status_code == 200
        assert post(client, "/api/auth/logout-all").status_code == 204
        assert client.get("/api/auth/me").status_code == 401
        assert laptop.get("/api/auth/me").status_code == 401
        assert other_user.get("/api/auth/me").status_code == 200
    assert scalar(engine, "SELECT count(*) FROM auth_sessions") == 1


def test_logout_all_requires_authentication(api):
    client, _, _ = api
    assert post(client, "/api/auth/logout-all").status_code == 401


def test_sessions_per_user_are_capped(auth_db):
    engine, _, _ = auth_db
    settings = get_auth_settings()
    with Session(engine, expire_on_commit=False) as db:
        users.register(db, EMAIL, PASSWORD, utcnow())
        user_id = db.scalars(select(User.id)).one()
        start = utcnow()
        for index in range(sessions.MAX_SESSIONS_PER_USER + 3):
            sessions.create(db, user_id, start + timedelta(seconds=index), settings)
    assert scalar(engine, "SELECT count(*) FROM auth_sessions") == sessions.MAX_SESSIONS_PER_USER


def test_login_rehashes_outdated_password_hash(api):
    from pwdlib.hashers.argon2 import Argon2Hasher
    client, engine, outbox = api
    register_and_verify(client, outbox)
    old = Argon2Hasher(time_cost=2, memory_cost=19456, parallelism=1).hash(passwords.prepare(PASSWORD))
    with engine.begin() as connection:
        connection.execute(text("UPDATE users SET password_hash = :h"), {"h": old})
    assert login(client).status_code == 200
    assert scalar(engine, "SELECT password_hash FROM users").startswith("$argon2id$v=19$m=65536,t=3,p=4$")


# --- rate limiting -------------------------------------------------------------

def test_account_failure_limit_blocks_then_expires_without_permanent_lockout(api):
    client, engine, outbox = api
    register_and_verify(client, outbox)
    statuses = [login(client, password="wrong password number %d!" % i).status_code for i in range(5)]
    assert statuses == [401] * 5
    blocked = login(client)  # correct password, but the account is throttled
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) <= 900
    # Move the window into the past: the limit lifts by itself.
    with engine.begin() as connection:
        connection.execute(text("UPDATE auth_rate_limits SET window_start = window_start - interval '1 hour'"))
    assert login(client).status_code == 200


def test_successful_logins_do_not_count_as_failures(api):
    client, _, outbox = api
    register_and_verify(client, outbox)
    for _ in range(4):
        assert login(client, password="wrong password but long").status_code == 401
    for _ in range(3):
        assert login(client).status_code == 200
    assert login(client, password="wrong password but long").status_code == 401
    assert login(client).status_code == 429


def test_login_ip_limit(api):
    client, _, _ = api
    statuses = [login(client, email=f"ghost{i}@example.com").status_code for i in range(21)]
    assert statuses == [401] * 20 + [429]


def test_concurrent_rate_limit_counts_are_exact(auth_db):
    engine, _, _ = auth_db
    secret = get_auth_settings().rate_limit_secret
    now = utcnow()
    barrier = threading.Barrier(12)
    limit = rate_limit.Limit("concurrency_test", 5, timedelta(minutes=15))

    def attempt(_):
        with Session(engine, expire_on_commit=False) as db:
            barrier.wait()
            try:
                return rate_limit.hit(db, secret, limit, "same-key", now).count
            except rate_limit.RateLimited:
                return None
    with ThreadPoolExecutor(12) as pool:
        results = list(pool.map(attempt, range(12)))
    assert sorted(r for r in results if r is not None) == [1, 2, 3, 4, 5]
    assert results.count(None) == 7
    assert scalar(engine, "SELECT request_count FROM auth_rate_limits") == 12


def test_concurrent_wrong_passwords_cannot_exceed_account_limit(api):
    client, _, outbox = api
    register_and_verify(client, outbox)
    barrier = threading.Barrier(10)

    def attempt(_):
        with new_client() as worker:
            barrier.wait()
            return login(worker, password="concurrent wrong guess").status_code
    with ThreadPoolExecutor(10) as pool:
        statuses = list(pool.map(attempt, range(10)))
    assert statuses.count(401) == 5 and statuses.count(429) == 5


def test_rate_limit_rows_hold_no_raw_identifiers(api):
    client, engine, _ = api
    login(client, email=EMAIL)
    with engine.connect() as connection:
        rows = connection.execute(text("SELECT bucket, key_hash FROM auth_rate_limits")).all()
    assert {row.bucket for row in rows} == {"login_ip", "login_account_ip_failures", "login_account_failures"}
    for row in rows:
        assert len(row.key_hash) == 32
        assert EMAIL.encode() not in bytes(row.key_hash) and b"127.0.0.1" not in bytes(row.key_hash)


def test_cleanup_removes_expired_rows_only(auth_db):
    engine, _, _ = auth_db
    settings = get_auth_settings()
    now = utcnow()
    with Session(engine, expire_on_commit=False) as db:
        users.register(db, EMAIL, PASSWORD, now)
        user_id = db.scalars(select(User.id)).one()
        sessions.create(db, user_id, now, settings)
        sessions.create(db, user_id, now - timedelta(days=8), settings)  # idle-expired
        rate_limit.hit(db, settings.rate_limit_secret, rate_limit.LOGIN_IP, "fresh", now)
        rate_limit.hit(db, settings.rate_limit_secret, rate_limit.LOGIN_IP, "stale", now - timedelta(hours=3))
        db.execute(text("UPDATE auth_email_tokens SET created_at = :c, expires_at = :e"),
                   {"c": now - timedelta(days=2), "e": now - timedelta(days=1)})
        db.commit()
        result = maintenance.cleanup(db, now, settings.idle_timeout)
    assert (result.sessions, result.email_tokens, result.rate_limits) == (1, 1, 1)
    assert scalar(engine, "SELECT count(*) FROM auth_sessions") == 1
    assert scalar(engine, "SELECT count(*) FROM auth_rate_limits") == 1


def test_opportunistic_cleanup_runs_during_rate_limit_hits(auth_db, monkeypatch):
    engine, _, _ = auth_db
    secret = get_auth_settings().rate_limit_secret
    now = utcnow()
    with Session(engine, expire_on_commit=False) as db:
        rate_limit.hit(db, secret, rate_limit.LOGIN_IP, "stale", now - timedelta(hours=3))
        monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 1)
        rate_limit.hit(db, secret, rate_limit.LOGIN_IP, "fresh", now)
    assert scalar(engine, "SELECT count(*) FROM auth_rate_limits") == 1


# --- logging and response hygiene ----------------------------------------------

def test_no_credentials_or_tokens_in_logs(api, caplog):
    caplog.set_level(logging.DEBUG)
    client, engine, outbox = api
    register_and_verify(client, outbox)
    verification_token = outbox.messages[-1].text.split("#token=", 1)[1].split()[0]
    login(client)
    session_token = client.cookies.get(COOKIE)
    client.get("/api/auth/me")
    login(client, password="a wrong password attempt")
    post(client, "/api/auth/logout")
    password_hash = scalar(engine, "SELECT password_hash FROM users")
    for secret in [PASSWORD, verification_token, session_token, password_hash, "a wrong password attempt"]:
        assert secret not in caplog.text


def test_email_delivery_failure_is_generic_and_not_logged_in_detail(api, monkeypatch, caplog):
    client, _, outbox = api
    caplog.set_level(logging.DEBUG)

    def broken(message):
        raise RuntimeError(f"SMTP exploded with {message.text}")
    monkeypatch.setattr(outbox, "send", broken)
    response = post(client, "/api/auth/register", {"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 202
    assert "Verification email delivery failed." in caplog.text
    assert "#token=" not in caplog.text and "SMTP exploded" not in caplog.text


# --- database -------------------------------------------------------------------

def test_constraints_and_cascades(auth_db):
    engine, _, _ = auth_db
    now = utcnow()
    valid_hash = passwords.hash_password(PASSWORD)
    with engine.connect() as connection:
        def rejects(sql, **params):
            with pytest.raises(IntegrityError):
                with connection.begin():
                    connection.execute(text(sql), params)
        insert_user = "INSERT INTO users (id, email, password_hash, created_at, updated_at) VALUES (:id, :email, :hash, now(), now())"
        with connection.begin():
            connection.execute(text(insert_user), {"id": uuid4(), "email": EMAIL, "hash": valid_hash})
        rejects(insert_user, id=uuid4(), email=EMAIL, hash=valid_hash)                     # unique email
        rejects(insert_user, id=uuid4(), email="Upper@Example.com", hash=valid_hash)       # normalized
        rejects(insert_user, id=uuid4(), email="plain@example.com", hash="plaintext-pass")  # argon2id only
        user_id = connection.execute(text("SELECT id FROM users")).scalar_one()
        connection.commit()
        insert_session = ("INSERT INTO auth_sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at)"
                          " VALUES (:id, :user, :hash, now(), now(), now() + interval '30 days')")
        rejects(insert_session, id=uuid4(), user=uuid4(), hash=b"x" * 32)                  # foreign key
        rejects(insert_session, id=uuid4(), user=user_id, hash=b"short")                  # hash length
        with connection.begin():
            connection.execute(text(insert_session), {"id": uuid4(), "user": user_id, "hash": b"x" * 32})
        rejects(insert_session, id=uuid4(), user=user_id, hash=b"x" * 32)                  # unique hash
        rejects("INSERT INTO auth_email_tokens (id, user_id, purpose, token_hash, created_at, expires_at)"
                " VALUES (:id, :user, 'magic_link', :hash, now(), now() + interval '1 day')",
                id=uuid4(), user=user_id, hash=b"y" * 32)                                     # purpose
        with connection.begin():
            connection.execute(text("INSERT INTO auth_email_tokens (id, user_id, purpose, token_hash, created_at, expires_at)"
                                    " VALUES (:id, :user, 'password_reset', :hash, now(), now() + interval '1 hour')"),
                               {"id": uuid4(), "user": user_id, "hash": b"z" * 32})
            connection.execute(text("DELETE FROM users"))
        assert connection.execute(text("SELECT count(*) FROM auth_sessions")).scalar() == 0
        assert connection.execute(text("SELECT count(*) FROM auth_email_tokens")).scalar() == 0


def test_migration_0001_to_0002_preserves_charging_records_and_roundtrips(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "0001_charging_sessions")
    record_id = uuid4()
    with engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO charging_sessions (id, station_name, charged_at, energy_kwh, duration_minutes, total_cost_inr)"
            " VALUES (:id, 'Legacy station', '2026-11-01T10:30:00+05:30', 36.125, 80, 480.25)"), {"id": record_id})
    # The 0002 step alone (0003 archives the records; see test_ownership_postgres.py).
    migrate(engine, config, "0002_auth_foundation")
    with engine.connect() as connection:
        tables = set(inspect(connection).get_table_names())
        assert {"users", "auth_sessions", "auth_email_tokens", "auth_rate_limits", "charging_sessions"} <= tables
        row = connection.execute(text("SELECT id, energy_kwh, total_cost_inr FROM charging_sessions")).one()
        assert (row.id, row.energy_kwh, row.total_cost_inr) == (record_id, Decimal("36.125"), Decimal("480.25"))
        columns = {c["name"] for c in inspect(connection).get_columns("charging_sessions")}
        assert "user_id" not in columns  # ownership arrives in 0003
    migrate(engine, config, "0001_charging_sessions", downgrade=True)
    with engine.connect() as connection:
        assert "users" not in inspect(connection).get_table_names()
        assert connection.execute(text("SELECT count(*) FROM charging_sessions")).scalar() == 1
    migrate(engine, config, "0002_auth_foundation")
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 1


def test_migration_from_empty_database_and_full_roundtrip(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "head")
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.check(config)
        head = ScriptDirectory.from_config(config).get_current_head()
        assert connection.execute(text("SELECT version_num FROM alembic_version")).scalar() == head
        config.attributes.pop("connection")
    migrate(engine, config, "base", downgrade=True)
    with engine.connect() as connection:
        assert set(inspect(connection).get_table_names()) <= {"alembic_version"}
    migrate(engine, config, "head")
    with engine.connect() as connection:
        indexes = {index["name"] for index in inspect(connection).get_indexes("auth_rate_limits")}
        assert "ix_auth_rate_limits_window_start" in indexes
        pk = inspect(connection).get_pk_constraint("auth_rate_limits")
        assert pk["constrained_columns"] == ["bucket", "key_hash", "window_start"]
        types = {c["name"]: c["type"] for c in inspect(connection).get_columns("auth_sessions")}
        assert getattr(types["expires_at"], "timezone", False)
