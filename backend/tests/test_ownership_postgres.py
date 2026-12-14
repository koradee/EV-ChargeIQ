"""PostgreSQL integration tests for charging-session ownership (Phase 9C).

Two (or more) real, verified, signed-in users share one isolated schema in
the dedicated *_test database. Every assertion goes through the HTTP API
except where the database itself is inspected.
"""
import threading
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.auth_config import get_auth_settings
from app.core.clock import utcnow
from app.db import session as database
from app.services.auth import rate_limit, sessions
from tests.auth_helpers import (
    COOKIE, client_with_cookie, make_client, register, sign_up_and_in, user_id,
)
from tests.conftest import migrate

pytestmark = pytest.mark.postgres

ALICE, BOB = "alice@example.com", "bob@example.com"
PAYLOAD = {
    "station_name": "Alice's private charger", "external_station_id": 4242,
    "charged_at": "2026-11-01T10:30:00+05:30", "energy_kwh": "36.125",
    "duration_minutes": 80, "total_cost_inr": "480.25", "notes": "Only Alice should see this",
}


@pytest.fixture
def users(pg_schema, auth_env, monkeypatch):
    engine, config = pg_schema
    migrate(engine, config)
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 0)
    with make_client() as alice, make_client() as bob:
        sign_up_and_in(alice, auth_env, ALICE)
        sign_up_and_in(bob, auth_env, BOB)
        yield alice, bob, engine, auth_env


def create(client, **changes):
    response = client.post("/api/sessions", json={**PAYLOAD, **changes})
    assert response.status_code == 201, response.text
    return response.json()


def scalar(engine, sql, **params):
    with engine.connect() as connection:
        return connection.execute(text(sql), params).scalar()


# --- core isolation ------------------------------------------------------------

def test_cross_user_isolation_end_to_end(users):
    alice, bob, engine, _ = users
    record = create(alice)
    assert "user_id" not in record
    assert scalar(engine, "SELECT user_id FROM charging_sessions WHERE id = :id", id=record["id"]) == user_id(engine, ALICE)

    assert alice.get("/api/sessions").json()["sessions"] == [record]
    assert alice.get(f"/api/sessions/{record['id']}").json() == record

    assert bob.get("/api/sessions").json() == {"sessions": [], "count": 0, "limit": 20, "offset": 0}
    unknown = bob.get(f"/api/sessions/{uuid4()}")
    stolen = bob.get(f"/api/sessions/{record['id']}")
    assert stolen.status_code == unknown.status_code == 404
    assert stolen.json() == unknown.json() == {"detail": {"code": "session_not_found", "message": "Charging session not found."}}
    blocked_delete = bob.delete(f"/api/sessions/{record['id']}")
    assert blocked_delete.status_code == 404 and blocked_delete.json() == unknown.json()
    for leaked in (PAYLOAD["station_name"], PAYLOAD["notes"], "36.125", "480.25"):
        assert leaked not in stolen.text and leaked not in blocked_delete.text

    assert alice.get(f"/api/sessions/{record['id']}").status_code == 200
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 1
    assert alice.delete(f"/api/sessions/{record['id']}").status_code == 204
    assert alice.get(f"/api/sessions/{record['id']}").status_code == 404
    assert alice.delete(f"/api/sessions/{record['id']}").status_code == 404


def test_decimal_and_timezone_contract_unchanged(users):
    alice, _, engine, _ = users
    record = create(alice, charged_at="2026-11-01T10:30:00+05:30", energy_kwh="0.001", total_cost_inr="0")
    assert record["charged_at"] == "2026-11-01T05:00:00Z"
    stored = alice.get(f"/api/sessions/{record['id']}").json()
    assert stored["charged_at"] == "2026-11-01T05:00:00Z"
    assert (stored["energy_kwh"], stored["total_cost_inr"]) == ("0.001", "0.00")
    assert set(record) == {
        "id", "station_name", "external_station_id", "charged_at", "energy_kwh",
        "duration_minutes", "total_cost_inr", "notes", "created_at", "updated_at",
    }


def test_pagination_is_owner_specific(users):
    alice, bob, _, _ = users
    alice_ids = [create(alice, charged_at=f"2026-11-0{day}T10:00:00Z")["id"] for day in (1, 2, 3)]
    bob_ids = [create(bob, charged_at=f"2026-11-0{day}T12:00:00Z", station_name="Bob's")["id"] for day in (1, 2)]
    pages = [alice.get(f"/api/sessions?limit=1&offset={offset}").json()["sessions"] for offset in range(4)]
    assert [page[0]["id"] for page in pages[:3]] == list(reversed(alice_ids)) and pages[3] == []
    assert [s["id"] for s in bob.get("/api/sessions?limit=100").json()["sessions"]] == list(reversed(bob_ids))
    assert bob.get("/api/sessions?offset=2").json()["count"] == 0


def test_concurrent_operations_stay_isolated(users):
    alice, bob, engine, _ = users
    tokens = {ALICE: alice.cookies.get(COOKIE), BOB: bob.cookies.get(COOKIE)}
    barrier = threading.Barrier(10)

    def create_as(email):
        with client_with_cookie(tokens[email]) as worker:
            barrier.wait()
            return email, create(worker, station_name=email)["id"]
    with ThreadPoolExecutor(10) as pool:
        created = list(pool.map(create_as, [ALICE, BOB] * 5))
    for email, client in ((ALICE, alice), (BOB, bob)):
        listed = client.get("/api/sessions?limit=100").json()["sessions"]
        assert sorted(s["id"] for s in listed) == sorted(i for e, i in created if e == email)
        assert {s["station_name"] for s in listed} == {email}

    target = next(i for e, i in created if e == ALICE)
    deleters = [tokens[ALICE], tokens[ALICE], tokens[BOB], tokens[BOB]]
    barrier = threading.Barrier(len(deleters))

    def delete_as(token):
        with client_with_cookie(token) as worker:
            barrier.wait()
            return worker.delete(f"/api/sessions/{target}").status_code
    with ThreadPoolExecutor(len(deleters)) as pool:
        statuses = list(pool.map(delete_as, deleters))
    assert sorted(statuses[:2]) == [204, 404] and statuses[2:] == [404, 404]
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 9


# --- authentication states -----------------------------------------------------------

def test_unauthenticated_requests_get_401(users):
    alice, _, _, _ = users
    record = create(alice)
    with make_client() as anonymous:
        for method, path, body in [
            ("POST", "/api/sessions", PAYLOAD), ("GET", "/api/sessions", None),
            ("GET", f"/api/sessions/{record['id']}", None), ("DELETE", f"/api/sessions/{record['id']}", None),
        ]:
            response = anonymous.request(method, path, json=body)
            assert response.status_code == 401 and response.json()["detail"]["code"] == "not_authenticated"
            assert PAYLOAD["station_name"] not in response.text


def test_revoked_sessions_get_401(users):
    alice, bob, _, _ = users
    old_alice = alice.cookies.get(COOKIE)
    assert alice.post("/api/auth/logout").status_code == 204
    with client_with_cookie(old_alice) as replay:
        assert replay.get("/api/sessions").status_code == 401
        assert replay.post("/api/sessions", json=PAYLOAD).status_code == 401
    old_bob = bob.cookies.get(COOKIE)
    assert bob.post("/api/auth/logout-all").status_code == 204
    with client_with_cookie(old_bob) as replay:
        assert replay.get("/api/sessions").status_code == 401


@pytest.mark.parametrize("sql", [
    "UPDATE auth_sessions SET created_at = now() - interval '9 days', last_seen_at = now() - interval '8 days'",
    "UPDATE auth_sessions SET created_at = now() - interval '31 days', expires_at = now() - interval '1 minute', last_seen_at = now()",
])
def test_expired_sessions_get_401(users, sql):
    alice, _, engine, _ = users
    create(alice)
    with engine.begin() as connection:
        connection.execute(text(sql))
    assert alice.get("/api/sessions").status_code == 401
    assert alice.post("/api/sessions", json=PAYLOAD).status_code == 401


def test_unverified_accounts_cannot_use_the_journal(users):
    alice, _, engine, outbox = users
    with make_client() as unverified:
        register(unverified, "pending@example.com")
        login = unverified.post("/api/auth/login", json={"email": "pending@example.com", "password": "plug in, charge up, drive far"})
        assert login.status_code == 403
        assert unverified.get("/api/sessions").status_code == 401
    # Even a session row for an unverified account (e.g. verification revoked) is refused.
    pending = user_id(engine, "pending@example.com")
    with Session(engine, expire_on_commit=False) as db:
        token = sessions.create(db, pending, utcnow(), get_auth_settings())
    with client_with_cookie(token) as forged:
        assert forged.get("/api/sessions").status_code == 401
    record = create(alice)
    with engine.begin() as connection:
        connection.execute(text("UPDATE users SET email_verified_at = NULL WHERE email = :e"), {"e": ALICE})
    assert alice.get(f"/api/sessions/{record['id']}").status_code == 401


# --- forged ownership --------------------------------------------------------------

def test_forged_owner_fields_rejected_or_ignored(users):
    alice, bob, engine, _ = users
    bob_id = str(user_id(engine, BOB))
    for field in ("user_id", "owner_id"):
        response = alice.post("/api/sessions", json={**PAYLOAD, field: bob_id})
        assert response.status_code == 422
    assert alice.get(f"/api/sessions?user_id={bob_id}").status_code == 422
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 0
    # Identity headers are never trusted: the record still belongs to Alice.
    record = alice.post("/api/sessions", json=PAYLOAD, headers={"X-User-Id": bob_id, "X-Owner-Id": bob_id}).json()
    assert scalar(engine, "SELECT user_id FROM charging_sessions WHERE id = :id", id=record["id"]) == user_id(engine, ALICE)
    assert bob.get("/api/sessions").json()["count"] == 0


def test_bob_cannot_reach_alice_records_with_his_own_cookie_and_her_ids(users):
    alice, bob, _, _ = users
    ids = [create(alice)["id"] for _ in range(3)]
    for record_id in ids:
        assert bob.get(f"/api/sessions/{record_id}").status_code == 404
        assert bob.delete(f"/api/sessions/{record_id}").status_code == 404
    assert alice.get("/api/sessions").json()["count"] == 3


# --- CSRF with real sessions ----------------------------------------------------------

def test_csrf_enforced_for_signed_in_create_and_delete(users):
    alice, _, engine, _ = users
    record = create(alice)
    bare = {"X-EVCIQ-CSRF": "", "Origin": "http://localhost:5173"}
    assert alice.post("/api/sessions", json=PAYLOAD, headers=bare).status_code == 403
    assert alice.delete(f"/api/sessions/{record['id']}", headers=bare).status_code == 403
    cross = {"Sec-Fetch-Site": "cross-site"}
    assert alice.post("/api/sessions", json=PAYLOAD, headers=cross).status_code == 403
    assert alice.delete(f"/api/sessions/{record['id']}", headers=cross).status_code == 403
    assert alice.delete(f"/api/sessions/{record['id']}", headers={"Origin": "http://localhost:3000"}).status_code == 403
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 1


# --- archive and referential integrity ---------------------------------------------

def test_archived_records_are_invisible_to_every_user(users):
    alice, _, engine, _ = users
    legacy_id = uuid4()
    with engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO legacy_charging_sessions (id, station_name, charged_at, energy_kwh, duration_minutes,"
            " total_cost_inr, created_at, updated_at) VALUES (:id, 'Archived station', now(), 1, 1, 0, now(), now())"
        ), {"id": legacy_id})
    assert alice.get("/api/sessions").json()["count"] == 0
    assert alice.get(f"/api/sessions/{legacy_id}").status_code == 404
    assert alice.delete(f"/api/sessions/{legacy_id}").status_code == 404
    assert scalar(engine, "SELECT count(*) FROM legacy_charging_sessions") == 1


def test_users_with_journal_records_cannot_be_deleted_implicitly(users):
    alice, _, engine, _ = users
    create(alice)
    with engine.connect() as connection:
        with pytest.raises(IntegrityError):
            with connection.begin():
                connection.execute(text("DELETE FROM users WHERE email = :e"), {"e": ALICE})
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 1
