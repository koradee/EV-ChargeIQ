"""Delete expired authentication rows so tables cannot grow without bound.

Rate-limit counters are also cleaned opportunistically during requests.
Run the full cleanup manually (or later from a scheduler):

    ../.venv/Scripts/python.exe -m app.services.auth.maintenance
"""
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import delete, or_
from sqlalchemy.orm import Session

from app.core.clock import utcnow
from app.models.auth import AuthEmailToken, AuthSession
from app.services.auth.rate_limit import cleanup_expired_windows

CONSUMED_TOKEN_RETENTION = timedelta(days=1)


@dataclass(frozen=True)
class CleanupResult:
    sessions: int
    email_tokens: int
    rate_limits: int


def cleanup(db: Session, now: datetime, idle_timeout: timedelta) -> CleanupResult:
    sessions = db.execute(delete(AuthSession).where(or_(
        AuthSession.expires_at <= now, AuthSession.last_seen_at <= now - idle_timeout,
    ))).rowcount or 0
    tokens = db.execute(delete(AuthEmailToken).where(or_(
        AuthEmailToken.expires_at <= now,
        AuthEmailToken.consumed_at <= now - CONSUMED_TOKEN_RETENTION,
    ))).rowcount or 0
    db.commit()
    limits = 0
    while (deleted := cleanup_expired_windows(db, now)) > 0:
        limits += deleted
    return CleanupResult(sessions=sessions, email_tokens=tokens, rate_limits=limits)


def main() -> None:
    from dotenv import load_dotenv

    from app.core.auth_config import MAX_IDLE_DAYS
    from app.db.session import get_engine

    load_dotenv(Path(__file__).resolve().parents[3] / ".env", override=False)
    with Session(get_engine(), expire_on_commit=False) as db:
        result = cleanup(db, utcnow(), timedelta(days=MAX_IDLE_DAYS))
    print(f"Deleted {result.sessions} sessions, {result.email_tokens} email tokens, "
          f"{result.rate_limits} rate-limit counters.")


if __name__ == "__main__":
    main()
