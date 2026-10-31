# EV ChargeIQ backend

Python 3.12 / FastAPI. Phase 4A adds server-side station discovery while retaining
`GET /health`. The frontend remains unchanged.

## Local setup (PowerShell, from the repository root)

```powershell
python -m venv .venv  # Only if the environment does not exist yet
.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
Copy-Item backend/.env.example backend/.env  # Only on first setup; preserve existing .env
```

Sign in at [Open Charge Map](https://openchargemap.org), select **My Profile →
My Apps → Register An Application**, and obtain an API key. Put it in the local
`backend/.env` file:

```dotenv
OPEN_CHARGE_MAP_API_KEY=replace-with-your-api-key
OPEN_CHARGE_MAP_TIMEOUT_SECONDS=10
```

Replace the placeholder with your actual key. `.env` files are Git-ignored; never
commit a real key, place it in frontend code, or use a `VITE_` variable for it.
The timeout is in seconds, defaults to 10, and must be greater than 0 and at most
60. It applies to HTTPX connect/read/write/pool operations, not a total wall-clock
deadline. Environment variables can also be supplied by the deployment environment.

Start the backend from the repository root:

```powershell
.venv/Scripts/python.exe -m uvicorn app.main:app --app-dir backend --env-file backend/.env --reload
```

Uvicorn loads the explicitly specified environment file. Application imports do
not automatically read `.env`. Missing station configuration does not prevent
startup or affect `/health`; station requests receive a sanitized 503 error.
Interactive API documentation is at `http://127.0.0.1:8000/docs`.

## Station search

`GET /api/stations`

| Parameter | Required | Default | Bounds |
| --- | --- | --- | --- |
| `latitude` | Yes | — | -90 through 90, finite |
| `longitude` | Yes | — | -180 through 180, finite |
| `radius_km` | No | 10 | Greater than 0, at most 100, finite |
| `limit` | No | 20 | Integer, 1 through 100 |

Coordinates specify the search center only. No IP geolocation is performed.

```powershell
Invoke-RestMethod 'http://127.0.0.1:8000/api/stations?latitude=18.5204&longitude=73.8567&radius_km=10&limit=20'
```

Illustrative normalized response using **test fixture data**, not a live result:

```json
{
  "stations": [
    {
      "id": 123,
      "name": "Test fixture station",
      "latitude": 18.52,
      "longitude": 73.85,
      "address": "Test street, Test district",
      "city": "Test city",
      "country": "India",
      "operator_name": "Test operator",
      "connectors": [{"type": "CCS", "power_kw": 50}],
      "number_of_charging_points": 2,
      "provider_status": "Operational",
      "distance_km": 1.2,
      "data_source": "Open Charge Map",
      "data_provider": "Test provider",
      "data_provider_license": "Test license"
    }
  ],
  "count": 1
}
```

`count` is the number returned, not the total number in the provider database.
No results returns HTTP 200 with `{"stations": [], "count": 0}`. Unknown optional
values remain `null`. A missing/null connector collection is `null`; an explicit
empty collection remains `[]`. Connector types and power stay paired; connector
quantities are not summed to invent a charging-point count. Both address lines are
joined when supplied. A station must have a valid provider ID. Invalid field types
or out-of-range provider values cause a sanitized 502 rather than invented data.

## Provider requests and errors

The client calls `https://api.openchargemap.io/v3/poi/` using HTTPX asynchronously,
with `X-API-Key` authentication and an identifying `User-Agent`. It requests JSON,
`distanceunit=km`, `maxresults=limit`, `compact=false` (expanded reference names),
and `verbose=false`. Redirects are not followed. Credentials are never placed in
the provider URL. There are no automatic retries or fallback stations.

| Condition | HTTP status | Error code |
| --- | --- | --- |
| Missing/invalid query values | 422 | FastAPI validation details |
| Missing key or invalid timeout configuration | 503 | `station_search_not_configured` |
| Provider timeout | 504 | `provider_timeout` |
| Provider 401/403 | 502 | `provider_authentication_failed` |
| Provider 429/5xx or connection failure | 503 | `provider_unavailable` |
| Other provider HTTP error/redirect | 502 | `provider_http_error` |
| Invalid JSON or station structure | 502 | `malformed_provider_response` |

Service errors use `{"detail": {"code": "...", "message": "..."}}` with fixed
messages. Raw provider bodies, exception messages, and credentials are not logged
or returned. A provider authentication failure is a backend/upstream problem,
not a request for the caller to authenticate.

## Tests and checks

From the repository root:

```powershell
Set-Location backend
../.venv/Scripts/python.exe -m pytest -q
../.venv/Scripts/python.exe -m compileall -q app tests
../.venv/Scripts/python.exe -c "from app.main import app; assert '/api/stations' in app.openapi()['paths']"
```

Station tests replace the HTTP client transport with `httpx.MockTransport` and
set a dummy key, so they require neither a real key nor external HTTP calls. They
cover successful normalization, empty searches, validation boundaries, incomplete
data, configuration errors, HTTP failures, timeouts, malformed data, bounded
results, and credential leakage in responses/logs. The health test is preserved.
No Python formatter or linter is configured in this repository.

Mocked tests do not verify live provider connectivity. To smoke-test the provider,
configure a real key, start the backend, and run the example request above. Do not
publish credentials or raw debug traces. Live connectivity was not verified as
part of this implementation.

## Data limitations

- **Provider status is not verified real-time charger availability.** An
  `Operational` description does not establish that a charger is free or working
  now. This endpoint supplies no live occupancy, guaranteed pricing, or predictions.
- Coverage, accuracy, freshness, distance, and field completeness depend on the
  provider. Distance is returned only when supplied, in the requested kilometers.
- Open Charge Map aggregates data with mixed licensing. Provider attribution and
  license text are retained when supplied; review applicable licenses before
  redistributing data. No open-license-only filter is applied here.
- The public provider has no service guarantee. Follow its fair-use requirements:
  debounce searches and avoid repeated duplicate requests. This phase adds no
  cache, rate limiter, or UI; assess those before exposing high-volume searches.

References reviewed for this integration:
[Open Charge Map API documentation](https://www.openchargemap.org/develop/api),
[official OpenAPI schema](https://github.com/openchargemap/ocm-docs/blob/master/Model/schema/ocm-openapi-spec.yaml).
