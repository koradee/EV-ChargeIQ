"""Import every model so Base.metadata is complete for Alembic and tests."""
from app.models.auth import AuthEmailToken, AuthRateLimit, AuthSession, User
from app.models.charging_session import ChargingSession
from app.models.legacy_charging_session import LegacyChargingSession

__all__ = ["AuthEmailToken", "AuthRateLimit", "AuthSession", "ChargingSession", "LegacyChargingSession", "User"]
