from collections.abc import Iterable

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

STATE_CHANGING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


class OriginCheckMiddleware:
    """Reject state-changing requests whose Origin header is not explicitly allowed.

    Defence in depth on top of SameSite=Strict cookies. SameSite is evaluated per *site*
    (registrable domain), so a sibling subdomain of the portfolio domain would count as
    same-site; an exact Origin match closes that gap. A missing Origin header is rejected
    as well: browsers always send it on these methods, and other clients must set it.

    Implemented as pure ASGI middleware, so the check runs before routing and body parsing.
    """

    def __init__(self, app: ASGIApp, allowed_origins: Iterable[str]) -> None:
        self.app = app
        self.allowed_origins = frozenset(allowed_origins)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] in STATE_CHANGING_METHODS:
            origin = Headers(scope=scope).get("origin")
            if origin not in self.allowed_origins:
                response = JSONResponse({"detail": "Origin not allowed"}, status_code=403)
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)
