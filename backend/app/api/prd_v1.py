"""Versioned commands and private evidence for the final PRD work-order system."""

from ..services.work_list_snapshot import list_snapshot, set_orders
from copy import deepcopy
from datetime import date, datetime, timezone
from hashlib import sha256
from io import BytesIO, StringIO
from pathlib import Path
import csv
from uuid import uuid4
import zipfile
from flask import current_app, g, request, send_file, Response
from sqlalchemy.exc import IntegrityError
from . import api, ok
from ..auth import require_permission
from ..extensions import db
from ..models import User
from ..models.prd_v1 import (
    OrderPacket,
    WorkBinding,
    WorkCommand,
    WorkFile,
    WorkGrant,
    WorkLine,
    WorkOrder,
    WorkPolicy,
    WorkResource,
    WorkTask,
    utcnow,
)
from ..services.prd_v1 import (
    Workflow,
    ROOMS,
    CATEGORIES,
    ROLES,
    BUYERS,
    FINAL,
    admin,
    live,
    bindings,
    policy,
    number,
    text,
    fail,
    rows,
    serialize,
    digest,
    event,
    account_set,
    case_account_matches,
    policy_for_user,
)
from ..schemas.validation import APIError


def body():
    value = request.get_json(silent=True)
    if not isinstance(value, dict):
        fail("請提供JSON物件")
    return value


def load(oid):
    order = db.session.get(WorkOrder, oid)
    if not order:
        fail("找不到工單", 404)
    flow = Workflow(order, g.user)
    flow.readable()
    return flow


def intent(data, oid):
    return digest(
        {
            "order_id": oid,
            "payload": {k: v for k, v in data.items() if k != "expected_version"},
        }
    )


def command_key():
    key = request.headers.get("Idempotency-Key", "").strip()
    if not key or len(key) > 150:
        fail("關鍵操作須提供Idempotency-Key")
    return key


def previous(key, fingerprint):
    old = db.session.scalar(
        db.select(WorkCommand).filter_by(actor_id=g.user.id, key=key)
    )
    if old:
        # Recheck current access, including revoked/expired personal bindings.
        flow = load(old.order_id)
        if old.intent_hash != fingerprint:
            fail("相同冪等鍵不能代表不同操作", 409, "IDEMPOTENCY_CONFLICT")
        if old.result.get("scope_hash") != scope_hash(flow):
            fail(
                "授權已改變，請重新讀取工單，不回放舊授權資料",
                409,
                "AUTHORIZATION_CHANGED",
            )
        return old.result["response"]


def scope_hash(flow):
    return digest(
        {
            "roles": sorted(g.user.permission_codes),
            "grants": sorted((r.role, r.room) for r in flow.grants()),
        }
    )


def save_command(flow, key, fingerprint, result):
    from ..services.work_order_archiving import auto_archive, public as archive_public

    auto_archive(flow.order)
    if isinstance(result, dict) and result.get("id") == flow.order.id:
        result.update(archive_public(flow.order, g.user))
    from ..services.task_notifications import reconcile

    reconcile(
        flow.order,
        getattr(g, "notification_tasks_before", {}).get(flow.order.id, set()),
    )
    db.session.add(
        WorkCommand(
            actor_id=g.user.id,
            key=key,
            order_id=flow.order.id,
            intent_hash=fingerprint,
            result={"response": result, "scope_hash": scope_hash(flow)},
        )
    )
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        existing = previous(key, fingerprint)
        if existing:
            return existing
        raise
    return result


def guard_version(flow, data, *, check_version=True):
    from ..services.task_notifications import open_tasks

    if not hasattr(g, "notification_tasks_before"):
        g.notification_tasks_before = {}
    g.notification_tasks_before.setdefault(
        flow.order.id, set(open_tasks(flow.order.id))
    )
    if check_version and (
        type(data.get("expected_version")) is not int
        or flow.order.version != data["expected_version"]
    ):
        fail("資料已更新，請重新載入；不會重複執行", 409, "STALE_WORK_ORDER")


@api.get("/work-metadata")
@require_permission("procurement.read")
def work_metadata():
    from ..services.prd_v1_forms import FORMS
    from ..services.work_navigation import workspaces, can_create

    mine = [serialize(b) for b in bindings(g.user)]
    return ok(
        {
            "prd_version": "1.0-20261014",
            "step1_inquiry_version": "20261021",
            "rooms": list(ROOMS),
            "categories": list(CATEGORIES),
            "roles": list(ROLES),
            "bindings": mine,
            "forms": FORMS,
            "policy": policy(),
            "is_admin": admin(g.user),
            "workspaces": workspaces(g.user),
            "can_create": can_create(g.user),
            "account_set": account_set(g.user),
            "legacy_read_only": not current_app.config.get(
                "ALLOW_LEGACY_WRITES", False
            ),
        }
    )


@api.get("/work-configuration")
@require_permission("admin.settings")
def work_configuration():
    return ok(
        {
            "policy": policy(),
            "versions": [serialize(p) for p in rows(WorkPolicy)],
            "bindings": [serialize(b) for b in rows(WorkBinding)],
            "users": [
                {
                    "id": u.id,
                    "username": u.username,
                    "display_name": u.display_name,
                    "is_active": u.is_active,
                }
                for u in rows(User)
            ],
        }
    )


@api.post("/work-configuration")
@require_permission("admin.settings")
def configure_work():
    d = body()
    versions = rows(WorkPolicy)
    version = max((p.version for p in versions), default=0)
    if type(d.get("expected_version")) is not int or d["expected_version"] != version:
        fail("設定已有新版本，請重新載入", 409)
    value = d.get("policy")
    if not isinstance(value, dict):
        fail("設定格式不正確")
    coefficient = number(value.get("coefficient", "0.85"))
    if coefficient > 1:
        fail("廠價係數應大於0且不超過1")
    precision = value.get("currency_precision", 2)
    reminder = value.get("reminder_days", 7)
    limit = value.get("max_file_mb", 8)
    if (
        type(precision) is not int
        or not 0 <= precision <= 4
        or type(reminder) is not int
        or not 1 <= reminder <= 365
        or type(limit) is not int
        or not 1 <= limit <= 32
    ):
        fail("精度／提醒／附件大小設定不正確")
    for currency, places in value.get("currency_precisions", {}).items():
        if (
            currency not in {"HKD", "CNY", "USD", "EUR", "GBP", "JPY"}
            or type(places) is not int
            or not 0 <= places <= 4
        ):
            fail("各幣種小數精度不正確")
    ranges = value.get("term_ranges", policy()["term_ranges"])
    if not isinstance(ranges, dict):
        fail("付款帳期範圍格式不正確")
    for category, envelope in {
        "DIAMOND": [180, 180],
        "GEMSTONE": [90, 120],
        "CRYSTAL_MAINLAND": [30, 60],
    }.items():
        configured = ranges.get(category)
        if (
            not isinstance(configured, list)
            or len(configured) != 2
            or any(type(v) is not int for v in configured)
            or not envelope[0] <= configured[0] <= configured[1] <= envelope[1]
        ):
            fail("帳期設定須符合正式v1.0範圍；擴大範圍須另走需求變更")
    try:
        effective = date.fromisoformat(
            d.get("effective_from", date.today().isoformat())
        )
    except (TypeError, ValueError):
        fail("生效日期不正確")
    existing_bindings = rows(WorkBinding)
    assignments = d.get("bindings", [])
    if not isinstance(assignments, list):
        fail("個人角色設定不正確")
    new = []
    seen = set()
    for b in assignments:
        user = db.session.get(User, b.get("user_id"))
        role = b.get("role")
        room = b.get("room", "")
        if not user or not user.is_active or role not in ROLES:
            fail("請選擇有效個人帳號與正式角色")
        if "procurement.read" not in user.permission_codes:
            fail("此帳號未有內部工單讀取權，請先在帳戶管理設定基本內部角色")
        room = room or ""
        if admin(user) and role != "AUDITOR":
            fail("ADMIN不能綁定業務代簽角色；請使用實際人員個人帳號")
        if role in {
            "ROOM",
            "REQUESTER",
            "WAREHOUSE_CLERK",
            "INTERNAL_TRANSFER",
            "RETURN_LF",
            "RETURN_PY",
        }:
            if room not in ROOMS:
                fail("此角色須綁定石房")
            if (
                role == "RETURN_LF"
                and room != "LF"
                or role == "RETURN_PY"
                and room != "PY"
            ):
                fail("退石角色與石房不一致")
            if role == "INTERNAL_TRANSFER" and room != "GEM_FACTORY":
                fail("內調經辦須有寶石廠範圍")
        elif room:
            fail("此角色不應隱含石房，兼任請另外綁定ROOM")
        key = (user.id, role, room)
        if key in seen:
            fail("重複個人角色綁定")
        seen.add(key)
        expiration = None
        if b.get("expires_at"):
            try:
                expiration = datetime.fromisoformat(b["expires_at"])
                expiration = (
                    expiration.replace(tzinfo=timezone.utc)
                    if expiration.tzinfo is None
                    else expiration.astimezone(timezone.utc)
                )
            except (ValueError, TypeError):
                fail("代理期限不正確")
            if expiration <= utcnow():
                fail("代理期限須晚於現在")
        new.append((key, expiration))
    primary_rooms = {}
    for (user_id, role, room), expiration in new:
        if role == "ROOM" and expiration is None:
            primary_rooms.setdefault(user_id, set()).add(room)
    if any(len(rooms) > 1 for rooms in primary_rooms.values()):
        fail("個人只可有一個無期限所屬石房；跨石房代理須明確填有效期限")
    for old in existing_bindings:
        old.active = False
    for (user_id, role, room), expiration in new:
        old = next(
            (
                b
                for b in existing_bindings
                if (b.user_id, b.role, b.room) == (user_id, role, room)
            ),
            None,
        )
        if old:
            old.active = True
            old.expires_at = expiration
        else:
            db.session.add(
                WorkBinding(
                    user_id=user_id,
                    role=role,
                    room=room,
                    active=True,
                    expires_at=expiration,
                )
            )
    for role, uid in value.get("buyer_routes", {}).items():
        if role not in set(BUYERS.values()) or (
            uid is not None and (uid, role, "") not in seen
        ):
            fail("石種派單須對應同角色的具名買手")
        if uid and account_set(db.session.get(User, uid)) == "UAT":
            fail("請配置正式買手；UAT會自動對應同名uat_帳號")
    for key, role in [
        ("boss_id", "BOSS_APPROVER"),
        ("final_id", "FINAL_APPROVER"),
        ("hk_closer_id", "HK_CLOSER"),
    ]:
        if value.get(key) is not None and (value[key], role, "") not in seen:
            fail("審批／香港本人必須先綁定相應角色")
        if value.get(key) and account_set(db.session.get(User, value[key])) == "UAT":
            fail("請配置正式批准人；UAT會自動對應同名uat_帳號")
    if value.get("boss_id") and value.get("boss_id") == value.get("final_id"):
        fail("老闆與審批主管必須是獨立具名帳號")
    signatures = value.get("signature_sites", policy()["signature_sites"])
    for category in CATEGORIES:
        sites = signatures.get(category)
        if (
            not isinstance(sites, list)
            or not sites
            or len(set(sites)) != len(sites)
            or not set(sites).issubset(ROOMS)
        ):
            fail("必簽矩陣不正確")
    clean = {
        **deepcopy(value),
        "coefficient": str(coefficient),
        "currency_precision": precision,
        "reminder_days": reminder,
        "max_file_mb": limit,
        "signature_sites": signatures,
        "term_ranges": ranges,
    }
    db.session.add(
        WorkPolicy(
            version=version + 1,
            effective_from=effective,
            actor_id=g.user.id,
            data=clean,
        )
    )
    from ..services.audit import record

    record(
        g.user.id,
        "V1_CONFIGURATION",
        "roles",
        None,
        new={
            "version": version + 1,
            "effective_from": effective.isoformat(),
            "policy": clean,
            "bindings": assignments,
        },
    )
    db.session.commit()
    return ok({"version": version + 1})


@api.post("/work-orders")
@require_permission("procurement.read")
def create_work_order():
    d = body()
    key = command_key()
    fingerprint = intent(d, None)
    cached = previous(key, fingerprint)
    if cached:
        return ok(cached)
    room = text(d, "demand_room")
    if (
        room not in ROOMS
        or admin(g.user)
        or not any(
            b.role in {"ROOM", "REQUESTER"} and b.room == room for b in bindings(g.user)
        )
    ):
        fail("須由獲授權的需求石房個人建立；管理員只能配置", 403)
    if type(d.get("expected_version")) is not int or d["expected_version"] != 0:
        fail("新工單expected_version須為整數0", 409)
    p = policy_for_user(g.user)
    order = WorkOrder(
        number=("UAT-WO-" if account_set(g.user) == "UAT" else "WO-")
        + date.today().strftime("%Y%m%d")
        + "-"
        + uuid4().hex[:8].upper(),
        title=text(d, "title", limit=200),
        source_reference=text(d, "source_reference", False, 100),
        creator_id=g.user.id,
        status="DRAFT",
        policy=p,
        data={
            "demand_room": room,
            "customer": text(d, "customer", False),
            "style": text(d, "style", False),
            "required_date": text(d, "required_date", False),
            "prd_version": "1.0",
            "account_set": account_set(g.user),
        },
    )
    db.session.add(order)
    db.session.flush()
    values = d.get("lines")
    if not isinstance(values, list) or not 1 <= len(values) <= 100:
        fail("請填寫1至100條需求明細")
    buyer_ids = set()
    for value in values:
        if not isinstance(value, dict):
            fail("需求明細須為物件")
        references = value.get("demand_references", [])
        if not isinstance(references, list) or len(references) > 50:
            fail("客戶／柯打／款號來源格式不正確")
        refs = [
            {
                k: text(r, k, False, 120)
                for k in ["customer", "order_reference", "style_reference"]
            }
            for r in references
        ]
        auxiliary = (
            number(value["auxiliary_quantity"], True)
            if value.get("auxiliary_quantity") not in (None, "")
            else None
        )
        auxiliary_unit = text(value, "auxiliary_unit", auxiliary is not None, 30)
        category = text(value, "category")
        stone = text(value, "stone_type")
        if category not in CATEGORIES:
            fail("石料類別不正確")
        role = (
            "BUYER_CRYSTAL"
            if stone.upper() in {"PERIDOT", "AQUAMARINE", "橄欖石", "海藍寶"}
            else BUYERS.get(category)
        )
        buyer = p["buyer_routes"].get(role) if role else None
        if buyer:
            buyer_ids.add(buyer)
        db.session.add(
            WorkLine(
                order_id=order.id,
                category=category,
                stone_type=stone,
                description=text(value, "description", limit=500),
                quantity=number(value.get("quantity")),
                unit=text(value, "unit", limit=30),
                demand_room=room,
                buyer_id=buyer,
                data={
                    **{
                        k: text(value, k, False)
                        for k in [
                            "shape",
                            "size",
                            "grade",
                            "specification",
                            "customer",
                            "style",
                            "source_line",
                            "source_notes",
                        ]
                    },
                    "demand_references": refs,
                    "auxiliary_quantity": str(auxiliary)
                    if auxiliary is not None
                    else None,
                    "auxiliary_unit": auxiliary_unit,
                },
            )
        )
    named = {
        "BOSS_APPROVER": p.get("boss_id"),
        "FINAL_APPROVER": p.get("final_id"),
        "HK_CLOSER": p.get("hk_closer_id"),
    }
    for b in rows(WorkBinding, active=True):
        u = db.session.get(User, b.user_id)
        if (
            not live(b)
            or not u.is_active
            or admin(u)
            or not case_account_matches(order, u)
        ):
            continue
        if b.role in set(BUYERS.values()) and b.user_id not in buyer_ids:
            continue
        if b.role in named and b.user_id != named[b.role]:
            continue
        db.session.add(
            WorkGrant(
                order_id=order.id,
                user_id=b.user_id,
                role=b.role,
                room=b.room,
                expires_at=b.expires_at,
            )
        )
    db.session.flush()
    flow = Workflow(order, g.user)
    flow.sync_tasks()
    db.session.flush()
    event(
        order,
        g.user,
        "CREATE",
        {"source_reference": order.source_reference, "policy_version": p["version"]},
    )
    result = flow.public()
    return ok(save_command(flow, key, fingerprint, result), 201)


def pool_archive_filter(scope):
    value = request.args.get("archived", "false" if scope == "mine" else None)
    if value not in {None, "true", "false"}:
        fail("歸檔分類不正確")
    return None if value is None else value == "true"


@api.get("/work-orders")
@require_permission("procurement.read")
@list_snapshot
def list_work_orders():
    from ..services.order_pool_scope import related, may_browse

    pool_scope = request.args.get("scope", "mine")
    if pool_scope not in {"mine", "all"}:
        fail("工單範圍不正確")
    from ..services.work_order_deletion import can_delete
    from ..services.work_order_archiving import archived, public as archive_public
    from ..services.work_order_archiving import COMPLETED
    from ..services import work_pool

    work_pool.validate(request.args)
    archive_filter = pool_archive_filter(pool_scope)
    phase = request.args.get("phase")
    if phase and phase not in {p["id"] for p in work_pool.PHASES}:
        fail("流程階段不正確")
    view = request.args.get("view", "")
    if view not in {"", "page", "filters"}:
        fail("列表模式不正確")
    try:
        page = max(1, int(request.args.get("page", 1)))
        size = min(100, max(1, int(request.args.get("per_page", 20))))
    except ValueError:
        fail("分頁格式不正確")
    query = (
        db.select(WorkOrder)
        .where(WorkOrder.status != "DELETED")
        .order_by(WorkOrder.created_at.desc(), WorkOrder.id)
    )
    if not g.user.is_active or (not admin(g.user) and not bindings(g.user)):
        query = query.where(db.false())
    elif not admin(g.user):
        account = WorkOrder.data["account_set"].as_string()
        query = query.where(
            db.or_(account.is_(None), account == "", account == account_set(g.user))
        )
    if archive_filter is not None:
        marker = db.func.coalesce(WorkOrder.data["pool_archive"].as_string(), "")
        filed = db.or_(
            WorkOrder.status.in_(COMPLETED),
            marker.notin_(["", "{}", "null", "false", "0", "[]"]),
        )
        query = query.where(filed if archive_filter else ~filed)
    if pool_scope == "mine":
        query = query.where(
            db.or_(
                WorkOrder.creator_id == g.user.id,
                WorkOrder.id.in_(
                    db.select(WorkTask.order_id).where(WorkTask.user_id == g.user.id)
                ),
                WorkOrder.id.in_(
                    db.select(WorkGrant.order_id).where(WorkGrant.user_id == g.user.id)
                ),
            )
        )
    search = request.args.get("search", "").strip()[:200]
    if search:
        query = query.where(
            db.or_(
                WorkOrder.title.contains(search, autoescape=True),
                WorkOrder.number.contains(search, autoescape=True),
                WorkOrder.source_reference.contains(search, autoescape=True),
                WorkOrder.id.in_(
                    db.select(WorkLine.order_id).where(
                        WorkLine.description.contains(search, autoescape=True)
                    )
                ),
            )
        )
    if request.args.get("status"):
        query = query.where(WorkOrder.status == request.args["status"])
    stage = request.args.get("stage", "")
    if stage and stage not in {
        "QUOTATION",
        "PRE_APPROVAL_PENDING",
        "FINAL_APPROVAL_PENDING",
        "PURCHASE_AUTHORIZED",
        "RECEIVING",
        "INVOICE_WAITING",
        "INVOICE_REVIEW",
        "RETURN_PENDING",
        "EXCEPTION",
    }:
        fail("階段篩選不正確")
    # A plain or text-searched page needs no summaries from outside that page.
    derived = (
        "po",
        "creator",
        "handler",
        "processor",
        "state",
        "category",
        "method",
        "supplier",
        "difference",
        "created_from",
        "created_to",
        "closed_from",
        "closed_to",
    )
    total = None
    if view == "page" and not (
        stage or phase or any(request.args.get(k) for k in derived)
    ):
        total = db.session.scalar(
            db.select(db.func.count()).select_from(
                query.with_only_columns(WorkOrder.id).order_by(None).subquery()
            )
        )
        query = query.offset((page - 1) * size).limit(size)
    result = []
    orders = list(db.session.scalars(query))
    set_orders(orders, selective_resources=bool(view))
    if view:
        resource_rows, closed_times, line_types, packet_choices, differences = (
            work_pool.pool_cells(orders)
        )
    for order in orders:
        if not may_browse(order, g.user):
            continue
        if archive_filter is not None and archived(order) != archive_filter:
            continue
        flow = Workflow(order, g.user)
        g.browse_order_pool = True
        if stage == "RETURN_PENDING" and not any(
            r.status in {"IN_TRANSIT", "PARTIALLY_CONFIRMED"}
            for r in flow.resources("RETURN")
        ):
            continue
        if stage == "EXCEPTION" and not flow.differences():
            continue
        if stage and stage not in {"RETURN_PENDING", "EXCEPTION"}:
            matched = any(p.status == stage for p in flow.packets)
            if order.data.get("flow_kind") == "STEP1_INQUIRY" and stage in {
                "PRE_APPROVAL_PENDING",
                "FINAL_APPROVAL_PENDING",
                "PURCHASE_AUTHORIZED",
            }:
                from ..services import inquiry_approvals as approval

                matched = (
                    order.status == "PURCHASE_AUTHORIZED"
                    if stage == "PURCHASE_AUTHORIZED"
                    else any(
                        (
                            d := approval.current(
                                order,
                                p,
                                "A" if stage == "PRE_APPROVAL_PENDING" else "B",
                            )
                        )
                        and d.status == "PENDING"
                        for p in flow.packets
                    )
                )
            if not matched:
                continue
        current_phase = (
            work_pool.workflow_phase(order) if phase or view != "filters" else None
        )
        if phase and current_phase != phase:
            continue
        summary = (
            work_pool.summary(
                order,
                flow,
                resource_rows[order.id],
                closed_times.get(order.id),
                line_types[order.id],
                packet_choices[order.id],
            )
            if view
            else work_pool.summary(order, flow)
        )
        if view == "filters":
            result.append({**summary, "source_reference": order.source_reference})
            continue
        fields = (
            {
                "id": order.id,
                "number": order.number,
                "title": order.title,
                "source_reference": order.source_reference,
                "version": order.version,
                "status": order.status,
                "created_at": order.created_at.isoformat(),
            }
            if view
            else serialize(order)
        )
        mine = pool_scope == "mine" or related(order, g.user)
        result.append(
            {
                **fields,
                **summary,
                **({} if view else archive_public(order, g.user)),
                "phase": current_phase,
                "read_only": not mine,
                "can_delete": can_delete(order, g.user),
                "line_count": len(line_types[order.id]) if view else len(flow.lines),
                "open_differences": differences.get(order.id, 0)
                if view
                else len(flow.differences()),
            }
        )
    if view == "filters":
        from ..services.supplier_directory import names

        return ok(
            {
                "filters": work_pool.facets(result),
                "supplier_names": names(g.user)
                if admin(g.user) or bindings(g.user)
                else [],
            }
        )
    options = {} if view else work_pool.facets(result)
    result = [item for item in result if work_pool.matches(item, request.args)]
    # Scope is applied before pagination; no unauthorised totals are exposed.
    return ok(
        {
            "items": result
            if total is not None
            else result[(page - 1) * size : page * size],
            "total": total if total is not None else len(result),
            "page": page,
            "per_page": size,
            "filters": options,
        }
    )


@api.post("/work-orders/bulk-delete")
@require_permission("procurement.read")
def bulk_delete_work_orders():
    from ..services.work_order_deletion import validate_delete, delete_order

    d = body()
    key = command_key()
    fingerprint = intent({"operation": "bulk-delete", **d}, None)
    values = d.get("orders")
    if not isinstance(values, list) or not 1 <= len(values) <= 100:
        fail("請選擇1至100張工單")
    if any(
        not isinstance(v, dict)
        or not isinstance(v.get("id"), str)
        or type(v.get("expected_version")) is not int
        for v in values
    ):
        fail("工單清單須包含工單ID及整數版次")
    ids = [v["id"] for v in values]
    if len(set(ids)) != len(ids):
        fail("工單不可重複選擇")
    cached = db.session.scalar(
        db.select(WorkCommand).filter_by(actor_id=g.user.id, key=key)
    )
    if cached and cached.intent_hash != fingerprint:
        fail("相同冪等鍵不能代表不同操作", 409, "IDEMPOTENCY_CONFLICT")
    orders = []
    for value in values:
        order = db.session.get(WorkOrder, value["id"])
        if not order:
            fail("找不到工單", 404)
        if cached:
            if not admin(g.user) and (
                order.creator_id != g.user.id or not case_account_matches(order, g.user)
            ):
                fail("目前已無權限回放刪除結果", 403)
        else:
            flow = Workflow(order, g.user)
            flow.readable()
            validate_delete(order, g.user)
            guard_version(flow, value)
        orders.append(order)
    if cached:
        return ok(cached.result["response"])
    for order in orders:
        delete_order(order, g.user)
    result = {"deleted": len(orders), "ids": ids}
    return ok(save_command(Workflow(orders[0], g.user), key, fingerprint, result))


@api.post("/work-orders/bulk-archive")
@api.post("/work-orders/bulk-unarchive")
@require_permission("procurement.read")
def bulk_archive_work_orders():
    from ..services.work_order_archiving import validate_archive, archive_order

    undo = request.path.endswith("/bulk-unarchive")
    d = body()
    key = command_key()
    fingerprint = intent(
        {**d, "operation": "bulk-unarchive" if undo else "bulk-archive"}, None
    )
    values = d.get("orders")
    if not isinstance(values, list) or not 1 <= len(values) <= 100:
        fail("請選擇1至100張工單")
    if any(
        not isinstance(v, dict)
        or not isinstance(v.get("id"), str)
        or type(v.get("expected_version")) is not int
        for v in values
    ):
        fail("工單清單須包含工單ID及整數版次")
    ids = [v["id"] for v in values]
    if len(set(ids)) != len(ids):
        fail("工單不可重複選擇")
    cached = previous(key, fingerprint)
    flows = []
    for value in values:
        flow = load(value["id"])
        if (
            admin(g.user)
            or flow.order.creator_id != g.user.id
            or not case_account_matches(flow.order, g.user)
        ):
            fail("僅工單發起人可歸檔本人已完成的工單", 403)
        if not cached:
            validate_archive(flow.order, g.user, undo)
            guard_version(flow, value)
        flows.append(flow)
    if cached:
        return ok(cached)
    for flow in flows:
        archive_order(flow.order, g.user, undo)
    return ok(
        save_command(
            flows[0],
            key,
            fingerprint,
            {"unarchived" if undo else "archived": len(flows), "ids": ids},
        )
    )


@api.get("/work-orders/<oid>")
@require_permission("procurement.read")
@list_snapshot
def get_work_order(oid):
    g.browse_order_pool = True
    flow = load(oid)
    set_orders([flow.order])
    if (
        request.args.get("document") == "1"
        and flow.order.data.get("flow_kind") == "STEP1_INQUIRY"
    ):
        from ..services.inquiry_document import document

        result = document(flow.order)
    else:
        result = flow.public()
    from ..services.work_order_archiving import public as archive_public

    if request.args.get("document") != "1":
        result.update(archive_public(flow.order, g.user))
    from ..services.order_pool_scope import related

    result["read_only"] = request.args.get("document") == "1" or not related(
        flow.order, g.user
    )
    event(flow.order, g.user, "READ", {"request_path": request.path})
    db.session.commit()
    return ok(result)


@api.post("/work-orders/<oid>/commands")
@require_permission("procurement.read")
def run_work_command(oid):
    d = body()
    key = command_key()
    fingerprint = intent(d, oid)
    flow = load(oid)
    cached = previous(key, fingerprint)
    if cached:
        return ok(cached)
    try:
        guard_version(flow, d)
        flow.run(
            d.get("action"),
            {k: v for k, v in d.items() if k not in {"action", "expected_version"}},
        )
        db.session.flush()
        result = {
            "id": flow.order.id,
            "version": flow.order.version,
            "status": flow.order.status,
        }
        return ok(save_command(flow, key, fingerprint, result))
    except APIError as error:
        db.session.rollback()
        order = db.session.get(WorkOrder, oid)
        event(
            order,
            g.user,
            "REJECTED",
            {"action": d.get("action"), "code": error.code, "reason": error.message},
        )
        db.session.commit()
        g.v1_rejection_recorded = True
        raise


@api.post("/work-orders/<oid>/assign")
@require_permission("admin.settings")
def assign_work(oid):
    flow = load(oid)
    d = body()
    key = command_key()
    fingerprint = intent(d, oid)
    if flow.order.data.get("flow_kind") == "STEP1_INQUIRY":
        fail("查詢接收石房由發起人在草稿／撤回後選擇，再正式提交派發", 409)
    cached = previous(key, fingerprint)
    if cached:
        return ok(cached)
    guard_version(flow, d)
    if flow.order.status in FINAL:
        fail("已結案不可重派", 409)
    target_id = d.get("user_id") if d.get("role") else d.get("buyer_id")
    target = db.session.get(User, target_id) if isinstance(target_id, int) else None
    if (
        not target
        or not target.is_active
        or not case_account_matches(flow.order, target)
    ):
        fail("須指派同一正式／UAT帳號套組的有效人員", 422)
    if d.get("role"):
        role = d.get("role")
        uid = d.get("user_id")
        room = d.get("room") or ""
        if role not in ROLES or role in BUYERS.values():
            fail("買手請透過需求明細受控指派；其他角色須明確指定")
        bound = next(
            (
                b
                for b in rows(
                    WorkBinding, user_id=uid, role=role, room=room, active=True
                )
                if live(b)
            ),
            None,
        )
        if not bound or admin(db.session.get(User, uid)):
            fail("未綁定相應具名角色／石房，不能指派")
        existing = rows(WorkGrant, order_id=oid, role=role, room=room)
        for old in existing:
            old.expires_at = utcnow()
        same = next((old for old in existing if old.user_id == uid), None)
        if same:
            same.expires_at = bound.expires_at
        else:
            db.session.add(
                WorkGrant(
                    order_id=oid,
                    user_id=uid,
                    role=role,
                    room=room,
                    expires_at=bound.expires_at,
                )
            )
        flow.order.version += 1
        event(
            flow.order,
            g.user,
            "REASSIGN_FUTURE_TASK",
            {"role": role, "user_id": uid, "room": room, "reason": text(d, "remarks")},
        )
        db.session.flush()
        flow.sync_tasks()
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, flow.public()))
    line = flow.line(d.get("line_id"))
    uid = d.get("buyer_id")
    if flow.planned(line):
        fail("已正式拆單，買手變更須受控處理既有單據", 409)
    matching = [
        b
        for b in rows(WorkBinding, user_id=uid, active=True)
        if live(b) and b.role in set(BUYERS.values())
    ]
    if not matching:
        fail("須選擇已綁定買手角色的個人")
    line.buyer_id = uid
    for b in matching:
        if not rows(WorkGrant, order_id=oid, user_id=uid, role=b.role, room=b.room):
            db.session.add(
                WorkGrant(
                    order_id=oid,
                    user_id=uid,
                    role=b.role,
                    room=b.room,
                    expires_at=b.expires_at,
                )
            )
    flow.order.version += 1
    event(
        flow.order,
        g.user,
        "ASSIGN",
        {"line_id": line.id, "buyer_id": uid, "reason": text(d, "remarks")},
    )
    db.session.flush()
    flow.sync_tasks()
    db.session.flush()
    return ok(save_command(flow, key, fingerprint, flow.public()))


@api.get("/work-tasks")
@require_permission("procurement.read")
@list_snapshot
def list_work_tasks():
    topic = None
    monitor = request.args.get("scope") == "all"
    if request.args.get("scope") not in {None, "mine", "all"}:
        fail("不支援的待辦範圍", 400)
    if monitor and not admin(g.user):
        fail("僅管理員可查閱跨人員待辦", 403, "WORKSPACE_SCOPE")
    if request.args.get("workspace"):
        from ..services.work_navigation import workspace

        topic = workspace(g.user, request.args["workspace"])
    result = []
    filters = (
        {"status": "OPEN"}
        if (topic or monitor) and admin(g.user)
        else {"user_id": g.user.id, "status": "OPEN"}
    )
    tasks = rows(WorkTask, **filters)
    orders = (
        list(
            db.session.scalars(
                db.select(WorkOrder).where(
                    WorkOrder.id.in_({t.order_id for t in tasks})
                )
            )
        )
        if tasks
        else []
    )
    set_orders(orders)
    from ..services.work_tasks import actionable_tasks

    result.extend(actionable_tasks(tasks, topic, details=True))
    # Derive missing owner handoffs for both new and existing orders, without writes on GET.
    from ..services import inquiries as inquiry, inquiry_owner_tasks as owner_tasks

    query = db.select(WorkOrder).where(WorkOrder.status.in_(owner_tasks.STATUSES))
    if topic and not (set(owner_tasks.TOPICS) | {"billing_finish_check"}).intersection(
        topic["commands"]
    ):
        query = query.where(False)
    if not ((topic or monitor) and admin(g.user)):
        query = query.where(
            db.or_(
                WorkOrder.creator_id == g.user.id,
                WorkOrder.id.in_(
                    db.select(OrderPacket.order_id).where(
                        OrderPacket.buyer_id == g.user.id
                    )
                ),
            )
        )
    for order in db.session.scalars(query):
        if not inquiry.is_inquiry(order):
            continue
        actors = owner_tasks.participants(order) if admin(g.user) else [g.user]
        for actor in actors:
            if (
                not actor.is_active
                or admin(actor)
                or not case_account_matches(order, actor)
            ):
                continue
            for action, task_label, quantities, target_id in owner_tasks.handoffs(
                order, actor
            ):
                if topic and action not in topic["commands"]:
                    continue
                stamp = order.updated_at.isoformat()
                if action == "external_start":
                    from ..services import internal_sourcing as internal

                    stamps = [
                        r.data.get("checked_at")
                        for c in internal.cases(order)
                        for r in internal.checks(order, c)
                    ]
                    stamps += [
                        c.data.get("completed_at") for c in internal.cases(order)
                    ]
                    stamp = max(
                        (s for s in stamps if s), default=order.created_at.isoformat()
                    )
                waiting = max(
                    0,
                    (
                        utcnow()
                        - datetime.fromisoformat(stamp).replace(tzinfo=timezone.utc)
                    ).days,
                )
                task_prefix = "external-start" if action == "external_start" else action
                result.append(
                    {
                        "id": f"{task_prefix}:{target_id}:{order.data.get('round', 1)}",
                        "order_id": order.id,
                        "user_id": actor.id,
                        "action": action,
                        "target_id": target_id,
                        "room": "",
                        "status": "OPEN",
                        "label": task_label,
                        "number": order.number,
                        "title": order.title,
                        "order_status": order.status,
                        "started_at": stamp,
                        "waiting_days": waiting,
                        "overdue": waiting >= order.policy["reminder_days"],
                        "assignee": actor.display_name,
                        "task_items": [
                            {
                                "line_id": line.id,
                                "index": i,
                                "stone_type": line.stone_type,
                                "description": line.description,
                                "size": line.data.get("size", ""),
                                "shape": line.data.get("shape", ""),
                                "grade": line.data.get("grade", ""),
                                "quantity": str(quantities[line.id]),
                                "unit": line.unit,
                            }
                            for i, line in enumerate(inquiry.lines(order), 1)
                            if line.id in quantities
                        ],
                    }
                )
    from ..services.inquiry_fulfilment import pending_handler_tasks

    result.extend(
        pending_handler_tasks(
            g.user,
            result,
            topic["commands"] if topic else None,
            monitor or bool(topic and admin(g.user)),
        )
    )
    from ..services.work_navigation import workspaces

    spaces = workspaces(g.user)
    order_ids = {item["order_id"] for item in result}
    po_by_order = (
        dict(
            db.session.execute(
                db.select(WorkOrder.id, WorkOrder.source_reference).where(
                    WorkOrder.id.in_(order_ids)
                )
            ).all()
        )
        if order_ids
        else {}
    )
    for item in result:
        item["source_reference"] = po_by_order.get(item["order_id"]) or ""
        item["workspace_ids"] = [
            s["id"] for s in spaces if item["action"] in s["commands"]
        ]
        if item["action"] in {
            "approval_a",
            "approval_b",
            "approval_submit_a",
            "approval_submit_b",
        }:
            from ..services import inquiry_approvals as approvals

            packet = db.session.get(OrderPacket, item["target_id"])
            order = db.session.get(WorkOrder, item["order_id"])
            names = approvals.labels(order, packet)
            stage = "A" if item["action"].endswith("_a") else "B"
            item["label"] = (
                "提交工單給" if item["action"].startswith("approval_submit_") else ""
            ) + names[stage]
        if item["action"] in {"invoice_upload", "invoice_correct", "billing_register"}:
            item["label"] = "登記發票及核銷分攤"
        if item["action"] == "approval":
            packet = db.session.get(OrderPacket, item["target_id"])
            category = (
                "boss"
                if packet and packet.status == "PRE_APPROVAL_PENDING"
                else "final"
            )
            item["workspace_ids"] = [s["id"] for s in spaces if s["id"] == category]
    return ok({"items": result, "scope": "all" if monitor else "mine"})


def file_directory():
    return (
        Path(
            current_app.config.get(
                "ATTACHMENT_DIR", Path(current_app.instance_path) / "attachments"
            )
        )
        / "prd-v1"
    )


def validate_file(name, content, limit):
    suffix = Path(name).suffix.lower()
    allowed = {
        ".pdf",
        ".png",
        ".jpg",
        ".jpeg",
        ".txt",
        ".doc",
        ".xls",
        ".ppt",
        ".docx",
        ".xlsx",
        ".pptx",
    }
    if suffix not in allowed or not content or len(content) > limit * 1024 * 1024:
        fail("文件類型不支援、空檔或超過設定大小")
    valid = False
    if suffix == ".pdf":
        valid = content.startswith(b"%PDF-")
    elif suffix == ".png":
        valid = content.startswith(b"\x89PNG\r\n\x1a\n")
    elif suffix in {".jpg", ".jpeg"}:
        valid = content.startswith(b"\xff\xd8\xff")
    elif suffix == ".txt":
        valid = b"\x00" not in content
    elif suffix in {".doc", ".xls", ".ppt"}:
        valid = content.startswith(bytes.fromhex("d0cf11e0a1b11ae1"))
    else:
        try:
            with zipfile.ZipFile(BytesIO(content)) as archive:
                infos = archive.infolist()
                names = {i.filename for i in infos}
                prefix = {".docx": "word/", ".xlsx": "xl/", ".pptx": "ppt/"}[suffix]
                valid = (
                    "[Content_Types].xml" in names
                    and any(n.startswith(prefix) for n in names)
                    and len(infos) <= 2000
                    and sum(i.file_size for i in infos) <= limit * 1024 * 1024 * 20
                    and not any(
                        ".." in Path(i.filename).parts
                        or i.filename.startswith(("/", "\\"))
                        or "vbaProject" in i.filename
                        for i in infos
                    )
                )
        except zipfile.BadZipFile:
            pass
    if not valid:
        fail("文件內容與副檔名不符或包含不允許的內容")
    return suffix


@api.post("/work-orders/<oid>/files")
@require_permission("procurement.read")
def upload_work_file(oid):
    flow = load(oid)
    if flow.order.status in FINAL:
        fail("已結案文件不可改動", 409)
    if (
        admin(g.user)
        or not flow.grants()
        or all(gr.role == "AUDITOR" for gr in flow.grants())
    ):
        fail("未獲本案附件提交權限", 403)
    try:
        expected = int(request.form.get("expected_version", ""))
    except ValueError:
        fail("須提供expected_version")
    key = command_key()
    f = request.files.get("file")
    if not f:
        fail("請選擇文件")
    # Strip both Windows and POSIX path components, without trusting a path from client.
    name = f.filename.replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not name or len(name) > 255:
        fail("檔名不正確")
    content = f.read(flow.order.policy["max_file_mb"] * 1024 * 1024 + 1)
    suffix = validate_file(name, content, flow.order.policy["max_file_mb"])
    purpose = request.form.get("purpose", "")
    if purpose not in {
        "SOURCE",
        "INVENTORY",
        "SUPPLY",
        "A",
        "B",
        "QUOTE",
        "DELIVERY",
        "RECEIPT",
        "WAREHOUSE",
        "RETURN",
        "INVOICE",
        "SUPPLEMENT",
    }:
        fail("附件用途不正確")
    room_only = all(gr.role in {"ROOM", "REQUESTER"} for gr in flow.grants())
    if room_only and purpose in {"A", "B", "QUOTE", "INVOICE"}:
        fail("石房角色不能提交商業審批文件", 403)
    fingerprint = intent(
        {
            "action": "FILE_UPLOAD",
            "sha256": sha256(content).hexdigest(),
            "name": name,
            "purpose": purpose,
            "supersedes_id": request.form.get("supersedes_id") or None,
        },
        oid,
    )
    cached = previous(key, fingerprint)
    if cached:
        return ok(cached, 201)
    guard_version(flow, {"expected_version": expected})
    identity = uuid4().hex
    storage_key = identity + suffix
    directory = file_directory()
    directory.mkdir(parents=True, exist_ok=True)
    (directory / storage_key).write_bytes(content)
    previous_id = request.form.get("supersedes_id") or None
    if previous_id:
        old = db.session.get(WorkFile, previous_id)
        if not old or old.order_id != oid:
            fail("更正來源不是本案文件")
    row = WorkFile(
        id=identity,
        order_id=oid,
        uploader_id=g.user.id,
        purpose=purpose,
        original_name=name,
        storage_key=storage_key,
        sha256=sha256(content).hexdigest(),
        size=len(content),
        supersedes_id=previous_id,
        status="QUARANTINED",
    )
    db.session.add(row)
    flow.order.version += 1
    event(
        flow.order,
        g.user,
        "FILE_QUARANTINED",
        {"file_id": identity, "sha256": row.sha256, "purpose": purpose},
    )
    db.session.flush()
    return ok(
        save_command(
            flow,
            key,
            fingerprint,
            {"file": serialize(row), "version": flow.order.version},
        ),
        201,
    )


@api.get("/work-file-review")
@require_permission("admin.settings")
def review_queue():
    return ok({"items": [serialize(f) for f in rows(WorkFile, status="QUARANTINED")]})


@api.post("/work-files/<fid>/review")
@require_permission("admin.settings")
def review_work_file(fid):
    row = db.session.get(WorkFile, fid)
    if not row:
        fail("找不到文件", 404)
    if row.status != "QUARANTINED":
        fail("文件已有檢查結果，不可覆寫", 409)
    d = body()
    status = d.get("status")
    if status not in {"READY", "REJECTED"}:
        fail("檢查結果不正確")
    order = db.session.get(WorkOrder, row.order_id)
    if order.status in FINAL:
        fail("已結案文件不可更改", 409)
    row.status = status
    row.reviewed_by_id = g.user.id
    row.review_note = text(d, "remarks")
    order.version += 1
    event(
        order,
        g.user,
        "FILE_REVIEW",
        {"file_id": fid, "status": status, "remarks": row.review_note},
    )
    db.session.commit()
    return ok(serialize(row))


@api.get("/work-files/<fid>/download")
@require_permission("procurement.read")
def download_work_file(fid):
    row = db.session.get(WorkFile, fid)
    if not row:
        fail("找不到文件", 404)
    flow = load(row.order_id)
    if not admin(g.user) and (
        row.status != "READY"
        or fid not in {f["id"] for f in flow.public(False)["files"]}
    ):
        fail("未獲附件存取權限或文件仍在隔離", 403)
    target = file_directory() / row.storage_key
    if not target.is_file() or sha256(target.read_bytes()).hexdigest() != row.sha256:
        fail("附件遺失或內容指紋不同，請聯絡管理員", 409, "FILE_INTEGRITY")
    event(flow.order, g.user, "FILE_READ", {"file_id": fid})
    db.session.commit()
    return send_file(target, as_attachment=True, download_name=row.original_name)


@api.get("/work-report.csv")
@require_permission("procurement.read")
@list_snapshot
def work_report():
    from ..services.order_pool_scope import related, may_browse
    from ..services.work_order_archiving import archived

    all_orders = request.args.get("scope") == "all"
    archive_filter = pool_archive_filter("all" if all_orders else "mine")
    stream = StringIO()
    writer = csv.writer(stream)
    writer.writerow(["工單", "標題", "狀態", "需求行", "未結差異", "生產單"])

    def safe(v):
        v = str(v or "")
        return "'" + v if v.startswith(("=", "+", "-", "@", "\t", "\r")) else v

    orders = list(
        db.session.scalars(
            db.select(WorkOrder)
            .where(WorkOrder.status != "DELETED")
            .order_by(WorkOrder.created_at.desc())
        )
    )
    set_orders(orders, selective_resources=True)
    # CSV needs a count, not every resource's commercial/history JSON payload.
    difference_counts = dict(
        db.session.execute(
            db.select(WorkResource.order_id, db.func.count())
            .where(WorkResource.kind == "DIFFERENCE", WorkResource.status == "OPEN")
            .group_by(WorkResource.order_id)
        ).all()
    )
    for order in orders:
        flow = Workflow(order, g.user)
        if not may_browse(order, g.user) or (
            not all_orders and not related(order, g.user)
        ):
            continue
        if archive_filter is not None and archived(order) != archive_filter:
            continue
        writer.writerow(
            [
                safe(order.number),
                safe(order.title),
                order.status,
                len(flow.lines),
                difference_counts.get(order.id, 0),
                safe(order.source_reference),
            ]
        )
        event(order, g.user, "EXPORT", {"format": "CSV"})
    db.session.commit()
    return Response(
        "\ufeff" + stream.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": 'attachment; filename="FACET-work-orders.csv"'},
    )
