"""Abuse protection for the public station search (in memory, per process).

The endpoint is public and every miss costs an Open Charge Map request, so:
- a token bucket per client IP (burst 10, refill 0.5/s = 30 per minute), with
  a bounded number of tracked clients (least recently seen are evicted);
- a short-lived cache of identical searches (120 s, at most 256 entries),
  keyed only by the validated, normalised query values;
- at most 8 provider calls in flight; extra requests get 503 + Retry-After.

Per-process state is deliberate for this single-instance MVP: no database or
Redis on the public path. Several instances would each enforce their own
limits (documented in backend/README.md). Cached results are provider
listings, never live availability.
"""
import math
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from typing import Generic, TypeVar

T = TypeVar("T")


class TokenBucketLimiter:
    def __init__(self, capacity: float, refill_per_second: float, max_clients: int = 10_000,
                 clock: Callable[[], float] = time.monotonic) -> None:
        self.capacity = capacity
        self.refill = refill_per_second
        self.max_clients = max_clients
        self.clock = clock
        self._buckets: OrderedDict[str, tuple[float, float]] = OrderedDict()
        self._lock = threading.Lock()

    def allow(self, key: str) -> tuple[bool, int]:
        """(allowed, retry_after_seconds)."""
        now = self.clock()
        with self._lock:
            tokens, updated = self._buckets.pop(key, (self.capacity, now))
            tokens = min(self.capacity, tokens + (now - updated) * self.refill)
            allowed = tokens >= 1
            if allowed:
                tokens -= 1
            self._buckets[key] = (tokens, now)
            while len(self._buckets) > self.max_clients:
                self._buckets.popitem(last=False)
        return allowed, 0 if allowed else max(1, math.ceil((1 - tokens) / self.refill))

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


class TTLCache(Generic[T]):
    def __init__(self, ttl_seconds: float, max_entries: int, clock: Callable[[], float] = time.monotonic) -> None:
        self.ttl = ttl_seconds
        self.max_entries = max_entries
        self.clock = clock
        self._entries: OrderedDict[tuple, tuple[float, float, T]] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: tuple) -> tuple[T, int] | None:
        """(value, age_seconds) for a fresh entry."""
        now = self.clock()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            stored, expires, value = entry
            if now >= expires:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return value, int(now - stored)

    def set(self, key: tuple, value: T) -> None:
        now = self.clock()
        with self._lock:
            self._entries[key] = (now, now + self.ttl, value)
            self._entries.move_to_end(key)
            while len(self._entries) > self.max_entries:
                self._entries.popitem(last=False)

    def __len__(self) -> int:
        return len(self._entries)

    def reset(self) -> None:
        with self._lock:
            self._entries.clear()


class ConcurrencyGate:
    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.active = 0
        self._lock = threading.Lock()

    def try_enter(self) -> bool:
        with self._lock:
            if self.active >= self.limit:
                return False
            self.active += 1
            return True

    def exit(self) -> None:
        with self._lock:
            self.active = max(0, self.active - 1)

    def reset(self) -> None:
        with self._lock:
            self.active = 0


STATION_LIMITER = TokenBucketLimiter(capacity=10, refill_per_second=0.5)
STATION_CACHE: TTLCache = TTLCache(ttl_seconds=120, max_entries=256)
PROVIDER_GATE = ConcurrencyGate(limit=8)


def cache_key(latitude: float, longitude: float, radius_km: float, limit: int) -> tuple:
    # Only validated numbers, rounded far below map precision: no user text, no IP.
    return (round(latitude, 6), round(longitude, 6), round(radius_km, 3), limit)


def reset_station_protection() -> None:
    STATION_LIMITER.reset()
    STATION_CACHE.reset()
    PROVIDER_GATE.reset()
