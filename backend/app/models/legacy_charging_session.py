from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, Integer, Numeric, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class LegacyChargingSession(Base):
    """Unowned charging records archived by migration 0003.

    Never exposed through HTTP. Records leave this table only through the
    local claim tool (app/cli/claim_legacy_sessions.py), which moves them into
    charging_sessions under an explicitly chosen verified user.
    """

    __tablename__ = "legacy_charging_sessions"
    __table_args__ = (
        CheckConstraint("station_name ~ '[^[:space:]]'", name="ck_legacy_sessions_station_name"),
        CheckConstraint("external_station_id > 0", name="ck_legacy_sessions_external_id"),
        CheckConstraint("energy_kwh > 0 AND energy_kwh < 'Infinity'::numeric", name="ck_legacy_sessions_energy"),
        CheckConstraint("duration_minutes > 0", name="ck_legacy_sessions_duration"),
        CheckConstraint("total_cost_inr >= 0 AND total_cost_inr < 'Infinity'::numeric", name="ck_legacy_sessions_cost"),
        CheckConstraint("isfinite(charged_at)", name="ck_legacy_sessions_charged_at"),
        CheckConstraint("isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at", name="ck_legacy_sessions_timestamps"),
        CheckConstraint("isfinite(archived_at)", name="ck_legacy_sessions_archived_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    station_name: Mapped[str] = mapped_column(String(200), nullable=False)
    external_station_id: Mapped[int | None] = mapped_column(Integer)
    charged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    energy_kwh: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    total_cost_inr: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(2000))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    archived_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
