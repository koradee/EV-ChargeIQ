"""PostgreSQL tests for migration 0003 (legacy archive + ownership) and the
legacy claim tool. Every test uses its own random schema inside the
dedicated *_test database; the application database is never touched.
"""
import importlib.util
import io
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from alembic import command
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from app.cli import claim_legacy_sessions as cli
from app.db import session as database
from app.services import legacy_sessions
from app.services.auth import rate_limit
from tests.auth_helpers import make_client, sign_up_and_in
from tests.conftest import migrate

pytestmark = pytest.mark.postgres

COLUMNS = ("id", "station_name", "external_station_id", "charged_at", "energy_kwh",
           "duration_minutes", "total_cost_inr", "notes", "created_at", "updated_at")
SELECT = ", ".join(COLUMNS)
LEGACY_ROWS = [
    # Varied values: NULLs, unicode, max precision, zero cost, distinct offsets,
    # updated_at later than created_at.
    {"id": UUID("00000000-0000-4000-8000-000000000001"), "station_name": "Pune Fast Hub",
     "external_station_id": 101, "charged_at": "2026-10-01T08:15:00+05:30", "energy_kwh": "36.125",
     "duration_minutes": 80, "total_cost_inr": "480.25", "notes": "Morning charge",
     "created_at": "2026-10-01T09:00:00+05:30", "updated_at": "2026-10-02T09:00:00+05:30"},
    {"id": UUID("00000000-0000-4000-8000-000000000002"), "station_name": "चार्जिंग स्टेशन ⚡",
     "external_station_id": None, "charged_at": "2026-10-05T23:59:59.123456Z", "energy_kwh": "999999999.999",
     "duration_minutes": 2147483647, "total_cost_inr": "0.00", "notes": None,
     "created_at": "2026-10-06T00:00:00Z", "updated_at": "2026-10-06T00:00:00Z"},
    {"id": UUID("00000000-0000-4000-8000-000000000003"), "station_name": "Highway stop",
     "external_station_id": 2147483647, "charged_at": "2026-10-09T12:00:00-04:00", "energy_kwh": "0.001",
     "duration_minutes": 1, "total_cost_inr": "9999999999.99", "notes": "x" * 2000,
     "created_at": "2026-10-09T16:30:00Z", "updated_at": "2026-10-09T16:30:00Z"},
]
INSERT = (f"INSERT INTO charging_sessions ({SELECT}) VALUES "
          "(:id, :station_name, :external_station_id, :charged_at, :energy_kwh, :duration_minutes,"
          " :total_cost_inr, :notes, :created_at, :updated_at)")
MIGRATION_PATH = Path(__file__).resolve().parents[1] / "migrations" / "versions" / "0003_charging_session_ownership.py"


def load_migration():
    spec = importlib.util.spec_from_file_location("migration_0003", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def seed_legacy(engine) -> list[tuple]:
    with engine.begin() as connection:
        for row in LEGACY_ROWS:
            connection.execute(text(INSERT), row)
    return snapshot(engine, "charging_sessions")


def snapshot(engine, table: str) -> list[tuple]:
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(f"SELECT {SELECT} FROM {table} ORDER BY id"))]


def scalar(engine, sql, **params):
    with engine.connect() as connection:
        return connection.execute(text(sql), params).scalar()


def version(engine) -> str:
    return scalar(engine, "SELECT version_num FROM alembic_version")


def tables(engine) -> set[str]:
    with engine.connect() as connection:
        return set(inspect(connection).get_table_names())


def alembic_check(engine, config) -> None:
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        try:
            command.check(config)
        finally:
            config.attributes.pop("connection", None)


def add_verified_user(engine, email="owner@example.com", verified=True) -> UUID:
    uid = uuid4()
    with engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO users (id, email, password_hash, email_verified_at, created_at, updated_at)"
            " VALUES (:id, :email, :hash, CASE WHEN :verified THEN now() END, now(), now())"
        ), {"id": uid, "email": email, "hash": "$argon2id$v=19$m=65536,t=3,p=4$placeholder", "verified": verified})
    return uid


# --- upgrade ---------------------------------------------------------------------

@pytest.mark.parametrize("start", ["0001_charging_sessions", "0002_auth_foundation"])
def test_upgrade_archives_existing_records_exactly(pg_schema, start):
    engine, config = pg_schema
    migrate(engine, config, start)
    before = seed_legacy(engine)
    assert len(before) == 3
    migrate(engine, config, "head")

    assert version(engine) == "0003_charging_session_ownership"
    assert snapshot(engine, "legacy_charging_sessions") == before          # same ids, exact values
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 0
    assert scalar(engine, "SELECT count(*) FROM legacy_charging_sessions WHERE archived_at IS NULL") == 0
    row = dict(zip(COLUMNS, before[1]))
    assert row["energy_kwh"] == Decimal("999999999.999") and row["total_cost_inr"] == Decimal("0.00")
    assert row["charged_at"] == datetime(2026, 10, 5, 23, 59, 59, 123456, tzinfo=timezone.utc)
    alembic_check(engine, config)


def test_upgrade_empty_database(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "head")
    assert {"charging_sessions", "legacy_charging_sessions", "users"} <= tables(engine)
    assert scalar(engine, "SELECT count(*) FROM legacy_charging_sessions") == 0
    alembic_check(engine, config)


def test_schema_after_upgrade(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "head")
    with engine.connect() as connection:
        inspector = inspect(connection)
        columns = {c["name"]: c for c in inspector.get_columns("charging_sessions")}
        assert columns["user_id"]["nullable"] is False
        foreign_keys = inspector.get_foreign_keys("charging_sessions")
        assert [(fk["name"], fk["constrained_columns"], fk["referred_table"], fk["options"].get("ondelete"))
                for fk in foreign_keys] == [("fk_sessions_user_id", ["user_id"], "users", "RESTRICT")]
        indexes = {i["name"]: i["column_names"] for i in inspector.get_indexes("charging_sessions")}
        assert indexes == {"ix_sessions_owner_newest": ["user_id", "charged_at", "created_at", "id"]}
        legacy = {c["name"]: c for c in inspector.get_columns("legacy_charging_sessions")}
        assert list(legacy) == [*COLUMNS, "archived_at"]
        assert (legacy["energy_kwh"]["type"].precision, legacy["energy_kwh"]["type"].scale) == (12, 3)
        assert (legacy["total_cost_inr"]["type"].precision, legacy["total_cost_inr"]["type"].scale) == (12, 2)
        assert all(legacy[c]["type"].timezone for c in ("charged_at", "created_at", "updated_at", "archived_at"))
        assert legacy["notes"]["nullable"] and legacy["external_station_id"]["nullable"]
        assert not legacy["station_name"]["nullable"] and not legacy["archived_at"]["nullable"]
        assert inspector.get_pk_constraint("legacy_charging_sessions")["constrained_columns"] == ["id"]
        checks = {c["name"] for c in inspector.get_check_constraints("legacy_charging_sessions")}
        assert {"ck_legacy_sessions_energy", "ck_legacy_sessions_cost", "ck_legacy_sessions_timestamps"} <= checks
        assert connection.execute(text(
            "SELECT count(*) FROM pg_constraint WHERE conrelid = 'legacy_charging_sessions'::regclass AND contype = 'f'"
        )).scalar() == 0

    insert = ("INSERT INTO charging_sessions (id, user_id, station_name, charged_at, energy_kwh, duration_minutes,"
              " total_cost_inr) VALUES (:id, :user, 'S', now(), 1, 1, 0)")
    with engine.connect() as connection:
        for user in (None, uuid4()):  # NOT NULL, then foreign key
            with pytest.raises(IntegrityError):
                with connection.begin():
                    connection.execute(text(insert), {"id": uuid4(), "user": user})


def test_copy_verification_detects_any_difference(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "0002_auth_foundation")
    seed_legacy(engine)
    verify = load_migration().VERIFY_IDENTICAL_SQL
    tampering = [
        "UPDATE legacy_charging_sessions SET energy_kwh = energy_kwh + 0.001 WHERE id = '00000000-0000-4000-8000-000000000001'",
        "UPDATE legacy_charging_sessions SET notes = 'changed' WHERE id = '00000000-0000-4000-8000-000000000002'",
        "UPDATE legacy_charging_sessions SET charged_at = charged_at + interval '1 microsecond' WHERE id = '00000000-0000-4000-8000-000000000003'",
        "DELETE FROM legacy_charging_sessions WHERE id = '00000000-0000-4000-8000-000000000003'",
        "UPDATE legacy_charging_sessions SET id = gen_random_uuid() WHERE id = '00000000-0000-4000-8000-000000000001'",
    ]
    with engine.connect() as connection:
        connection.execute(text(f"CREATE TABLE legacy_charging_sessions AS SELECT {SELECT} FROM charging_sessions"))
        connection.execute(text(verify))  # identical copy passes
        connection.commit()
        for change in tampering:
            with pytest.raises(DBAPIError) as error:
                with connection.begin():
                    connection.execute(text(change))
                    connection.execute(text(verify))
            assert "verification failed" in str(error.value.orig)


def test_failed_upgrade_rolls_back_completely(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "0002_auth_foundation")
    before = seed_legacy(engine)
    with engine.begin() as connection:  # an obstacle makes CREATE TABLE fail mid-migration
        connection.execute(text("CREATE TABLE legacy_charging_sessions (unexpected integer)"))
    with pytest.raises(Exception):
        migrate(engine, config, "head")
    assert version(engine) == "0002_auth_foundation"
    assert snapshot(engine, "charging_sessions") == before
    with engine.connect() as connection:
        assert "user_id" not in {c["name"] for c in inspect(connection).get_columns("charging_sessions")}
    with engine.begin() as connection:
        connection.execute(text("DROP TABLE legacy_charging_sessions"))
    migrate(engine, config, "head")
    assert snapshot(engine, "legacy_charging_sessions") == before


# --- downgrade -------------------------------------------------------------------

def test_downgrade_refused_while_owned_records_exist(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "0002_auth_foundation")
    before = seed_legacy(engine)
    migrate(engine, config, "head")
    owner = add_verified_user(engine)
    with engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO charging_sessions (id, user_id, station_name, charged_at, energy_kwh, duration_minutes,"
            " total_cost_inr) VALUES (:id, :user, 'Private', now(), 1, 1, 0)"), {"id": uuid4(), "user": owner})
    with pytest.raises(DBAPIError) as error:
        migrate(engine, config, "0002_auth_foundation", downgrade=True)
    message = str(error.value.orig)
    assert "Downgrade refused" in message and "1 user-owned record" in message and "Private" not in message
    assert version(engine) == "0003_charging_session_ownership"
    assert scalar(engine, "SELECT count(*) FROM charging_sessions") == 1
    assert snapshot(engine, "legacy_charging_sessions") == before
    with pytest.raises(DBAPIError):
        migrate(engine, config, "base", downgrade=True)
    assert version(engine) == "0003_charging_session_ownership"


def test_downgrade_without_owned_records_restores_archive_exactly(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "0001_charging_sessions")
    before = seed_legacy(engine)
    migrate(engine, config, "head")
    migrate(engine, config, "0002_auth_foundation", downgrade=True)
    assert version(engine) == "0002_auth_foundation"
    assert snapshot(engine, "charging_sessions") == before
    assert "legacy_charging_sessions" not in tables(engine)
    with engine.connect() as connection:
        assert "user_id" not in {c["name"] for c in inspect(connection).get_columns("charging_sessions")}
        indexes = {i["name"] for i in inspect(connection).get_indexes("charging_sessions")}
        assert indexes == {"ix_sessions_newest"}
    migrate(engine, config, "head")                       # and forward again
    assert snapshot(engine, "legacy_charging_sessions") == before
    migrate(engine, config, "base", downgrade=True)       # full roundtrip with no owned records
    assert tables(engine) <= {"alembic_version"}
    migrate(engine, config, "head")
    alembic_check(engine, config)


# --- claim tool ----------------------------------------------------------------------

@pytest.fixture
def archive(pg_schema):
    engine, config = pg_schema
    migrate(engine, config, "0001_charging_sessions")
    before = seed_legacy(engine)
    migrate(engine, config, "head")
    owner = add_verified_user(engine, "owner@example.com")
    add_verified_user(engine, "pending@example.com", verified=False)
    return engine, before, owner


def run_cli(engine, *argv) -> tuple[int, str]:
    out = io.StringIO()
    code = cli.main(list(argv), engine_factory=lambda: engine, out=out)
    return code, out.getvalue()


def owned(engine) -> list[tuple]:
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(
            f"SELECT {SELECT}, user_id FROM charging_sessions ORDER BY id"))]


def test_dry_run_changes_nothing(archive):
    engine, before, owner = archive
    code, output = run_cli(engine, "--user", "OWNER@example.com", "--all")
    assert code == 0
    assert f"Dry run: would claim 3 archived record(s) for user {owner}" in output
    assert "Nothing was changed" in output
    assert snapshot(engine, "legacy_charging_sessions") == before and owned(engine) == []


def test_apply_claims_only_selected_records_exactly(archive):
    engine, before, owner = archive
    chosen = [str(before[0][0]), str(before[2][0])]
    code, output = run_cli(engine, "--user", str(owner), "--ids", *chosen, "--apply")
    assert code == 0 and "Claimed 2 archived record(s)" in output and "remaining: 1" in output, output
    assert owned(engine) == [(*before[0], owner), (*before[2], owner)]
    assert snapshot(engine, "legacy_charging_sessions") == [before[1]]
    for row in LEGACY_ROWS:  # output shows counts and ids only, never contents
        assert row["station_name"] not in output and (row["notes"] or "Morning") not in output


def test_claimed_records_cannot_be_claimed_twice(archive):
    engine, before, owner = archive
    target = str(before[0][0])
    assert run_cli(engine, "--user", str(owner), "--ids", target, "--apply")[0] == 0
    code, output = run_cli(engine, "--user", str(owner), "--ids", target, "--apply")
    assert code == 2 and "not in the archive" in output and target in output
    assert len(owned(engine)) == 1


@pytest.mark.parametrize("argv,expected", [
    (["--user", "nobody@example.com", "--all", "--apply"], "No account matches"),
    (["--user", str(uuid4()), "--all", "--apply"], "No account matches"),
    (["--user", "pending@example.com", "--all", "--apply"], "has not verified"),
    (["--user", "not an email", "--all", "--apply"], "UUID or email"),
    (["--user", "owner@example.com", "--ids", "not-a-uuid", "--apply"], "not valid record UUIDs"),
    (["--user", "owner@example.com", "--ids", "00000000-0000-4000-8000-000000000001", str(uuid4()), "--apply"],
     "1 of 2 id(s) are not in the archive"),
])
def test_claim_refusals_change_nothing(archive, argv, expected):
    engine, before, _ = archive
    code, output = run_cli(engine, *argv)
    assert code == 2 and expected in output, output
    assert snapshot(engine, "legacy_charging_sessions") == before and owned(engine) == []


@pytest.mark.parametrize("argv", [
    ["--user", "owner@example.com"],                                     # no target
    ["--user", "owner@example.com", "--all", "--ids", str(uuid4())],     # both targets
    ["--all"],                                                           # no user
])
def test_claim_requires_explicit_user_and_target(archive, argv):
    engine, before, _ = archive
    with pytest.raises(SystemExit) as error:
        run_cli(engine, *argv)
    assert error.value.code == 2
    assert snapshot(engine, "legacy_charging_sessions") == before


def test_concurrent_claims_cannot_both_succeed(archive):
    engine, before, owner = archive
    other = add_verified_user(engine, "other@example.com")
    ids = [row[0] for row in before]
    barrier = threading.Barrier(2)

    def attempt(user):
        with Session(engine, expire_on_commit=False) as db:
            barrier.wait()
            try:
                return legacy_sessions.claim(db, user=str(user), ids=ids, claim_all=False, apply=True).claimed
            except legacy_sessions.ClaimError:
                return 0
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(attempt, [owner, other]))
    assert sorted(results) == [0, 3]
    assert scalar(engine, "SELECT count(DISTINCT user_id) FROM charging_sessions") == 1
    assert scalar(engine, "SELECT count(*) FROM legacy_charging_sessions") == 0


def test_claimed_records_appear_unchanged_in_the_owners_api(archive, auth_env, monkeypatch):
    engine, before, _ = archive
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 0)
    with make_client() as driver:
        sign_up_and_in(driver, auth_env, "driver@example.com")
        code, _ = run_cli(engine, "--user", "driver@example.com", "--all", "--apply")
        assert code == 0
        listed = driver.get("/api/sessions").json()["sessions"]
    assert sorted(item["id"] for item in listed) == sorted(str(row[0]) for row in before)
    first = next(item for item in listed if item["id"] == str(before[0][0]))
    assert (first["energy_kwh"], first["total_cost_inr"], first["charged_at"]) == ("36.125", "480.25", "2026-10-01T02:45:00Z")
    assert first["created_at"] == "2026-10-01T03:30:00Z" and first["updated_at"] == "2026-10-02T03:30:00Z"

