import os
from datetime import datetime
from decimal import Decimal
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.main import app

pytestmark = pytest.mark.postgres
PAYLOAD = {
    "station_name": "PostgreSQL integration fixture", "charged_at": "2026-11-01T10:30:00+05:30",
    "energy_kwh": "36.125", "duration_minutes": 80, "total_cost_inr": "480.25",
}


@pytest.fixture
def postgres(monkeypatch):
    raw = os.environ.get("TEST_DATABASE_URL")
    if not raw:
        pytest.skip("TEST_DATABASE_URL not configured; PostgreSQL integration unverified")
    url = make_url(raw)
    if url.drivername not in {"postgresql", "postgresql+psycopg"} or not (url.database or "").endswith("_test"):
        pytest.fail("TEST_DATABASE_URL must use PostgreSQL and a dedicated database ending in _test")
    url = url.set(drivername="postgresql+psycopg")
    schema = "session_test_" + uuid4().hex
    admin = create_engine(url, hide_parameters=True)
    engine = None
    created = False
    try:
        with admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            created = True
        engine = create_engine(url, hide_parameters=True, connect_args={"options": f"-csearch_path={schema}"})
        config = Config("alembic.ini")
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            command.upgrade(config, "head")
        config.attributes.pop("connection")
        monkeypatch.setenv("APP_ENV", "development")
        monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
        def test_db():
            with Session(engine, expire_on_commit=False) as db:
                yield db
        app.dependency_overrides[get_db] = test_db
        with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000)) as client:
            yield client, engine, config
    finally:
        app.dependency_overrides.pop(get_db, None)
        if engine is not None:
            engine.dispose()
        if created:
            # Only this test's random schema is removed, never tables in public.
            with admin.begin() as connection:
                connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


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
