# EV ChargeIQ

A full-stack EV charging management and analytics platform.

## Planned Features
- Charging station discovery
- Smart charging planner
- Charging session management
- Operator analytics
- AI demand forecasting

## Technology Stack
- Frontend: React, TypeScript, Tailwind CSS
- Backend: Python, FastAPI
- Database: PostgreSQL
- Machine Learning: Scikit-learn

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
informational page only. Live frontend-to-PostgreSQL verification remains pending.
Station cards now link to a reviewable session form with the listing's name and
ID prefilled in local development. Completed-charge measurements and payment
remain manual, and saving requires explicit submission. The homepage explains
discovery, optional estimation, and recording after charging outside the app.
See [backend setup, API contract, and tests](backend/README.md) and
[frontend setup, tests, and production API routing](frontend/README.md).
