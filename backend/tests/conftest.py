import os
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

AUTH_ENV = {
    "APP_ENV": "development",
    "ENABLE_DEV_AUTH_API": "true",
    "AUTH_APP_ORIGIN": "http://localhost:5173",
    "AUTH_RATE_LIMIT_SECRET": "test-only-rate-limit-secret-0123456789abcdef",
    "AUTH_EMAIL_ADAPTER": "memory",
}


@pytest.fixture(autouse=True)
def never_contact_email_provider(monkeypatch):
    """Safety net: a Resend sender without a mock transport fails the test
    instead of making a real HTTPS request."""
    from app.services.auth import email as email_service
    original = email_service.ResendEmailSender.send

    def guarded(self, message):
        if self._transport is None:
            raise AssertionError("Tests must never contact the real email provider.")
        return original(self, message)
    monkeypatch.setattr(email_service.ResendEmailSender, "send", guarded)


@pytest.fixture(autouse=True)
def fresh_station_protection():
    """Station rate limits and cache are per process; isolate every test."""
    from app.services.station_protection import reset_station_protection
    reset_station_protection()
    yield
    reset_station_protection()


@pytest.fixture
def auth_env(monkeypatch):
    for key, value in AUTH_ENV.items():
        monkeypatch.setenv(key, value)
    for key in ("AUTH_SESSION_IDLE_DAYS", "AUTH_SESSION_ABSOLUTE_DAYS"):
        monkeypatch.delenv(key, raising=False)
    from app.services.auth.email import MEMORY_SENDER
    MEMORY_SENDER.clear()
    yield MEMORY_SENDER
    MEMORY_SENDER.clear()


@pytest.fixture
def no_database(monkeypatch):
    """Fail the test if anything asks for the database engine."""
    from app.db import session as database
    engine = MagicMock(side_effect=AssertionError("Database must not be touched"))
    monkeypatch.setattr(database, "get_engine", engine)
    yield engine
    engine.assert_not_called()


def get_test_database_url():
    raw = os.environ.get("TEST_DATABASE_URL")
    if not raw:
        pytest.skip("TEST_DATABASE_URL not configured; PostgreSQL integration unverified")
    url = make_url(raw)
    if url.drivername not in {"postgresql", "postgresql+psycopg"} or not (url.database or "").endswith("_test"):
        pytest.fail("TEST_DATABASE_URL must use PostgreSQL and a dedicated database ending in _test")
    return url.set(drivername="postgresql+psycopg")


@pytest.fixture
def pg_schema():
    """A random, empty schema in the dedicated _test database; dropped after.

    Yields (engine bound to the schema via search_path, alembic Config).
    Never touches the public schema or the application database.
    """
    url = get_test_database_url()
    schema = "auth_test_" + uuid4().hex
    admin = create_engine(url, hide_parameters=True)
    engine = None
    created = False
    try:
        with admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            created = True
        engine = create_engine(
            url, hide_parameters=True, pool_size=10, max_overflow=10,
            connect_args={"options": f"-csearch_path={schema}"},
        )
        yield engine, Config("alembic.ini")
    finally:
        if engine is not None:
            engine.dispose()
        if created:
            with admin.begin() as connection:
                connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin.dispose()


def migrate(engine, config, revision="head", downgrade=False):
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        try:
            (command.downgrade if downgrade else command.upgrade)(config, revision)
        finally:
            config.attributes.pop("connection", None)
