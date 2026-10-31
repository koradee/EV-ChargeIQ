from typing import Literal

from pydantic import BaseModel, Field


class Connector(BaseModel):
    type: str | None = None
    power_kw: float | None = Field(default=None, ge=0, allow_inf_nan=False)


class Station(BaseModel):
    id: int
    name: str | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    address: str | None = None
    city: str | None = None
    country: str | None = None
    operator_name: str | None = None
    connectors: list[Connector] | None = None
    number_of_charging_points: int | None = Field(default=None, ge=0)
    provider_status: str | None = Field(
        default=None, description="Provider metadata, not verified live availability."
    )
    distance_km: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    data_source: Literal["Open Charge Map"] = "Open Charge Map"
    data_provider: str | None = None
    data_provider_license: str | None = None


class StationSearchResponse(BaseModel):
    stations: list[Station]
    count: int = Field(ge=0)
