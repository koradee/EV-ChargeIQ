from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query

from app.core.config import ConfigurationError, get_settings
from app.schemas.station import StationSearchResponse
from app.services.open_charge_map import ProviderError, get_http_client, search_stations

router = APIRouter(prefix="/api", tags=["Stations"])


@router.get(
    "/stations",
    response_model=StationSearchResponse,
    responses={
        502: {"description": "Provider authentication, HTTP, or response error"},
        503: {"description": "Station search unconfigured or provider unavailable"},
        504: {"description": "Provider request timed out"},
    },
)
async def stations(
    latitude: Annotated[float, Query(ge=-90, le=90, allow_inf_nan=False)],
    longitude: Annotated[float, Query(ge=-180, le=180, allow_inf_nan=False)],
    client: Annotated[httpx.AsyncClient, Depends(get_http_client)],
    radius_km: Annotated[float, Query(gt=0, le=100, allow_inf_nan=False)] = 10,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> StationSearchResponse:
    """Search around supplied coordinates; provider status is not live availability."""
    try:
        settings = get_settings()
        return await search_stations(
            client, settings, latitude, longitude, radius_km, limit
        )
    except ConfigurationError:
        raise HTTPException(
            503,
            detail={
                "code": "station_search_not_configured",
                "message": "Station search is not configured.",
            },
        ) from None
    except ProviderError as error:
        raise HTTPException(
            error.status_code,
            detail={"code": error.code, "message": error.message},
        ) from None
