from datetime import datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, Numeric, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ChargingSession(Base):
    __tablename__ = "charging_sessions"
    __table_args__ = (
        CheckConstraint("station_name ~ '[^[:space:]]'", name="ck_sessions_station_name"),
        CheckConstraint("external_station_id > 0", name="ck_sessions_external_id"),
        CheckConstraint("energy_kwh > 0 AND energy_kwh < 'Infinity'::numeric", name="ck_sessions_energy"),
        CheckConstraint("duration_minutes > 0", name="ck_sessions_duration"),
        CheckConstraint("total_cost_inr >= 0 AND total_cost_inr < 'Infinity'::numeric", name="ck_sessions_cost"),
        CheckConstraint("isfinite(charged_at)", name="ck_sessions_charged_at"),
        CheckConstraint("isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at", name="ck_sessions_timestamps"),
        # Owner-scoped newest-first listing (replaces ix_sessions_newest, migration 0003).
        Index("ix_sessions_owner_newest", "user_id", "charged_at", "created_at", "id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    # Set only from the authenticated identity, never from client input.
    # RESTRICT: deleting a user with journal records must be handled
    # explicitly by the future account-deletion flow.
    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="RESTRICT", name="fk_sessions_user_id"), nullable=False,
    )
    station_name: Mapped[str] = mapped_column(String(200), nullable=False)
    external_station_id: Mapped[int | None] = mapped_column(Integer)
    charged_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    energy_kwh: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    total_cost_inr: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(2000))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)
