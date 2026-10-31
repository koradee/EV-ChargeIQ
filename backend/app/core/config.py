import os

from pydantic import BaseModel, Field, SecretStr, ValidationError


class ConfigurationError(Exception):
    """Configuration is unavailable; never include environment values."""


class Settings(BaseModel):
    open_charge_map_api_key: SecretStr = Field(repr=False)
    open_charge_map_timeout_seconds: float = Field(
        default=10, gt=0, le=60, allow_inf_nan=False
    )


def get_settings() -> Settings:
    key = os.environ.get("OPEN_CHARGE_MAP_API_KEY", "").strip()
    if (
        not key
        or key == "replace-with-your-api-key"
        or not key.isascii()
        or not key.isprintable()
    ):
        raise ConfigurationError("Station search is not configured.")
    try:
        return Settings(
            open_charge_map_api_key=SecretStr(key),
            open_charge_map_timeout_seconds=os.environ.get(
                "OPEN_CHARGE_MAP_TIMEOUT_SECONDS", "10"
            ),
        )
    except ValidationError:
        raise ConfigurationError("Station search is not configured.") from None
