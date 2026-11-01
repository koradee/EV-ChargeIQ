import os
from collections.abc import Iterator
from functools import lru_cache
from typing import Annotated

from fastapi import Depends, HTTPException
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine, URL, make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import ConfigurationError
from app.core.session_access import require_session_access


def get_database_url() -> URL:
    try:
        url = make_url(os.environ.get("DATABASE_URL", ""))
        if url.drivername not in {"postgresql", "postgresql+psycopg"} or not url.database:
            raise ValueError("PostgreSQL required")
        return url.set(drivername="postgresql+psycopg")
    except (ArgumentError, ValueError):
        raise ConfigurationError("Database is not configured.") from None


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    # Lazy: health/station endpoints and imports do not connect to PostgreSQL.
    return create_engine(
        get_database_url(), pool_pre_ping=True, hide_parameters=True,
        pool_size=5, max_overflow=5, connect_args={"connect_timeout": 5},
    )


def get_db(
    access: Annotated[None, Depends(require_session_access)],
) -> Iterator[Session]:
    try:
        with Session(get_engine(), expire_on_commit=False) as session:
            try:
                yield session
            except Exception:
                session.rollback()
                raise
    except (ConfigurationError, SQLAlchemyError):
        raise HTTPException(503, detail={
            "code": "session_storage_unavailable",
            "message": "Charging session storage is unavailable.",
        }) from None
