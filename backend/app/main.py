from fastapi import FastAPI

from app.api.health import router as health_router
from app.api.stations import router as stations_router
from app.api.sessions import router as sessions_router

app = FastAPI(
    title="EV ChargeIQ API",
    version="0.1.0",
    description="Backend API for EV ChargeIQ.",
)

app.include_router(health_router)
app.include_router(stations_router)
app.include_router(sessions_router)
