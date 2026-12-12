# EV ChargeIQ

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
- Each station shows its address, operator, connector types and power, number of
  charging points, distance, and the provider's reported status.
- On mobile, switch between List and Map views.

### Charging planner
- Enter battery size, current and target charge, charger power, electricity
  tariff and charging efficiency.
- Get the energy needed, an estimated charging time, and the cost in Indian
  rupees (₹).
- Everything runs in the browser. No vehicle or charger data is accessed.

### Charging journal (local development only)
- Record a completed charge: energy delivered, duration, amount paid and notes.
- Start a record from any station card with **Record a charge here**. The
  station's name and ID are filled in for you.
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

## Running the tests

```powershell
# Frontend: tests, lint and production build
Set-Location frontend
npm test
npm run lint
npm run build

# Backend
Set-Location ../backend
../.venv/Scripts/python.exe -m pytest -q
```

All outside services are mocked, so the tests need no API keys. The backend's
PostgreSQL integration tests are skipped unless `TEST_DATABASE_URL` points to a
separate, disposable database whose name ends in `_test`. See
[backend/README.md](backend/README.md#session-tests-and-verification-status).

## API overview

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Health check |
| `GET` | `/api/stations` | Stations around a point (`latitude`, `longitude`, `radius_km`, `limit`) |
| `POST` | `/api/sessions` | Record a charging session (development only) |
| `GET` | `/api/sessions` | List sessions, newest first (development only) |
| `GET` | `/api/sessions/{id}` | Get one session (development only) |
| `DELETE` | `/api/sessions/{id}` | Delete a session (development only) |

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

- **No user accounts.** Journal records are shared, unauthenticated development
  data, so the journal is turned off outside local development.
- **Station status is not live availability.** It is what the data provider
  reports and may be incomplete or out of date.
- **Planner estimates are idealised.** They assume constant charging power. Real
  chargers slow down near a full battery, so estimates above about 80% will be
  too short.
- **Costs are in Indian rupees only.**
- **Not yet ready for public deployment.** There is no rate limiting, caching or
  continuous integration yet. A production nginx template is in
  [frontend/deploy/](frontend/deploy/nginx.conf.template).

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
