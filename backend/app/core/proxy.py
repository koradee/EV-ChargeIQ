"""Explicit trusted-proxy handling.

Forwarded headers (X-Forwarded-For, X-Forwarded-Proto) are honoured ONLY when
the direct TCP peer is listed in TRUSTED_PROXIES (comma-separated IPs or
CIDR ranges). It is empty by default, so every forwarded header is ignored
and the direct peer is the client.

With a trusted peer, the client IP is the right-most X-Forwarded-For entry
that is not itself a trusted proxy (so values a client prepends cannot be
used to spoof its address). Malformed chains fall back to the peer address.
X-Forwarded-Proto is accepted only as exactly "http" or "https".

Run Uvicorn with --no-proxy-headers so this middleware sees the real peer;
Uvicorn's own default trusts 127.0.0.1 (see backend/README.md).
"""
import ipaddress
import os
from functools import lru_cache

from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.config import ConfigurationError

Network = ipaddress.IPv4Network | ipaddress.IPv6Network


@lru_cache(maxsize=8)
def parse_trusted_proxies(raw: str) -> tuple[Network, ...]:
    networks = []
    for part in (item.strip() for item in raw.split(",")):
        if not part:
            continue
        try:
            network = ipaddress.ip_network(part, strict=False)
        except ValueError:
            raise ConfigurationError("TRUSTED_PROXIES contains an invalid address.") from None
        if network.prefixlen == 0:
            raise ConfigurationError("TRUSTED_PROXIES must not trust every address.")
        networks.append(network)
    return tuple(networks)


def trusted_proxies() -> tuple[Network, ...]:
    return parse_trusted_proxies(os.environ.get("TRUSTED_PROXIES", ""))


def _is_trusted(address: str, networks: tuple[Network, ...]) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return any(ip in network for network in networks)


def _header_values(scope: Scope, name: bytes) -> list[str]:
    values = []
    for key, value in scope.get("headers", []):
        if key == name:
            values.extend(part.strip() for part in value.decode("latin-1").split(","))
    return [value for value in values if value]


def resolve_client(peer: str, forwarded_for: list[str], networks: tuple[Network, ...]) -> str:
    """Right-most untrusted address in the chain, or the peer if the chain is unusable."""
    if not _is_trusted(peer, networks):
        return peer
    for candidate in reversed(forwarded_for):
        try:
            ipaddress.ip_address(candidate)
        except ValueError:
            return peer  # malformed chain: never guess
        if not _is_trusted(candidate, networks):
            return candidate
    return forwarded_for[0] if forwarded_for else peer


class TrustedProxyMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket") and scope.get("client"):
            try:
                networks = trusted_proxies()
            except ConfigurationError:
                # Invalid setting: trust nobody here; production configuration
                # validation rejects it separately (503, fail closed).
                networks = ()
            peer = scope["client"][0]
            if networks and _is_trusted(peer, networks):
                scope = dict(scope)
                client = resolve_client(peer, _header_values(scope, b"x-forwarded-for"), networks)
                scope["client"] = (client, 0)
                proto = _header_values(scope, b"x-forwarded-proto")
                if proto and proto[-1] in ("http", "https"):
                    scope["scheme"] = proto[-1] if scope["type"] == "http" else ("wss" if proto[-1] == "https" else "ws")
        await self.app(scope, receive, send)
