import logging

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.open_charge_map import POI_URL, get_http_client

SEARCH = {"latitude": 18.5204, "longitude": 73.8567}
TEST_KEY = "test-only-secret-not-a-real-key"


@pytest.fixture
def provider(monkeypatch):
    monkeypatch.setenv("OPEN_CHARGE_MAP_API_KEY", TEST_KEY)
    monkeypatch.delenv("OPEN_CHARGE_MAP_TIMEOUT_SECONDS", raising=False)
    calls = []
    outcome = {"response": httpx.Response(200, json=[])}

    def handle(request):
        calls.append(request)
        if isinstance(outcome["response"], Exception):
            raise outcome["response"]
        return outcome["response"]

    async def mock_client():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            yield client

    app.dependency_overrides[get_http_client] = mock_client
    with TestClient(app) as client:
        yield client, outcome, calls
    app.dependency_overrides.pop(get_http_client, None)


def test_valid_search(provider, monkeypatch, caplog):
    client, outcome, calls = provider
    monkeypatch.setenv("OPEN_CHARGE_MAP_TIMEOUT_SECONDS", "4.5")
    caplog.set_level(logging.DEBUG)
    outcome["response"] = httpx.Response(200, json=[{
        "ID": 123,
        "AddressInfo": {
            "Title": "Test fixture station", "Latitude": 18.52, "Longitude": 73.85,
            "AddressLine1": "Test street", "AddressLine2": "Test district",
            "Town": "Test city", "Country": {"Title": "India"}, "Distance": 1.2,
        },
        "OperatorInfo": {"Title": "Test operator"},
        "Connections": [
            {"ConnectionType": {"Title": "CCS"}, "PowerKW": 50},
            {"ConnectionType": {"Title": "Type 2"}, "PowerKW": None},
        ],
        "NumberOfPoints": 2,
        "StatusType": {"Title": "Operational"},
        "DataProvider": {"Title": "Test provider", "License": "Test license"},
    }])
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == 200
    assert response.json() == {"count": 1, "stations": [{
        "id": 123, "name": "Test fixture station", "latitude": 18.52,
        "longitude": 73.85, "address": "Test street, Test district",
        "city": "Test city", "country": "India", "operator_name": "Test operator",
        "connectors": [{"type": "CCS", "power_kw": 50}, {"type": "Type 2", "power_kw": None}],
        "number_of_charging_points": 2, "provider_status": "Operational",
        "distance_km": 1.2, "data_source": "Open Charge Map",
        "data_provider": "Test provider", "data_provider_license": "Test license",
    }]}
    assert len(calls) == 1
    request = calls[0]
    assert str(request.url).split("?")[0] == POI_URL
    assert dict(request.url.params) == {
        "output": "json", "latitude": "18.5204", "longitude": "73.8567",
        "distance": "10", "distanceunit": "km", "maxresults": "20",
        "compact": "false", "verbose": "false",
    }
    assert request.headers["X-API-Key"] == TEST_KEY
    assert request.headers["User-Agent"] == "EV-ChargeIQ/0.1"
    assert request.extensions["timeout"]["read"] == 4.5
    assert TEST_KEY not in str(request.url)
    assert TEST_KEY not in response.text
    assert TEST_KEY not in caplog.text


def test_empty_results(provider):
    client, _, _ = provider
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == 200
    assert response.json() == {"stations": [], "count": 0}


@pytest.mark.parametrize("params", [{}, {"latitude": 0}, {"longitude": 0}])
def test_missing_coordinates(provider, params):
    client, _, calls = provider
    assert client.get("/api/stations", params=params).status_code == 422
    assert not calls


@pytest.mark.parametrize("name,value", [
    ("latitude", -91), ("latitude", 91), ("longitude", -181), ("longitude", 181),
    ("latitude", "bad"), ("latitude", "NaN"), ("longitude", "Infinity"),
    ("radius_km", 0), ("radius_km", -1), ("radius_km", 101),
    ("radius_km", "NaN"), ("radius_km", "Infinity"),
    ("limit", 0), ("limit", -1), ("limit", 101), ("limit", "1.5"),
])
def test_invalid_query(provider, name, value):
    client, _, calls = provider
    assert client.get("/api/stations", params={**SEARCH, name: value}).status_code == 422
    assert not calls


@pytest.mark.parametrize("latitude,longitude", [(-90, -180), (90, 180), (0, 0)])
def test_query_boundaries(provider, latitude, longitude):
    client, _, calls = provider
    response = client.get("/api/stations", params={
        "latitude": latitude, "longitude": longitude, "radius_km": 100, "limit": 100,
    })
    assert response.status_code == 200
    assert calls[0].url.params["maxresults"] == "100"
    assert calls[0].url.params["distance"] == "100.0"


@pytest.mark.parametrize("key", [None, "", "  ", "replace-with-your-api-key", "bad\nkey", "non-ascii-\u00e9"])
def test_missing_key(provider, monkeypatch, key):
    client, _, calls = provider
    if key is None:
        monkeypatch.delenv("OPEN_CHARGE_MAP_API_KEY")
    else:
        monkeypatch.setenv("OPEN_CHARGE_MAP_API_KEY", key)
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "station_search_not_configured"
    assert not calls
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("timeout", ["bad", "0", "-1", "61", "NaN", "Infinity"])
def test_invalid_timeout_configuration(provider, monkeypatch, timeout):
    client, _, calls = provider
    monkeypatch.setenv("OPEN_CHARGE_MAP_TIMEOUT_SECONDS", timeout)
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == 503
    assert not calls


@pytest.mark.parametrize("exception,status,code", [
    (httpx.ReadTimeout, 504, "provider_timeout"),
    (httpx.ConnectTimeout, 504, "provider_timeout"),
    (httpx.ConnectError, 503, "provider_unavailable"),
    (httpx.RemoteProtocolError, 503, "provider_unavailable"),
])
def test_provider_transport_error(provider, caplog, exception, status, code):
    client, outcome, _ = provider
    caplog.set_level(logging.DEBUG)
    outcome["response"] = exception(f"Private upstream details: {TEST_KEY}")
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == status
    assert response.json()["detail"]["code"] == code
    assert TEST_KEY not in response.text + caplog.text
    assert "Private upstream details" not in response.text + caplog.text


@pytest.mark.parametrize("provider_status,status,code", [
    (401, 502, "provider_authentication_failed"),
    (403, 502, "provider_authentication_failed"),
    (404, 502, "provider_http_error"),
    (429, 503, "provider_unavailable"),
    (500, 503, "provider_unavailable"),
    (503, 503, "provider_unavailable"),
    (302, 502, "provider_http_error"),
])
def test_provider_http_error(provider, caplog, provider_status, status, code):
    client, outcome, calls = provider
    caplog.set_level(logging.DEBUG)
    outcome["response"] = httpx.Response(provider_status, text=f"Private error {TEST_KEY}")
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == status
    assert response.json()["detail"]["code"] == code
    assert len(calls) == 1
    assert TEST_KEY not in response.text + caplog.text


@pytest.mark.parametrize("payload", [
    None, {}, {"error": TEST_KEY}, [None], ["bad"], [{}], [{"ID": "wrong"}],
    [{"ID": 1, "AddressInfo": []}], [{"ID": 1, "Connections": {}}],
    [{"ID": 1, "Connections": [None]}],
    [{"ID": 1, "AddressInfo": {"Latitude": 200}}],
    [{"ID": 1, "Connections": [{"PowerKW": -1}]}],
    [{"ID": 1, "NumberOfPoints": True}],
])
def test_malformed_structure(provider, caplog, payload):
    client, outcome, _ = provider
    outcome["response"] = httpx.Response(200, json=payload)
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == 502
    assert response.json()["detail"]["code"] == "malformed_provider_response"
    assert TEST_KEY not in response.text + caplog.text


@pytest.mark.parametrize("body", ["<html>outage</html>", "", '[{"ID": 1, "AddressInfo": {"Distance": NaN}}]'])
def test_invalid_json(provider, body):
    client, outcome, _ = provider
    outcome["response"] = httpx.Response(200, text=body)
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == 502


@pytest.mark.parametrize("extra", [{}, {
    "AddressInfo": None, "Connections": None, "OperatorInfo": None,
    "StatusType": None, "NumberOfPoints": None, "DataProvider": None,
}])
def test_missing_optional_fields(provider, extra):
    client, outcome, _ = provider
    outcome["response"] = httpx.Response(200, json=[{"ID": 1, **extra}])
    response = client.get("/api/stations", params=SEARCH)
    assert response.status_code == 200
    station = response.json()["stations"][0]
    assert station.pop("id") == 1
    assert station.pop("data_source") == "Open Charge Map"
    assert all(value is None for value in station.values())


def test_incomplete_connectors_and_zero_values(provider):
    client, outcome, _ = provider
    outcome["response"] = httpx.Response(200, json=[{
        "ID": 1, "Connections": [{}, {"PowerKW": 0}], "NumberOfPoints": 0,
        "AddressInfo": {"Latitude": 0, "Longitude": 0, "Distance": 0},
    }])
    station = client.get("/api/stations", params=SEARCH).json()["stations"][0]
    assert station["connectors"] == [{"type": None, "power_kw": None}, {"type": None, "power_kw": 0}]
    assert station["latitude"] == station["longitude"] == station["distance_km"] == 0
    assert station["number_of_charging_points"] == 0


def test_result_limit_is_enforced(provider):
    client, outcome, calls = provider
    outcome["response"] = httpx.Response(200, json=[{"ID": 1}, {"ID": 2}])
    response = client.get("/api/stations", params={**SEARCH, "limit": 1})
    assert response.status_code == 200
    assert response.json()["count"] == len(response.json()["stations"]) == 1
    assert calls[0].url.params["maxresults"] == "1"
