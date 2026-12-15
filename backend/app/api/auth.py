from flask import current_app, request, session
from werkzeug.security import check_password_hash, generate_password_hash
from . import api, ok
from ..auth import authenticated_user, csrf_token, start_session, revoke_sessions
from ..extensions import db
from ..models import User, UserSession, SystemSetting
from ..models.base import utcnow
from ..schemas.serializers import user_json
from ..schemas.validation import APIError, object_body, text
from ..services.audit import record

DUMMY_HASH = generate_password_hash("not-a-real-user-password")


@api.get("/auth/csrf")
def csrf():
    return ok({"csrf_token": csrf_token()})


@api.post("/auth/login")
def login():
    data = object_body(request.get_json(silent=True))
    username = text(data, "username", 80, True)
    throttle = current_app.extensions["login_throttle"]
    address = request.remote_addr or "unknown"
    throttle.check(address, username)
    # Preserve password whitespace; passwords are never serialized or audited.
    password = data.get("password")
    if not isinstance(password, str) or not 1 <= len(password) <= 256:
        throttle.failed(address, username)
        raise APIError("帳號或密碼不正確", 401, "INVALID_CREDENTIALS")
    user = db.session.scalar(db.select(User).where(User.username == username))
    valid = check_password_hash(user.password_hash if user else DUMMY_HASH, password)
    if not user or not valid or not user.is_active:
        throttle.failed(address, username)
        record(None, "LOGIN_FAILED", "user", None)
        db.session.commit()
        raise APIError("帳號或密碼不正確", 401, "INVALID_CREDENTIALS")
    throttle.succeeded(address, username)
    start_session(user)
    user.last_login_at = utcnow()
    record(user.id, "LOGIN", "user", user.id)
    db.session.commit()
    return ok({"user": user_json(user), "csrf_token": csrf_token()})


@api.get("/auth/me")
def me():
    if request.args.get("optional") == "1" and not session.get("user_id"):
        return ok()
    return ok(user_json(authenticated_user()))


@api.post("/auth/logout")
def logout():
    user = authenticated_user()
    db.session.get(UserSession, session["session_id"]).revoked_at = utcnow()
    record(user.id, "LOGOUT", "user", user.id)
    db.session.commit()
    session.clear()
    return ok()


def password_value(data: dict, key: str = "new_password") -> str:
    value = data.get(key)
    if not isinstance(value, str) or not 12 <= len(value) <= 256:
        raise APIError("密碼必須為 12–256 個字元")
    return value


@api.post("/auth/change-password")
def change_password():
    user = authenticated_user()
    throttle = current_app.extensions["login_throttle"]
    key = (request.remote_addr or "unknown", user.username, "change_password")
    throttle.check(*key)
    data = object_body(request.get_json(silent=True))
    current = data.get("current_password")
    if (
        not isinstance(current, str)
        or len(current) > 256
        or not user.check_password(current)
    ):
        throttle.failed(*key)
        raise APIError("目前密碼不正確", 400, "INVALID_PASSWORD")
    throttle.succeeded(*key)
    password = password_value(data)
    if user.check_password(password):
        raise APIError("新密碼不能與目前密碼相同")
    if data.get("confirm_password") != password:
        raise APIError("兩次輸入的新密碼不一致")
    user.set_password(password)
    user.must_change_password = False
    revoke_sessions(user.id)
    start_session(user)
    record(user.id, "CHANGE_PASSWORD", "user", user.id)
    db.session.commit()
    return ok({"user": user_json(user), "csrf_token": csrf_token()})


@api.patch("/auth/profile")
def update_profile():
    user = authenticated_user()
    data = object_body(request.get_json(silent=True))
    before = {"display_name": user.display_name}
    user.display_name = text(data, "display_name", 120, True)
    record(
        user.id,
        "UPDATE_PROFILE",
        "user",
        user.id,
        before,
        {"display_name": user.display_name},
    )
    db.session.commit()
    return ok(user_json(user))


@api.post("/auth/logout-all")
def logout_all():
    user = authenticated_user()
    revoke_sessions(user.id)
    record(user.id, "LOGOUT_ALL", "user", user.id)
    db.session.commit()
    session.clear()
    return ok()


@api.get("/system-info")
def system_info():
    authenticated_user()
    from .admin import SETTING_DEFAULTS

    settings = {
        row.key: row.value for row in db.session.scalars(db.select(SystemSetting))
    }
    return ok(
        {
            key: settings.get(key, SETTING_DEFAULTS[key][0])
            for key in ("company_name", "timezone", "default_currency")
        }
    )
