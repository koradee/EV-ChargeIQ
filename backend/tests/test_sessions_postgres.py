"""PostgreSQL integration tests for the charging-session journal.

Since Phase 9C every request is made by a real, verified, signed-in user
(see tests/auth_helpers.py); ownership and cross-user isolation are covered
in test_ownership_postgres.py.
"""
from datetime import datetime
from decimal import Decimal

import pytest
from alembic import command
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from app.db import session as database
from app.services.auth import rate_limit
from tests.auth_helpers import make_client, sign_up_and_in
from tests.conftest import migrate

pytestmark = pytest.mark.postgres
PAYLOAD = {
    "station_name": "PostgreSQL integration fixture", "charged_at": "2026-11-01T10:30:00+05:30",
    "energy_kwh": "36.125", "duration_minutes": 80, "total_cost_inr": "480.25",
}


@pytest.fixture
def postgres(pg_schema, auth_env, monkeypatch):
    """A migrated random schema in the dedicated *_test database and a signed-in client."""
    engine, config = pg_schema
    migrate(engine, config)
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    monkeypatch.setattr(database, "get_engine", lambda: engine)
    monkeypatch.setattr(rate_limit, "CLEANUP_PROBABILITY", 0)
    with make_client() as client:
        sign_up_and_in(client, auth_env, "journal@example.com")
        yield client, engine, config


def test_postgres_crud_precision_and_timezone(postgres):
    client, engine, _ = postgres
    response = client.post("/api/sessions", json=PAYLOAD)
    assert response.status_code == 201
    item = response.json()
    assert item["energy_kwh"] == "36.125" and item["total_cost_inr"] == "480.25"
    assert item["created_at"] and item["updated_at"]
    assert client.get(f'/api/sessions/{item["id"]}').json() == item
    with engine.connect() as connection:
        stored = connection.execute(text("SELECT energy_kwh, total_cost_inr, charged_at FROM charging_sessions")).one()
        assert stored.energy_kwh == Decimal("36.125")
        assert stored.total_cost_inr == Decimal("480.25")
        assert stored.charged_at == datetime.fromisoformat(PAYLOAD["charged_at"])
    assert client.delete(f'/api/sessions/{item["id"]}').status_code == 204
    assert client.get(f'/api/sessions/{item["id"]}').status_code == 404
    assert client.delete(f'/api/sessions/{item["id"]}').status_code == 404
    assert client.get("/api/sessions").json()["sessions"] == []


def test_postgres_pagination_ordering(postgres):
    client, engine, _ = postgres
    ids = []
    for date in ["2026-10-31T10:00:00Z", "2026-11-01T10:00:00Z", "2026-11-01T10:00:00Z"]:
        response = client.post("/api/sessions", json={**PAYLOAD, "charged_at": date})
        assert response.status_code == 201
        ids.append(response.json()["id"])
    with engine.begin() as connection:
        connection.execute(text("UPDATE charging_sessions SET created_at = '2026-01-01T00:00:00Z'"))
    expected = sorted(ids[1:], reverse=True) + [ids[0]]
    actual = [client.get(f"/api/sessions?limit=1&offset={offset}").json()["sessions"][0]["id"] for offset in range(3)]
    assert actual == expected
    assert client.get("/api/sessions?offset=3").json()["count"] == 0


@pytest.mark.parametrize("field,value", [("energy_kwh", "0"), ("energy_kwh", "NaN"), ("total_cost_inr", "-1"), ("duration_minutes", "0"), ("external_station_id", "-1"), ("station_name", "   ")])
def test_database_constraints_and_rollback(postgres, field, value):
    client, engine, _ = postgres
    item = client.post("/api/sessions", json=PAYLOAD).json()
    with engine.connect() as connection:
        with pytest.raises(IntegrityError):
            with connection.begin():
                connection.execute(text(f"UPDATE charging_sessions SET {field} = :value"), {"value": value})
        assert connection.execute(text("SELECT energy_kwh FROM charging_sessions")).scalar_one() == Decimal("36.125")
    assert client.get(f'/api/sessions/{item["id"]}').status_code == 200


def test_migration_roundtrip_and_metadata(postgres):
    _, engine, config = postgres
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.check(config)
        assert "charging_sessions" in inspect(connection).get_table_names()
        command.downgrade(config, "base")
        assert "charging_sessions" not in inspect(connection).get_table_names()
        command.upgrade(config, "head")
        command.check(config)
