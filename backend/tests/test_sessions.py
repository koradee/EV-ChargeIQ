from datetime import datetime, timezone
from decimal import Decimal
from io import StringIO
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.db import session as database
from app.main import app
from app.models.charging_session import ChargingSession
from app.schemas.charging_session import SessionCreate

PAYLOAD = {
    "station_name": "Manually recorded station", "external_station_id": 123,
    "charged_at": "2026-11-01T10:30:00+05:30", "energy_kwh": "36.125",
    "duration_minutes": 80, "total_cost_inr": "480.25", "notes": "Manual entry",
}


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    db = MagicMock(spec=Session)
    db.get.return_value = None
    app.dependency_overrides[database.get_db] = lambda: db
    try:
        with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000)) as client:
            yield client, db
    finally:
        app.dependency_overrides.pop(database.get_db, None)


def test_create_contract_and_transaction(api):
    client, db = api
    def flush():
        item = db.add.call_args.args[0]
        item.id = uuid4()
        item.created_at = item.updated_at = datetime.now(timezone.utc)
    db.flush.side_effect = flush
    response = client.post("/api/sessions", json=PAYLOAD)
    assert response.status_code == 201
    assert response.json()["energy_kwh"] == "36.125"
    assert response.json()["total_cost_inr"] == "480.25"
    db.begin.assert_called_once()
    db.begin.return_value.__exit__.assert_called_once_with(None, None, None)


def test_retrieve_list_and_delete_contract(api):
    client, db = api
    now = datetime.now(timezone.utc)
    item = ChargingSession(**SessionCreate(**PAYLOAD).model_dump(), id=uuid4(), created_at=now, updated_at=now)
    db.get.return_value = item
    db.scalars.return_value.all.return_value = [item]
    assert client.get(f"/api/sessions/{item.id}").json()["id"] == str(item.id)
    response = client.get("/api/sessions?limit=5&offset=10")
    assert response.status_code == 200
    assert response.json()["count"] == 1
    assert response.json()["limit"] == 5 and response.json()["offset"] == 10
    statement = str(db.scalars.call_args.args[0])
    assert all(part in statement for part in ["charged_at DESC", "created_at DESC", "id DESC", "LIMIT", "OFFSET"])
    response = client.delete(f"/api/sessions/{item.id}")
    assert response.status_code == 204 and response.content == b""
    db.delete.assert_called_once_with(item)


@pytest.mark.parametrize("method", ["get", "delete"])
def test_missing_id(api, method):
    client, _ = api
    assert getattr(client, method)(f"/api/sessions/{uuid4()}").status_code == 404
    assert getattr(client, method)("/api/sessions/not-a-uuid").status_code == 422


@pytest.mark.parametrize("query", ["limit=0", "limit=101", "limit=1.2", "offset=-1", "offset=100001", "offset=bad"])
def test_pagination_validation(api, query):
    client, db = api
    assert client.get(f"/api/sessions?{query}").status_code == 422
    db.scalars.assert_not_called()


@pytest.mark.parametrize("field,value", [
    ("station_name", ""), ("station_name", " \t\n"), ("station_name", "x" * 201),
    ("energy_kwh", "0"), ("energy_kwh", "-1"), ("energy_kwh", "NaN"),
    ("energy_kwh", "Infinity"), ("energy_kwh", "0.0001"), ("energy_kwh", "1000000000"),
    ("energy_kwh", 0.1), ("total_cost_inr", 1.25), ("energy_kwh", True),
    ("duration_minutes", 0), ("duration_minutes", -1), ("duration_minutes", 1.5),
    ("duration_minutes", True), ("duration_minutes", 2147483648),
    ("total_cost_inr", "-1"), ("total_cost_inr", "NaN"), ("total_cost_inr", "Infinity"),
    ("total_cost_inr", "1.001"), ("total_cost_inr", "10000000000"),
    ("external_station_id", 0), ("external_station_id", -1), ("external_station_id", True),
    ("external_station_id", "123"), ("external_station_id", 2147483648),
    ("notes", "x" * 2001), ("charged_at", "2026-11-01T10:00:00"),
    ("charged_at", "2026-11-01"), ("charged_at", "2026-11-01T10:00:00+25:00"),
    ("charged_at", "bad"), ("charged_at", 123), ("charged_at", "123"),
    ("user_id", "untrusted-identity"),
])
def test_input_validation(api, field, value):
    client, db = api
    assert client.post("/api/sessions", json={**PAYLOAD, field: value}).status_code == 422
    db.add.assert_not_called()


def test_decimal_zero_cost_and_optional_fields():
    value = SessionCreate(**{**PAYLOAD, "energy_kwh": "0.001", "total_cost_inr": "0", "external_station_id": None, "notes": None})
    assert value.energy_kwh == Decimal("0.001") and value.total_cost_inr == Decimal("0")
    assert value.charged_at.utcoffset().total_seconds() == 19800


@pytest.mark.parametrize("environment,enabled", [(None, None), ("production", "true"), ("staging", "true"), ("development", "false"), ("development", None)])
def test_disabled_guard_before_database(monkeypatch, environment, enabled):
    for key, value in [("APP_ENV", environment), ("ENABLE_DEV_SESSION_API", enabled)]:
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    engine = MagicMock(side_effect=AssertionError("Database must not be touched"))
    monkeypatch.setattr(database, "get_engine", engine)
    with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000)) as client:
        for method, path, kwargs in [
            ("get", "/api/sessions", {}), ("post", "/api/sessions", {"json": PAYLOAD}),
            ("get", f"/api/sessions/{uuid4()}", {}), ("delete", f"/api/sessions/{uuid4()}", {}),
        ]:
            assert getattr(client, method)(path, **kwargs).status_code == 403
        assert client.get("/health").json() == {"status": "ok"}
    engine.assert_not_called()


@pytest.mark.parametrize("host,client_host,origin", [
    ("public.example", "127.0.0.1", None), ("localhost", "203.0.113.1", None),
    ("localhost", "127.0.0.1", "https://public.example"), ("localhost", "127.0.0.1", "null"),
])
def test_public_access_blocked(monkeypatch, host, client_host, origin):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    with TestClient(app, base_url=f"http://{host}", client=(client_host, 1234)) as client:
        assert client.get("/api/sessions", headers={"Origin": origin} if origin else {}).status_code == 403


def test_missing_database_configuration(monkeypatch):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    database.get_engine.cache_clear()
    with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 1234)) as client:
        response = client.get("/api/sessions")
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "session_storage_unavailable"


def test_database_error_rolls_back_closes_and_sanitizes(monkeypatch, caplog):
    db = MagicMock(spec=Session)
    db.__enter__.return_value = db
    monkeypatch.setattr(database, "Session", MagicMock(return_value=db))
    monkeypatch.setattr(database, "get_engine", lambda: object())
    dependency = database.get_db(None)
    assert next(dependency) is db
    with pytest.raises(HTTPException) as error:
        dependency.throw(OperationalError("SECRET SQL", {}, Exception("SECRET PASSWORD")))
    assert error.value.status_code == 503
    assert "SECRET" not in str(error.value.detail) + caplog.text
    db.rollback.assert_called_once()
    db.__exit__.assert_called_once()


def test_offline_migration_sql():
    output = StringIO()
    config = Config("alembic.ini", output_buffer=output)
    command.upgrade(config, "head", sql=True)
    sql = output.getvalue()
    for expected in ["CREATE TABLE charging_sessions", "NUMERIC(12, 3)", "NUMERIC(12, 2)", "TIMESTAMP WITH TIME ZONE", "ck_sessions_energy", "CREATE INDEX ix_sessions_newest"]:
        assert expected in sql
    output.truncate(0)
    output.seek(0)
    command.downgrade(config, "0001_charging_sessions:base", sql=True)
    assert "DROP TABLE charging_sessions" in output.getvalue()


@pytest.mark.parametrize("method", ["get", "post", "delete"])
def test_http_database_failures_are_sanitized(monkeypatch, caplog, method):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENABLE_DEV_SESSION_API", "true")
    db = MagicMock(spec=Session)
    db.__enter__.return_value = db
    error = OperationalError("SECRET SQL", {}, Exception("SECRET PASSWORD"))
    db.scalars.side_effect = error
    now = datetime.now(timezone.utc)
    item = ChargingSession(**SessionCreate(**PAYLOAD).model_dump(), id=uuid4(), created_at=now, updated_at=now)
    db.get.return_value = item
    def flush():
        added = db.add.call_args.args[0]
        added.id, added.created_at, added.updated_at = item.id, now, now
    db.flush.side_effect = flush
    db.begin.return_value.__exit__.side_effect = error
    monkeypatch.setattr(database, "Session", MagicMock(return_value=db))
    monkeypatch.setattr(database, "get_engine", lambda: object())
    with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 1234)) as client:
        path = f"/api/sessions/{item.id}" if method == "delete" else "/api/sessions"
        response = getattr(client, method)(path, **({"json": PAYLOAD} if method == "post" else {}))
    assert response.status_code == 503
    assert "SECRET" not in response.text + caplog.text
    db.rollback.assert_called_once()
    db.__exit__.assert_called_once()
