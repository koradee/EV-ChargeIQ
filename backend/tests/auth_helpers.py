"""Helpers for integration tests that need real, verified, signed-in users."""
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.auth_access import CSRF_HEADER
from app.main import app

ORIGIN = "http://localhost:5173"
HEADERS = {CSRF_HEADER: "1", "Origin": ORIGIN}
PASSWORD = "plug in, charge up, drive far"
COOKIE = "evciq_session"


def make_client(**headers) -> TestClient:
    """A local client that sends the CSRF header and trusted Origin by default."""
    return TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000), headers={**HEADERS, **headers})


def verification_token(outbox, email: str) -> str:
    message = next(m for m in reversed(outbox.messages) if m.to == email)
    return message.text.split("#token=", 1)[1].split()[0]


def register(client: TestClient, email: str, password: str = PASSWORD) -> None:
    response = client.post("/api/auth/register", json={"email": email, "password": password})
    assert response.status_code == 202, response.text


def sign_up_and_in(client: TestClient, outbox, email: str, password: str = PASSWORD) -> None:
    """Register, verify through the captured email, and log in on `client`."""
    register(client, email, password)
    verified = client.post("/api/auth/verify-email", json={"token": verification_token(outbox, email)})
    assert verified.status_code == 200, verified.text
    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text


def user_id(engine, email: str):
    with engine.connect() as connection:
        return connection.execute(text("SELECT id FROM users WHERE email = :e"), {"e": email}).scalar_one()


def client_with_cookie(token: str) -> TestClient:
    client = make_client()
    client.cookies.set(COOKIE, token, domain="localhost.local")
    return client
