from collections.abc import AsyncIterator

import httpx
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from app.core.config import Settings
from app.schemas.station import Connector, Station, StationSearchResponse

POI_URL = "https://api.openchargemap.io/v3/poi/"


class ProviderError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class ProviderModel(BaseModel):
    model_config = ConfigDict(strict=True, extra="ignore")


class Reference(ProviderModel):
    title: str | None = Field(default=None, alias="Title")


class DataProvider(Reference):
    license: str | None = Field(default=None, alias="License")


class Address(ProviderModel):
    title: str | None = Field(default=None, alias="Title")
    latitude: float | None = Field(
        default=None, alias="Latitude", ge=-90, le=90, allow_inf_nan=False
    )
    longitude: float | None = Field(
        default=None, alias="Longitude", ge=-180, le=180, allow_inf_nan=False
    )
    line1: str | None = Field(default=None, alias="AddressLine1")
    line2: str | None = Field(default=None, alias="AddressLine2")
    town: str | None = Field(default=None, alias="Town")
    country: Reference | None = Field(default=None, alias="Country")
    distance: float | None = Field(
        default=None, alias="Distance", ge=0, allow_inf_nan=False
    )


class Connection(ProviderModel):
    type: Reference | None = Field(default=None, alias="ConnectionType")
    power: float | None = Field(
        default=None, alias="PowerKW", ge=0, allow_inf_nan=False
    )


class ProviderStation(ProviderModel):
    id: int = Field(alias="ID", gt=0)
    address: Address | None = Field(default=None, alias="AddressInfo")
    operator: Reference | None = Field(default=None, alias="OperatorInfo")
    connections: list[Connection] | None = Field(default=None, alias="Connections")
    points: int | None = Field(default=None, alias="NumberOfPoints", ge=0)
    status: Reference | None = Field(default=None, alias="StatusType")
    provider: DataProvider | None = Field(default=None, alias="DataProvider")


station_list = TypeAdapter(list[ProviderStation])


async def get_http_client() -> AsyncIterator[httpx.AsyncClient]:
    # Never follow redirects with the provider credential.
    async with httpx.AsyncClient(follow_redirects=False) as client:
        yield client


def normalize_station(item: ProviderStation) -> Station:
    address = item.address or Address()
    lines = [
        line.strip()
        for line in (address.line1, address.line2)
        if line and line.strip()
    ]
    return Station(
        id=item.id,
        name=address.title,
        latitude=address.latitude,
        longitude=address.longitude,
        address=", ".join(lines) or None,
        city=address.town,
        country=address.country.title if address.country else None,
        operator_name=item.operator.title if item.operator else None,
        connectors=(
            [
                Connector(
                    type=connection.type.title if connection.type else None,
                    power_kw=connection.power,
                )
                for connection in item.connections
            ]
            if item.connections is not None else None
        ),
        number_of_charging_points=item.points,
        provider_status=item.status.title if item.status else None,
        distance_km=address.distance,
        data_provider=item.provider.title if item.provider else None,
        data_provider_license=item.provider.license if item.provider else None,
    )


async def search_stations(
    client: httpx.AsyncClient,
    settings: Settings,
    latitude: float,
    longitude: float,
    radius_km: float,
    limit: int,
) -> StationSearchResponse:
    try:
        response = await client.get(
            POI_URL,
            params={
                "output": "json",
                "latitude": latitude,
                "longitude": longitude,
                "distance": radius_km,
                "distanceunit": "km",
                "maxresults": limit,
                "compact": "false",
                "verbose": "false",
            },
            headers={
                "X-API-Key": settings.open_charge_map_api_key.get_secret_value(),
                "User-Agent": "EV-ChargeIQ/0.1",
                "Accept": "application/json",
            },
            timeout=settings.open_charge_map_timeout_seconds,
        )
        response.raise_for_status()
    except httpx.TimeoutException:
        raise ProviderError(
            504, "provider_timeout", "Station provider timed out."
        ) from None
    except httpx.HTTPStatusError as error:
        status = error.response.status_code
        if status in (401, 403):
            raise ProviderError(
                502, "provider_authentication_failed",
                "Station provider authentication failed.",
            ) from None
        if status == 429 or status >= 500:
            raise ProviderError(
                503, "provider_unavailable",
                "Station provider is temporarily unavailable.",
            ) from None
        raise ProviderError(
            502, "provider_http_error", "Station provider request failed."
        ) from None
    except httpx.RequestError:
        raise ProviderError(
            503, "provider_unavailable",
            "Station provider is temporarily unavailable.",
        ) from None

    try:
        payload = response.json()
        if not isinstance(payload, list):
            raise ValueError("Expected station collection")
        # Enforce our bound even if the provider ignores maxresults.
        stations = [
            normalize_station(item)
            for item in station_list.validate_python(payload[:limit])
        ]
    except ValueError:
        raise ProviderError(
            502, "malformed_provider_response",
            "Station provider returned an invalid response.",
        ) from None
    return StationSearchResponse(stations=stations, count=len(stations))
