"""Room inquiry, quantified direct/rework candidates and non-purchase closure."""

from .stone_units import same_unit

from datetime import date
from decimal import Decimal
from uuid import uuid4
from copy import deepcopy
from ..extensions import db
from ..models import User
from ..models.prd_v1 import (
    WorkOrder,
    WorkLine,
    WorkGrant,
    WorkResource,
    WorkTask,
    WorkNotification,
    utcnow,
)
from .prd_v1 import (
    ROOMS,
    CATEGORIES,
    admin,
    bindings,
    account_set,
    case_account_matches,
    policy_for_user,
    rows,
    text,
    number,
    fail,
    serialize,
    event,
    live,
)
from .audit import record

KIND = "STEP1_INQUIRY"
ACTIVE = {
    "INQUIRY",
    "INQUIRY_REPLIED",
    "INQUIRY_READY_TO_CLOSE",
    "INQUIRY_TO_PURCHASE",
    "INTERNAL_REVIEW",
}
EDITABLE = {"DRAFT", "WITHDRAWN", "REVISION_DRAFT"}
ITEM_FORM_FIELDS = (
    "shape",
    "size",
    "grade",
    "specification",
    "selling_price_text",
    "customer",
    "order_reference",
    "style",
    "order_date",
    "due_date",
    "request_note",
    "diamond_origin",
)


def form_date(data, key):
    value = text(data, key, False, 10)
    if value:
        try:
            if date.fromisoformat(value).isoformat() != value:
                raise ValueError
        except ValueError:
            fail("日期格式須為YYYY-MM-DD：" + key)
    return value


def is_inquiry(order):
    return order.data.get("flow_kind") == KIND


def room_grants(order, user):
    from .external_applications import STAGES

    if (
        order.status not in ACTIVE | STAGES | {"CLOSED_STOCK"}
        or not case_account_matches(order, user)
        or admin(user)
    ):
        return []
    mine = {(b.role, b.room) for b in bindings(user)}
    return [
        g
        for g in rows(WorkGrant, order_id=order.id, user_id=user.id)
        if g.role == "ROOM"
        and live(g)
        and (g.role, g.room) in mine
        and g.room in order.data.get("query_rooms", [])
    ]


def readable(order, user):
    from .order_pool_scope import read_only_browse

    if read_only_browse(order, user):
        return
    from .internal_sourcing import my_cases
    from .external_applications import visible

    if order.status == "DELETED":
        fail("找不到工單", 404)
    if admin(user):
        return
    if not case_account_matches(order, user):
        fail("正式與UAT工單分開授權", 403, "ASSIGNMENT_SCOPE")
    buyer = (
        order.status == "QUOTATION_READY"
        and any(line.buyer_id == user.id for line in lines(order))
        and any(
            b.role in {"BUYER_GEMS", "BUYER_CRYSTAL", "BUYER_DIAMOND"}
            for b in bindings(user)
        )
    )
    # A past assignment grants reading only, never a live role or command grant.
    participant = (
        user.is_active
        and bool(bindings(user))
        and order.status not in EDITABLE
        and bool(rows(WorkTask, order_id=order.id, user_id=user.id))
    )
    if (
        order.creator_id != user.id
        and not room_grants(order, user)
        and not my_cases(order, user)
        and not visible(order, user)
        and not buyer
        and not participant
    ):
        fail("沒有此查詢工單的權限，或工單已撤回", 403, "ASSIGNMENT_SCOPE")


def all_grants(order, user):
    from .internal_sourcing import my_cases
    from .inquiry_approvals import reader as approval_reader

    roles = {case.data["role"] for case in my_cases(order, user)}
    from .external_applications import visible
    from .inquiry_fulfilment import STAGES as fulfilment_stages
    from .inquiry_billing import STAGES as billing_stages

    if (
        visible(order, user)
        or approval_reader(order, user)
        or order.status == "QUOTATION_READY"
        or order.status in fulfilment_stages | billing_stages
    ):
        return [
            g
            for g in rows(WorkGrant, order_id=order.id, user_id=user.id)
            if live(g)
            and any(b.role == g.role and b.room == g.room for b in bindings(user))
        ]
    return room_grants(order, user) + [
        g
        for g in rows(WorkGrant, order_id=order.id, user_id=user.id)
        if g.role in roles and live(g)
    ]


def owner(order, user):
    if admin(user) or order.creator_id != user.id:
        fail("只可由工單發起人操作", 403, "ASSIGNMENT_SCOPE")


def lines(order):
    by_id = {line.id: line for line in rows(WorkLine, order_id=order.id)}
    return [by_id[k] for k in order.data.get("item_ids", []) if k in by_id]


def replies(order):
    if order.status == "REVISION_DRAFT":
        return []
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="INQUIRY_REPLY")
        if r.data.get("round") == order.data.get("round", 0)
        and r.status not in {"SUPERSEDED", "WITHDRAWN"}
    ]


def offers(order):
    from .internal_sourcing import received_offers

    return [
        {
            **offer,
            "reply_id": r.id,
            "line_id": r.line_id,
            "room": r.data["room"],
            "actor_id": r.actor_id,
        }
        for r in replies(order)
        for offer in r.data.get("offers", [])
    ] + received_offers(order)


def allocations(order):
    if order.status == "REVISION_DRAFT":
        return []
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="INQUIRY_ALLOCATION")
        if r.status == "CONFIRMED" and r.data.get("round") == order.data.get("round", 0)
    ]


def coverage(order):
    candidates = offers(order)
    selected = allocations(order)
    result = []
    for line in lines(order):
        found = [o for o in candidates if o["line_id"] == line.id]
        total = sum((number(o["quantity"]) for o in found), Decimal(0))
        confirmed = sum(
            (r.quantity for r in selected if r.line_id == line.id), Decimal(0)
        )
        kinds = {o["kind"] for o in found} | {
            a.data["offer_snapshot"]["kind"]
            for a in selected
            if a.line_id == line.id and a.data.get("carried_from")
        }
        status = (
            "MIXED"
            if len(kinds) > 1
            else next(iter(kinds))
            if kinds
            else "NONE"
            if line_complete(order, line.id)
            else "WAITING"
        )
        legacy = any(
            r.line_id == line.id
            and r.data["result"] == "HAVE"
            and not r.data.get("offers")
            for r in replies(order)
        )
        result.append(
            {
                "line_id": line.id,
                "status": "LEGACY_HAVE" if not found and legacy else status,
                "offered_quantity": str(total),
                "confirmed_quantity": str(confirmed),
                "gap": str(max(Decimal(0), line.quantity - confirmed)),
                "fully_covered": confirmed == line.quantity,
            }
        )
    return result


def line_complete(order, line_id):
    return {r.data["room"] for r in replies(order) if r.line_id == line_id} == set(
        required_rooms(order, line_id)
    )


def required_rooms(order, line_id):
    return order.data.get("room_targets", {}).get(
        line_id, order.data.get("query_rooms", [])
    )


def room_lines(order, room):
    return [line for line in lines(order) if room in required_rooms(order, line.id)]


def update_status(order):
    from . import internal_sourcing as internal

    state = coverage(order)
    if internal.started(order):
        if (
            state
            and all(s["fully_covered"] for s in state)
            and not internal.pending(order)
            and not internal.purchase_requests(order)
        ):
            order.status = "INQUIRY_READY_TO_CLOSE"
        elif internal.cases(order) and not internal.pending(order):
            order.status = "INQUIRY_TO_PURCHASE"
        else:
            order.status = "INTERNAL_REVIEW"
        return
    if (
        state
        and all(s["fully_covered"] for s in state)
        and completed_rooms(order) == set(order.data["query_rooms"])
    ):
        order.status = "INQUIRY_READY_TO_CLOSE"
    elif completed_rooms(order) == set(order.data["query_rooms"]):
        order.status = (
            "INQUIRY_TO_PURCHASE"
            if any(
                number(s["offered_quantity"], True) < line.quantity
                for s, line in zip(state, lines(order))
            )
            else "INQUIRY_REPLIED"
        )
    else:
        order.status = "INQUIRY"


def completed_rooms(order):
    counts = {room: 0 for room in order.data.get("query_rooms", [])}
    for r in replies(order):
        counts[r.data["room"]] = counts.get(r.data["room"], 0) + 1
    return {
        room
        for room, count in counts.items()
        if count == len(room_lines(order, room)) and count > 0
    }


def log(order, user, action, data):
    event(order, user, action, data)
    record(
        user.id,
        action,
        "work_inquiry",
        None,
        new={"order_id": order.id, "number": order.number, **data},
    )


def notify(order, users, title, message):
    # Task assignment notifications are emitted centrally at command commit.
    # Explicit reminders use send_reminder; routine progress stays out of the inbox.
    return None


def can_close_inquiry(order, mine):
    from . import internal_sourcing as internal

    return (
        mine
        and order.status in ACTIVE
        and completed_rooms(order) == set(order.data["query_rooms"])
        and all(s["fully_covered"] for s in coverage(order))
        and not internal.pending(order)
        and not internal.purchase_requests(order)
    )


def public(order, user):
    from .handoff_guards import room_started, reply_consumed
    from . import inquiry_claims as claims
    from . import internal_sourcing as internal
    from .work_order_deletion import can_delete
    from .work_order_archiving import public as archive_public
    from . import external_applications as external
    from .inquiry_excel import history
    from . import inquiry_quotations as quotation
    from . import inquiry_approvals as approval
    from . import inquiry_fulfilment as fulfilment
    from . import inquiry_billing as billing
    from . import submission_reviews
    from . import diamond_case
    from . import combined_settlement

    readable(order, user)
    mine = order.creator_id == user.id
    grants = room_grants(order, user)
    my_rooms = {g.room for g in grants}
    all_replies = replies(order)
    visible = all_replies
    done = completed_rooms(order)
    creator = db.session.get(User, order.creator_id)
    visible_offers = offers(order)
    people_ids = {
        order.creator_id,
        *[r.actor_id for r in visible],
        *[o["actor_id"] for o in visible_offers],
    }
    people_ids.update(p.buyer_id for p in quotation.packets(order))
    return {
        **serialize(order),
        **archive_public(order, user),
        "can_delete": can_delete(order, user),
        "policy": {"version": order.policy.get("version", 0)},
        "lines": [
            {**serialize(line), "gap": str(line.quantity), "supplied": "0"}
            for line in lines(order)
        ],
        "packets": [],
        "resources": [serialize(r) for r in visible],
        "files": [],
        "actions": [],
        "tasks": [
            serialize(t)
            for t in rows(WorkTask, order_id=order.id, user_id=user.id)
            if t.status == "OPEN"
        ],
        "events": [],
        "people": {
            str(u.id): u.display_name
            for u in db.session.scalars(db.select(User).where(User.id.in_(people_ids)))
        },
        "allocations": [],
        "invoice_lines": [],
        "inquiry": {
            "combined_settlement": combined_settlement.public(order, user),
            "diamond_case": diamond_case.public(order, user),
            "submission_reviews": submission_reviews.public(order, user),
            "is_owner": mine and not admin(user),
            "creator": creator.display_name,
            "excel_imports": history(order) if mine or admin(user) else [],
            "external": external.public(order, user, review=True),
            "quotation": quotation.public(order, user),
            "approval": approval.public(order, user),
            "fulfilment": fulfilment.public(order, user),
            "billing": billing.public(order, user),
            "workflow_progress": external.progress(order),
            "room_targets": {
                line.id: required_rooms(order, line.id) for line in lines(order)
            },
            "query_rooms": order.data.get("query_rooms", []),
            "round": order.data.get("round", 0),
            "internal": internal.public(order, user),
            "claims": {
                r: claims.public(order, user, r)
                for r in order.data.get("query_rooms", [])
            },
            "completed_rooms": sorted(done),
            "reply_rooms": sorted(my_rooms - done)
            if order.status in ACTIVE and not internal.started(order)
            else [],
            "can_recall": mine
            and not admin(user)
            and order.status in ACTIVE
            and not internal.started(order)
            and not room_started(order),
            "adoption_started": reply_consumed(order),
            "recall_reply_rooms": sorted(my_rooms & done)
            if order.status in ACTIVE
            and not internal.started(order)
            and not reply_consumed(order)
            else [],
            "supplement_rooms": sorted(
                {
                    r.data["room"]
                    for r in visible
                    if r.data["result"] == "HAVE" and not r.data.get("offers")
                }
                & my_rooms
            )
            if order.status in ACTIVE and not internal.started(order)
            else [],
            "offers": visible_offers,
            "coverage": coverage(order),
            "adoptions": [serialize(r) for r in allocations(order)],
            "can_close": can_close_inquiry(order, mine and not admin(user)),
            "progress": [
                {
                    "room": r,
                    "members": [u.display_name for u in recipients(order, r)],
                    "can_remind": mine
                    and not admin(user)
                    and bool(reminder_recipients(order, r)),
                    "status": "已回覆"
                    if r in done
                    else "已停止（需求已覆蓋）"
                    if order.status == "CLOSED_STOCK"
                    else "待檢查"
                    if order.status in ACTIVE
                    else "尚未發出",
                }
                for r in order.data.get("query_rooms", [])
            ],
            "replies": [serialize(r) for r in visible],
        },
    }


def save(order, user, data):
    owner(order, user)
    if data.get("excel_import_tokens"):
        fail("Excel流程已更新為不保存原檔，請重新整理頁面後再帶入", 409)
    if order.status not in EDITABLE:
        fail("已提交工單不可編輯；請先撤回", 409)
    room = text(data, "demand_room")
    if room not in ROOMS or not any(
        b.room == room and b.role in {"ROOM", "REQUESTER"} for b in bindings(user)
    ):
        fail("只能由獲授權的需求石房建立", 403)
    chosen = data.get("query_rooms")
    if (
        not isinstance(chosen, list)
        or not chosen
        or any(r not in ROOMS for r in chosen)
        or len(set(chosen)) != len(chosen)
    ):
        fail("請選擇至少一個有效且不重複的查詢石房")
    values = data.get("lines")
    if not isinstance(values, list) or not 1 <= len(values) <= 100:
        fail("請儲存1至100條石料item")
    old = {
        order_line.id: order_line for order_line in rows(WorkLine, order_id=order.id)
    }
    ids = []
    snapshots = []
    target_rooms = set()
    previous = order.data.get("revision_history", [])
    for item in values:
        if not isinstance(item, dict):
            fail("石料item格式不正確")
        lid = item.get("id")
        line = old.get(lid) if lid else None
        if lid and not line:
            fail("石料item不屬於此工單")
        if lid in ids:
            fail("重複石料item")
        retain = item.get("retain_confirmations") is True
        if retain:
            original = (
                next(
                    (
                        order_line
                        for order_line in previous[-1]["items"]
                        if order_line["id"] == lid
                    ),
                    None,
                )
                if previous
                else None
            )
            keys = ["category", "stone_type", "description", "unit"]
            if (
                order.status != "REVISION_DRAFT"
                or not original
                or any(item.get(k) != original.get(k) for k in keys)
                or number(item.get("quantity")) != number(original["quantity"])
                or any(
                    (item.get(k) or "") != (original.get("data", {}).get(k) or "")
                    for k in ITEM_FORM_FIELDS
                )
            ):
                fail(
                    "只有需求及規格完全未變的原石料才可保留上一輪確認；變更後請取消保留並重新派發"
                )
        category = text(item, "category")
        if category not in CATEGORIES:
            fail("石料類別不正確")
        if item.get("diamond_origin") not in (None, "", "NATURAL", "LAB_GROWN"):
            fail("鑽石類型不正確")
        if category != "DIAMOND" and item.get("diamond_origin"):
            fail("只有鑽石可設定天然或培育類型")
        if not line:
            line = WorkLine(id=uuid4().hex, order_id=order.id, revision=1, data={})
            db.session.add(line)
        elif order.status in {"WITHDRAWN", "REVISION_DRAFT"}:
            line.revision += 1
        history = list((line.data or {}).get("inquiry_history", []))
        if lid and order.status in {"WITHDRAWN", "REVISION_DRAFT"}:
            history.append(
                {
                    "revision": line.revision - 1,
                    "category": line.category,
                    "stone_type": line.stone_type,
                    "description": line.description,
                    "quantity": str(line.quantity),
                    "unit": line.unit,
                    "parameters": {
                        k: (line.data or {}).get(k, "") for k in ITEM_FORM_FIELDS
                    },
                }
            )
        line.category = category
        line.stone_type = text(item, "stone_type", limit=120)
        line.description = text(item, "description", False, limit=500)
        line.quantity = number(item.get("quantity"))
        line.unit = text(item, "unit", limit=30)
        line.demand_room = room
        target = (
            previous[-1]["room_targets"].get(lid, chosen)
            if retain
            else item.get("query_rooms") or chosen
        )
        if category == "DIAMOND" and isinstance(target, list):
            target = [r for r in target if r != "GEM_FACTORY"]
        if (
            not isinstance(target, list)
            or not target
            or len(set(target)) != len(target)
            or any(r not in ROOMS for r in target)
        ):
            fail("每條石料須選擇有效且不重複的確認石房")
        target_rooms.update(target)
        parameters = {
            k: text(
                item,
                k,
                False,
                6000
                if k == "request_note"
                else 120
                if k in {"customer", "order_reference", "style"}
                else 500,
            )
            for k in ITEM_FORM_FIELDS
            if k not in {"order_date", "due_date"}
        }
        parameters.update({k: form_date(item, k) for k in ["order_date", "due_date"]})
        line.data = {
            **parameters,
            "inquiry_history": history,
            "query_rooms": target,
            "retain_confirmations": retain,
        }
        ids.append(line.id)
        snapshots.append(
            {
                "id": line.id,
                "stone_type": line.stone_type,
                "description": line.description,
                "quantity": str(line.quantity),
                "unit": line.unit,
                "data": dict(line.data),
            }
        )
    order.title = text(data, "title", limit=200)
    order.source_reference = text(data, "source_reference", limit=100)
    order.data = {
        **order.data,
        "demand_room": room,
        "query_rooms": sorted(target_rooms),
        "dispatch_rooms": list(chosen),
        "item_ids": ids,
        "customer": text(data, "customer", False, 120),
        "style": text(data, "style", False, 120),
        "document_date": form_date(data, "document_date"),
        "applicant_phone": text(data, "applicant_phone", False, 60),
        "comment": text(data, "comment", False),
    }
    from .inquiry_excel import record_imports

    imported = record_imports(order, data.get("excel_imports", []))
    order.version += 1
    log(
        order,
        user,
        "INQUIRY_SAVE",
        {
            "item_ids": ids,
            "query_rooms": chosen,
            "items": snapshots,
            "comment": order.data.get("comment", ""),
            "excel_imports": imported,
        },
    )


def create(user, data):
    if admin(user):
        fail("管理員不可代開業務工單", 403)
    order = WorkOrder(
        id=uuid4().hex,
        number=("UAT-IQ-" if account_set(user) == "UAT" else "IQ-")
        + date.today().strftime("%Y%m%d")
        + "-"
        + uuid4().hex[:8].upper(),
        title=text(data, "title", limit=200),
        source_reference=text(data, "source_reference", limit=100),
        creator_id=user.id,
        status="DRAFT",
        version=1,
        policy=policy_for_user(user),
        data={"flow_kind": KIND, "account_set": account_set(user), "round": 0},
    )
    db.session.add(order)
    db.session.flush()
    # save validates the whole aggregate before the transaction commits.
    with db.session.no_autoflush:
        save(order, user, data)
    db.session.flush()
    return order


def recipients(order, room):
    return [
        u
        for u in db.session.scalars(db.select(User).where(User.is_active.is_(True)))
        if not admin(u)
        and "procurement.read" in u.permission_codes
        and case_account_matches(order, u)
        and any(b.role == "ROOM" and b.room == room for b in bindings(u))
    ]


def submit(order, user):
    owner(order, user)
    if order.status not in EDITABLE:
        fail("工單已提交，不能重複派發", 409)
    selected = order.data["query_rooms"]
    people = {r: recipients(order, r) for r in selected}
    if any(not people[r] for r in selected):
        fail("所選石房缺少有效的同套組責任帳號，請管理員先配置")
    round_no = order.data.get("round", 0) + 1
    order.data = {
        **order.data,
        "round": round_no,
        "submitted_at": utcnow().isoformat(),
        "revision_pending": False,
        "room_targets": {
            order_line.id: order_line.data.get("query_rooms", selected)
            for order_line in lines(order)
        },
    }
    order.status = "INQUIRY"
    order.version += 1
    carried = {
        order_line.id
        for order_line in lines(order)
        if order_line.data.get("retain_confirmations")
    }
    if carried:
        snapshot = order.data["revision_history"][-1]
        reply_map = {}
        for original in snapshot["replies"]:
            if original["line_id"] not in carried:
                continue
            row = WorkResource(
                order_id=order.id,
                line_id=original["line_id"],
                kind="INQUIRY_REPLY",
                status="CONFIRMED",
                actor_id=original["actor_id"],
                data={
                    **deepcopy(original["data"]),
                    "round": round_no,
                    "carried_from": original["id"],
                },
            )
            db.session.add(row)
            db.session.flush()
            reply_map[original["id"]] = row.id
        for original in snapshot["adoptions"]:
            if original["line_id"] not in carried:
                continue
            data = {
                **deepcopy(original["data"]),
                "round": round_no,
                "carried_from": original["id"],
            }
            data["reply_id"] = reply_map.get(data["reply_id"], data["reply_id"])
            db.session.add(
                WorkResource(
                    order_id=order.id,
                    line_id=original["line_id"],
                    kind="INQUIRY_ALLOCATION",
                    status="CONFIRMED",
                    actor_id=original["actor_id"],
                    quantity=number(original["quantity"]),
                    unit=original["unit"],
                    data=data,
                )
            )
    for room, users in people.items():
        for u in users:
            grant = next(
                (
                    g
                    for g in rows(
                        WorkGrant,
                        order_id=order.id,
                        user_id=u.id,
                        role="ROOM",
                        room=room,
                    )
                ),
                None,
            )
            bound = next(b for b in bindings(u) if b.role == "ROOM" and b.room == room)
            if grant:
                grant.expires_at = bound.expires_at
            else:
                db.session.add(
                    WorkGrant(
                        order_id=order.id,
                        user_id=u.id,
                        role="ROOM",
                        room=room,
                        expires_at=bound.expires_at,
                    )
                )
            for line in room_lines(order, room):
                if line.id in carried:
                    continue
                db.session.add(
                    WorkTask(
                        order_id=order.id,
                        user_id=u.id,
                        token=f"inquiry:{round_no}:{room}:{line.id}:{u.id}",
                        action="inquiry_reply",
                        target_id=line.id,
                        label="逐項查詢石料並回覆",
                        room=room,
                        status="OPEN",
                    )
                )
        notify(
            order,
            [u.id for u in users],
            f"收到查詢工單 {order.number}",
            f"{user.display_name} 請你逐項查詢並回覆。",
        )
    log(
        order,
        user,
        "INQUIRY_SUBMIT",
        {
            "round": round_no,
            "rooms": selected,
            "items": [serialize(order_line) for order_line in lines(order)],
        },
    )
    db.session.flush()
    update_status(order)


def reply(order, user, data, supplement=False):
    from . import inquiry_claims as claims
    from .internal_sourcing import guard_step1

    guard_step1(order)
    room = text(data, "room")
    if order.status not in ACTIVE:
        fail("工單目前不能回覆或補充", 409)
    if room not in {g.room for g in room_grants(order, user)}:
        fail("只能回覆派給本人所屬石房的工單", 403)
    previous = [r for r in replies(order) if r.data["room"] == room]
    if supplement:
        if not any(
            r.data["result"] == "HAVE" and not r.data.get("offers") for r in previous
        ):
            fail("只有欠缺明細的舊版有貨回覆可以補充", 409)
        if any(
            a.data["reply_id"] in {r.id for r in previous} for a in allocations(order)
        ):
            fail("原回覆已有採用量，請發起人先清除配石採用方案，再補充明細", 409)
    elif room in completed_rooms(order):
        fail("本石房已回覆；原回覆保留且不可覆寫", 409)
    claim = claims.require(order, user, data)
    items = data.get("items")
    expected = {
        order_line.id
        for order_line in room_lines(order, room)
        if not order_line.data.get("retain_confirmations")
    }
    if not isinstance(items, list) or any(not isinstance(i, dict) for i in items):
        fail("請逐項回覆")
    if len(items) != len(expected) or {i.get("line_id") for i in items} != expected:
        fail("必須逐項選擇有或沒有，不能新增或刪除item")
    comment = text(data, "comment", False)
    for item in items:
        if set(item) - {"line_id", "result", "comment", "offers"}:
            fail("接收石房只能回覆查詢結果、石料明細及備註")
        if item.get("result") not in {"HAVE", "NONE", "AVAILABLE", "REWORK", "MIXED"}:
            fail("請選擇不具備、可直接用或可改造")
        line = next(
            order_line
            for order_line in lines(order)
            if order_line.id == item["line_id"]
        )
        proposals = validate_offers(item, line, reply_room=room)
        snapshot = serialize(
            next(
                order_line
                for order_line in lines(order)
                if order_line.id == item["line_id"]
            )
        )
        db.session.add(
            WorkResource(
                order_id=order.id,
                line_id=item["line_id"],
                kind="INQUIRY_REPLY",
                status="CONFIRMED",
                actor_id=user.id,
                data={
                    "round": order.data["round"],
                    "room": room,
                    "result": item["result"],
                    "comment": text(item, "comment", False),
                    "offers": proposals,
                    "order_comment": comment,
                    "replied_at": utcnow().isoformat(),
                    "item_snapshot": snapshot,
                },
            )
        )
    for old in previous:
        if supplement:
            old.status = "SUPERSEDED"
    db.session.flush()
    for task in rows(WorkTask, order_id=order.id, room=room, status="OPEN"):
        if task.action == "inquiry_reply" and task.token.startswith(
            f"inquiry:{order.data['round']}:{room}:"
        ):
            task.status = "DONE"
            task.completed_at = utcnow()
    # Legacy binary-only replies retain their old state until quantified details
    # are supplied. They never count towards fulfilment or permit closure.
    if any(r.data["result"] == "HAVE" for r in replies(order)) and all(
        r.data["result"] in {"HAVE", "NONE"} for r in replies(order)
    ):
        if completed_rooms(order) == set(order.data["query_rooms"]):
            order.status = "INQUIRY_REPLIED"
    else:
        update_status(order)
    order.version += 1
    notify(
        order,
        [order.creator_id],
        f"查詢工單收到回覆 {order.number}",
        f"{user.display_name} 已完成 {room} 的逐項查詢。",
    )
    log(
        order,
        user,
        "INQUIRY_REPLY_SUPPLEMENT" if supplement else "INQUIRY_REPLY",
        {"room": room, "round": order.data["round"]},
    )
    claims.finish(order, user, claim)


def recall_reply(order, user, data):
    from .handoff_guards import reply_consumed
    from . import inquiry_claims as claims
    from .internal_sourcing import guard_step1

    guard_step1(order)
    room = text(data, "room")
    if order.status not in ACTIVE:
        fail("工單目前不能撤回回覆；已結案工單僅可查閱", 409)
    if room not in {g.room for g in room_grants(order, user)}:
        fail("只可撤回本人負責石房的回覆", 403)
    previous = [r for r in replies(order) if r.data["room"] == room]
    if room not in completed_rooms(order):
        fail("本石房尚未回覆或已撤回", 409)
    if reply_consumed(order):
        fail("發起人已開始配石確認或派發下一節點，不能撤回本石房回覆", 409)
    current_claim = claims.current(order, room)
    if claims.active(order, current_claim):
        fail("本石房正在補充處理，請處理人先保存並釋放", 409)
    claims.invalidate(order, user, "石房回覆已撤回", room)
    reply_ids = {r.id for r in previous}
    cancelled = []
    for allocation in allocations(order):
        if allocation.data["reply_id"] in reply_ids:
            allocation.status = "SUPERSEDED"
            cancelled.append(allocation.id)
    for old in previous:
        old.status = "WITHDRAWN"
    db.session.flush()
    if current_claim:
        current_claim.status = "RELEASED"
        current_claim.data = {
            **current_claim.data,
            "token": None,
            "draft": claims.withdrawn_draft(order, room),
            "draft_saved_at": utcnow().isoformat(),
        }
    prefix = f"inquiry:{order.data['round']}:{room}:"
    for task in rows(WorkTask, order_id=order.id, room=room):
        if task.token.startswith(prefix) and task.action == "inquiry_reply":
            task.status = "OPEN"
            task.completed_at = None
    db.session.flush()
    update_status(order)
    # The recalling actor continues directly in review under a fresh lease.
    # claim() owns this mutation's version increment.
    claims.claim(order, user, {"room": room})
    restored_claim = claims.current(order, room)
    restored_claim.data = {**restored_claim.data, "review_pending": True}
    notify(
        order,
        [order.creator_id],
        f"石房已撤回查詢回覆 {order.number}",
        f"{user.display_name} 已撤回 {room} 的查詢回覆，本石房回到待檢查；相關採用量已取消，請待重新回覆後核對。",
    )
    log(
        order,
        user,
        "INQUIRY_REPLY_WITHDRAW",
        {
            "room": room,
            "round": order.data["round"],
            "reply_ids": sorted(reply_ids),
            "cancelled_adoption_ids": cancelled,
        },
    )


def validate_offers(item, line, *, named_check=False, reply_room=None):
    mode = item["result"]
    values = item.get("offers", [])
    if (
        not isinstance(values, list)
        or len(values) > 50
        or any(not isinstance(v, dict) for v in values)
    ):
        fail("候選石料明細格式不正確")
    if mode in {"NONE", "HAVE"}:
        if values:
            fail("不具備或舊版回覆不能附帶未確認的可用石料")
        return []
    if not values:
        fail("可直接用／可改造須填寫候選石料明細及可用數量")
    result = []
    sources = set()
    for value in values:
        kind = text(value, "kind")
        if kind not in {"AVAILABLE", "REWORK"} or (mode != "MIXED" and kind != mode):
            fail("候選石料類型與回覆不一致")
        details_required = not named_check and reply_room is None
        reference = text(value, "source_reference", details_required, limit=120)
        if reference and reference in sources:
            fail("同一需求的候選來源不可重複，請合併數量")
        sources.add(reference)
        quantity = number(value.get("quantity"))
        unit = text(value, "unit", limit=30)
        if not same_unit(unit, line.unit):
            fail("可用量須以原需求同單位填寫；不可直接換算")
        clean = {
            "id": uuid4().hex,
            "kind": kind,
            "source_reference": reference,
            "stone_type": text(value, "stone_type", limit=120),
            "description": text(value, "description", details_required, limit=500),
            **{
                k: text(value, k, False, 500)
                for k in ["shape", "size", "grade", "specification"]
            },
            "quantity": str(quantity),
            "unit": unit,
            "rework_plan": text(
                value, "rework_plan", kind == "REWORK" and details_required
            ),
            "target_specification": text(
                value,
                "target_specification",
                kind == "REWORK" and details_required,
                500,
            ),
        }
        if not details_required:
            # Older room replies predate the supply-room field and used the replying room.
            source = value.get("supply_room", reply_room)
            if reply_room is not None and source != reply_room:
                fail("石房核查只能確認本次受派石房的石料")
            if source not in ROOMS:
                fail("請選擇有效供料石房")
            weight = value.get("weight")
            weight_unit = (
                text(value, "weight_unit", False, 30)
                if value.get("weight_unit")
                else "CT"
            )
            clean.update(
                supply_room=source,
                weight=None if weight in (None, "") else str(number(weight)),
                weight_unit=weight_unit,
            )
        if kind == "REWORK":
            clean["input_quantity"] = str(number(value.get("input_quantity")))
            clean["input_unit"] = text(value, "input_unit", limit=30)
        result.append(clean)
    if mode == "MIXED" and {v["kind"] for v in result} != {"AVAILABLE", "REWORK"}:
        fail("混合回覆須同時包含可直接用及可改造明細")
    return result


def begin_adoption(order, user):
    from .external_applications import guard_mutable

    guard_mutable(order)
    from .internal_sourcing import guard_step1
    from .handoff_guards import reply_consumed

    guard_step1(order)
    owner(order, user)
    if order.status not in ACTIVE or not offers(order) or reply_consumed(order):
        fail("目前不能開始配石確認或已開始", 409)
    order.data = {
        **order.data,
        "adoption_started_round": order.data["round"],
        "ever_processed": True,
    }
    order.version += 1
    log(order, user, "INQUIRY_ADOPT_START", {"round": order.data["round"]})


def adopt(order, user, data):
    from .external_applications import guard_mutable

    guard_mutable(order)
    from .internal_sourcing import guard_step1

    guard_step1(order)
    owner(order, user)
    if order.status not in ACTIVE:
        fail("目前階段不能確認配石方案", 409)
    values = data.get("allocations")
    if not isinstance(values, list) or len(values) > 500:
        fail("請提供有效配石確認清單")
    carried = {a.line_id for a in allocations(order) if a.data.get("carried_from")}
    available = {o["id"]: o for o in offers(order) if o["line_id"] not in carried}
    totals = {
        line.id: sum(
            (
                a.quantity
                for a in allocations(order)
                if a.line_id == line.id and a.data.get("carried_from")
            ),
            Decimal(0),
        )
        for line in lines(order)
    }
    seen = set()
    validated = []
    for value in values:
        if not isinstance(value, dict):
            fail("配石確認格式不正確")
        oid = value.get("offer_id")
        offer = available.get(oid) if isinstance(oid, str) else None
        if not offer or oid in seen:
            fail("候選石料不存在、已失效或被重複採用")
        seen.add(oid)
        quantity = number(value.get("quantity"))
        if quantity > number(offer["quantity"]):
            fail("採用量超過石房確認可用量")
        totals[offer["line_id"]] += quantity
        validated.append((offer, quantity))
    if any(totals[line.id] > line.quantity for line in lines(order)):
        fail("採用合計超過原需求，不可重複抵扣")
    reason = text(data, "remarks")
    order.data = {
        **order.data,
        "adoption_started_round": order.data["round"],
        "ever_processed": True,
        "adoption_saved_round": order.data["round"],
        "adoption_remarks": reason,
    }
    for old in allocations(order):
        if not old.data.get("carried_from"):
            old.status = "SUPERSEDED"
    for offer, quantity in validated:
        db.session.add(
            WorkResource(
                order_id=order.id,
                line_id=offer["line_id"],
                kind="INQUIRY_ALLOCATION",
                status="CONFIRMED",
                actor_id=user.id,
                quantity=quantity,
                unit=offer["unit"],
                data={
                    "round": order.data["round"],
                    "offer_id": offer["id"],
                    "reply_id": offer["reply_id"],
                    "offer_snapshot": offer,
                    "remarks": reason,
                    "confirmed_at": utcnow().isoformat(),
                },
            )
        )
    db.session.flush()
    update_status(order)
    if order.status != "INQUIRY_READY_TO_CLOSE" and completed_rooms(order) == set(
        order.data["query_rooms"]
    ):
        order.status = "INQUIRY_TO_PURCHASE"
    order.version += 1
    log(
        order,
        user,
        "INQUIRY_ADOPT",
        {"round": order.data["round"], "allocations": values, "remarks": reason},
    )


def close(order, user, data):
    from . import internal_sourcing as internal

    if "archive_on_close" in data and type(data["archive_on_close"]) is not bool:
        fail("同步歸檔須為是或否")
    owner(order, user)
    if order.status not in ACTIVE:
        fail("目前不能結案；已結案單僅可查閱", 409)
    if completed_rooms(order) != set(order.data["query_rooms"]):
        fail("仍有已派發石房未完成簽回，請待所有所需石房確認後再結案", 409)
    state = coverage(order)
    if not state or any(not s["fully_covered"] for s in state):
        fail("仍有未覆蓋需求，必須保留待採購，不能結案", 409)
    if internal.pending(order) or internal.purchase_requests(order):
        fail("仍有未完成交收或外購申請，不可結案", 409)
    reason = text(data, "remarks")
    instant = utcnow().isoformat()
    from .inquiry_claims import invalidate

    invalidate(order, user, "工單已結案")
    order.status = "CLOSED_STOCK"
    order.version += 1
    order.data = {
        **order.data,
        "closed_at": instant,
        "archived_at": instant,
        "closed_by": user.id,
        "close_reason": reason,
        "close_snapshot": {
            "coverage": state,
            "adoptions": [serialize(a) for a in allocations(order)],
        },
    }
    for task in rows(WorkTask, order_id=order.id, status="OPEN"):
        task.status = "CANCELLED"
        task.completed_at = utcnow()
    notify(
        order,
        {g.user_id for g in rows(WorkGrant, order_id=order.id)} - {user.id},
        f"查詢工單已非外購結案 {order.number}",
        "需求已由可直接用／可改造石料全部覆蓋，查詢待辦已結束。",
    )
    log(
        order,
        user,
        "INQUIRY_CLOSE",
        {"round": order.data["round"], "coverage": state, "remarks": reason},
    )
    from .work_order_archiving import auto_archive

    auto_archive(order)


def withdraw(order, user):
    from .handoff_guards import room_started
    from .internal_sourcing import guard_step1

    guard_step1(order)
    owner(order, user)
    if order.status not in ACTIVE:
        fail("只有已發出的查詢工單可以撤回", 409)
    if room_started(order):
        fail("接收石房已開始處理，不能撤回工單；請聯絡Admin處理異常", 409)
    from .inquiry_claims import invalidate

    invalidate(order, user, "發起人已撤回工單")
    order.status = "WITHDRAWN"
    order.version += 1
    for grant in rows(WorkGrant, order_id=order.id):
        grant.expires_at = utcnow()
    for task in rows(WorkTask, order_id=order.id, status="OPEN"):
        task.status = "CANCELLED"
        task.completed_at = utcnow()
    for n in rows(WorkNotification, order_id=order.id):
        if n.user_id != user.id:
            n.active = False
    log(order, user, "INQUIRY_WITHDRAW", {"round": order.data["round"]})


def delete(order, user):
    from .work_order_deletion import delete_order

    delete_order(order, user)


def reminder_recipients(order, room):
    from . import inquiry_claims as claims
    from .external_applications import frozen

    if (
        order.status not in ACTIVE
        or order.data.get("internal_started")
        or frozen(order)
        or room not in order.data.get("query_rooms", [])
        or room in completed_rooms(order)
    ):
        return []
    pending = {
        t.user_id
        for t in rows(WorkTask, order_id=order.id, room=room, status="OPEN")
        if t.action == "inquiry_reply"
        and t.token.startswith(f"inquiry:{order.data['round']}:{room}:")
    }
    held = claims.current(order, room)
    if claims.active(order, held):
        pending &= {held.data["holder_id"]}
    return [
        u
        for u in recipients(order, room)
        if u.id in pending and any(g.room == room for g in room_grants(order, u))
    ]


def remind(order, user, data):
    owner(order, user)
    if order.status not in ACTIVE:
        fail("只有尚待回覆的已提交工單可催單", 409)
    room = text(data, "room")
    if room not in order.data["query_rooms"] or room in completed_rooms(order):
        fail("此石房不在待回覆範圍")
    users = reminder_recipients(order, room)
    if not users:
        fail("此石房目前沒有有效接收人，請管理員檢查責任綁定")
    from .task_notifications import send_reminder

    send_reminder(
        order,
        user,
        [u.id for u in users],
        f"查詢催單 {order.number}",
        f"{user.display_name} 提醒你處理尚未回覆的石料查詢。",
        action="inquiry_reply",
        target=order.id,
        room=room,
        expected_version=data.get("expected_version"),
    )
    order.version += 1
    log(order, user, "INQUIRY_REMIND", {"room": room})
