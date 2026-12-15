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

This is a **development-only API**. Since Phase 9C every record belongs to one
signed-in, email-verified user, and each user can see and delete only their own
records (see [Charging-session ownership](#charging-session-ownership-phase-9c)).
It is still restricted to local development: never publicly expose it, put it
behind a public tunnel or proxy, or enable it in production.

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
../.venv/Scripts/python.exe -m uvicorn app.main:app --env-file .env --host 127.0.0.1 --port 8000 --reload --no-proxy-headers
```

Alembic loads `backend/.env` without replacing existing process environment values.
Application imports do not load `.env` or connect to the database. There is no
`create_all()` or migration execution at import/startup. The initial migration
`0001_charging_sessions` creates the table, checks, and ordering index;
`0002_auth_foundation` adds the authentication tables; and
`0003_charging_session_ownership` archives unowned records and adds ownership.
**Back up first** (see [Backup and restore](#backup-and-restore)). Downgrading
below `0003` is refused while any user-owned record exists, and
`alembic downgrade base` deletes every table and its data.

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
Behind the gate, Phase 9C also requires the authentication API to be enabled, a
valid session cookie, and CSRF headers on `POST` and `DELETE`. No client-supplied
`user_id` is accepted: owner fields in the body or query string return 422, and
unknown request fields are rejected.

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
| `POST /api/sessions` | 201 and the recorded session (owned by the signed-in user) |
| `GET /api/sessions?limit=20&offset=0` | 200 with `sessions`, `count`, `limit`, `offset` (your records only) |
| `GET /api/sessions/{uuid}` | 200, or 404 if it doesn't exist or isn't yours |
| `DELETE /api/sessions/{uuid}` | 204 with no body, or 404 if it doesn't exist or isn't yours |

Every request needs a signed-in session cookie (otherwise 401
`not_authenticated`). `POST` and `DELETE` also need `X-EVCIQ-CSRF: 1` (otherwise
403 `csrf_rejected`). Response bodies are unchanged and never include `user_id`.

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

Example in PowerShell (manually supplied example data). First sign in, as
described in [Authenticated journal requests](#authenticated-journal-requests),
so that `$s` holds your session cookie and `$h` your CSRF headers:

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
$recordedSession = Invoke-RestMethod 'http://localhost:8000/api/sessions' -Method Post -ContentType 'application/json' -Body $sessionBody -Headers $h -WebSession $s
Invoke-RestMethod 'http://localhost:8000/api/sessions?limit=20&offset=0' -WebSession $s
Invoke-RestMethod "http://localhost:8000/api/sessions/$($recordedSession.id)" -WebSession $s
# Deletes the session just created:
Invoke-RestMethod "http://localhost:8000/api/sessions/$($recordedSession.id)" -Method Delete -Headers $h -WebSession $s
```

These are manual records, not verified charger transactions or station
availability. No station details are inferred; the owner is always the
signed-in user.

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

## Authentication foundation (Phase 9B, backend only)

> **Status:** local development only. Since Phase 9D the React app has
> sign-in, registration, verification and a private journal (see
> [frontend/README.md](../frontend/README.md#accounts-and-private-journal-phase-9d)).
> Public authentication stays **disabled**: every `/api/auth/*` route works only
> in explicitly enabled local development. Password recovery, password change
> and account deletion exist since Phase 9E (see
> [Account lifecycle](#account-lifecycle-and-email-delivery-phase-9e)); real
> email delivery is implemented but has **not** been tested with a live provider.

### Architecture

Self-managed, server-side sessions:

- **Passwords:** Argon2id via `pwdlib` (see *Password hashing* below). Plaintext
  passwords and hashes are never stored in plain form or logged.
- **Sessions:** a random 32-byte token (`secrets.token_urlsafe(32)`) in an
  HttpOnly, `SameSite=Strict` cookie. PostgreSQL stores only its SHA-256 hash.
  Idle (7 days) and absolute (30 days) expiry are enforced on every request,
  whatever the browser does with the cookie.
- **Email verification:** single-use, 24-hour tokens (also stored as SHA-256)
  are required before a login can succeed.
- **CSRF:** a custom header, an exact `Origin` match and Fetch Metadata checks
  on every state-changing auth request. No CORS is granted.
- **Rate limiting:** atomic PostgreSQL counters keyed by HMAC-SHA256, so raw
  emails and IP addresses are never stored.

Code layout:

```
app/api/auth.py                 routes, cookies, error mapping
app/core/auth_config.py         fail-closed settings and cookie profiles
app/core/auth_access.py         development gate + configuration + CSRF
app/core/local_access.py        shared loopback/development gate (also used by the journal)
app/models/auth.py              users, auth_sessions, auth_email_tokens, auth_rate_limits
app/schemas/auth.py             request/response contracts
app/services/auth/passwords.py  policy, Argon2id, dummy verification, rehash, concurrency bound
app/services/auth/tokens.py     token generation, hashing, format checks
app/services/auth/users.py      email normalization, registration, credential checks
app/services/auth/verification.py  issue / consume / resend verification tokens
app/services/auth/sessions.py   create / authenticate / revoke sessions
app/services/auth/rate_limit.py fixed-window PostgreSQL rate limiting
app/services/auth/email.py      email abstraction: memory and dev-outbox adapters
app/services/auth/maintenance.py cleanup of expired rows
```

### Access policy

Checked in this order, before any database access:

1. **Development gate** (403 `auth_api_disabled`): `APP_ENV=development`,
   `ENABLE_DEV_AUTH_API=true`, a loopback client, a loopback Host and a
   loopback Origin if one is sent. `ENABLE_DEV_SESSION_API` does not enable
   auth, and auth settings do not enable the journal.
2. **Configuration** (503 `auth_not_configured`): all auth settings must be
   valid. Any other `APP_ENV` is refused, even when an HTTPS origin and the
   production cookie profile are configured.
3. **CSRF** (403 `csrf_rejected`), for every `POST`.

The journal keeps its own guard (`require_session_access` → `get_db`), and the
database dependency is now split. `open_database_session` is generic and is
never used without a policy in front of it. `get_db` (journal) and
`get_auth_db` (auth) each require their own guard first. Station search stays
public and unchanged.

### Database tables (migration `0002_auth_foundation`)

| Table | Key columns | Notes |
|---|---|---|
| `users` | `id` UUID PK, `email` (unique, lower-case, ≤254), `password_hash` (must start `$argon2id$`), `email_verified_at` nullable, `created_at`, `updated_at` | |
| `auth_sessions` | `id` UUID PK, `user_id` → users (CASCADE), `token_hash` 32 bytes unique, `created_at`, `last_seen_at`, `expires_at` | indexes on user, expiry, last-seen |
| `auth_email_tokens` | `id` UUID PK, `user_id` → users (CASCADE), `purpose` (`email_verification` or `password_reset`), `token_hash` unique, `created_at`, `expires_at`, `consumed_at` nullable | index on (user, purpose) and expiry |
| `auth_rate_limits` | PK (`bucket`, `key_hash`, `window_start`), `request_count` ≥ 0 | cleanup index on `window_start` |

All timestamps are `timestamptz` with `isfinite` checks. The migration does not
touch `charging_sessions`, and downgrading to `0001` drops only the auth tables.

### API contract

All responses carry `Cache-Control: no-store`. Errors use the existing
`{"detail": {"code", "message"}}` shape. Request validation errors keep
FastAPI's list shape, but on auth routes they never echo submitted values.
Every `POST` needs `X-EVCIQ-CSRF: 1`, and its `Origin` (if sent) must equal
`AUTH_APP_ORIGIN`.

| Method & path | Body | Success | Notable errors |
|---|---|---|---|
| `POST /api/auth/register` | `{email, password}` | 202, generic message (same for new and existing emails) | 422 `invalid_email`, `password_too_short`, `password_too_long`, `password_too_common`; 429 |
| `POST /api/auth/verify-email` | `{token}` | 200 `{"status": "verified"}` | 400 `invalid_verification_token` (unknown, expired, reused or malformed); 429 |
| `POST /api/auth/resend-verification` | `{email}` | 202, generic message | 422 `invalid_email`; 429 |
| `POST /api/auth/login` | `{email, password}` | 200 `{"user": {...}}` + session cookie | 401 `invalid_credentials` (same for wrong password and unknown email); 403 `email_verification_required`; 429 |
| `POST /api/auth/logout` | none | 204, cookie cleared (idempotent) | |
| `POST /api/auth/logout-all` | none | 204, every session of the user revoked | 401 `not_authenticated` |
| `GET /api/auth/me` | none | 200 `{"user": {id, email, email_verified_at, created_at}}` | 401 `not_authenticated` |

Shared errors: 403 `auth_api_disabled`, 403 `csrf_rejected`, 503
`auth_not_configured`, 503 `auth_busy` (all hashing slots busy, with
`Retry-After`), 503 `auth_storage_unavailable`. Every 429 is
`rate_limited` with a `Retry-After` header in seconds. Response bodies never
contain password hashes, raw session tokens or rate-limit identifiers.

### Passwords

- 15–128 characters, counted after Unicode NFKC normalization. No composition
  rules. Spaces, Unicode and generated passwords are accepted. Nothing is
  trimmed or truncated.
- Blocked: about 10,900 common passwords of 15+ characters from SecLists (MIT;
  see `app/services/auth/data/README.md`), case-insensitive and also with
  whitespace removed. Also blocked: a single repeated character, and the
  account's email address or its local part.
- Unknown emails are checked against a dummy Argon2id hash, so they cost the
  same as a wrong password.
- When the approved parameters change, a stored hash is upgraded at the next
  successful login.

### Password hashing

Argon2id, **memory 64 MiB, 3 iterations, parallelism 4**, 16-byte salt,
32-byte output. This is RFC 9106's second recommended option, the argon2-cffi
and pwdlib default, and above the OWASP minimum (19 MiB, t=2, p=1).

At most **2** hash or verify operations run at once (`HASHING_SLOTS`), which
caps hashing memory at about 128 MiB. A request waits up to 10 seconds for a
slot before getting 503 `auth_busy`. Auth routes are synchronous, so FastAPI
runs them in its thread pool and hashing never blocks the event loop. Tests
use the production parameters.

Benchmark (`../.venv/Scripts/python.exe scripts/benchmark_password_hashing.py`,
Windows 11 laptop, 16 CPU threads, Python 3.12, 2026-12-13):

| Measure | Result |
|---|---|
| hash | median 92 ms (min 89, max 98; 20 runs) |
| verify | median 59 ms (min 57, max 62; 20 runs) |
| 8 concurrent hashes through 2 slots | 282 ms total |
| peak process memory | 25 MiB idle → 89 MiB after sequential → 153 MiB after the concurrent burst |

Re-run the benchmark on the target host before deployment. If the host has
little memory, lower `HASHING_SLOTS` rather than the Argon2 parameters.

### Cookies and tokens

| | Local development | Future production |
|---|---|---|
| Name | `evciq_session` | `__Host-evciq_session` |
| Secure | off (only for an `http://` loopback origin in development) | on |
| HttpOnly / SameSite / Path / Domain | yes / Strict / `/` / none | yes / Strict / `/` / none |

The profile comes from `AUTH_APP_ORIGIN`: `https://` selects the production
profile, and plain `http://` is allowed only for localhost, 127.0.0.1 or
[::1] in development. `auth_config.validate_cookie_settings` rejects unsafe
combinations. Cookies are deleted with the same scope attributes they were set
with. `Max-Age` is the absolute lifetime, but expiry is always decided on the
server.

- Every successful login creates a new token and revokes whatever session
  cookie the browser sent (session-fixation protection).
- Logout deletes the server-side row immediately. Logout-all deletes every
  session of the user.
- `last_seen_at` is updated at most every 5 minutes, using
  `GREATEST(last_seen_at, now)` so it stays correct under concurrent requests.
- A user keeps at most 10 sessions; the oldest are removed first.
- Malformed cookies or tokens are rejected before any query. Tokens are looked
  up by SHA-256 hash, so raw tokens are never compared.

### Rate limits

| Bucket | Limit |
|---|---|
| Login, per account (failed attempts) | 5 per 15 minutes |
| Login, per IP (all attempts) | 20 per 15 minutes |
| Registration, per IP | 5 per hour |
| Resend verification, per account / per IP | 3 / 10 per hour |
| Verification-token submissions, per IP | 20 per hour |

- Every hit is one `INSERT … ON CONFLICT DO UPDATE … RETURNING`, so concurrent
  requests get exact counts. This is covered by tests with 12 concurrent hits.
- Login reserves a failure slot before checking the password, so concurrent
  guesses cannot get past 5. A correct password gives the slot back.
- Identifiers are stored as HMAC-SHA256 keyed with `AUTH_RATE_LIMIT_SECRET`.
  Account keys use the submitted address, so unknown emails are throttled the
  same way as real ones.
- Windows are fixed, so a burst of up to twice a limit is possible across a
  window boundary.
- There is no permanent lockout. Expired counters are deleted at random during
  requests (1% chance, batches of 1,000) and by
  `../.venv/Scripts/python.exe -m app.services.auth.maintenance`, which also
  deletes expired sessions and email tokens.
- **Denial-of-service risk:** anyone who knows a user's email can block that
  user's logins for up to 15 minutes by sending 5 wrong passwords. This was
  accepted for now: it is never permanent, and the per-IP limit slows mass
  abuse. Options before launch: a CAPTCHA after failures, or per-account
  limits keyed together with the client network.
- **Trusted proxies:** the client IP is the direct TCP peer.
  `X-Forwarded-For`, `X-Real-IP` and `Forwarded` are ignored. Behind a reverse
  proxy, every user would share the proxy's IP. Deployment must configure a
  specific trusted proxy (for example uvicorn `--proxy-headers
  --forwarded-allow-ips=<proxy address>`), never `*`, and the development
  gate must not run behind a proxy that makes public traffic look local.

### Local configuration

Add these to `backend/.env` (never commit it). Generate the secret yourself and
don't reuse it anywhere:

```
APP_ENV=development
ENABLE_DEV_AUTH_API=true
AUTH_APP_ORIGIN=http://localhost:5173
AUTH_RATE_LIMIT_SECRET=<output of: python -c "import secrets; print(secrets.token_urlsafe(48))">
AUTH_EMAIL_ADAPTER=dev_outbox
```

Then apply the migration to your local database:

```powershell
Set-Location backend
../.venv/Scripts/python.exe -m alembic upgrade head
```

### Getting the verification link locally

No real email is sent. With `AUTH_EMAIL_ADAPTER=dev_outbox`, each message is
written to `backend/.dev-outbox/` as a `.txt` file. The folder is git-ignored,
and its files are private where the operating system supports it.
Verification links are never written to the application logs.

1. Register with `POST /api/auth/register`.
2. Open the newest file:
   `Get-ChildItem backend/.dev-outbox | Sort-Object LastWriteTime | Select-Object -Last 1 | Get-Content`
3. Copy the part after `#token=` from
   `http://localhost:5173/verify-email#token=…` and send it to
   `POST /api/auth/verify-email` as `{"token": "…"}`. A frontend page for this
   link comes in a later phase. The token is in the URL fragment so that
   browsers never send it to a server.
4. Delete the outbox files when you are done.

Links are built from `AUTH_APP_ORIGIN`, never from the request's Host header.
Example requests (PowerShell, backend at `127.0.0.1:8000`):

```powershell
$h = @{ "X-EVCIQ-CSRF" = "1"; "Origin" = "http://localhost:5173" }
$s = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/auth/register -Headers $h -ContentType application/json -Body '{"email":"you@example.com","password":"a long passphrase you choose"}'
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/auth/verify-email -Headers $h -ContentType application/json -Body '{"token":"PASTE_TOKEN"}'
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/auth/login -Headers $h -ContentType application/json -WebSession $s -Body '{"email":"you@example.com","password":"a long passphrase you choose"}'
Invoke-RestMethod -Uri http://localhost:8000/api/auth/me -WebSession $s
```

### Auth tests

- `tests/test_auth_unit.py` needs no database. It covers configuration,
  cookie profiles, the development gate, CSRF (custom header, foreign and
  `null` origins, Fetch Metadata), password policy, hashing, rehashing, the
  concurrency bound, tokens, email normalization, rate-limit math, the email
  adapters, `no-store` headers, input not being echoed, and journal-guard
  regressions. Most HTTP tests replace the engine with one that fails if
  touched, proving the checks run before database access.
- `tests/test_auth_postgres.py` (marked `postgres`) uses the same disposable
  per-test schema approach as the journal tests. It covers registration,
  normalized and concurrent duplicates, verification (expiry, reuse,
  concurrent consumption, resend), login, `/me`, idle and absolute expiry,
  session fixation, logout and logout-all, rehash-on-login, every rate limit
  (including concurrent hits), cleanup, log hygiene, constraints, cascades,
  and the migrations (`0001 → 0002` with existing charging records preserved,
  empty database → head, `alembic check`, downgrade and upgrade).

```powershell
Set-Location backend
../.venv/Scripts/python.exe -m pytest -q -m "not postgres"
# With TEST_DATABASE_URL pointing at your dedicated *_test database:
../.venv/Scripts/python.exe -m pytest -q -rs -m postgres
```

### Remaining limitations

- Frontend pages exist since Phase 9D, but only for local development.
- Password recovery and account deletion exist since Phase 9E. A production
  email adapter (Resend) exists but has not been used live, and production
  configuration still refuses to start auth at all.
- Emails must be ASCII. Internationalized addresses are rejected for now.
- Duplicate registrations send no email, so the owner of an unverified
  account must use resend.
- New and duplicate registrations take slightly different time: both hash the
  password, but only new accounts write a token and send an email.
- Fixed-window rate limits allow boundary bursts. The account-throttle
  denial-of-service risk is described above.
- No MFA, social login or admin tooling.

## Charging-session ownership (Phase 9C)

> **Status:** local development only. Every journal record belongs to a
> signed-in, verified user. Since Phase 9D the frontend journal signs in and
> sends the session cookie and CSRF header (before that, it received 401 or
> 403; authentication was never weakened to keep it working). Public
> deployment remains disabled.

### Ownership model

- `charging_sessions.user_id` is a `NOT NULL` UUID foreign key to `users.id`
  with `ON DELETE RESTRICT`. A user who still has journal records cannot be
  deleted by accident. The future account-deletion flow must remove or export
  those records explicitly.
- The owner always comes from the authenticated session. Owner fields such as
  `user_id`, `owner_id` or `userId` are rejected with 422 in the JSON body and
  the query string. Identity headers such as `X-User-Id` are ignored.
- Every query filters by owner inside PostgreSQL. Records are never loaded first
  and checked afterwards.
  - Lists use `WHERE user_id = :me`, newest first, with the same pagination as
    before.
  - Reads use `WHERE id = :id AND user_id = :me`.
  - Deletes are one atomic `DELETE ... WHERE id = :id AND user_id = :me
    RETURNING id`.
- Another user's record returns the same 404 body as a record that does not
  exist. Station names, notes and amounts never appear in that response.
- `ix_sessions_owner_newest (user_id, charged_at, created_at, id)` serves owner
  lists. It replaces the old `ix_sessions_newest`.
- Request and response schemas are unchanged, and `user_id` is never returned.

### Authorization rules (every `/api/sessions` route)

Checked in this order; the first four steps never touch the database:

1. Journal development gate, the same as before (`APP_ENV=development`,
   `ENABLE_DEV_SESSION_API=true`, loopback only). Fails with 403
   `session_api_disabled`.
2. Auth development gate and configuration (`ENABLE_DEV_AUTH_API=true` and valid
   auth settings). Fails with 403 `auth_api_disabled` or 503
   `auth_not_configured`.
3. Owner override check: `user_id` or `owner_id` in the query string. Fails with
   422 `owner_not_accepted`.
4. CSRF, for `POST` and `DELETE`. Requires the `X-EVCIQ-CSRF: 1` header, an exact
   `Origin` match when one is sent, and `Sec-Fetch-Site: same-origin` when that
   header is sent. Fails with 403 `csrf_rejected`.
5. A missing or malformed session cookie returns 401 `not_authenticated`, still
   without opening a database session.
6. The session is looked up in PostgreSQL: it must be unexpired and unrevoked,
   and the user must be verified. Otherwise 401 `not_authenticated`.
7. The owner-scoped query runs on the same database session.

`tests/test_sessions_access_unit.py` walks every registered route. It fails if
a journal endpoint lacks any of these dependencies, if a mutation lacks CSRF, or
if the database could open before authentication. It also proves that this
check catches a deliberately unprotected route.

### Legacy archive (`legacy_charging_sessions`)

Migration `0003_charging_session_ownership` moves every existing (unowned)
record into `legacy_charging_sessions`. The archive keeps each record's ID and
every value unchanged and adds `archived_at`. It has the same types, precision,
time zones, nullability and check constraints as the original table, and
**no HTTP route reads it**. Records leave the archive only through the claim
tool described below.

Upgrade steps, all in one PostgreSQL transaction:

1. Lock `charging_sessions` against concurrent writes.
2. Create the archive table.
3. Copy every record.
4. Verify the copy. A PL/pgSQL check compares counts and every field with
   `IS DISTINCT FROM`; any difference raises an error and rolls everything back.
5. Delete the archived rows from `charging_sessions`.
6. Add `user_id`, its foreign key and the owner index.
7. Drop the old index.

The upgrade works the same on an empty database.

**Downgrading migration 0003** is refused while `charging_sessions` holds any
owned record, because private records would otherwise become shared,
unauthenticated data. The error gives the count and a hint. With no owned
records, the downgrade copies the archive back exactly, verifies the copy and
drops the archive. To downgrade a database that has owned records, back it up
first, then decide explicitly what to export or delete.

### Backup and restore

The `pg_dump` and `pg_restore` tools come with PostgreSQL. Store backups
**outside the repository**. They contain your journal data, password hashes
and session data.

```powershell
$pg = "C:\Program Files\PostgreSQL\18\bin"
New-Item -ItemType Directory -Force "$env:USERPROFILE\ev-chargeiq-backups" | Out-Null
$backup = "$env:USERPROFILE\ev-chargeiq-backups\ev_chargeiq-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
& "$pg\pg_dump.exe" --host 127.0.0.1 --username ev_chargeiq --format=custom --file $backup ev_chargeiq
& "$pg\pg_restore.exe" --list $backup | Select-String "TABLE DATA"
```

`pg_dump` prompts for the password. To check a backup, restore it into a
disposable database whose name ends in `_test` and that holds nothing you need:

```powershell
& "$pg\pg_restore.exe" --host 127.0.0.1 --username ev_chargeiq --no-owner --no-privileges --single-transaction --exit-on-error --dbname ev_chargeiq_test $backup
```

If you ever need to roll the real database back to the backup, run the same
command with `--clean --if-exists --dbname ev_chargeiq`. This replaces the
current contents.

**Verified during Phase 9C:** your local database (3 legacy records at
`0001_charging_sessions`) was dumped and restored into the disposable
`ev_chargeiq_test` database, and the restored rows matched the source exactly
(same count and MD5 fingerprint). On that copy:

- Migration `0003` archived all 3 records exactly, and `alembic check` was
  clean.
- Downgrading to `0002` restored them exactly, and upgrading again archived
  them exactly again.

The copy and the dump were then removed. The application database was only
read and was left unchanged at `0001`.

### Migrating your local database (manual)

These steps are not run automatically. From `backend/`:

1. Stop the backend.
2. Take a backup and check it (see above).
3. Check the current revision (expected: `0001_charging_sessions`):

   ```powershell
   ../.venv/Scripts/python.exe -m alembic current
   ```

4. Preview the SQL without running it:

   ```powershell
   ../.venv/Scripts/python.exe -m alembic upgrade head --sql
   ```

5. Apply the migration (`0001` → `0002` → `0003`, in a single transaction):

   ```powershell
   ../.venv/Scripts/python.exe -m alembic upgrade head
   ```

6. Confirm the result:

   ```powershell
   ../.venv/Scripts/python.exe -m alembic current   # 0003_charging_session_ownership (head)
   ../.venv/Scripts/python.exe -m alembic check     # No new upgrade operations detected.
   ```

7. Add the auth settings to `backend/.env` (see
   [Local configuration](#local-configuration)), create your verified user (see
   below), and claim your archived records with the claim tool if you want them
   back in your journal.

### Creating a local verified user

There is no sign-up page yet. Start the backend with `AUTH_EMAIL_ADAPTER=dev_outbox`,
then register, verify and sign in through the API:

```powershell
$h = @{ "X-EVCIQ-CSRF" = "1"; "Origin" = "http://localhost:5173" }
$body = '{"email":"you@example.com","password":"a long passphrase you choose"}'
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/auth/register -Headers $h -ContentType application/json -Body $body
$mail = Get-ChildItem .dev-outbox | Sort-Object LastWriteTime | Select-Object -Last 1 | Get-Content -Raw
$token = [regex]::Match($mail, "#token=([A-Za-z0-9_-]{43})").Groups[1].Value
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/auth/verify-email -Headers $h -ContentType application/json -Body (@{ token = $token } | ConvertTo-Json)
```

Use `example.com` addresses for throwaway test users. Delete the outbox files
afterwards.

### Authenticated journal requests

```powershell
$s = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/auth/login -Headers $h -ContentType application/json -Body $body -WebSession $s
Invoke-RestMethod -Uri http://localhost:8000/api/sessions -WebSession $s
```

The REST API examples above then work with `-Headers $h -WebSession $s`. Use
`http://localhost:8000` rather than `127.0.0.1`, so the cookie set at login is
sent back.

### Claim tool (archived records → a verified user)

```powershell
# Dry run (default): reports what would happen and changes nothing.
../.venv/Scripts/python.exe -m app.cli.claim_legacy_sessions --user you@example.com --all
# Claim specific records, or all of them, for real:
../.venv/Scripts/python.exe -m app.cli.claim_legacy_sessions --user you@example.com --ids <uuid> <uuid> --apply
../.venv/Scripts/python.exe -m app.cli.claim_legacy_sessions --user you@example.com --all --apply
```

- **Who can receive records:** you must name the user explicitly, by email
  address or UUID, and the account must be verified. There is no automatic
  first-user assignment and no HTTP endpoint.
- **What gets claimed:** either the listed `--ids` or `--all`, never both.
  - If any listed ID is invalid, or isn't in the archive (unknown or already
    claimed), the whole claim is refused and nothing changes.
- **How records move:** in one transaction, under row locks. Each record moves
  from the archive into `charging_sessions` with the same ID and values, plus
  `user_id`, and the inserted and deleted rows are cross-checked.
  - Once claimed, a record has left the archive, so it can't be claimed twice.
    Concurrent claims cannot both succeed.
- **Output:** the tool prints the database name, counts, the user's UUID and
  (on refusal) the IDs you supplied. It never prints station names, notes or
  amounts.
- **Exit codes:** 0 for success, 2 for a refused claim or bad arguments, and 3
  if the database is unavailable.

### Phase 9C tests

| File | What it covers |
|---|---|
| `tests/test_sessions_access_unit.py` | No database needed. Route inspection; the journal and auth gates, each on its own; production blocked; 401 before any database access; CSRF on create and delete (missing header, foreign or `null` Origin, Fetch Metadata); owner query parameters rejected |
| `tests/test_sessions.py` | The existing HTTP contract, validation and transaction tests, now run as an authenticated owner. Also checks owner filters in the generated SQL and forged `user_id` / `owner_id` → 422 |
| `tests/test_ownership_postgres.py` | Two real verified users: create, list, get and delete isolation; 404 identical to a missing record; nothing leaked in 404s; 401 when unauthenticated, revoked, idle-expired, absolutely expired or unverified; forged owner fields; owner-specific pagination; concurrent creates and deletes; CSRF with real cookies; archive invisible; `RESTRICT` foreign key |
| `tests/test_migration_0003_postgres.py` | `0001 → 0003` and `0002 → 0003` with records, field by field; empty database; schema (`NOT NULL`, foreign key, indexes, archive precision and time zones); copy check catches tampering; failed upgrade rolls back completely; downgrade refused with owned records; exact restore when allowed; full roundtrip; `alembic check`; the claim tool (dry run, apply only the selection, double claim, unknown, unverified and invalid input, explicit arguments, concurrent claims, records visible to their owner unchanged) |
| `tests/test_sessions_postgres.py` | The original persistence tests, now run as a signed-in user |

## Account lifecycle and email delivery (Phase 9E)

> **Status:** local development only, like the rest of authentication. Real
> email delivery through Resend is implemented and covered by mocked tests,
> but it has **not** been tested with a live provider account. Public
> authentication remains disabled.

No database migration was needed: password-reset tokens use the existing
`auth_email_tokens.purpose = 'password_reset'`, and races are handled with row
locks (see [Concurrency](#concurrency-and-race-safety)).

### Endpoints

All of these are behind the same gates as the rest of `/api/auth/*`. The order
is: development-only gate, configuration check, CSRF (`X-EVCIQ-CSRF: 1`, exact
`Origin`, Fetch Metadata), then a session where needed. Every response carries
`Cache-Control: no-store`, and errors use the usual
`{"detail": {"code", "message"}}` shape.

| Method & path | Body | Success | Notable errors |
|---|---|---|---|
| `POST /api/auth/forgot-password` | `{email}` | 202, the same generic message whether or not the account exists | 422 `invalid_email`; 429 |
| `POST /api/auth/reset-password` | `{token, password}` | 200 `{"status": "password_reset"}`. No sign-in follows. | 400 `invalid_reset_token` (unknown, expired, used, wrong purpose or malformed); 422 password policy; 429 |
| `POST /api/auth/change-password` | `{current_password, new_password}` | 204, and the cookie is cleared | 401; 400 `current_password_incorrect`; 422 policy or `password_unchanged`; 409 `credentials_changed`; 429 |
| `DELETE /api/auth/account` | `{password, confirmation: "DELETE"}` | 204, and the cookie is cleared | 401; 400 `current_password_incorrect`; 422 `deletion_not_confirmed`; 409 `credentials_changed`; 429 |

Rate limits:

| What | Limit |
|---|---|
| Forgot password | 3 per account and 10 per IP, per hour (keyed on the submitted address, so unknown emails are limited the same way) |
| Reset submissions | 20 per IP per hour |
| Wrong current password (change) | 5 per user per 15 minutes |
| Wrong password (deletion) | 5 per user per 15 minutes |

As before, counters are kept in PostgreSQL under HMAC-keyed identifiers.

### Password reset

1. **Request.** `forgot-password` creates a random 32-byte token and stores
   only its SHA-256 hash. The token is valid for 30 minutes, and any older
   unused reset token for the account is deleted.
2. **The link.** It is built from `AUTH_APP_ORIGIN`, never from the request's
   Host header, and the token sits in the URL fragment:
   `…/reset-password#token=…`. Browsers never send fragments to servers or
   in `Referer` headers.
3. **Pre-check.** `reset-password` first checks the token cheaply, so an
   invalid token never triggers the expensive hash. It then applies the usual
   policy (15–128 NFKC characters, blocklist, not the email address) and
   hashes the new password with Argon2id.
4. **One transaction.** It locks the user row, consumes the token, sets the
   new hash, marks the email verified (a reset proves the user controls the
   address), deletes every session, and deletes every outstanding email
   token. Concurrent attempts with the same token serialize on the row lock,
   and only the first succeeds.
5. **Afterwards.** The user is not signed in. A "your password was changed"
   notice is sent, with no credentials and no link token in it.
6. **Purpose separation.** Tokens only work for their own purpose, in both
   directions: a verification token is rejected as a reset token, and the
   other way round. Reset tokens and passwords are never logged.

### Change password

- Requires a signed-in, verified user and the current password, checked
  against the stored hash.
- The new password must pass the policy and must differ from the current one.
- On success, every session is revoked, this one included, so the user signs
  in again with the new password. Any outstanding reset link stops working.
- A notification email is sent.

### Account deletion

- Requires a signed-in user, the current password, and the typed
  confirmation `"DELETE"`. Everything happens in **one transaction**:
  1. Lock the user row and check that the password hash hasn't changed since
     it was verified.
  2. Delete the user's own journal records. `charging_sessions.user_id` is
     `ON DELETE RESTRICT`, so this is explicit.
  3. Delete the user's sessions and email tokens.
  4. Delete the user.
- Any failure rolls everything back. This is tested by injecting a failure
  after the journal step.
- Other users' records and the unclaimed `legacy_charging_sessions` archive
  are never touched. The response clears the cookie.
- **Backup boundary:** deletion removes data from the live database only.
  Copies inside database backups made earlier (for example the `pg_dump` files
  described above) remain until those backups are deleted or expire. A future
  public deployment needs a documented backup-retention period.

### Concurrency and race safety

- **One lock order.** Every credential change locks the user row first,
  before any token or session rows, so these transactions cannot deadlock.
- **Compare-and-set.** Change and delete re-read the password hash under that
  lock. If it differs from the hash that was verified, they return 409
  `credentials_changed` instead of overwriting the other change. Tests force
  this case.
- **Login re-check.** A session is created only while the hash the login
  verified is still current: the check runs under a share lock on the user
  row (`sessions.create(expected_password_hash=…)`). A login that verified the
  old password therefore cannot outlive a change, reset or deletion.
- **Journal inserts during deletion.** A journal insert that races a deletion
  waits on the user row (its foreign-key check). Once the user is gone, the
  insert fails cleanly with 401 instead of leaving an orphan. This is also
  tested.

### Email delivery

| Adapter | Use | Allowed in |
|---|---|---|
| `memory` | automated tests | development only |
| `dev_outbox` | manual local testing (files in `backend/.dev-outbox/`) | development only |
| `resend` | real delivery through Resend's HTTPS API | development, and production once authentication is enabled there |

The Resend adapter (`ResendEmailSender`) posts plain-text messages to
`https://api.resend.com/emails`, as described in Resend's API reference
(checked on 2026-12-15). It uses the existing `httpx` client, so no SDK is
needed.

- **Each request** carries a `Bearer` key, a `User-Agent` (which Resend
  requires), and a per-message `Idempotency-Key`.
- **Timeouts:** 10 seconds overall, 5 seconds to connect. Redirects are not
  followed.
- **Errors:** any failure becomes a sanitized `EmailDeliveryError`. The API
  key, message bodies, link tokens and provider responses are never logged.
  The request still returns its normal generic response.
- **Configuration:** set `AUTH_EMAIL_ADAPTER=resend`, `AUTH_EMAIL_FROM`
  (`Name <address>` on your verified domain) and `RESEND_API_KEY`.
  Configuration is validated without echoing values. Placeholder keys,
  `example.com` senders and header-injection attempts are rejected.
- **Timing:** forgot-password, register and resend-verification send their
  email **after** the response, so provider latency can't reveal whether an
  account exists.

### Before real email can be used (Phase 9F checklist)

Check these against Resend's current documentation and pricing, which may have
changed since this was written:

- **Account and domain:** create a Resend account and verify a sending domain.
  This needs DNS records (SPF/DKIM, and DMARC is recommended). The shared
  onboarding sender can only deliver to your own address.
- **Key:** create a send-only API key and store it as a secret outside the
  repository. Keep the free-tier quota and rate limits in mind; the default
  was 10 requests per second per team.
- **Test:** send to an address you control first. Real delivery has **not**
  been verified in this project.

### Remaining timing and enumeration risks

- **Database timing.** Forgot-password for an existing account still writes a
  token row, and for an unknown account it writes nothing. The difference is
  milliseconds, it is throttled per address and per IP, and the email itself
  is sent after the response.
- **Login timing.** Login timing for unknown versus existing accounts is
  evened out with a dummy hash, but it is not constant-time across database
  lookups.
- **Throttle lock-out.** Account-based throttles (5 wrong passwords) can still
  be used to block a user's login for 15 minutes; see the Phase 9B notes.

### Testing locally

Use the dev outbox:

1. Request a reset on `/forgot-password`.
2. Open the newest file in `backend/.dev-outbox/`.
3. Open its `/reset-password#token=…` link in the same browser.

Automated tests:

| File | Covers |
|---|---|
| `tests/test_account_unit.py` | No database needed. Adapter and production-separation rules, Resend configuration, the request shape with a mocked transport, sanitized provider failures, timeouts, message contents, and the gates, CSRF and authentication on the new endpoints |
| `tests/test_account_lifecycle_postgres.py` | Generic forgot-password responses, rate limits, older links replaced, provider failure, reset success and session revocation, single use, expiry, purpose separation, policy, concurrent resets, change password (success, every rejection, the throttle, outstanding reset links invalidated), forced concurrent-change detection, the login race, deletion (only that user; other users and the archive untouched; rejections; throttle; rollback; concurrent deletions; insert-during-delete), and no secrets in logs |

## Production hardening (Phase 9F)

The full findings and the launch checklist are in
[PRODUCTION_READINESS.md](../PRODUCTION_READINESS.md). In short:

- **Production access policy (off by default).** Auth and journal routes open
  only with `APP_ENV=production` **and** `AUTH_PRODUCTION_ENABLED=true`.
  - Configuration must be complete: an HTTPS public origin, the `resend`
    adapter, a TLS database URL unless local, valid `TRUSTED_PROXIES`, and the
    secrets. Otherwise requests get 503.
  - Each request must target the configured Host (403 `host_not_allowed`)
    over HTTPS (403 `https_required`).
  - Cookies become `__Host-evciq_session` and `__Host-evciq_device`
    (`Secure; HttpOnly; SameSite=Strict; Path=/`, no `Domain`).
  - Development behaviour is unchanged.
- **Trusted proxies.** `TRUSTED_PROXIES` (empty by default) lists the only
  peers whose `X-Forwarded-For`/`-Proto` are honoured. The client is the
  right-most untrusted address. Run Uvicorn with `--no-proxy-headers`, because
  Uvicorn's own default trusts 127.0.0.1.
- **Login lockout mitigation.**
  - Failures are limited per account **and source** (5 per 15 min), so a
    targeted attacker locks out only themselves.
  - An account-wide cap (30 per hour) stops distributed guessing. A browser
    that signed in before carries a signed `evciq_device` cookie and has its
    own allowance (10 per 15 min).
  - The device cookie is not a credential: forged or other-account cookies are
    ignored.
- **Request limits.** `/api` bodies are capped at 16 KiB (413
  `request_too_large`), checked before parsing.
- **Headers.**
  - Every response gets `nosniff`, `no-referrer`, `DENY` framing, and
    `CSP default-src 'none'`. Swagger keeps working in development, and is
    disabled in production along with the OpenAPI schema.
  - HSTS is sent only on production HTTPS.
  - `/api/auth` and `/api/sessions` responses are `no-store`.
- **Station search protection.** Per-client token bucket (burst 10, 30 per
  min), a 120-second cache of identical searches (`X-Cache` / `Age` headers),
  and at most 8 concurrent provider calls (503 `station_search_busy` +
  `Retry-After`). All of it is per process and in memory.
- **Email retries.** Resend sends get up to 3 attempts for timeouts, 429 and
  5xx, all with the same `Idempotency-Key`. 4xx errors are not retried, and
  nothing is ever logged.
- **Observability.**
  - Every response carries an `X-Request-ID`.
  - Unexpected errors return sanitized JSON with that ID; logs record only the
    exception type and path.
  - Uvicorn access logs drop query strings.
  - `GET /health` (liveness) and `GET /health/ready` (database check; answers
    only `ready` or `unavailable`).

Tests: `tests/test_security_hardening.py` (no database) and
`tests/test_security_postgres.py` (lockout mitigation, known devices,
distributed guessing, trusted-proxy keys, and the full production profile).

