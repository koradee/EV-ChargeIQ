"""Unit tests for Phase 9E (no database): email adapters and configuration,
message contents, and the access chain of the new account endpoints."""
import json
import logging

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core import auth_config
from app.core.auth_access import CSRF_HEADER
from app.core.config import ConfigurationError
from app.main import app
from app.services.auth import email as email_service
from app.services.auth import rate_limit

ORIGIN = "http://localhost:5173"
HEADERS = {CSRF_HEADER: "1", "Origin": ORIGIN}
SECRET_KEY = "re_test_key_that_must_never_be_logged_123"
SENDER = "EV ChargeIQ <noreply@mail.evchargeiq.test>"
NEW_ROUTES = [
    ("POST", "/api/auth/forgot-password", {"email": "a@example.com"}),
    ("POST", "/api/auth/reset-password", {"token": "A" * 43, "password": "x" * 20}),
    ("POST", "/api/auth/change-password", {"current_password": "x" * 20, "new_password": "y" * 20}),
    ("DELETE", "/api/auth/account", {"password": "x" * 20, "confirmation": "DELETE"}),
]


def local_client():
    return TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000))


# --- configuration -----------------------------------------------------------

@pytest.fixture
def resend_env(auth_env, monkeypatch):
    monkeypatch.setenv("AUTH_EMAIL_ADAPTER", "resend")
    monkeypatch.setenv("AUTH_EMAIL_FROM", SENDER)
    monkeypatch.setenv("RESEND_API_KEY", SECRET_KEY)


def test_resend_adapter_configures_sender_and_hides_key(resend_env):
    settings = auth_config.get_auth_settings()
    assert settings.email_adapter == "resend" and settings.email_from == SENDER
    assert SECRET_KEY not in repr(settings)
    sender = email_service.get_email_sender(settings)
    assert isinstance(sender, email_service.ResendEmailSender) and SECRET_KEY not in repr(sender)


@pytest.mark.parametrize("key,value", [
    ("AUTH_EMAIL_FROM", ""), ("AUTH_EMAIL_FROM", "not an address"), ("AUTH_EMAIL_FROM", "EV <noreply@example.com>"),
    ("AUTH_EMAIL_FROM", "Name <a@b.c>\r\nBcc: x@y.z"),
    ("RESEND_API_KEY", ""), ("RESEND_API_KEY", "short"), ("RESEND_API_KEY", "replace-with-your-resend-key"),
    ("RESEND_API_KEY", "re_has a space inside"),
])
def test_incomplete_provider_configuration_fails_closed_without_echo(resend_env, monkeypatch, key, value):
    monkeypatch.setenv(key, value)
    with pytest.raises(ConfigurationError) as error:
        auth_config.get_auth_settings()
    assert SECRET_KEY not in str(error.value) and (not value or value not in str(error.value))


@pytest.mark.parametrize("adapter,env,allowed", [
    ("memory", "development", True), ("dev_outbox", "development", True), ("resend", "development", True),
    ("memory", "production", False), ("dev_outbox", "production", False), ("resend", "production", True),
    ("memory", "staging", False), ("smtp", "development", False), ("", "production", False),
])
def test_development_and_production_adapters_are_separated(adapter, env, allowed):
    if allowed:
        auth_config.validate_email_adapter(adapter, env)
    else:
        with pytest.raises(ConfigurationError):
            auth_config.validate_email_adapter(adapter, env)


def test_production_still_refuses_authentication_even_with_a_provider(resend_env, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AUTH_APP_ORIGIN", "https://app.example")
    with pytest.raises(ConfigurationError):
        auth_config.get_auth_settings()


def test_new_rate_limits():
    assert (rate_limit.FORGOT_ACCOUNT.max_requests, rate_limit.FORGOT_IP.max_requests) == (3, 10)
    assert rate_limit.RESET_IP.max_requests == 20
    assert rate_limit.CHANGE_PASSWORD_FAILURES.max_requests == rate_limit.DELETE_ACCOUNT_FAILURES.max_requests == 5
    assert rate_limit.LONGEST_WINDOW.total_seconds() == 3600


# --- Resend adapter (mocked transport; nothing is sent) -----------------------

def resend(handler, sleeps=None):
    # Retry backoff is recorded instead of slept (Phase 9F retries).
    record = sleeps.append if sleeps is not None else (lambda _: None)
    return email_service.ResendEmailSender(SECRET_KEY, SENDER, transport=httpx.MockTransport(handler), sleep=record)


def test_resend_request_matches_the_documented_api():
    seen = []

    def handler(request: httpx.Request):
        seen.append(request)
        return httpx.Response(200, json={"id": "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"})
    message = email_service.OutgoingEmail(to="driver@example.com", subject="Subject", text="Body with #token=SECRET")
    resend(handler).send(message)
    request = seen[0]
    assert request.method == "POST" and str(request.url) == "https://api.resend.com/emails"
    assert request.headers["authorization"] == f"Bearer {SECRET_KEY}"
    assert request.headers["user-agent"] == "ev-chargeiq/0.1"
    assert request.headers["idempotency-key"] == message.idempotency_key and len(message.idempotency_key) <= 256
    assert request.headers["content-type"] == "application/json"
    assert json.loads(request.content) == {"from": SENDER, "to": ["driver@example.com"], "subject": "Subject", "text": "Body with #token=SECRET"}


@pytest.mark.parametrize("status", [400, 401, 403, 409, 422, 429, 500, 503])
def test_provider_rejections_are_sanitized(status, caplog):
    caplog.set_level(logging.DEBUG)
    sender = resend(lambda request: httpx.Response(status, json={"name": "validation_error", "message": f"key {SECRET_KEY} body #token=SECRET"}))
    with pytest.raises(email_service.EmailDeliveryError) as error:
        sender.send(email_service.OutgoingEmail(to="a@example.com", subject="s", text="#token=SECRET"))
    assert str(status) in str(error.value)
    for leaked in (SECRET_KEY, "SECRET", "validation_error"):
        assert leaked not in str(error.value) and leaked not in caplog.text


def test_unreachable_provider_is_sanitized():
    def handler(request):
        raise httpx.ConnectTimeout(f"timed out talking with {SECRET_KEY}")
    with pytest.raises(email_service.EmailDeliveryError) as error:
        resend(handler).send(email_service.OutgoingEmail(to="a@example.com", subject="s", text="t"))
    assert SECRET_KEY not in str(error.value) and error.value.__cause__ is None


def test_provider_requests_have_a_timeout():
    assert email_service.RESEND_TIMEOUT.read == 10.0 and email_service.RESEND_TIMEOUT.connect == 5.0


# --- messages -------------------------------------------------------------------

def test_reset_email_uses_trusted_origin_fragment_and_30_minutes(auth_env):
    settings = auth_config.get_auth_settings()
    message = email_service.password_reset_email(settings, "a@example.com", "R" * 43)
    assert f"{ORIGIN}/reset-password#token={'R' * 43}" in message.text
    assert "30 minutes" in message.text and "?token=" not in message.text
    assert "R" * 43 not in repr(message)


def test_password_changed_email_contains_no_credentials(auth_env):
    message = email_service.password_changed_email(auth_config.get_auth_settings(), "a@example.com")
    assert "token" not in message.text.lower() and "password:" not in message.text.lower()
    assert f"{ORIGIN}/forgot-password" in message.text


# --- access chain for the new endpoints (no database) ----------------------------

@pytest.mark.parametrize("method,path,body", NEW_ROUTES)
@pytest.mark.parametrize("env", ["production", None])
def test_new_endpoints_blocked_outside_development_before_database(auth_env, monkeypatch, no_database, method, path, body, env):
    if env:
        monkeypatch.setenv("APP_ENV", env)
    else:
        monkeypatch.delenv("ENABLE_DEV_AUTH_API")
    with local_client() as client:
        response = client.request(method, path, json=body, headers=HEADERS)
    assert response.status_code == 403 and response.json()["detail"]["code"] == "auth_api_disabled"
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("method,path,body", NEW_ROUTES)
@pytest.mark.parametrize("headers", [{"Origin": ORIGIN}, {CSRF_HEADER: "1", "Origin": "http://localhost:3000"}, {**HEADERS, "Sec-Fetch-Site": "cross-site"}])
def test_new_endpoints_require_csrf_before_database(auth_env, no_database, method, path, body, headers):
    with local_client() as client:
        response = client.request(method, path, json=body, headers=headers)
    assert response.status_code == 403 and response.json()["detail"]["code"] == "csrf_rejected"


@pytest.mark.parametrize("method,path", [("POST", "/api/auth/change-password"), ("DELETE", "/api/auth/account")])
def test_authenticated_endpoints_reject_missing_sessions_before_database(auth_env, no_database, method, path):
    body = next(b for _, p, b in NEW_ROUTES if p == path)
    with local_client() as client:
        response = client.request(method, path, json=body, headers=HEADERS)
    assert response.status_code == 401 and response.json()["detail"]["code"] == "not_authenticated"


def test_validation_errors_on_new_endpoints_never_echo_secrets(auth_env, monkeypatch):
    from unittest.mock import MagicMock
    from app.db import session as database
    monkeypatch.setattr(database, "open_database_session", lambda *_: iter([MagicMock()]))
    secret = "my private new passphrase value"
    with local_client() as client:
        response = client.post("/api/auth/reset-password", json={"token": "A" * 43, "password": secret, "extra": secret}, headers=HEADERS)
    assert response.status_code == 422 and secret not in response.text
