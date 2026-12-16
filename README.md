# EV ChargeIQ

[![CI](https://github.com/koradee/EV-ChargeIQ/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/koradee/EV-ChargeIQ/actions/workflows/ci.yml)

A full-stack companion app for electric-vehicle drivers. Find charging stations
near any place, estimate how long a charge will take and what it will cost, and
keep a journal of completed charging sessions.

Built with React, TypeScript, FastAPI and PostgreSQL.

## Features

### Station finder
- Search by city or place name, or enter coordinates directly under **Advanced Search**.
- See up to 20 stations within a radius of up to 100 km, as a list and on an
  interactive map. **Show on map** on a card highlights its marker, and selecting
  a marker highlights its card.
- Each station shows its address, operator, connector types and power, the
  highest reported power, number of charging points, distance, and the
  provider's reported status ("Reported operational", "Status unknown" or
  "Reported non-operational"; never live availability).
- Filter the returned stations by connector type (CCS2, Type 2, CHAdeMO and
  whatever else the results contain), reported charging power and reported
  status. Sort them nearest first, by highest reported power, or by name.
  Filters and sorting work on the results you already have, so they send no
  extra requests, and the map always shows the same stations as the list.
- On mobile, switch between List and Map views; filters fold into a "Filters"
  button that shows how many are active.

### Charging planner
- Enter battery size, current and target charge, charger power, electricity
  tariff and charging efficiency.
- Get the energy needed, an estimated charging time, and the cost in Indian
  rupees (₹).
- Everything runs in the browser. No vehicle or charger data is accessed.

### Accounts and private charging journal (local development only)
- Create an account, verify your email address, and sign in. The session lives
  in a secure HttpOnly cookie; the app never stores passwords or tokens.
- Your journal is private to your account.
- Reset a forgotten password from an emailed link, change your password, sign
  out of every device, or delete your account and its journal from **Account
  settings**.
- Record a completed charge: energy delivered, duration, amount paid and notes.
- Start a record from any station card with **Record a charge here**. The
  station's name and ID are filled in for you, even if you sign in or create
  an account on the way.
- Browse records page by page, newest first, and delete entries.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, shadcn/ui |
| Maps | MapLibre GL, with MapTiler for map tiles and place search |
| Backend | Python 3.12, FastAPI, Pydantic, HTTPX |
| Database | PostgreSQL, SQLAlchemy 2, Alembic migrations |
| Station data | [Open Charge Map](https://openchargemap.org) API |
| Testing | Vitest and React Testing Library; pytest |

## Getting started

### Prerequisites
- **Python 3.12**
- **Node.js 22.22 or newer**
- An **Open Charge Map API key** (free): sign in at openchargemap.org, then go to
  **My Profile → My Apps → Register An Application**.
- *Optional:* a **MapTiler** account for map tiles and place-name search.
  Without it, the station list and coordinate search still work.
- *Optional:* **PostgreSQL**, needed only for the charging journal.

The commands below are for PowerShell and start from the repository root.

### 1. Start the backend

```powershell
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
Copy-Item backend/.env.example backend/.env
```

Open `backend/.env` and set `OPEN_CHARGE_MAP_API_KEY` to your key, then start
the API:

```powershell
.venv/Scripts/python.exe -m uvicorn app.main:app --app-dir backend --env-file backend/.env --reload
```

The API runs at http://127.0.0.1:8000, with interactive docs at
http://127.0.0.1:8000/docs.

### 2. Start the frontend

In a second terminal:

```powershell
Set-Location frontend
npm ci
Copy-Item .env.example .env.local
npm run dev
```

To enable the map and place search, set `VITE_MAP_STYLE_URL` and
`VITE_MAPTILER_API_KEY` in `frontend/.env.local`. Use a **public**
MapTiler key that is restricted to your site's address. Then open the local URL
that Vite prints. During development, Vite forwards `/api` requests to the
backend.

### 3. Optional: enable the charging journal

1. Create a PostgreSQL database and login for the app. Step-by-step Windows
   instructions are in [backend/README.md](backend/README.md#windows-postgresql-setup-no-docker).
2. Add these settings to `backend/.env`:
   ```dotenv
   DATABASE_URL=postgresql+psycopg://ev_chargeiq:YOUR_PASSWORD@127.0.0.1:5432/ev_chargeiq
   APP_ENV=development
   ENABLE_DEV_SESSION_API=true
   ```
3. Create the table, then restart the backend:
   ```powershell
   Set-Location backend
   ../.venv/Scripts/python.exe -m alembic upgrade head
   ```

The journal works only when the app is opened from `localhost` with the Vite
development server. Production builds show an information page instead.

> **Accounts (Phases 9B–9D, local development only):** the journal is private
> to each signed-in, verified account. Use **Create account**, open the
> verification link that the backend saves in `backend/.dev-outbox/`, then sign
> in. Open the app at `http://localhost:5173`, and also enable
> `ENABLE_DEV_AUTH_API` and the other auth settings.
>
> Migration `0003` archives (not deletes) records created before accounts
> existed. **Back up before migrating.** See
> [backend/README.md](backend/README.md#charging-session-ownership-phase-9c) for
> the backup, migration and claim-tool steps, and
> [frontend/README.md](frontend/README.md#accounts-and-private-journal-phase-9d)
> for the sign-in experience.

## Running the tests

```powershell
# Frontend: type-check, lint, tests and production build
Set-Location frontend
npx tsc -b
npm run lint
npm test
npm run build

# Backend
Set-Location ../backend
../.venv/Scripts/python.exe -m pytest -q
```

All outside services are mocked, so the tests need no API keys.

**PostgreSQL integration tests** run only when `TEST_DATABASE_URL` points to a
separate, disposable database whose name ends in `_test`. Without it they are
skipped. Each test creates and then drops its own temporary schema, so your
application database is never touched:

```powershell
# In the backend/ folder; use your own test login and password
$env:TEST_DATABASE_URL = "postgresql+psycopg://ev_chargeiq:YOUR_PASSWORD@127.0.0.1:5432/ev_chargeiq_test"
../.venv/Scripts/python.exe -m pytest -q -rs
```

More detail is in [backend/README.md](backend/README.md#session-tests-and-verification-status).

### Continuous integration

[GitHub Actions](.github/workflows/ci.yml) runs on every push to `main` and on
every pull request:

- **Frontend:** clean install, production-dependency audit, type-check, lint,
  tests and production build.
- **Backend:** install, compile and import check, unit tests, the PostgreSQL
  integration tests against a throwaway PostgreSQL 18 container (the job fails
  if they are skipped), and an Alembic migration roundtrip with a drift check.

CI uses no real API keys or databases, and it does not deploy anything.

### Dependency security checks

```powershell
# Frontend (from frontend/): all dependencies, then production only
npm audit
npm audit --omit=dev

# Backend (from the repository root): pip-audit in a throwaway environment outside the project
python -m venv $env:TEMP\pip-audit-venv
& $env:TEMP\pip-audit-venv\Scripts\python.exe -m pip install pip-audit
& $env:TEMP\pip-audit-venv\Scripts\python.exe -m pip_audit -r backend/requirements.txt
```

### Supported versions

| Tool | Supported | Used in CI |
|---|---|---|
| Node.js | 22.22 or newer | 24 |
| Python | 3.12 | 3.12 |
| PostgreSQL | Tested on 18 | 18 |

## API overview

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Health check |
| `GET` | `/api/stations` | Stations around a point (`latitude`, `longitude`, `radius_km`, `limit`) |
| `POST` | `/api/sessions` | Record a charging session (signed-in owner, development only) |
| `GET` | `/api/sessions` | List your sessions, newest first (signed-in, development only) |
| `GET` | `/api/sessions/{id}` | Get one of your sessions (signed-in, development only) |
| `DELETE` | `/api/sessions/{id}` | Delete one of your sessions (signed-in, development only) |
| `POST` | `/api/auth/register`, `/verify-email`, `/resend-verification`, `/login`, `/logout`, `/logout-all` | Authentication foundation (local development only, backend only) |
| `GET` | `/api/auth/me` | Current user (local development only) |

Parameters, limits and error codes are documented in [backend/README.md](backend/README.md).

## Project structure

```
EV-ChargeIQ/
├── backend/      FastAPI app: api/ → services/ → schemas/, models/, migrations, tests
├── frontend/     React app organised by feature: stations, planner, sessions
└── ARCHITECTURE.md
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the pieces connect, what
each folder is for, and where new code belongs.

## Known limitations

- **Accounts are local-development only.** Sign-in, registration, email
  verification and a private journal per account work only in the Vite
  development build against a backend with its development-only APIs enabled.
  Emails go to a local outbox folder, not a real inbox. Password reset,
  password change and account deletion exist (Phase 9E). A Resend email
  adapter is built but has not been used with a live account. Production
  hardening is implemented and tested (Phase 9F), but nothing is deployed and
  public authentication stays off by default; see
  [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) for what still blocks a
  launch. Production builds show an information page and make no account
  requests unless built with `VITE_ACCOUNTS_ENABLED=true`.
- **Station status is not live availability.** It is what the data provider
  reports and may be incomplete or out of date.
- **Planner estimates are idealised.** They assume constant charging power. Real
  chargers slow down near a full battery, so estimates above about 80% will be
  too short.
- **Costs are in Indian rupees only.**
- **Not yet deployed.** The station search now has rate limiting and a short
  cache, and the nginx template in [frontend/deploy/](frontend/deploy/nginx.conf.template)
  sets a CSP and security headers. Hosting, HTTPS, email and a live
  verification pass are still required; see [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md).

## Privacy

The app does not use your device's location or track you. Searches start only
when you submit them, and search history is not stored.

## Data sources

- Station data comes from [Open Charge Map](https://openchargemap.org). Each
  station shows its original data provider and licence.
- Map tiles and place search are provided by [MapTiler](https://www.maptiler.com),
  using OpenStreetMap data. Attribution is shown on the map.

## More documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): system design and code layout
- [backend/README.md](backend/README.md): backend setup, API contract, database and tests
- [frontend/README.md](frontend/README.md): frontend setup, map and place-search configuration, production routing
