"""ERP administration. Accounts are deactivated rather than deleted for traceability."""

from datetime import date, datetime, time, timedelta, timezone
from io import BytesIO
import json
import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from flask import g, request, send_file, session
from openpyxl import Workbook
from . import api, ok, pagination
from .auth import password_value
from ..auth import require_permission, revoke_sessions
from ..extensions import db
from ..models import User, Role, Permission, AuditLog, SystemSetting, UserSession
from ..models.base import utcnow
from ..schemas.serializers import user_json
from ..schemas.validation import APIError, object_body, text
from ..services.audit import record


PLATFORM_ROLE_CODES = {"ADMIN", "WORK_USER"}


def body():
    return object_body(request.get_json(silent=True))


def find(model, identifier):
    row = db.session.get(model, identifier)
    if not row:
        raise APIError("找不到記錄", 404, "NOT_FOUND")
    return row


def paged(statement, serializer):
    page, per_page = pagination()
    result = db.paginate(statement, page=page, per_page=per_page, error_out=False)
    return ok(
        {
            "items": [serializer(row) for row in result.items],
            "total": result.total,
            "page": page,
            "per_page": per_page,
        }
    )


def selected(model, field, values):
    if (
        not isinstance(values, list)
        or not values
        or any(not isinstance(v, str) for v in values)
    ):
        raise APIError("請選擇有效的角色或權限")
    rows = db.session.scalars(db.select(model).where(field.in_(values))).all()
    if {row.code for row in rows} != set(values):
        raise APIError("角色或權限不存在")
    return list(rows)


def account_roles(values):
    roles = selected(Role, Role.code, values)
    codes = {role.code for role in roles}
    if len(codes) != 1 or not codes.issubset(PLATFORM_ROLE_CODES):
        raise APIError(
            "帳戶平台身份只能選擇 ADMIN 或 WORK_USER；業務責任請到流程責任與派單設定"
        )
    return roles


def account_snapshot(user):
    values = user_json(user)
    return {
        k: values[k]
        for k in (
            "username",
            "display_name",
            "is_active",
            "roles",
            "must_change_password",
        )
    }


def lock_admin_role():
    # SQLite has no row locks; a no-op write serializes account membership changes.
    if db.engine.dialect.name == "sqlite":
        db.session.execute(
            db.update(Role).where(Role.code == "ADMIN").values(name=Role.name)
        )
    else:
        db.session.scalar(db.select(Role).where(Role.code == "ADMIN").with_for_update())
    db.session.expire_all()
    if not g.user.is_active or not any(r.code == "ADMIN" for r in g.user.roles):
        raise APIError("管理員權限已變更，請重新登入", 403, "FORBIDDEN")


@api.get("/admin/users")
@require_permission("admin.users")
def users():
    query = db.select(User).order_by(User.username)
    search = request.args.get("q", "").strip()[:120]
    if search:
        query = query.where(
            db.or_(
                User.username.contains(search, autoescape=True),
                User.display_name.contains(search, autoescape=True),
            )
        )
    active = request.args.get("active")
    if active is not None:
        if active not in {"true", "false"}:
            raise APIError("啟用狀態格式不正確")
        query = query.where(User.is_active == (active == "true"))
    return paged(query, user_json)


@api.post("/admin/users")
@require_permission("admin.users")
def create_user():
    lock_admin_role()
    data = body()
    username = text(data, "username", 80, True)
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.@-]{0,79}", username):
        raise APIError("帳號請使用英文字母、數字及 _ . @ -")
    if db.session.scalar(
        db.select(User).where(db.func.lower(User.username) == username.lower())
    ):
        raise APIError("帳號已存在", 409, "CONFLICT")
    roles = account_roles(data.get("roles"))
    active = data.get("is_active", True)
    if not isinstance(active, bool):
        raise APIError("啟用狀態格式不正確")
    user = User(
        username=username,
        display_name=text(data, "display_name", 120, True),
        is_active=active,
        must_change_password=True,
        roles=roles,
    )
    user.set_password(password_value(data, "password"))
    db.session.add(user)
    db.session.flush()
    record(g.user.id, "CREATE_USER", "user", user.id, new=account_snapshot(user))
    db.session.commit()
    return ok(user_json(user), 201)


@api.patch("/admin/users/<int:identifier>")
@require_permission("admin.users")
def update_user(identifier):
    lock_admin_role()
    user = find(User, identifier)
    data = body()
    before = account_snapshot(user)
    roles = account_roles(data["roles"]) if "roles" in data else list(user.roles)
    active = data.get("is_active", user.is_active)
    if not isinstance(active, bool):
        raise APIError("啟用狀態格式不正確")
    old_roles, new_roles = {r.code for r in user.roles}, {r.code for r in roles}
    access_changed = active != user.is_active or old_roles != new_roles
    if user.id == g.user.id and access_changed:
        raise APIError("不能變更自己的啟用狀態或角色", 409, "SELF_PROTECTION")
    if (
        user.is_active
        and "ADMIN" in old_roles
        and (not active or "ADMIN" not in new_roles)
    ):
        other = db.session.scalar(
            db.select(User.id).where(
                User.id != user.id,
                User.is_active.is_(True),
                User.roles.any(Role.code == "ADMIN"),
            )
        )
        if not other:
            raise APIError("必須保留至少一個啟用的管理員", 409, "LAST_ADMIN")
    if "display_name" in data:
        user.display_name = text(data, "display_name", 120, True)
    user.is_active, user.roles = active, roles
    if access_changed:
        revoke_sessions(user.id)
    record(g.user.id, "UPDATE_USER", "user", user.id, before, account_snapshot(user))
    db.session.commit()
    return ok(user_json(user))


@api.delete("/admin/users/<int:identifier>")
@require_permission("admin.users")
def delete_user(identifier):
    """Traceable account removal: deactivate and revoke sessions, never erase history."""
    lock_admin_role()
    user = find(User, identifier)
    if user.id == g.user.id:
        raise APIError("不能停用目前登入的管理員", 409, "SELF_PROTECTION")
    if not user.is_active:
        raise APIError("帳戶已停用", 409, "ALREADY_INACTIVE")
    if any(role.code == "ADMIN" for role in user.roles):
        other = db.session.scalar(
            db.select(User.id).where(
                User.id != user.id,
                User.is_active.is_(True),
                User.roles.any(Role.code == "ADMIN"),
            )
        )
        if not other:
            raise APIError("必須保留至少一個啟用的管理員", 409, "LAST_ADMIN")
    before = account_snapshot(user)
    user.is_active = False
    revoke_sessions(user.id)
    record(
        g.user.id, "DEACTIVATE_USER", "user", user.id, before, account_snapshot(user)
    )
    db.session.commit()
    return ok(user_json(user))


@api.post("/admin/users/<int:identifier>/reset-password")
@require_permission("admin.users")
def reset_password(identifier):
    user = find(User, identifier)
    if user.id == g.user.id:
        raise APIError("請使用帳戶頁面的更改密碼功能")
    data = body()
    password = password_value(data)
    if user.check_password(password):
        raise APIError("新密碼不能與目前密碼相同")
    user.set_password(password)
    user.must_change_password = True
    revoke_sessions(user.id)
    record(g.user.id, "RESET_PASSWORD", "user", user.id)
    db.session.commit()
    return ok()


@api.get("/admin/users/<int:identifier>/sessions")
@require_permission("admin.users")
def user_sessions(identifier):
    find(User, identifier)
    return paged(
        db.select(UserSession)
        .where(
            UserSession.user_id == identifier,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > utcnow(),
        )
        .order_by(UserSession.created_at.desc()),
        lambda row: {
            "created_at": row.created_at.isoformat(),
            "expires_at": row.expires_at.isoformat(),
            "address": row.address,
            "user_agent": row.user_agent,
            "is_current": row.id == session.get("session_id"),
        },
    )


@api.post("/admin/users/<int:identifier>/revoke-sessions")
@require_permission("admin.users")
def revoke_user_sessions(identifier):
    find(User, identifier)
    revoke_sessions(identifier)
    record(g.user.id, "REVOKE_SESSIONS", "user", identifier)
    db.session.commit()
    if identifier == g.user.id:
        session.clear()
    return ok()


def role_json(role):
    return {
        "id": role.id,
        "code": role.code,
        "name": role.name,
        "permissions": sorted(p.code for p in role.permissions),
        "is_system": role.code in system_roles(),
    }


def system_roles():
    from ..cli import ROLE_NAMES

    return ROLE_NAMES


def role_permissions(data):
    values = data.get("permissions")
    if values == []:
        return []
    rows = selected(Permission, Permission.code, values)
    if any(p.code.startswith("admin.") for p in rows):
        raise APIError("管理權限僅屬於 ADMIN 角色")
    return rows


@api.get("/admin/roles")
@require_permission("admin.users")
def roles():
    query = (
        db.select(Role).where(Role.code.in_(PLATFORM_ROLE_CODES)).order_by(Role.code)
    )
    return ok([role_json(r) for r in db.session.scalars(query)])


@api.get("/admin/permissions")
@require_permission("admin.roles")
def permissions():
    query = (
        db.select(Permission)
        .where(
            Permission.code.in_(
                {
                    "dashboard.read",
                    "procurement.read",
                    "admin.users",
                    "admin.roles",
                    "admin.audit",
                    "admin.settings",
                }
            )
        )
        .order_by(Permission.code)
    )
    return ok([{"code": p.code, "name": p.name} for p in db.session.scalars(query)])


@api.post("/admin/roles")
@require_permission("admin.roles")
def create_role():
    raise APIError(
        "新版流程角色由流程圖固定；請在流程責任與派單綁定個人、石房及代理期限",
        409,
        "ROLE_MODEL_FIXED",
    )


@api.patch("/admin/roles/<int:identifier>")
@require_permission("admin.roles")
def update_role(identifier):
    find(Role, identifier)
    raise APIError(
        "新版流程角色由流程圖固定；請在流程責任與派單變更具名責任",
        409,
        "ROLE_MODEL_FIXED",
    )


@api.delete("/admin/roles/<int:identifier>")
@require_permission("admin.roles")
def delete_role(identifier):
    find(Role, identifier)
    raise APIError(
        "新版流程角色不可刪除；撤銷個人責任請到流程責任與派單", 409, "ROLE_MODEL_FIXED"
    )


def audit_query():
    query = db.select(AuditLog).order_by(AuditLog.timestamp.desc(), AuditLog.id.desc())
    for field in ("action", "entity_type"):
        value = request.args.get(field, "").strip()
        if value:
            query = query.where(getattr(AuditLog, field) == value)
    if request.args.get("user_id"):
        try:
            query = query.where(AuditLog.user_id == int(request.args["user_id"]))
        except ValueError:
            raise APIError("使用者編號格式不正確") from None
    hk = ZoneInfo("Asia/Hong_Kong")
    try:
        start = (
            date.fromisoformat(request.args["date_from"])
            if request.args.get("date_from")
            else None
        )
        end = (
            date.fromisoformat(request.args["date_to"])
            if request.args.get("date_to")
            else None
        )
    except ValueError:
        raise APIError("日期格式須為 YYYY-MM-DD") from None
    if start and end and start > end:
        raise APIError("開始日期不可晚於結束日期")
    if start:
        instant = (
            datetime.combine(start, time.min, hk)
            .astimezone(timezone.utc)
            .replace(tzinfo=None)
        )
        query = query.where(AuditLog.timestamp >= instant)
    if end:
        instant = (
            datetime.combine(end + timedelta(days=1), time.min, hk)
            .astimezone(timezone.utc)
            .replace(tzinfo=None)
        )
        query = query.where(AuditLog.timestamp < instant)
    return query


def audit_json(row, actors=None):
    actor = (
        actors.get(row.user_id)
        if actors is not None
        else db.session.get(User, row.user_id)
        if row.user_id
        else None
    )
    return {
        "id": row.id,
        "user_id": row.user_id,
        "username": actor.username if actor else None,
        "display_name": actor.display_name if actor else None,
        "action": row.action,
        "entity_type": row.entity_type,
        "entity_id": row.entity_id,
        "timestamp": row.timestamp.isoformat(),
        "previous_value": row.previous_value,
        "new_value": row.new_value,
    }


@api.get("/admin/audit-logs")
@require_permission("admin.audit")
def audit_logs():
    page, per_page = pagination()
    result = db.paginate(audit_query(), page=page, per_page=per_page, error_out=False)
    # Keep actors alive through serialization; otherwise each row can reload
    # the same user and their role/permission relationships.
    actors = {
        u.id: u
        for u in db.session.scalars(
            db.select(User).where(
                User.id.in_({row.user_id for row in result.items if row.user_id})
            )
        )
    }
    return ok(
        {
            "items": [audit_json(row, actors) for row in result.items],
            "total": result.total,
            "page": page,
            "per_page": per_page,
        }
    )


@api.get("/admin/audit-options")
@require_permission("admin.audit")
def audit_options():
    actions = list(
        db.session.scalars(
            db.select(AuditLog.action).distinct().order_by(AuditLog.action)
        )
    )
    entities = list(
        db.session.scalars(
            db.select(AuditLog.entity_type).distinct().order_by(AuditLog.entity_type)
        )
    )
    users = list(db.session.scalars(db.select(User).order_by(User.username)))
    return ok(
        {
            "actions": actions,
            "entity_types": entities,
            "users": [
                {
                    "id": user.id,
                    "username": user.username,
                    "display_name": user.display_name,
                }
                for user in users
            ],
        }
    )


def excel_text(value):
    text_value = "" if value is None else str(value)
    return (
        "'" + text_value
        if text_value.startswith(("=", "+", "-", "@", "\t", "\r"))
        else text_value
    )


@api.get("/admin/audit-logs.xlsx")
@require_permission("admin.audit")
def export_audit_logs():
    rows = list(db.session.scalars(audit_query()))
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "稽核記錄"
    sheet.append(
        [
            "時間（UTC）",
            "帳號",
            "顯示名稱",
            "動作",
            "記錄類型",
            "記錄ID",
            "變更前",
            "變更後",
        ]
    )
    for row in rows:
        from ..services.private_supplier_quotes import redact

        item = redact(audit_json(row))
        sheet.append(
            [
                item["timestamp"],
                item["username"] or "系統／未登入",
                item["display_name"] or "",
                item["action"],
                item["entity_type"],
                item["entity_id"],
                json.dumps(item["previous_value"], ensure_ascii=False)
                if item["previous_value"] is not None
                else "",
                json.dumps(item["new_value"], ensure_ascii=False)
                if item["new_value"] is not None
                else "",
            ]
        )
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.value = excel_text(cell.value)
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    for column, width in {
        "A": 24,
        "B": 22,
        "C": 24,
        "D": 30,
        "E": 20,
        "F": 12,
        "G": 55,
        "H": 55,
    }.items():
        sheet.column_dimensions[column].width = width
    stream = BytesIO()
    workbook.save(stream)
    stream.seek(0)
    record(
        g.user.id,
        "EXPORT_AUDIT_LOGS",
        "audit_log",
        None,
        new={"rows": len(rows), "filters": dict(request.args)},
    )
    db.session.commit()
    return send_file(
        stream,
        as_attachment=True,
        download_name=f"FACET-audit-{date.today().isoformat()}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


SETTING_DEFAULTS = {
    "phase1_routing": (
        {
            "inventory_sites": ["GEM_FACTORY", "LF", "PY", "HK"],
            "signature_sites": {
                "CRYSTAL": ["GEM_FACTORY", "LF", "PY"],
                "DIAMOND": ["LF", "PY"],
                "GEMSTONE": ["LF", "PY"],
                "OTHER": ["LF", "PY"],
            },
        },
        "MVP 查庫與經手簽名矩陣（僅套用新工單，正式規則待確認）",
    ),
    "company_name": ("棱光珠宝有限公司", "公司名稱"),
    "timezone": ("Asia/Hong_Kong", "顯示時區"),
    "default_currency": ("HKD", "預設顯示幣別；不更改已有交易"),
    "identification_category_mapping": (
        {"GEMSTONE": "G", "DIAMOND": "D"},
        "石料識別碼前綴",
    ),
}


@api.get("/admin/settings")
@require_permission("admin.settings")
def settings():
    rows = {s.key: s for s in db.session.scalars(db.select(SystemSetting))}
    return ok(
        [
            {
                "key": key,
                "value": rows[key].value if key in rows else default,
                "description": description,
            }
            for key, (default, description) in SETTING_DEFAULTS.items()
        ]
    )


@api.put("/admin/settings/<string:key>")
@require_permission("admin.settings")
def update_setting(key):
    if key not in SETTING_DEFAULTS:
        raise APIError("未知的系統設定", 404, "NOT_FOUND")
    value = body().get("value")
    if key == "company_name":
        value = text({"value": value}, "value", 200, True)
    elif key == "timezone":
        try:
            if not isinstance(value, str):
                raise ValueError
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError):
            raise APIError("時區不正確") from None
    elif key == "default_currency":
        if value not in ("HKD", "CNY", "USD", "EUR", "GBP", "JPY"):
            raise APIError("不支援此幣別")
    elif key == "phase1_routing":
        room_codes = {"GEM_FACTORY", "LF", "PY", "HK"}
        if not isinstance(value, dict) or set(value) != {
            "inventory_sites",
            "signature_sites",
        }:
            raise APIError("請提供查庫與簽名矩陣")
        inventory = value["inventory_sites"]
        matrix = value["signature_sites"]
        if (
            not isinstance(inventory, list)
            or not inventory
            or any(not isinstance(v, str) or v not in room_codes for v in inventory)
            or len(set(inventory)) != len(inventory)
        ):
            raise APIError("查庫矩陣須為有效且不重複的石房")
        if not isinstance(matrix, dict) or set(matrix) != {
            "CRYSTAL",
            "DIAMOND",
            "GEMSTONE",
            "OTHER",
        }:
            raise APIError("請提供所有石種簽名矩陣")
        for rooms in matrix.values():
            if (
                not isinstance(rooms, list)
                or not rooms
                or any(not isinstance(r, str) or r not in inventory for r in rooms)
                or len(set(rooms)) != len(rooms)
            ):
                raise APIError("簽名石房須已派發查庫且不重複")
    elif (
        not isinstance(value, dict)
        or value.get("GEMSTONE") != "G"
        or value.get("DIAMOND") != "D"
        or any(k not in {"GEMSTONE", "DIAMOND", "CRYSTAL", "OTHER"} for k in value)
        or any(
            not isinstance(v, str) or not re.fullmatch(r"[A-Z]{1,4}", v)
            for v in value.values()
        )
        or len(set(value.values())) != len(value)
    ):
        raise APIError(
            "寶石 G、鑽石 D 為固定 SOP 前綴；其他前綴須為不重複的 1–4 位大寫英文字母"
        )
    row = db.session.scalar(db.select(SystemSetting).where(SystemSetting.key == key))
    previous = row.value if row else SETTING_DEFAULTS[key][0]
    if not row:
        row = SystemSetting(key=key, description=SETTING_DEFAULTS[key][1])
        db.session.add(row)
    row.value = value
    db.session.flush()
    record(
        g.user.id,
        "UPDATE_SETTING",
        "system_setting",
        row.id,
        {"key": key, "value": previous},
        {"key": key, "value": value},
    )
    db.session.commit()
    return ok({"key": key, "value": value})
