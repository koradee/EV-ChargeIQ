# EV ChargeIQ architecture

This is a map of the codebase: what the parts are, how they talk to each other,
and where new code belongs. Setup steps and the full API contract are in
[backend/README.md](backend/README.md) and [frontend/README.md](frontend/README.md).

## The system at a glance

```
                        ┌────────────────────────────────────┐
                        │  Browser: React single-page app     │
                        │  (frontend/)                        │
                        └──────┬──────────────────────┬───────┘
              same-origin /api/*                      │ direct HTTPS, public key
                               │                      │ (map tiles + place search)
              ┌────────────────▼─────────┐     ┌──────▼──────────┐
              │ Vite dev proxy (dev)     │     │ MapTiler        │
              │ nginx (production)       │     └─────────────────┘
              └────────────────┬─────────┘
                               │
              ┌────────────────▼─────────┐  HTTPS, server-only key  ┌──────────────────┐
              │ FastAPI (backend/)       ├─────────────────────────►│ Open Charge Map  │
              │                          │                          └──────────────────┘
              │                          │  SQL (development only)  ┌──────────────────┐
              │                          ├─────────────────────────►│ PostgreSQL       │
              └──────────────────────────┘                          └──────────────────┘
```

- The browser never sees the Open Charge Map key. Station searches go through
  the backend, which adds the key and normalises the response.
- MapTiler is called straight from the browser with a **public**,
  origin-restricted key, for basemap tiles and place-name search.
- PostgreSQL stores charging sessions. The session API stays switched off
  unless `APP_ENV=development`, `ENABLE_DEV_SESSION_API=true`, and the request
  comes from the local machine. Since Phase 9C every record also belongs to a
  signed-in, verified user, and all queries are filtered by that owner.
- Accounts use server-side sessions in HttpOnly cookies, email verification,
  CSRF checks and rate limits (backend: Phase 9B). The React app integrates
  them (Phase 9D): sign-in, registration, verification, and a private journal
  per account. All of this is **local-development only**; public authentication
  is not available. See
  [backend/README.md](backend/README.md#authentication-foundation-phase-9b-backend-only)
  and [frontend/README.md](frontend/README.md#accounts-and-private-journal-phase-9d).

## Repository layout

```
EV-ChargeIQ/
├── ARCHITECTURE.md        ← this file
├── README.md              project overview and status
├── .github/workflows/     GitHub Actions CI (ci.yml): tests, lint, build, migrations
├── backend/               Python / FastAPI API
│   ├── app/               application code (layered, see below)
│   ├── migrations/        Alembic database migrations
│   ├── tests/             pytest suite (unit + optional PostgreSQL integration)
│   ├── alembic.ini, pytest.ini, requirements.txt, .env.example
│   └── README.md          setup, API contract, test commands
└── frontend/              React / TypeScript / Vite SPA
    ├── src/               application code (by feature, see below)
    ├── public/            static files served as-is (favicon)
    ├── deploy/            nginx config template for production
    ├── components.json    shadcn/ui generator config
    ├── vite.config.ts     build, dev proxy, and test config
    └── README.md          setup, provider configuration, test commands
```

The Python virtual environment lives at the repository root in `.venv/`
(git-ignored). Backend commands in the READMEs refer to it.

## Frontend: organised by feature

```
frontend/src/
├── main.tsx                 entry point: mounts <App />
├── index.css                Tailwind and theme tokens
├── app/                     application shell: wires features together
│   ├── App.tsx              routes (/, /stations, /planner, /login, /register,
│   │                        /verify-email, /forgot-password, /reset-password,
│   │                        protected /sessions and /account) inside <AuthProvider>
│   ├── layout/              AppLayout (page frame), AppHeader (navigation + account area)
│   ├── StationSessionJourney.test.tsx   station → journal journey test
│   └── AuthJourney.test.tsx             sign-in, expiry, sign-out and handoff journeys
├── features/                one folder per product area
│   ├── home/                landing page
│   ├── stations/            station search, place search, map, station cards,
│                            client-side filters and sorting (lib/stationFilters, lib/stationSorting)
│   ├── planner/             charging cost and time estimator (runs in the browser)
│   ├── sessions/            private charging journal (local development only)
│   └── auth/                AuthProvider/useAuth, RequireAuth, account menu, login,
│                            register, verify, forgot/reset password and account
│                            settings pages, return-path allowlist
├── components/ui/           shared UI primitives (shadcn/ui: Button)
├── lib/                     shared helpers: utils.ts (cn), http.ts (same-origin API
│                            requests with CSRF header), localDevelopment.ts
└── test/                    test setup, fixtures, and the MapLibre mock
```

### Inside a feature

Every feature uses the same shape, and only includes the folders it needs:

| Path | What goes there | Example |
|---|---|---|
| `XPage.tsx` | The routed page that assembles the feature | `stations/StationsPage.tsx` |
| `api/` | HTTP calls and response validation | `stations/api/stations.ts` |
| `hooks/` | React state for async work (loading, cancel, errors) | `stations/hooks/useStationSearch.ts` |
| `components/` | UI pieces used only by this feature | `stations/components/StationMap.tsx` |
| `lib/` | Pure logic, with no React or network code | `planner/lib/chargingCalculations.ts` |
| `types.ts` | The feature's data types | `sessions/types.ts` |

Tests sit next to the file they test (`stations.ts` → `stations.test.ts`).

### Dependency rules

```
app/  ──►  features/*  ──►  components/ui, lib/
```

1. `app/` may import from any feature. Features never import from `app/`.
2. Shared code (`components/ui/`, `lib/`) never imports from a feature.
3. Features don't import from each other, with **one deliberate exception**:
   `stations/components/StationCard.tsx` uses
   `sessions/lib/sessionStation.ts` for the "Record a charge here" link. That
   module is the handoff contract: StationCard puts the station's name and ID
   in router state, and the sessions page reads and re-validates it.
4. If a second feature needs something, move it into shared code instead of
   adding another cross-feature import.

## Backend: organised by layer

```
backend/app/
├── main.py           creates the FastAPI app and mounts the routers
├── api/              HTTP layer: routes, query validation, status codes
│   ├── health.py     GET /health
│   ├── stations.py   GET /api/stations
│   ├── sessions.py   POST/GET /api/sessions, GET/DELETE /api/sessions/{id}
│   └── auth.py       /api/auth/* (register, verify, login, logout, me), development only
├── services/         business logic and outside calls
│   ├── open_charge_map.py     calls the provider and normalises stations
│   ├── charging_sessions.py   owner-scoped create, list, get, delete
│   ├── legacy_sessions.py     move archived records to a verified user (CLI only)
│   └── auth/         passwords, tokens, users, verification, sessions,
│                     rate limits, email adapters, cleanup
├── schemas/          Pydantic request/response contracts (the public API shape)
├── models/           SQLAlchemy tables (charging_sessions, legacy_charging_sessions,
│                     users and auth_* tables)
├── cli/              local operator tools (claim_legacy_sessions), no HTTP
├── db/               engine and per-request database session
└── core/             configuration, development-only access gates, auth
                      settings and CSRF checks
```

A request flows **route → service → provider or database → schema**:

- Routes deal only with HTTP: parsing input, turning errors into status codes.
- Services hold the logic and know nothing about HTTP.
- Schemas define what goes over the wire. Models define what goes in the
  database. Database check constraints repeat the schema's validation rules as
  a second line of defence.
- Every change to the database schema needs an Alembic migration in
  `backend/migrations/versions/`.

## Key flows

**Station search.** You choose a place (`LocationSearch` → MapTiler geocoding)
or enter coordinates under Advanced Search. `useStationSearch` calls
`GET /api/stations`. The backend queries Open Charge Map, normalises the
response into a `Station` list, and the frontend validates it again before
showing cards and map markers. The map code (MapLibre) loads only when needed.

**Filtering and sorting stations (Phase 10A).** Filters and sorting run in the
browser on the stations the search already returned:

- The filter and sort logic is pure functions:
  `stations/lib/stationFilters.ts` and `stations/lib/stationSorting.ts`.
- `StationsPage` keeps only the filter and sort choices in state. The visible
  list is derived from the last response with `useMemo`, so changing a filter
  never sends another request.
- The list and the map receive the same filtered, sorted array, so marker
  numbers match the cards.
- A selected station that a filter hides is deselected, and its popup closes.

**Charging estimate.** Everything happens in the browser
(`planner/lib/chargingCalculations.ts`). There are no network calls.

**Recording a session.** "Record a charge here" on a station card opens
`/sessions` with the station's name and ID pre-filled. You enter the measured
values, and `POST /api/sessions` validates them and stores them in PostgreSQL.
In production builds the journal shows an information page only.

**Journal ownership (Phase 9C, backend).** Each `/api/sessions` request passes
these checks in order: the journal gate, the auth gate, an owner-override check,
CSRF (`POST`/`DELETE`), then the session cookie. After that, the service runs a
query filtered by both record ID and owner. Another user's record returns the
same 404 as a missing one. Records that existed before Phase 9C sit in
`legacy_charging_sessions`, which has no HTTP route. The
`app.cli.claim_legacy_sessions` tool moves chosen records to a verified user.

**Signing in (Phase 9D, frontend).** `AuthProvider` calls `GET /api/auth/me`
once at startup and holds the user in memory only. The session itself is an
HttpOnly cookie that JavaScript never reads.

- `/sessions` is wrapped in `RequireAuth` in `app/App.tsx`. It passes the user
  to `SessionsPage` as props, so the sessions feature does not import the auth
  feature.
- Anonymous visitors go to `/login` with an allowlisted return path.
- When a journal request returns 401, the session is expired and the user is
  sent back to sign in.
- **Record a charge here** carries the station in router state. It also keeps a
  30-minute pending copy (public name and ID only) in `localStorage`, so the
  station survives registration and a verification link opened in a new tab.
  The journal uses and clears that copy, and sign-out clears it too.

**Account lifecycle (Phase 9E).** Password reset goes `/forgot-password` →
emailed link `/reset-password#token=…` → new password, after which every
session is revoked and you sign in again.

- **Change password and deletion** live on `/account`. In the backend, every
  credential change locks the user row first and compares the password hash
  before writing (`services/auth/account.py`).
- **Login** creates a session only while the hash it verified is still current.
- **Deletion** removes the user's journal, sessions, tokens and account in one
  transaction.
- **Email** goes through an adapter: `memory` (tests), `dev_outbox` (local
  files) or `resend` (HTTPS, not yet used live).

**Request hardening (Phase 9F).** Every request passes, in order:
1. request ID;
2. trusted-proxy resolution (`TRUSTED_PROXIES`);
3. security headers;
4. a 16 KiB body limit on `/api`;
5. `no-store` for private paths;
6. the router.

All of these are pure ASGI middlewares in `backend/app/core/`. The auth and
journal gates have two modes: loopback-only development (unchanged) and an
explicit production mode (`AUTH_PRODUCTION_ENABLED`, HTTPS public Host, fully
validated configuration), which is off by default. The public station search
is protected in memory (rate limit, cache, upstream concurrency cap). See
[PRODUCTION_READINESS.md](PRODUCTION_READINESS.md).

## Contracts kept in sync by hand

The frontend types mirror the backend schemas. Change both together:

| Frontend | Backend |
|---|---|
| `frontend/src/features/stations/types.ts` | `backend/app/schemas/station.py` |
| `frontend/src/features/sessions/types.ts` | `backend/app/schemas/charging_session.py` |

## Configuration

| Variable | Read by | Visible in browser? | Purpose |
|---|---|---|---|
| `OPEN_CHARGE_MAP_API_KEY` | backend | No | Station data provider key |
| `OPEN_CHARGE_MAP_TIMEOUT_SECONDS` | backend | No | Provider timeout |
| `DATABASE_URL` | backend, Alembic | No | PostgreSQL connection |
| `APP_ENV`, `ENABLE_DEV_SESSION_API` | backend | No | Both must be set to enable the session API |
| `ENABLE_DEV_AUTH_API` | backend | No | With `APP_ENV=development`, enables `/api/auth/*` locally |
| `AUTH_APP_ORIGIN` | backend | No | Exact trusted frontend origin (CSRF, verification links, cookie profile) |
| `AUTH_SESSION_IDLE_DAYS`, `AUTH_SESSION_ABSOLUTE_DAYS` | backend | No | Optional; at most 7 and 30 days |
| `AUTH_RATE_LIMIT_SECRET` | backend | No | Secret key for rate-limit identifier hashes |
| `AUTH_EMAIL_ADAPTER` | backend | No | `dev_outbox` (local files) or `memory` (tests), development only; or `resend` |
| `AUTH_EMAIL_FROM`, `RESEND_API_KEY` | backend | No | Sender and secret key for the `resend` adapter only |
| `API_PROXY_TARGET` | Vite dev server | No | Where `/api` goes during development |
| `VITE_MAP_STYLE_URL` | frontend | **Yes** | Basemap style URL |
| `VITE_MAPTILER_API_KEY` | frontend | **Yes** | Place search; use a public, origin-restricted key |

Anything starting with `VITE_` is compiled into the JavaScript bundle and is
public. Never put a secret in it.

## Where does new code go?

| You're adding… | Put it in |
|---|---|
| A new page or product area | `frontend/src/features/<name>/`, plus a route in `app/App.tsx` and a link in `app/layout/AppHeader.tsx` |
| A UI primitive used by several features | `frontend/src/components/ui/` (`npx shadcn add …` puts it there) |
| A helper used by several features | `frontend/src/lib/` |
| A new API endpoint | `backend/app/api/` (route) + `services/` (logic) + `schemas/` (contract), registered in `main.py` |
| A new database table or column | `backend/app/models/` + a new Alembic migration |
| A page that needs a signed-in user | Wrap its route in `RequireAuth` in `app/App.tsx` and pass the user down as props |
| A new API call from the browser | Use `apiRequest` from `frontend/src/lib/http.ts` (cookie, CSRF header, sanitized errors) |
| A new outside service | `backend/app/services/`, with its key in `core/config.py` |
