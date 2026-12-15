"""Step 2 named-person checking and shared non-purchase fulfilment.

Uses existing append-only resources. No automatic purchasing, stock accounting,
or conversion of a Step 1 room reply into a personal Step 2 signature.
"""

from .stone_units import same_unit

from collections import defaultdict
from decimal import Decimal
from uuid import uuid4
from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkResource, WorkGrant, WorkTask, utcnow
from .prd_v1 import (
    BUYERS,
    admin,
    bindings,
    case_account_matches,
    number,
    text,
    fail,
    rows,
    serialize,
)

ROLE_STONES = {"PERIDOT", "AQUAMARINE", "橄欖石", "海藍寶"}
STATES = {
    "CHECKING",
    "READY_TO_SHIP",
    "IN_TRANSIT",
    "RECEIPT_ACCEPTED",
    "RECEIVED",
    "PURCHASE_PENDING",
    "PURCHASE_REQUESTED",
}


def started(order):
    return bool(order.data.get("internal_started"))


def cases(order):
    if not started(order):
        return []
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="INTERNAL_CASE")
        if r.status != "CANCELLED"
        and r.data.get("round") == order.data.get("round")
        and r.data.get("run") == order.data.get("internal_run")
    ]


def assigned(order, user, case):
    return (
        user.is_active
        and not admin(user)
        and case_account_matches(order, user)
        and case.data["assignee_id"] == user.id
        and any(b.role == case.data["role"] for b in bindings(user))
    )


def my_cases(order, user):
    return [case for case in cases(order) if assigned(order, user, case)]


def case_for(order, user, data):
    from .external_applications import guard_mutable

    guard_mutable(order)
    case = next((r for r in cases(order) if r.id == data.get("case_id")), None)
    if not case:
        fail("找不到本輪內部找料子單", 404)
    if order.status == "CLOSED_STOCK" or order.status in {"DELETED", "WITHDRAWN"}:
        fail("工單目前不可處理內部找料", 409)
    return case


def require_checker(order, user, case):
    if not assigned(order, user, case):
        fail(
            "只有本子單指定且角色有效的經辦人可操作；石房成員不能代辦",
            403,
            "ASSIGNMENT_SCOPE",
        )


def checks(order, case):
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="INTERNAL_REPLY")
        if r.status == "CONFIRMED" and r.data.get("case_id") == case.id
    ]


def received_offers(order):
    result = []
    for case in cases(order):
        if case.status not in {"RECEIVED", "PURCHASE_REQUESTED"} or not case.data.get(
            "receipts"
        ):
            continue
        received = {r["offer_id"]: r for r in case.data["receipts"]}
        for reply in checks(order, case):
            for offer in reply.data.get("offers", []):
                receipt = received.get(offer["id"])
                if not receipt or number(receipt["quantity"], True) <= 0:
                    continue
                result.append(
                    {
                        **offer,
                        "quantity": receipt["quantity"],
                        "line_id": reply.line_id,
                        "reply_id": reply.id,
                        "room": offer["supply_room"],
                        "actor_id": reply.actor_id,
                        "stage": "STEP2",
                        "case_id": case.id,
                    }
                )
    return result


def pending(order):
    return any(
        c.status in {"CHECKING", "READY_TO_SHIP", "IN_TRANSIT", "RECEIPT_ACCEPTED"}
        for c in cases(order)
    )


def purchase_requests(order):
    ids = {c.id for c in cases(order)}
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="EXTERNAL_REQUEST")
        if r.status == "DRAFT" and r.data.get("case_id") in ids
    ]


def guard_step1(order):
    from .external_applications import guard_mutable

    guard_mutable(order)
    if started(order):
        fail("已進入具名找料／交收，不能單獨修改或撤回Step 1", 409)


def begin_processing(order, user, data, receipt=False):
    from . import inquiries as iq
    from .handoff_guards import case_started

    case = case_for(order, user, data)
    if receipt:
        iq.owner(order, user)
        if case.status != "IN_TRANSIT":
            fail("僅待實收子單可開始實收核對", 409)
        key = "receipt_started_at"
    else:
        require_checker(order, user, case)
        if case.status != "CHECKING" or case_started(order, case):
            fail("子單已開始處理或已流轉", 409)
        key = "processing_started_at"
    if case.data.get(key):
        fail("此節點已開始處理", 409)
    case.data = {**case.data, key: utcnow().isoformat()}
    order.version += 1
    order.data = {**order.data, "ever_processed": True}
    iq.log(
        order,
        user,
        "INTERNAL_RECEIVE_START" if receipt else "INTERNAL_CHECK_START",
        {"case_id": case.id},
    )


def recall_shipment(order, user, data):
    from . import inquiries as iq

    case = case_for(order, user, data)
    require_checker(order, user, case)
    if case.status != "IN_TRANSIT" or case.data.get("receipt_started_at"):
        fail("接收方已開始實收核對或已完成，不能撤回發料", 409)
    reason = text(data, "remarks")
    finish_tasks(order, case, "CANCELLED")
    history = [
        *case.data.get("shipment_history", []),
        {
            key: case.data.get(key)
            for key in [
                "delivery_number",
                "tracking_number",
                "transport_reference",
                "process_number",
                "shipped_at",
            ]
        },
    ]
    case.data = {
        **case.data,
        "shipment_history": history,
        "shipment_recalled_at": utcnow().isoformat(),
        "shipped_at": None,
    }
    task(
        order, case, user.id, "internal_check", "內部供料：發料已撤回，請修改並重新發料"
    )
    case.status = "READY_TO_SHIP"
    order.version += 1
    iq.update_status(order)
    iq.notify(
        order,
        [order.creator_id],
        f"內調發料已撤回 {order.number}",
        "經辦人已撤回尚未開始實收的發料記錄，請等待重新交接。",
    )
    iq.log(order, user, "INTERNAL_SHIP_RECALL", {"case_id": case.id, "remarks": reason})


def task(order, case, user_id, action, label):
    token = f"internal:{case.id}:{action}:{user_id}"
    existing = rows(WorkTask, order_id=order.id, token=token)
    if existing:
        existing[0].status = "OPEN"
        existing[0].completed_at = None
        existing[0].started_at = utcnow()
        existing[0].label = label
    else:
        db.session.add(
            WorkTask(
                order_id=order.id,
                user_id=user_id,
                token=token,
                action=action,
                target_id=case.id,
                room="",
                label=label,
                status="OPEN",
            )
        )


def finish_tasks(order, case, status="DONE"):
    for row in rows(WorkTask, order_id=order.id, status="OPEN"):
        if row.token.startswith(f"internal:{case.id}:"):
            row.status = status
            row.completed_at = utcnow()


def start(order, user, data):
    from . import inquiries as iq

    iq.owner(order, user)
    if iq.lines(order) and all(
        order_line.category == "DIAMOND" for order_line in iq.lines(order)
    ):
        fail("鑽石沿用石房具名核查，請直接確認外購並交買手", 409)
    if started(order):
        fail("本輪已派發具名找料，不可重複建立", 409)
    if order.status not in iq.ACTIVE or iq.completed_rooms(order) != set(
        order.data["query_rooms"]
    ):
        fail("請先完成所選石房的本輪查詢，再確認剩餘缺口流轉", 409)
    gaps = {s["line_id"]: number(s["gap"], True) for s in iq.coverage(order)}
    selected = [line for line in iq.lines(order) if gaps[line.id] > 0]
    if not selected:
        fail("全部需求已覆蓋，無須進入Step 2", 409)
    remarks = text(data, "remarks", False)
    # Accept historical clients' written acknowledgement; the new entry uses a checkbox.
    if data.get("acknowledged") is not True and (not remarks or "acknowledged" in data):
        fail("請先勾選確認開始具名核查")
    groups = defaultdict(list)
    for line in selected:
        role = (
            "BUYER_CRYSTAL"
            if line.stone_type.upper() in ROLE_STONES
            else BUYERS.get(line.category)
        )
        uid = order.policy.get("buyer_routes", {}).get(role)
        target = db.session.get(User, uid) if uid else None
        if (
            not target
            or not target.is_active
            or admin(target)
            or not case_account_matches(order, target)
            or not any(b.role == role for b in bindings(target))
        ):
            fail(
                "此石種缺少同套組有效具名經辦，請管理員檢查配置：" + line.stone_type,
                409,
            )
        branch = "CRYSTAL" if line.category == "CRYSTAL" else "GEM_DIAMOND"
        groups[(target.id, role, branch)].append(line)
    run = order.data.get("internal_run", 0) + 1
    from .inquiry_claims import invalidate

    invalidate(order, user, "已進入Step 2具名找料")
    order.data = {**order.data, "internal_started": True, "internal_run": run}
    for (uid, role, branch), group in groups.items():
        case = WorkResource(
            id=uuid4().hex,
            order_id=order.id,
            kind="INTERNAL_CASE",
            status="CHECKING",
            actor_id=user.id,
            data={
                "round": order.data["round"],
                "run": run,
                "assignee_id": uid,
                "role": role,
                "branch": branch,
                "line_ids": [order_line.id for order_line in group],
                "gaps": {
                    order_line.id: str(gaps[order_line.id]) for order_line in group
                },
                "items": [serialize(order_line) for order_line in group],
                "remarks": remarks,
            },
        )
        db.session.add(case)
        grant = next(
            iter(rows(WorkGrant, order_id=order.id, user_id=uid, role=role, room="")),
            None,
        )
        if grant:
            grant.expires_at = None
        else:
            db.session.add(
                WorkGrant(order_id=order.id, user_id=uid, role=role, room="")
            )
        task(order, case, uid, "internal_check", "Step 2：本人檢查可用／可改造")
        iq.notify(
            order,
            [uid],
            f"具名找料待辦 {order.number}",
            "請檢查分派給你的缺口；可用或可改造時先走內部供料，不直接建立採購。",
        )
    db.session.flush()
    iq.update_status(order)
    order.version += 1
    iq.log(
        order,
        user,
        "INTERNAL_START",
        {
            "round": order.data["round"],
            "remarks": remarks,
            "acknowledged": data.get("acknowledged") is True,
            "cases": [serialize(c) for c in cases(order)],
        },
    )


def save_check_draft(order, user, data):
    from . import inquiries as iq
    from .inquiry_claims import clean_draft

    if set(data) - {"expected_version", "case_id", "draft", "review_pending"}:
        fail("包含草稿不接受的欄位")
    case = case_for(order, user, data)
    require_checker(order, user, case)
    if case.status != "CHECKING" or not case.data.get("processing_started_at"):
        fail("請先開始具名核對；已提交的結果不可暫存改寫", 409)
    draft = clean_draft(order, data.get("draft"), internal_case=case)
    if data.get("review_pending") is True:
        items = []
        for lid, item in draft["results"].items():
            offers = item.get("offers", []) if item["result"] == "PRESENT" else []
            kinds = {o.get("kind") for o in offers}
            result = (
                "NONE"
                if item["result"] == "NONE"
                else next(iter(kinds))
                if len(kinds) == 1
                else "MIXED"
            )
            items.append(
                {
                    "line_id": lid,
                    "result": result,
                    "offers": offers,
                    "comment": item.get("comment", ""),
                }
            )
        checkpoint = db.session.begin_nested()
        try:
            check(
                order,
                user,
                {
                    "case_id": case.id,
                    "items": items,
                    "remarks": draft.get("comment", ""),
                },
            )
            db.session.flush()
        finally:
            checkpoint.rollback()
    case.data = {
        **case.data,
        "draft": draft,
        "draft_saved_at": utcnow().isoformat(),
        "review_pending": data.get("review_pending") is True,
    }
    order.version += 1
    iq.log(
        order,
        user,
        "INTERNAL_CHECK_DRAFT",
        {"case_id": case.id, "item_count": len(draft["results"])},
    )


def can_return_check(order, user, case):
    from . import inquiries as iq
    from .external_applications import frozen

    return (
        order.status in iq.ACTIVE
        and not frozen(order)
        and assigned(order, user, case)
        and case.status in {"READY_TO_SHIP", "PURCHASE_PENDING", "PURCHASE_REQUESTED"}
        and not case.data.get("receipt_started_at")
        and not case.data.get("receipts")
    )


def return_check(order, user, data):
    from . import inquiries as iq
    from .inquiry_claims import clean_draft

    case = case_for(order, user, data)
    require_checker(order, user, case)
    if not can_return_check(order, user, case):
        fail(
            "已發料、已開始實收或已進入後續流程，不能返回核對；待實收發料須先撤回", 409
        )
    reason = text(data, "remarks")
    replies = checks(order, case)
    if not replies:
        fail("沒有已提交的核對結果可返回", 409)
    draft = {
        "results": {
            r.line_id: {
                "result": "NONE" if r.data["result"] == "NONE" else "PRESENT",
                "offers": [
                    {k: v for k, v in o.items() if k != "id"}
                    for o in r.data.get("offers", [])
                ],
                "comment": r.data.get("comment", ""),
            }
            for r in replies
        },
        "comment": case.data.get("check_remarks", ""),
    }
    draft = clean_draft(order, draft, internal_case=case)
    previous_status = case.status
    for r in replies:
        r.status = "RECALLED"
    for r in purchase_requests(order):
        if r.data.get("case_id") == case.id:
            r.status = "SUPERSEDED"
    case.data = {
        **case.data,
        "draft": draft,
        "draft_saved_at": utcnow().isoformat(),
        "review_pending": True,
    }
    case.status = "CHECKING"
    finish_tasks(order, case, "CANCELLED")
    task(order, case, user.id, "internal_check", "Step 2：本人檢查可用／可改造")
    db.session.flush()
    iq.update_status(order)
    order.version += 1
    iq.notify(
        order,
        [order.creator_id],
        f"具名核對返回修改 {order.number}",
        f"{user.display_name} 正在重新核對，原結果暫不生效。",
    )
    iq.log(
        order,
        user,
        "INTERNAL_CHECK_RETURN",
        {
            "case_id": case.id,
            "previous_status": previous_status,
            "reply_ids": [r.id for r in replies],
            "remarks": reason,
        },
    )


def check(order, user, data):
    from . import inquiries as iq

    case = case_for(order, user, data)
    require_checker(order, user, case)
    if data.get("shipped_confirmed") is True:
        fail("請先提交核查結果，再到發料步驟確認寄出")
    if case.status != "CHECKING":
        fail("核查已確認；請先使用返回修改，已交接或資料已鎖定則不可改寫", 409)
    items = data.get("items")
    expected = set(case.data["line_ids"])
    if (
        not isinstance(items, list)
        or len(items) != len(expected)
        or any(not isinstance(i, dict) for i in items)
        or {i.get("line_id") for i in items} != expected
    ):
        fail("請逐項回覆此子單的全部缺口，不能增刪需求")
    remarks = text(data, "remarks", False)
    snapshots = {line.id: line for line in iq.lines(order)}
    found = False
    clean = []
    for item in items:
        if item.get("result") not in {"NONE", "AVAILABLE", "REWORK", "MIXED"}:
            fail("請選擇不具備、可直接用或可改造")
        offers = iq.validate_offers(item, snapshots[item["line_id"]], named_check=True)
        if sum((number(o["quantity"]) for o in offers), Decimal(0)) > number(
            case.data["gaps"][item["line_id"]]
        ):
            fail("可供合計超過此子單需求缺口")
        found = found or bool(offers)
        clean.append(
            {
                "line_id": item["line_id"],
                "result": item["result"],
                "offers": offers,
                "comment": text(item, "comment", False),
            }
        )
    for old in checks(order, case):
        old.status = "SUPERSEDED"
    for item in clean:
        db.session.add(
            WorkResource(
                order_id=order.id,
                line_id=item["line_id"],
                kind="INTERNAL_REPLY",
                status="CONFIRMED",
                actor_id=user.id,
                data={
                    **item,
                    "case_id": case.id,
                    "round": order.data["round"],
                    "run": case.data["run"],
                    "item_snapshot": serialize(snapshots[item["line_id"]]),
                    "checked_at": utcnow().isoformat(),
                },
            )
        )
    case.data = {
        **{
            k: v
            for k, v in case.data.items()
            if k not in {"draft", "draft_saved_at", "review_pending", "can_transport"}
        },
        "processing_started_at": case.data.get("processing_started_at")
        or utcnow().isoformat(),
        "check_remarks": remarks,
    }
    case.status = "READY_TO_SHIP" if found else "PURCHASE_PENDING"
    if not found:
        finish_tasks(order, case)
    db.session.flush()
    iq.update_status(order)
    order.version += 1
    iq.notify(
        order,
        [order.creator_id],
        f"具名找料已回覆 {order.number}",
        f"{user.display_name} 已完成檢查；有料不代表已收妥，需完成交收才計入覆蓋。",
    )
    iq.log(
        order,
        user,
        "INTERNAL_CHECK",
        {"case_id": case.id, "status": case.status, "items": clean, "remarks": remarks},
    )


def ship(order, user, data):
    if data.get("shipped_confirmed") is not True:
        fail("請先確認石料已實際寄出")
    from . import inquiries as iq

    case = case_for(order, user, data)
    require_checker(order, user, case)
    if case.status != "READY_TO_SHIP":
        fail("須有已核對的可用／可改造石料，才可登記發料", 409)
    delivery = text(data, "delivery_number", False, 120)
    transport = text(data, "transport_reference", False, 500)
    tracking = text(data, "tracking_number", False, 120)
    remarks = text(data, "remarks", False)
    process = text(data, "process_number", False, 120)
    if not checks(order, case):
        fail("缺少本輪查料明細", 409)
    case.data = {
        **case.data,
        "delivery_number": delivery,
        "tracking_number": tracking,
        "transport_reference": transport,
        "process_number": process,
        "shipment_remarks": remarks,
        "shipped_confirmed": True,
        "shipped_at": utcnow().isoformat(),
    }
    case.status = "IN_TRANSIT"
    finish_tasks(order, case)
    task(
        order,
        case,
        order.creator_id,
        "internal_receive",
        "內部供料：核對實收數量／重量及是否符合需求",
    )
    order.version += 1
    iq.notify(
        order,
        [order.creator_id],
        f"內部供料待接收 {order.number}",
        f"{user.display_name} 已登記發料，請核對實收及可用量。",
    )
    iq.log(
        order,
        user,
        "INTERNAL_SHIP",
        {
            "case_id": case.id,
            "shipped_confirmed": True,
            "delivery_number": delivery,
            "tracking_number": tracking,
            "transport_reference": transport,
            "process_number": process,
            "remarks": remarks,
            "items": [
                {"item_snapshot": r.data["item_snapshot"], "offers": r.data["offers"]}
                for r in checks(order, case)
            ],
        },
    )


def save_tracking(order, user, data):
    from . import inquiries as iq

    case = case_for(order, user, data)
    require_checker(order, user, case)
    if case.status != "IN_TRANSIT" or case.data.get("receipt_started_at"):
        fail("僅接收方尚未開始驗收的發料可補登快遞單號", 409)
    tracking = text(data, "tracking_number", limit=120)
    remarks = text(data, "remarks")
    case.data = {**case.data, "tracking_number": tracking}
    order.version += 1
    iq.notify(
        order,
        [order.creator_id],
        f"內調快遞資料已更新 {order.number}",
        f"快遞單號：{tracking}，請核對到貨後驗收。",
    )
    iq.log(
        order,
        user,
        "INTERNAL_TRACKING",
        {"case_id": case.id, "tracking_number": tracking, "remarks": remarks},
    )


def receive(order, user, data):
    from . import inquiries as iq

    iq.owner(order, user)
    case = case_for(order, user, data)
    if case.status != "IN_TRANSIT":
        fail("只有已發料的子單可以接收確認", 409)
    if data.get("receipt_confirmed") is not True:
        fail("请先确认本次快递已实际签收")
    proposals = {
        o["id"]: (r, o) for r in checks(order, case) for o in r.data.get("offers", [])
    }
    values = data.get("receipts")
    if (
        not isinstance(values, list)
        or len(values) != len(proposals)
        or any(not isinstance(v, dict) for v in values)
        or {v.get("offer_id") for v in values} != set(proposals)
    ):
        fail("請核對每條發料明細，不可漏項或重複")
    remarks = text(data, "remarks", False)
    clean = []
    for value in values:
        reply, offer = proposals[value["offer_id"]]
        quantity = number(value.get("quantity"), True)
        if quantity > number(offer["quantity"]):
            fail("實際符合需求量不可超過發料量")
        weight = (
            None if value.get("weight") in (None, "") else number(value["weight"], True)
        )
        unit = text(value, "weight_unit", limit=30)
        if not same_unit(unit, offer["weight_unit"]):
            fail("核對重量單位須與發料一致，不自動換算")
        if quantity > 0 and weight is not None and weight <= 0:
            fail("接收可用石料須填寫實際重量")
        if (
            offer["kind"] == "REWORK"
            and quantity > 0
            and value.get("rework_completed") is not True
        ):
            fail("改造石料須確認已完成改造且符合需求，才能採用")
        snapshot = {
            **offer,
            "line_id": reply.line_id,
            "reply_id": reply.id,
            "room": offer["supply_room"],
            "actor_id": reply.actor_id,
            "stage": "STEP2",
            "case_id": case.id,
        }
        if quantity > 0:
            db.session.add(
                WorkResource(
                    order_id=order.id,
                    line_id=reply.line_id,
                    kind="INQUIRY_ALLOCATION",
                    status="CONFIRMED",
                    actor_id=user.id,
                    quantity=quantity,
                    unit=offer["unit"],
                    data={
                        "round": order.data["round"],
                        "offer_id": offer["id"],
                        "reply_id": reply.id,
                        "offer_snapshot": snapshot,
                        "remarks": remarks,
                        "confirmed_at": utcnow().isoformat(),
                        "stage": "STEP2",
                        "case_id": case.id,
                    },
                )
            )
        clean.append(
            {
                "offer_id": offer["id"],
                "source_reference": offer["source_reference"],
                "stone_type": offer["stone_type"],
                "unit": offer["unit"],
                "quantity": str(quantity),
                "weight": str(weight) if weight is not None else None,
                "weight_unit": unit,
                "rework_completed": value.get("rework_completed") is True,
            }
        )
    case.data = {
        **case.data,
        "receipts": clean,
        "receipt_confirmed": True,
        "received_at": utcnow().isoformat(),
        "received_by": user.id,
        "receipt_remarks": remarks,
    }
    case.data = {
        **case.data,
        "completed_at": case.data["received_at"],
        "completed_by": user.id,
        "completion_remarks": remarks,
    }
    case.status = "RECEIVED"
    finish_tasks(order, case)
    db.session.flush()
    iq.update_status(order)
    order.version += 1
    iq.log(
        order,
        user,
        "INTERNAL_RECEIVE",
        {
            "case_id": case.id,
            "receipts": clean,
            "receipt_confirmed": True,
            "remarks": remarks,
        },
    )


def complete_handoff(order, user, data):
    from . import inquiries as iq

    case = case_for(order, user, data)
    require_checker(order, user, case)
    if case.status != "RECEIPT_ACCEPTED" or not case.data.get("received_at"):
        fail("須先由工單發起人完成驗收，發料人才可確認辦結", 409)
    remarks = text(data, "remarks")
    for allocation in rows(WorkResource, order_id=order.id, kind="INQUIRY_ALLOCATION"):
        if (
            allocation.status == "PENDING_SHIPPER_CONFIRM"
            and allocation.data.get("case_id") == case.id
            and allocation.data.get("round") == order.data["round"]
        ):
            allocation.status = "CONFIRMED"
    case.data = {
        **case.data,
        "completed_at": utcnow().isoformat(),
        "completed_by": user.id,
        "completion_remarks": remarks,
    }
    case.status = "RECEIVED"
    finish_tasks(order, case)
    db.session.flush()
    iq.update_status(order)
    order.version += 1
    iq.notify(
        order,
        [order.creator_id],
        f"內調交收已辦結 {order.number}",
        "發料人已確認驗收結果，可用量已合併；全部需求滿足後可確認非外購結案。",
    )
    iq.log(
        order,
        user,
        "INTERNAL_COMPLETE",
        {
            "case_id": case.id,
            "receipts": case.data.get("receipts", []),
            "remarks": remarks,
        },
    )


def request_purchase(order, user, data):
    case = case_for(order, user, data)
    require_checker(order, user, case)
    fail("具名核查結果已自動彙總，請由工單申請人覆核後發起外購，無需另建草稿", 409)


def cancel(order, user, data):
    from . import inquiries as iq

    iq.owner(order, user)
    if not started(order):
        fail("尚未啟動Step 2", 409)
    from .handoff_guards import case_started

    if any(case_started(order, c) or c.status != "CHECKING" for c in cases(order)):
        fail("指定負責人已開始處理，不能撤回具名派單", 409)
    remarks = text(data, "remarks")
    for case in cases(order):
        finish_tasks(order, case, "CANCELLED")
        case.status = "CANCELLED"
    order.data = {**order.data, "internal_started": False}
    order.version += 1
    iq.update_status(order)
    iq.log(order, user, "INTERNAL_CANCEL", {"remarks": remarks})


def handoff_complete(order, case):
    from .external_applications import application

    return case.status == "RECEIVED" or (
        case.status in {"PURCHASE_PENDING", "PURCHASE_REQUESTED"}
        and application(order) is not None
    )


def pending_tasks(order, case):
    from . import inquiries as iq

    if order.status not in iq.ACTIVE or handoff_complete(order, case):
        return []
    return [
        t
        for t in rows(WorkTask, order_id=order.id, status="OPEN")
        if t.target_id == case.id
        and t.action
        in {"internal_check", "internal_ship", "internal_receive", "internal_complete"}
    ]


def can_remind(order, user):
    from . import inquiries as iq

    return (
        order.status in iq.ACTIVE
        and user.is_active
        and not admin(user)
        and case_account_matches(order, user)
        and (
            order.creator_id == user.id
            or bool(rows(WorkTask, order_id=order.id, user_id=user.id, status="OPEN"))
        )
    )


def remind(order, user, data):
    from . import inquiries as iq

    if not can_remind(order, user):
        fail("只有發起人或目前待辦處理人可以催單", 403)
    case = next((c for c in cases(order) if c.id == data.get("case_id")), None)
    if not case:
        fail("找不到本輪內部找料子單", 404)
    tasks = pending_tasks(order, case)
    recipients = sorted(
        {
            t.user_id
            for t in tasks
            if t.user_id != user.id and db.session.get(User, t.user_id).is_active
        }
    )
    if not recipients:
        fail("此項已完成或沒有可催辦的其他處理人", 409)
    from .task_notifications import send_reminder

    send_reminder(
        order,
        user,
        recipients,
        f"具名核查／交收催單 {order.number}",
        f"{user.display_name} 提醒你處理尚未完成的待辦。",
        action=tasks[0].action,
        target=case.id,
        expected_version=data.get("expected_version"),
    )
    iq.log(
        order,
        user,
        "INTERNAL_REMIND",
        {
            "case_id": case.id,
            "recipients": recipients,
            "task_ids": [t.id for t in tasks],
        },
    )


def can_start_case(order, owner):
    from . import inquiries as iq

    return (
        owner
        and order.status in iq.ACTIVE
        and not started(order)
        and not all(line.category == "DIAMOND" for line in iq.lines(order))
        and iq.completed_rooms(order) == set(order.data.get("query_rooms", []))
        and any(number(s["gap"], True) > 0 for s in iq.coverage(order))
    )


def public(order, user):
    from . import inquiries as iq
    from .handoff_guards import case_started

    all_cases = cases(order)
    owner = order.creator_id == user.id and not admin(user)
    # Caller has already passed inquiry.readable. Share the submitted snapshot,
    # but keep commands personal and unsubmitted drafts private to the assignee.
    visible = all_cases
    result = []
    for case in visible:
        snapshot = serialize(case)
        if not assigned(order, user, case):
            snapshot["data"] = {
                k: v
                for k, v in snapshot["data"].items()
                if k
                not in {"draft", "draft_saved_at", "review_pending", "can_transport"}
            }
        waiting = pending_tasks(order, case)
        result.append(
            {
                **snapshot,
                "assignee": db.session.get(User, case.data["assignee_id"]).display_name,
                "handoff_complete": handoff_complete(order, case),
                "pending_handlers": [
                    {
                        "name": db.session.get(User, t.user_id).display_name,
                        "action": "internal_ship"
                        if case.status == "READY_TO_SHIP"
                        else t.action,
                    }
                    for t in waiting
                ],
                "can_remind": can_remind(order, user)
                and any(
                    t.user_id != user.id and db.session.get(User, t.user_id).is_active
                    for t in waiting
                ),
                "can_return_check": can_return_check(order, user, case),
                "can_begin_check": order.status in iq.ACTIVE
                and assigned(order, user, case)
                and case.status == "CHECKING"
                and not case_started(order, case),
                "can_begin_receive": order.status in iq.ACTIVE
                and owner
                and case.status == "IN_TRANSIT"
                and not case.data.get("receipt_started_at"),
                "can_recall_ship": order.status in iq.ACTIVE
                and assigned(order, user, case)
                and case.status == "IN_TRANSIT"
                and not case.data.get("receipt_started_at"),
                "checks": [serialize(r) for r in checks(order, case)],
                "can_check": assigned(order, user, case)
                and case.status == "CHECKING"
                and order.status in iq.ACTIVE,
                "can_ship": order.status in iq.ACTIVE
                and assigned(order, user, case)
                and case.status == "READY_TO_SHIP",
                "can_receive": order.status in iq.ACTIVE
                and owner
                and case.status == "IN_TRANSIT",
                "can_update_tracking": order.status in iq.ACTIVE
                and assigned(order, user, case)
                and case.status == "IN_TRANSIT"
                and not case.data.get("receipt_started_at"),
                "can_complete": order.status in iq.ACTIVE
                and assigned(order, user, case)
                and case.status == "RECEIPT_ACCEPTED",
                "can_request_purchase": False,
            }
        )
    previous = next(
        (
            c
            for c in reversed(
                rows(WorkResource, order_id=order.id, kind="INTERNAL_CASE")
            )
            if c.data.get("round") == order.data.get("round")
            and c.status == "CANCELLED"
        ),
        None,
    )
    return {
        "start_draft": {"remarks": previous.data.get("remarks", "")}
        if owner and previous and not started(order)
        else {},
        "started": started(order),
        "cases": result,
        "can_start": can_start_case(order, owner),
        "can_cancel": owner
        and started(order)
        and bool(all_cases)
        and all(
            c.status == "CHECKING" and not case_started(order, c) for c in all_cases
        ),
        "purchase_requests": [
            serialize(r)
            for r in purchase_requests(order)
            if owner or admin(user) or r.data["assignee_id"] == user.id
        ],
    }
