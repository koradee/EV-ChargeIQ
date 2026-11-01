from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_serializer, field_validator


class SessionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station_name: str = Field(min_length=1, max_length=200)
    external_station_id: int | None = Field(default=None, strict=True, gt=0, le=2147483647)
    charged_at: AwareDatetime
    energy_kwh: Decimal = Field(gt=0, max_digits=12, decimal_places=3, allow_inf_nan=False)
    duration_minutes: int = Field(strict=True, gt=0, le=2147483647)
    total_cost_inr: Decimal = Field(ge=0, max_digits=12, decimal_places=2, allow_inf_nan=False)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("energy_kwh", "total_cost_inr", mode="before")
    @classmethod
    def exact_decimal_input(cls, value: object) -> object:
        if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)):
            raise ValueError("Use a decimal string or integer, not a floating-point JSON number.")
        return value

    @field_validator("station_name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Station name must not be blank.")
        return value

    @field_validator("charged_at", mode="before")
    @classmethod
    def explicit_timestamp(cls, value: object) -> datetime:
        if isinstance(value, datetime):
            return value
        if isinstance(value, str):
            try:
                return datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError:
                pass
        raise ValueError("Provide an ISO 8601 date/time with an explicit timezone offset.")


class SessionRead(SessionCreate):
    model_config = ConfigDict(from_attributes=True, extra="forbid")
    id: UUID
    created_at: AwareDatetime
    updated_at: AwareDatetime

    @field_serializer("charged_at", "created_at", "updated_at")
    def utc_timestamp(self, value: datetime) -> str:
        return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


class SessionList(BaseModel):
    sessions: list[SessionRead]
    count: int
    limit: int
    offset: int
