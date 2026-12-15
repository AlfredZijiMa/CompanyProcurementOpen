from collections import OrderedDict, deque
from threading import Lock
from time import monotonic
from ..schemas.validation import APIError


class LoginThrottle:
    """Single-process baseline: bounded failures per IP, account and operation."""

    def __init__(self) -> None:
        self.attempts: OrderedDict[tuple[str, str, str], deque] = OrderedDict()
        self.lock = Lock()

    def check(self, address: str, username: str, operation: str = "login") -> None:
        with self.lock:
            now = monotonic()
            key = (address, username, operation)
            attempts = self.attempts.get(key)
            if attempts is None:
                return
            self.attempts.move_to_end(key)
            while attempts and attempts[0] <= now - 300:
                attempts.popleft()
            if len(attempts) >= 10:
                raise APIError(
                    "此帳號驗證失敗次數過多，請於 5 分鐘後再試", 429, "RATE_LIMITED"
                )
            if not attempts:
                del self.attempts[key]

    def failed(self, address: str, username: str, operation: str = "login") -> None:
        with self.lock:
            key = (address, username, operation)
            attempts = self.attempts.setdefault(key, deque(maxlen=10))
            attempts.append(monotonic())
            self.attempts.move_to_end(key)
            if len(self.attempts) > 10000:
                self.attempts.popitem(last=False)

    def succeeded(self, address: str, username: str, operation: str = "login") -> None:
        with self.lock:
            self.attempts.pop((address, username, operation), None)
