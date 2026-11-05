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

## PostgreSQL charging sessions (Phase 6A)

This is a **development-only, single-user API**, not private per-user history.
There is no authentication, ownership, or authorization model. Anyone with local
access to an enabled API can read and delete all its records. Never publicly
expose it, put it behind a public tunnel/proxy, or enable it in production.

### Windows PostgreSQL setup (no Docker)

Install a supported PostgreSQL release (16 or newer recommended) using the
[Windows installer linked by PostgreSQL](https://www.postgresql.org/download/windows/).
Include the server and command-line tools; start its Windows service. Use SQL
Shell (psql), pgAdmin, or the installed `bin/psql.exe` if it is not on PATH.
Connect locally as the database administrator, then create a dedicated login and
application database:

```sql
CREATE ROLE ev_chargeiq LOGIN;
\password ev_chargeiq
CREATE DATABASE ev_chargeiq OWNER ev_chargeiq;
CREATE DATABASE ev_chargeiq_test OWNER ev_chargeiq;
```

The password command prompts securely; do not put real passwords in committed
scripts. `ev_chargeiq_test` is a separate disposable integration-test database.
The application login should not be a PostgreSQL superuser. Keep PostgreSQL bound
to local interfaces for this setup.

From the repository root install dependencies with
`.venv/Scripts/python.exe -m pip install -r backend/requirements.txt`.
SQLAlchemy 2.x, Alembic, and psycopg 3 (binary distribution for Windows) are pinned
along with their newly required dependencies. No frontend dependencies changed.

Set these values in untracked `backend/.env`:

```dotenv
DATABASE_URL=postgresql+psycopg://ev_chargeiq:REPLACE_PASSWORD@127.0.0.1:5432/ev_chargeiq
APP_ENV=development
ENABLE_DEV_SESSION_API=true
```

Replace the password locally; URL-encode reserved characters in credentials.
`postgresql://` is also accepted and uses the psycopg 3 driver. Other database
engines are rejected. Restart the backend after changing database configuration.
The database URL is only needed for session endpoints and online migrations;
`/health` and `/api/stations` remain independent.

### Migrations and startup

Run from `backend/`:

```powershell
../.venv/Scripts/python.exe -m alembic upgrade head
../.venv/Scripts/python.exe -m alembic current
../.venv/Scripts/python.exe -m alembic check
../.venv/Scripts/python.exe -m uvicorn app.main:app --env-file .env --host 127.0.0.1 --port 8000 --reload
```

Alembic loads `backend/.env` without replacing existing process environment values.
Application imports do not load `.env` or connect to the database. There is no
`create_all()` or migration execution at import/startup. The initial migration
`0001_charging_sessions` creates the table, checks, and ordering index. A local
rollback is `alembic downgrade base` via the same Python command; **it deletes the
session table and its data**. Back up real development data before downgrading.

SQL generation requires no database or credentials:

```powershell
../.venv/Scripts/python.exe -m alembic upgrade head --sql
```

### Access guard

All session routes return 403 unless `APP_ENV` is exactly `development` and
`ENABLE_DEV_SESSION_API` is exactly `true`. Missing settings fail closed. Even with
those values, the client address must be IPv4/IPv6 loopback, the request hostname
must be `localhost`, `127.0.0.1`, or `::1`, and a supplied Origin must also be local.
Production/staging settings cannot enable the API by setting the flag alone.
Denied requests do not open a database session. The gate is not authentication;
it must not be bypassed by a reverse proxy that rewrites public traffic as local.
Do not expose these routes through the frontend's production `/api` proxy.
No client-supplied `user_id` is accepted. Unknown request fields are rejected.

### Model and limits

| Field | Storage and validation |
| --- | --- |
| `id` | Server-generated UUID, immutable |
| `station_name` | Required nonblank string, up to 200 characters; not silently trimmed |
| `external_station_id` | Optional Open Charge Map ID, integer 1 to 2,147,483,647; not looked up |
| `charged_at` | Required ISO 8601 datetime with an explicit timezone offset; stored as TIMESTAMPTZ |
| `energy_kwh` | Positive NUMERIC(12,3), maximum 999,999,999.999 kWh delivered to the battery |
| `duration_minutes` | Integer 1 to 2,147,483,647 minutes |
| `total_cost_inr` | Nonnegative NUMERIC(12,2), maximum INR 9,999,999,999.99 |
| `notes` | Optional string, up to 2,000 characters |
| `created_at`, `updated_at` | Server-generated timezone-aware timestamps |

Energy and cost are accepted as decimal **strings** (recommended) or exact JSON
integers. Fractional JSON numeric literals are rejected to avoid precision loss
in JSON float decoding. Responses serialize decimals as strings. Excess fractional
precision and non-finite values are rejected, not rounded. There are no binary
floating-point database columns. Timestamps are serialized in UTC with `Z`;
PostgreSQL preserves the instant, not the original named timezone or offset.
There is no update endpoint; the initial `updated_at` equals `created_at`.

Database checks back up positive/nonnegative values, finite numerics/timestamps,
nonblank names, optional positive external IDs, and timestamp ordering. Column
types enforce length and numeric bounds. Direct SQL writes must also respect
precision: PostgreSQL NUMERIC typmods can round excess scale, while the API
explicitly rejects it before insertion.

### REST API

| Request | Result |
| --- | --- |
| `POST /api/sessions` | 201 and the recorded session |
| `GET /api/sessions?limit=20&offset=0` | 200 with `sessions`, `count`, `limit`, `offset` |
| `GET /api/sessions/{uuid}` | 200 or 404 |
| `DELETE /api/sessions/{uuid}` | 204 with no body, or 404 |

`limit` defaults to 20 and accepts 1-100. `offset` defaults to 0 and accepts
0-100,000. Results sort by charging datetime descending, then creation timestamp
descending, then UUID descending. This gives deterministic ties; concurrent
inserts/deletes can still shift offset pages. `count` is the number on this page,
not the total database count. Empty results return `sessions: []` and `count: 0`.
Malformed UUIDs, invalid pagination, and invalid bodies return 422. Unconfigured
or failing storage returns sanitized 503 messages, never SQL or connection details.
Create/delete run in transactions; failures roll back and request sessions close.
Database sessions are dependency-injected; pooled connections are reused with
pre-ping, a five-second connection timeout, and SQL parameter hiding.

Example in PowerShell (manually supplied example data):

```powershell
$sessionBody = @{
  station_name = 'Station entered by me'
  external_station_id = $null
  charged_at = '2026-11-01T10:30:00+05:30'
  energy_kwh = '36.125'
  duration_minutes = 80
  total_cost_inr = '480.25'
  notes = 'Manually recorded from my receipt'
} | ConvertTo-Json
$recordedSession = Invoke-RestMethod 'http://127.0.0.1:8000/api/sessions' -Method Post -ContentType 'application/json' -Body $sessionBody
Invoke-RestMethod 'http://127.0.0.1:8000/api/sessions?limit=20&offset=0'
Invoke-RestMethod "http://127.0.0.1:8000/api/sessions/$($recordedSession.id)"
# Deletes the session just created:
Invoke-RestMethod "http://127.0.0.1:8000/api/sessions/$($recordedSession.id)" -Method Delete
```

These are manual records, not verified charger transactions or station
availability. No station details or user identities are inferred.

### Session tests and verification status

From `backend/`:

```powershell
../.venv/Scripts/python.exe -m pytest -q -m 'not postgres'
# Set TEST_DATABASE_URL in this terminal to your dedicated ev_chargeiq_test URL.
../.venv/Scripts/python.exe -m pytest -q -m postgres
../.venv/Scripts/python.exe -m pytest -q -rs
../.venv/Scripts/python.exe -m compileall -q app migrations tests
../.venv/Scripts/python.exe -c "from app.main import app; assert '/api/sessions' in app.openapi()['paths']"
```

Tests do not automatically load `backend/.env`. Unit tests use mocked sessions,
not SQLite. Offline migration tests generate PostgreSQL upgrade/downgrade SQL.
Integration tests require an explicit `TEST_DATABASE_URL` whose database name
ends in `_test`. They create a random schema per test, run real migrations, and
remove only that schema in teardown. The test login needs schema-create rights
in this disposable database. A configured but unreachable database fails tests;
only an absent test URL produces skips.

Integration tests exercise persistent CRUD, decimal/timezone behavior, pagination
and ordering, database constraints, real rollback, migration downgrade/upgrade,
and Alembic metadata comparison. During the Phase 7 audit, the existing dedicated
`ev_chargeiq_test` database was available: all **138 backend tests passed**, including
the nine PostgreSQL integration tests. `alembic current` reported
`0001_charging_sessions (head)` and `alembic check` found no pending changes.
Compilation, imports, OpenAPI routes, and dependency consistency checks passed.
The browser also created, retrieved, and deleted one uniquely named disposable
record through the local API; zero audit records remained afterward. Existing
user records were not altered. These results verify this local installation,
not a public deployment. Tests still skip integration checks when
`TEST_DATABASE_URL` is absent; never substitute the application's database URL.

References: [SQLAlchemy PostgreSQL/psycopg](https://docs.sqlalchemy.org/en/20/dialects/postgresql.html#module-sqlalchemy.dialects.postgresql.psycopg),
[Alembic tutorial](https://alembic.sqlalchemy.org/en/latest/tutorial.html).
