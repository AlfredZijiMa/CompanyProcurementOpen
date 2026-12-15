from functools import wraps
import secrets
from flask import current_app, g, request, session
from datetime import timezone
from ..extensions import db
from ..models import User, UserSession
from ..models.base import utcnow
from ..schemas.validation import APIError


def authenticated_user() -> User:
    user_id = session.get("user_id")
    user = db.session.get(User, user_id) if user_id else None
    login_session = (
        db.session.get(UserSession, session.get("session_id"))
        if session.get("session_id")
        else None
    )
    if (
        not user
        or not user.is_active
        or not login_session
        or login_session.user_id != user.id
        or login_session.revoked_at
        or login_session.expires_at.replace(tzinfo=timezone.utc) <= utcnow()
    ):
        session.clear()
        raise APIError("請先登入", 401, "UNAUTHENTICATED")
    return user


def start_session(user: User) -> None:
    previous = (
        db.session.get(UserSession, session.get("session_id"))
        if session.get("session_id")
        else None
    )
    if previous and not previous.revoked_at:
        previous.revoked_at = utcnow()
    session.clear()
    row = UserSession(
        id=secrets.token_urlsafe(32),
        user_id=user.id,
        expires_at=utcnow() + current_app.permanent_session_lifetime,
        address=(request.remote_addr or "")[:80],
        user_agent=request.user_agent.string[:300],
    )
    db.session.add(row)
    session["user_id"] = user.id
    session["session_id"] = row.id
    session.permanent = True


def revoke_sessions(user_id: int) -> None:
    db.session.execute(
        db.update(UserSession)
        .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )


def enforce_password_change() -> None:
    if (
        request.path.startswith("/api/v1/")
        and session.get("user_id")
        and request.path
        not in {"/api/v1/auth/login", "/api/v1/auth/csrf", "/api/v1/health"}
    ):
        user = authenticated_user()
        if user.must_change_password and request.path not in {
            "/api/v1/auth/me",
            "/api/v1/auth/csrf",
            "/api/v1/auth/logout",
            "/api/v1/auth/change-password",
            "/api/v1/auth/login",
        }:
            raise APIError("請先更改臨時密碼", 403, "PASSWORD_CHANGE_REQUIRED")


def require_permission(permission: str):
    def decorator(func):
        @wraps(func)
        def wrapped(*args, **kwargs):
            g.user = authenticated_user()
            if permission not in g.user.permission_codes:
                raise APIError("沒有操作權限", 403, "FORBIDDEN")
            if permission.startswith("admin.") and not any(
                r.code == "ADMIN" for r in g.user.roles
            ):
                raise APIError("管理員權限僅屬於 ADMIN 角色", 403, "FORBIDDEN")
            return func(*args, **kwargs)

        return wrapped

    return decorator


def csrf_token() -> str:
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)
    return session["csrf_token"]


def protect_csrf() -> None:
    if request.path.startswith("/api/") and request.method in {
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
    }:
        expected = session.get("csrf_token", "")
        actual = request.headers.get("X-CSRF-Token", "")
        if not expected or not secrets.compare_digest(expected, actual):
            raise APIError("驗證已過期，請重新整理頁面", 403, "CSRF_FAILED")
