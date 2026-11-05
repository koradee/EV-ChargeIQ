# EV ChargeIQ

A full-stack EV charging companion: find stations, estimate a charge, and keep
manually recorded completed-session details in local development.

## Implemented capabilities
- Charging station discovery
- Smart charging planner
- Manual charging session records (enabled local development only)

## Technology Stack
- Frontend: React, TypeScript, Tailwind CSS
- Backend: Python, FastAPI
- Database: PostgreSQL
- Maps: MapLibre with a configured MapTiler style
- Station listings: Open Charge Map

## Project Status
Responsive frontend navigation and shared application layout are implemented.
The backend supports Open Charge Map station discovery at `GET /api/stations`.
The station explorer supports coordinate searches, station cards, synchronized
MapLibre markers/popups, and mobile List / Map views. A configured basemap style
is required to display map tiles. The charging planner calculates client-side
energy, idealized duration, and electricity cost estimates from user inputs.
The backend also includes PostgreSQL charging-session storage with Alembic
migrations. Session endpoints are disabled by default and restricted to explicitly
enabled local development; these are not private per-user records.
The `/sessions` frontend provides a responsive manual-entry form, paginated
records, and confirmed deletion in local development. Production builds show an
informational page only. The Phase 7 audit verified the live local
frontend-to-PostgreSQL flow with a disposable record that was then deleted.
Station cards now link to a reviewable session form with the listing's name and
ID prefilled in local development. Completed-charge measurements and payment
remain manual, and saving requires explicit submission. The homepage explains
discovery, optional estimation, and recording after charging outside the app.
Phase 7 validation passed 179 frontend tests and 138 backend tests, including all
nine PostgreSQL integration tests against the dedicated test database. Live
browser checks covered all pages at 320, 375, 768, 1024, and 1440 px.
The application is suitable for local demonstrations and portfolio presentation.
Public session access is intentionally unavailable: authentication, authorization,
and deployment security have not been implemented or verified for public use.
See [backend setup, API contract, and tests](backend/README.md) and
[frontend setup, tests, and production API routing](frontend/README.md).
