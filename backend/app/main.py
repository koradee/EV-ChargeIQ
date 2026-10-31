from fastapi import FastAPI

from app.api.health import router as health_router

app = FastAPI(
    title="EV ChargeIQ API",
    version="0.1.0",
    description="Backend API for EV ChargeIQ.",
)

app.include_router(health_router)
