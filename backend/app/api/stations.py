from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from app.core.config import ConfigurationError, get_settings
from app.schemas.station import StationSearchResponse
from app.services.open_charge_map import ProviderError, get_http_client, search_stations
from app.services.station_protection import PROVIDER_GATE, STATION_CACHE, STATION_LIMITER, cache_key

router = APIRouter(prefix="/api", tags=["Stations"])


@router.get(
    "/stations",
    response_model=StationSearchResponse,
    responses={
        429: {"description": "Too many searches from this client; see Retry-After"},
        502: {"description": "Provider authentication, HTTP, or response error"},
        503: {"description": "Station search unconfigured, provider unavailable, or busy"},
        504: {"description": "Provider request timed out"},
    },
)
async def stations(
    request: Request,
    response: Response,
    latitude: Annotated[float, Query(ge=-90, le=90, allow_inf_nan=False)],
    longitude: Annotated[float, Query(ge=-180, le=180, allow_inf_nan=False)],
    client: Annotated[httpx.AsyncClient, Depends(get_http_client)],
    radius_km: Annotated[float, Query(gt=0, le=100, allow_inf_nan=False)] = 10,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> StationSearchResponse:
    """Search around supplied coordinates; provider status is not live availability.

    Protected against abuse (app/services/station_protection.py): a per-client
    rate limit, a 120-second cache of identical searches (X-Cache, Age) and a
    cap on concurrent provider calls.
    """
    allowed, retry_after = STATION_LIMITER.allow(request.client.host if request.client else "unknown")
    if not allowed:
        raise HTTPException(429, detail={"code": "rate_limited", "message": "Too many station searches. Try again shortly."},
                            headers={"Retry-After": str(retry_after)})
    try:
        settings = get_settings()
    except ConfigurationError:
        raise HTTPException(
            503,
            detail={
                "code": "station_search_not_configured",
                "message": "Station search is not configured.",
            },
        ) from None

    key = cache_key(latitude, longitude, radius_km, limit)
    cached = STATION_CACHE.get(key)
    if cached is not None:
        result, age = cached
        response.headers["X-Cache"] = "HIT"
        response.headers["Age"] = str(age)
        return result
    if not PROVIDER_GATE.try_enter():
        raise HTTPException(503, detail={"code": "station_search_busy", "message": "Station search is busy. Try again in a few seconds."},
                            headers={"Retry-After": "2"})
    try:
        result = await search_stations(client, settings, latitude, longitude, radius_km, limit)
    except ProviderError as error:
        raise HTTPException(
            error.status_code,
            detail={"code": error.code, "message": error.message},
        ) from None
    finally:
        PROVIDER_GATE.exit()
    STATION_CACHE.set(key, result)  # only successful provider responses are cached
    response.headers["X-Cache"] = "MISS"
    return result
