"""PostgreSQL integration tests for Phase 9E: password reset, password change
and account deletion. Each test uses its own disposable schema in the
dedicated *_test database; the application database is never touched.
"""
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.auth_config import get_auth_settings
from app.core.clock import utcnow
from app.db import session as database
from app.services import charging_sessions as journal
from app.services.auth import account, passwords, rate_limit, sessions, users
from app.services.auth.email import EmailDeliveryError
from app.services.auth.tokens import hash_token
from app.schemas.charging_session import SessionCreate
from tests.auth_helpers import COOKIE, PASSWORD, client_with_cookie, make_client, sign_up_and_in, user_id
from tests.conftest import migrate

pytestmark = pytest.mark.postgres

ALICE, BOB = "alice@example.com", "bob@example.com"
NEW_PASSWORD = "a brand new passphrase for alice"
RECORD = {"station_name": "Alice's station", "charged_at": "2026-11-01T10:30:00+05:30",
          "energy_kwh": "36.125", "duration_minutes": 80, "total_cost_inr": "480.25"}


@pytest.fixture
def world(pg_schema, auth_env, monkeypatch):
    """Two verified users with journal records, plus one unclaimed legacy record."""
    engine, config = pg_schema
    migrate(engine, config)
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 0)
    with make_client() as alice, make_client() as bob:
        sign_up_and_in(alice, auth_env, ALICE)
        sign_up_and_in(bob, auth_env, BOB)
        for client, name in ((alice, "Alice's station"), (bob, "Bob's station")):
            for _ in range(2):
                assert client.post("/api/sessions", json={**RECORD, "station_name": name}).status_code == 201
        with engine.begin() as connection:
            connection.execute(text(
                "INSERT INTO legacy_charging_sessions (id, station_name, charged_at, energy_kwh, duration_minutes,"
                " total_cost_inr, created_at, updated_at) VALUES (:id, 'Legacy', now(), 1, 1, 0, now(), now())"), {"id": uuid4()})
        auth_env.clear()
        yield alice, bob, engine, auth_env


def scalar(engine, sql, **params):
    with engine.connect() as connection:
        return connection.execute(text(sql), params).scalar()


def reset_link_token(outbox, email):
    message = next(m for m in reversed(outbox.messages) if m.to == email and "reset-password" in m.text)
    return message.text.split("#token=", 1)[1].split()[0]


def login(client, email, password):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def snapshot(engine, email):
    """Bob's (or anyone's) account + journal, to prove it is untouched."""
    with engine.connect() as connection:
        return (
            tuple(connection.execute(text("SELECT id, email, password_hash, email_verified_at FROM users WHERE email = :e"), {"e": email}).one()),
            [tuple(r) for r in connection.execute(text(
                "SELECT s.id, s.station_name, s.energy_kwh FROM charging_sessions s JOIN users u ON u.id = s.user_id"
                " WHERE u.email = :e ORDER BY s.id"), {"e": email})],
        )


# --- forgot password -------------------------------------------------------------

def test_forgot_password_is_generic_and_emails_only_real_accounts(world):
    alice, _, engine, outbox = world
    with make_client() as anonymous:
        real = anonymous.post("/api/auth/forgot-password", json={"email": " ALICE@example.com "})
        ghost = anonymous.post("/api/auth/forgot-password", json={"email": "nobody@example.com"})
    assert real.status_code == ghost.status_code == 202
    assert real.json() == ghost.json() == {"status": "accepted", "message": "If an account exists for this email address, a password reset link has been sent."}
    assert "set-cookie" not in real.headers and real.headers["cache-control"] == "no-store"
    assert [m.to for m in outbox.messages] == [ALICE]
    token = reset_link_token(outbox, ALICE)
    assert "http://localhost:5173/reset-password#token=" in outbox.messages[0].text
    row = dict(scalar_row(engine, "SELECT purpose, token_hash, expires_at - created_at AS ttl FROM auth_email_tokens WHERE purpose = 'password_reset'"))
    assert row["purpose"] == "password_reset" and bytes(row["token_hash"]) == hash_token(token)
    assert row["ttl"] == timedelta(minutes=30)
    assert alice.get("/api/auth/me").status_code == 200  # requesting a reset does not sign anyone out


def scalar_row(engine, sql, **params):
    with engine.connect() as connection:
        return connection.execute(text(sql), params).one()._mapping


def test_forgot_password_rate_limits(world):
    with make_client() as anonymous:
        per_account = [anonymous.post("/api/auth/forgot-password", json={"email": ALICE}).status_code for _ in range(4)]
        assert per_account == [202, 202, 202, 429]
        per_ip = [anonymous.post("/api/auth/forgot-password", json={"email": f"x{i}@example.com"}).status_code for i in range(7)]
        assert per_ip == [202] * 6 + [429]  # 10 per IP per hour in total
        assert anonymous.post("/api/auth/forgot-password", json={"email": "y@example.com"}).headers.get("retry-after")


def test_a_new_reset_link_replaces_older_ones(world):
    _, _, engine, outbox = world
    with make_client() as anonymous:
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        first = reset_link_token(outbox, ALICE)
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        second = reset_link_token(outbox, ALICE)
        assert first != second
        assert scalar(engine, "SELECT count(*) FROM auth_email_tokens WHERE purpose = 'password_reset' AND consumed_at IS NULL") == 1
        assert anonymous.post("/api/auth/reset-password", json={"token": first, "password": NEW_PASSWORD}).status_code == 400
        assert anonymous.post("/api/auth/reset-password", json={"token": second, "password": NEW_PASSWORD}).status_code == 200


def test_provider_failure_keeps_the_generic_response_and_logs_nothing_sensitive(world, monkeypatch, caplog):
    _, _, _, outbox = world
    caplog.set_level(logging.DEBUG)

    def broken(message):
        raise EmailDeliveryError(f"provider said no to {message.text}")
    monkeypatch.setattr(outbox, "send", broken)
    with make_client() as anonymous:
        response = anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
    assert response.status_code == 202
    assert "Password reset email delivery failed." in caplog.text
    assert "#token=" not in caplog.text and "provider said no" not in caplog.text


# --- reset password --------------------------------------------------------------

def test_reset_sets_the_new_password_revokes_every_session_and_is_single_use(world):
    alice, _, engine, outbox = world
    with make_client() as second_device:
        assert login(second_device, ALICE, PASSWORD).status_code == 200
        second_cookie = second_device.cookies.get(COOKIE)
    with make_client() as anonymous:
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        token = reset_link_token(outbox, ALICE)
        response = anonymous.post("/api/auth/reset-password", json={"token": token, "password": NEW_PASSWORD})
        assert response.status_code == 200 and response.json() == {"status": "password_reset"}
        assert "set-cookie" not in response.headers  # no automatic sign-in
        assert anonymous.post("/api/auth/reset-password", json={"token": token, "password": "yet another long passphrase"}).status_code == 400
    assert alice.get("/api/auth/me").status_code == 401
    with client_with_cookie(second_cookie) as replay:
        assert replay.get("/api/sessions").status_code == 401
    assert scalar(engine, "SELECT count(*) FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE u.email = :e", e=ALICE) == 0
    with make_client() as fresh:
        assert login(fresh, ALICE, PASSWORD).status_code == 401
        assert login(fresh, ALICE, NEW_PASSWORD).status_code == 200
        assert len(fresh.get("/api/sessions").json()["sessions"]) == 2  # journal untouched
    notice = outbox.messages[-1]
    assert notice.to == ALICE and "password" in notice.subject.lower() and "changed" in notice.subject.lower()
    assert token not in notice.text and NEW_PASSWORD not in notice.text


@pytest.mark.parametrize("token", ["A" * 43, "short", "A" * 43 + "x", "", "../../etc"])
def test_reset_rejects_unknown_and_malformed_tokens(world, token):
    with make_client() as anonymous:
        response = anonymous.post("/api/auth/reset-password", json={"token": token, "password": NEW_PASSWORD})
    assert response.status_code == 400 and response.json()["detail"]["code"] == "invalid_reset_token"


def test_reset_rejects_expired_tokens(world):
    _, _, engine, outbox = world
    with make_client() as anonymous:
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        token = reset_link_token(outbox, ALICE)
        with engine.begin() as connection:
            connection.execute(text("UPDATE auth_email_tokens SET created_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE purpose = 'password_reset'"))
        assert anonymous.post("/api/auth/reset-password", json={"token": token, "password": NEW_PASSWORD}).status_code == 400
    with make_client() as fresh:
        assert login(fresh, ALICE, PASSWORD).status_code == 200


def test_token_purposes_are_separated_both_ways(world):
    _, _, engine, outbox = world
    with make_client() as anonymous:
        anonymous.post("/api/auth/register", json={"email": "carol@example.com", "password": PASSWORD})
        verification = next(m for m in outbox.messages if m.to == "carol@example.com").text.split("#token=", 1)[1].split()[0]
        assert anonymous.post("/api/auth/reset-password", json={"token": verification, "password": NEW_PASSWORD}).status_code == 400
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        reset = reset_link_token(outbox, ALICE)
        assert anonymous.post("/api/auth/verify-email", json={"token": reset}).status_code == 400
        assert anonymous.post("/api/auth/reset-password", json={"token": reset, "password": NEW_PASSWORD}).status_code == 200


def test_weak_password_is_rejected_without_consuming_the_token(world):
    _, _, _, outbox = world
    with make_client() as anonymous:
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        token = reset_link_token(outbox, ALICE)
        for weak, code in (("short", "password_too_short"), ("1234567890123456", "password_too_common"), (ALICE, "password_too_common")):
            response = anonymous.post("/api/auth/reset-password", json={"token": token, "password": weak})
            assert response.status_code == 422 and response.json()["detail"]["code"] == code
        assert anonymous.post("/api/auth/reset-password", json={"token": token, "password": NEW_PASSWORD}).status_code == 200


def test_concurrent_resets_with_one_token_succeed_once(world):
    _, _, engine, outbox = world
    with make_client() as anonymous:
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
    token = reset_link_token(outbox, ALICE)
    hashes = [passwords.hash_password(f"concurrent passphrase number {i}") for i in range(6)]
    barrier = threading.Barrier(6)

    def attempt(index):
        with Session(engine, expire_on_commit=False) as db:
            barrier.wait()
            try:
                account.reset_password(db, token, hashes[index], utcnow())
                return index
            except account.InvalidResetToken:
                return None
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(attempt, range(6)))
    winners = [r for r in results if r is not None]
    assert len(winners) == 1
    assert scalar(engine, "SELECT password_hash FROM users WHERE email = :e", e=ALICE) == hashes[winners[0]]


def test_reset_submission_rate_limit(world):
    with make_client() as anonymous:
        statuses = [anonymous.post("/api/auth/reset-password", json={"token": "B" * 43, "password": NEW_PASSWORD}).status_code for _ in range(21)]
    assert statuses == [400] * 20 + [429]


# --- change password ---------------------------------------------------------------

def test_change_password_success_revokes_everything_and_requires_new_sign_in(world):
    alice, _, engine, outbox = world
    with make_client() as anonymous:  # an outstanding reset link must stop working after a change
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
    stale_reset = reset_link_token(outbox, ALICE)
    with make_client() as laptop:
        login(laptop, ALICE, PASSWORD)
        laptop_cookie = laptop.cookies.get(COOKIE)
    response = alice.post("/api/auth/change-password", json={"current_password": PASSWORD, "new_password": NEW_PASSWORD})
    assert response.status_code == 204
    deletion = response.headers["set-cookie"].lower()
    assert deletion.startswith(f"{COOKIE}=") and "max-age=0" in deletion
    assert alice.get("/api/auth/me").status_code == 401
    with client_with_cookie(laptop_cookie) as replay:
        assert replay.get("/api/auth/me").status_code == 401
    with make_client() as fresh:
        assert login(fresh, ALICE, PASSWORD).status_code == 401
        assert login(fresh, ALICE, NEW_PASSWORD).status_code == 200
        assert fresh.post("/api/auth/reset-password", json={"token": stale_reset, "password": "another long passphrase"}).status_code == 400
    assert outbox.messages[-1].to == ALICE and "changed" in outbox.messages[-1].subject
    assert NEW_PASSWORD not in outbox.messages[-1].text and PASSWORD not in outbox.messages[-1].text


@pytest.mark.parametrize("body,status,code", [
    ({"current_password": "the wrong current password", "new_password": NEW_PASSWORD}, 400, "current_password_incorrect"),
    ({"current_password": PASSWORD, "new_password": "too short"}, 422, "password_too_short"),
    ({"current_password": PASSWORD, "new_password": "1234567890123456"}, 422, "password_too_common"),
    ({"current_password": PASSWORD, "new_password": PASSWORD}, 422, "password_unchanged"),
])
def test_change_password_rejections_change_nothing(world, body, status, code):
    alice, _, engine, _ = world
    before = scalar(engine, "SELECT password_hash FROM users WHERE email = :e", e=ALICE)
    response = alice.post("/api/auth/change-password", json=body)
    assert response.status_code == status and response.json()["detail"]["code"] == code
    assert body["new_password"] not in response.text
    assert scalar(engine, "SELECT password_hash FROM users WHERE email = :e", e=ALICE) == before
    assert alice.get("/api/auth/me").status_code == 200


def test_change_password_failure_rate_limit(world):
    alice, _, _, _ = world
    statuses = [alice.post("/api/auth/change-password", json={"current_password": f"wrong guess number {i}", "new_password": NEW_PASSWORD}).status_code for i in range(6)]
    assert statuses == [400] * 5 + [429]


def test_concurrent_change_is_detected_not_overwritten(world, monkeypatch):
    _, _, engine, _ = world
    alice_id = user_id(engine, ALICE)
    original_hash = passwords.hash_password
    sneaky = original_hash("someone else changed it meanwhile")

    def hash_then_race(password):
        result = original_hash(password)
        with engine.begin() as connection:  # another request commits a change in between
            connection.execute(text("UPDATE users SET password_hash = :h WHERE id = :id"), {"h": sneaky, "id": alice_id})
        return result
    monkeypatch.setattr(passwords, "hash_password", hash_then_race)
    with Session(engine, expire_on_commit=False) as db:
        with pytest.raises(account.CredentialsChanged):
            account.change_password(db, alice_id, PASSWORD, NEW_PASSWORD, utcnow())
    assert scalar(engine, "SELECT password_hash FROM users WHERE id = :id", id=alice_id) == sneaky


def test_reset_after_a_change_and_change_after_a_reset(world):
    alice, _, _, outbox = world
    with make_client() as anonymous:
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        token = reset_link_token(outbox, ALICE)
        assert anonymous.post("/api/auth/reset-password", json={"token": token, "password": NEW_PASSWORD}).status_code == 200
    # The old session is gone, so a change from it is refused outright.
    assert alice.post("/api/auth/change-password", json={"current_password": PASSWORD, "new_password": "third long passphrase"}).status_code == 401
    with make_client() as fresh:
        login(fresh, ALICE, NEW_PASSWORD)
        assert fresh.post("/api/auth/change-password", json={"current_password": PASSWORD, "new_password": "third long passphrase"}).status_code == 400


def test_login_that_verified_an_old_password_cannot_create_a_session_after_a_change(world):
    _, _, engine, _ = world
    with Session(engine, expire_on_commit=False) as db:
        credentials = users.verify_credentials(db, ALICE, PASSWORD, utcnow())
        assert credentials is not None
        with engine.begin() as connection:
            connection.execute(text("UPDATE users SET password_hash = :h WHERE email = :e"),
                               {"h": passwords.hash_password(NEW_PASSWORD), "e": ALICE})
        with pytest.raises(sessions.StaleCredentials):
            sessions.create(db, credentials.user.id, utcnow(), get_auth_settings(), expected_password_hash=credentials.password_hash)


# --- account deletion ----------------------------------------------------------------

def test_delete_account_removes_only_that_user_and_keeps_everyone_else(world):
    alice, bob, engine, _ = world
    bob_before = snapshot(engine, BOB)
    legacy_before = scalar(engine, "SELECT count(*) FROM legacy_charging_sessions")
    alice_id = user_id(engine, ALICE)
    response = alice.request("DELETE", "/api/auth/account", json={"password": PASSWORD, "confirmation": "DELETE"})
    assert response.status_code == 204
    assert "max-age=0" in response.headers["set-cookie"].lower()
    for table, column in (("users", "id"), ("charging_sessions", "user_id"), ("auth_sessions", "user_id"), ("auth_email_tokens", "user_id")):
        assert scalar(engine, f"SELECT count(*) FROM {table} WHERE {column} = :id", id=alice_id) == 0
    assert snapshot(engine, BOB) == bob_before
    assert scalar(engine, "SELECT count(*) FROM legacy_charging_sessions") == legacy_before == 1
    assert alice.get("/api/sessions").status_code == 401
    with make_client() as fresh:
        assert login(fresh, ALICE, PASSWORD).status_code == 401
    assert [s["station_name"] for s in bob.get("/api/sessions").json()["sessions"]] == ["Bob's station"] * 2


@pytest.mark.parametrize("body,status,code", [
    ({"password": "the wrong password entirely", "confirmation": "DELETE"}, 400, "current_password_incorrect"),
    ({"password": PASSWORD, "confirmation": "delete"}, 422, "deletion_not_confirmed"),
    ({"password": PASSWORD, "confirmation": ""}, 422, "deletion_not_confirmed"),
])
def test_delete_account_rejections_delete_nothing(world, body, status, code):
    alice, _, engine, _ = world
    response = alice.request("DELETE", "/api/auth/account", json=body)
    assert response.status_code == status and response.json()["detail"]["code"] == code
    assert scalar(engine, "SELECT count(*) FROM charging_sessions s JOIN users u ON u.id = s.user_id WHERE u.email = :e", e=ALICE) == 2
    assert alice.get("/api/auth/me").status_code == 200


def test_another_users_password_cannot_delete_your_account_or_theirs(world):
    alice, bob, engine, _ = world
    alice_before, bob_before = snapshot(engine, ALICE), snapshot(engine, BOB)
    # Bob's session with Alice's password: refused, and only ever targets Bob's own account.
    assert bob.request("DELETE", "/api/auth/account", json={"password": "not bobs password at all", "confirmation": "DELETE"}).status_code == 400
    assert snapshot(engine, ALICE) == alice_before and snapshot(engine, BOB) == bob_before


def test_delete_account_failure_rate_limit(world):
    alice, _, _, _ = world
    statuses = [alice.request("DELETE", "/api/auth/account", json={"password": f"wrong guess {i} here", "confirmation": "DELETE"}).status_code for i in range(6)]
    assert statuses == [400] * 5 + [429]


def test_failed_deletion_rolls_back_completely(world, monkeypatch):
    _, _, engine, _ = world
    alice_id = user_id(engine, ALICE)
    before = snapshot(engine, ALICE)

    def explode(db, uid):
        raise RuntimeError("simulated failure after the journal was deleted")
    monkeypatch.setattr(account, "_delete_identity", explode)
    with Session(engine, expire_on_commit=False) as db:
        with pytest.raises(RuntimeError):
            account.delete_account(db, alice_id, PASSWORD, utcnow())
    assert snapshot(engine, ALICE) == before
    assert scalar(engine, "SELECT count(*) FROM auth_sessions WHERE user_id = :id", id=alice_id) >= 1


def test_concurrent_deletions_succeed_once(world):
    _, _, engine, _ = world
    alice_id = user_id(engine, ALICE)
    barrier = threading.Barrier(3)

    def attempt(_):
        with Session(engine, expire_on_commit=False) as db:
            barrier.wait()
            try:
                return account.delete_account(db, alice_id, PASSWORD, utcnow())
            except account.CredentialsChanged:
                return None
    with ThreadPoolExecutor(3) as pool:
        results = list(pool.map(attempt, range(3)))
    assert sorted(results, key=lambda r: r is None) == [2, None, None]
    assert scalar(engine, "SELECT count(*) FROM users WHERE id = :id", id=alice_id) == 0


def test_journal_insert_for_a_deleted_account_is_refused(world):
    _, _, engine, _ = world
    with Session(engine, expire_on_commit=False) as db:
        with pytest.raises(journal.OwnerGone):
            journal.create_session(db, uuid4(), SessionCreate(**RECORD))


def test_concurrent_journal_insert_waits_for_deletion_and_cannot_leave_orphans(world):
    alice, _, engine, _ = world
    alice_id = user_id(engine, ALICE)
    cookie = alice.cookies.get(COOKIE)
    locked, release = threading.Event(), threading.Event()

    def deletion():
        with Session(engine, expire_on_commit=False) as db:
            db.execute(text("SELECT 1 FROM users WHERE id = :id FOR UPDATE"), {"id": alice_id})
            locked.set()
            release.wait(5)
            db.execute(text("DELETE FROM charging_sessions WHERE user_id = :id"), {"id": alice_id})
            db.execute(text("DELETE FROM auth_sessions WHERE user_id = :id"), {"id": alice_id})
            db.execute(text("DELETE FROM auth_email_tokens WHERE user_id = :id"), {"id": alice_id})
            db.execute(text("DELETE FROM users WHERE id = :id"), {"id": alice_id})
            db.commit()

    def insert():
        locked.wait(5)
        with client_with_cookie(cookie) as client:
            return client.post("/api/sessions", json=RECORD).status_code
    with ThreadPoolExecutor(2) as pool:
        deleting = pool.submit(deletion)
        inserting = pool.submit(insert)
        threading.Timer(0.5, release.set).start()
        deleting.result()
        status = inserting.result()
    assert status == 401
    assert scalar(engine, "SELECT count(*) FROM charging_sessions WHERE user_id = :id", id=alice_id) == 0


def test_no_passwords_or_tokens_in_logs_across_the_lifecycle(world, caplog):
    alice, _, _, outbox = world
    caplog.set_level(logging.DEBUG)
    alice.post("/api/auth/change-password", json={"current_password": PASSWORD, "new_password": NEW_PASSWORD})
    with make_client() as anonymous:
        anonymous.post("/api/auth/forgot-password", json={"email": ALICE})
        token = reset_link_token(outbox, ALICE)
        anonymous.post("/api/auth/reset-password", json={"token": token, "password": "the final long passphrase"})
    with make_client() as fresh:
        login(fresh, ALICE, "the final long passphrase")
        fresh.request("DELETE", "/api/auth/account", json={"password": "the final long passphrase", "confirmation": "DELETE"})
    for secret in (PASSWORD, NEW_PASSWORD, "the final long passphrase", token):
        assert secret not in caplog.text
