"""Small, thread-safe limiters for synchronous endpoints (FastAPI runs them in a thread pool).

Both are in-memory and per process: right for the single Render instance of D26, but they are
not shared between instances and reset on restart.
"""

import math
import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable, Iterator
from contextlib import contextmanager


class SlotUnavailable(Exception):
    """No slot became free within the wait limit."""


class ConcurrencyLimiter:
    """At most `limit` callers inside `slot()` at once; others wait up to `wait_seconds`."""

    def __init__(self, limit: int, wait_seconds: float) -> None:
        if limit < 1:
            raise ValueError("limit must be at least 1")
        self.limit = limit
        self.wait_seconds = wait_seconds
        self._semaphore = threading.BoundedSemaphore(limit)

    @contextmanager
    def slot(self) -> Iterator[None]:
        if not self._semaphore.acquire(timeout=self.wait_seconds):
            raise SlotUnavailable
        try:
            yield
        finally:
            self._semaphore.release()


class SlidingWindowRateLimiter:
    """At most `attempts` hits per key within the last `window_seconds` (a sliding log).

    Memory is bounded: each key keeps at most `attempts` timestamps, and at most `max_keys` keys
    are tracked. When the table is full, expired keys are dropped first, then the least recently
    used ones.
    """

    def __init__(
        self,
        attempts: int,
        window_seconds: float,
        max_keys: int = 10_000,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if attempts < 1 or window_seconds <= 0 or max_keys < 1:
            raise ValueError("attempts, window_seconds and max_keys must be positive")
        self.attempts = attempts
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._clock = clock
        self._hits: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = threading.Lock()

    def hit(self, key: str) -> int | None:
        """Record an attempt for `key`. Returns None if allowed, else Retry-After in seconds."""
        now = self._clock()
        cutoff = now - self.window_seconds
        with self._lock:
            hits = self._hits.get(key)
            if hits is None:
                self._make_room(cutoff)
                hits = self._hits[key] = deque(maxlen=self.attempts)
            else:
                self._hits.move_to_end(key)
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self.attempts:
                return max(1, math.ceil(hits[0] + self.window_seconds - now))
            hits.append(now)
            return None

    def _make_room(self, cutoff: float) -> None:
        if len(self._hits) < self.max_keys:
            return
        expired = [key for key, hits in self._hits.items() if not hits or hits[-1] <= cutoff]
        for key in expired:
            del self._hits[key]
        while len(self._hits) >= self.max_keys:
            self._hits.popitem(last=False)  # least recently used

    def __len__(self) -> int:
        with self._lock:
            return len(self._hits)
