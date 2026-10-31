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
The station explorer supports coordinate searches, station cards, and request
states. The charging planner remains a placeholder.
See [backend setup, API contract, and tests](backend/README.md) and
[frontend setup, tests, and production API routing](frontend/README.md).
