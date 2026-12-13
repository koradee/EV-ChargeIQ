from datetime import datetime, timezone


def utcnow() -> datetime:
    """Single timezone-aware clock so services and tests agree on 'now'."""
    return datetime.now(timezone.utc)
