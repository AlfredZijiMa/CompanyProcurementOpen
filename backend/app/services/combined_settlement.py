"""Joint settlement of completed receipts, with each PO owner's consent.

All members are versioned in the same transaction. Individual invoice processing
is excluded while linked, preventing a second allocation of the same receipts.
Original invoice values and calculated differences remain separate evidence.
"""

from decimal import Decimal
from ..extensions import db
from ..models.prd_v1 import (
    WorkOrder,
    WorkResource,
    WorkTask,
    WorkEvent,
    WorkGrant,
)
from ..models import User
from .prd_v1 import (
    rows,
    serialize,
    fail,
    admin,
    case_account_matches,
    digest,
)
from . import inquiries as iq, inquiry_billing as billing, inquiry_fulfilment as f


def record(order):
    rid = (
        order.data.get("reference_settlement_id")
        or order.data.get("combined_settlement_id")
        or next(iter(reversed(order.data.get("partial_settlement_ids", []))), None)
    )
    return db.session.get(WorkResource, rid) if rid else None


def members(r):
    return [db.session.get(WorkOrder, oid) for oid in r.data["order_ids"]]


def review_hash(r):
    return digest({"invoice": r.data.get("invoice"), "sources": record_sources(r)})


def source_key(s):
    return s["batch_id"] + ":" + s["line_id"]


def settled_keys(order):
    return {
        source_key(s)
        for rid in order.data.get("partial_settlement_ids", [])
        if (r := db.session.get(WorkResource, rid)) and r.status == "CLOSED"
        for s in r.data.get("invoice", {}).get("items", [])
        if s["order_id"] == order.id
    }


def available(order):
    if order.status not in {"GOODS_PROCESSING", "STEP6_COMPLETE"} or billing.root(
        order
    ):
        return []
    if any(
        p.data.get("batch_register") and not p.data.get("delivery_closed")
        for p in rows(WorkResource, order_id=order.id, kind="INQUIRY_PURCHASE")
    ):
        return []
    if any(b.status != "SETTLED" for b in f.batches(order)):
        return []
    used = settled_keys(order)
    return [
        s
        for s in sources([order])
        if source_key(s) not in used and Decimal(s["retained"]) > 0
    ]


def record_sources(r):
    if r.status == "CLOSED" and r.data.get("partial"):
        return [
            {k: v for k, v in s.items() if k != "original_line_amount"}
            for s in r.data["invoice"]["items"]
        ]
    ss = sources(members(r), r.data.get("reference_ids", []))
    keys = r.data.get("source_keys")
    return (
        [s for s in ss if source_key(s) in keys]
        if keys is not None
        else [
            s
            for s in ss
            if source_key(s)
            not in settled_keys(db.session.get(WorkOrder, s["order_id"]))
        ]
    )


def differences_confirmed(r):
    resolution = r.data.get("difference_confirmation", {})
    return bool(resolution and resolution.get("hash") == review_hash(r))


def sources(orders, reference_ids=()):
    return [
        {**s, "order_id": o.id, "po": o.source_reference, "order_number": o.number}
        for o in orders
        if o.id not in reference_ids
        for s in billing.sources(o)
    ]


def reviewer(order):
    if order.status == "CLOSED_PURCHASE":
        event = db.session.scalar(
            db.select(WorkEvent)
            .where(
                WorkEvent.order_id == order.id,
                WorkEvent.action.in_(["BILLING_CLOSE", "COMBINED_SETTLEMENT_CLOSE"]),
            )
            .order_by(WorkEvent.id.desc())
        )
        return event.actor_id if event else None
    return order.data.get("receipt_handler_id", order.creator_id)


def categories(order):
    return {line.category for line in iq.lines(order)}


def related(order, user):
    return (
        user.is_active
        and not admin(user)
        and case_account_matches(order, user)
        and (
            order.creator_id == user.id
            or order.data.get("receipt_handler_id") == user.id
            or any(line.buyer_id == user.id for line in iq.lines(order))
            or any(
                rows(model, order_id=order.id, **{field: user.id})
                for model, field in [
                    (WorkTask, "user_id"),
                    (WorkGrant, "user_id"),
                    (WorkEvent, "actor_id"),
                ]
            )
        )
    )


def matches(order, other, user):
    return (
        other.id != order.id
        and iq.is_inquiry(other)
        and other.status != "DELETED"
        and bool(categories(order))
        and categories(other) == categories(order)
        and related(other, user)
    )


def candidates(order, user):
    from .diamond_case import sheets

    iq.readable(order, user)
    result = []
    for o in db.session.scalars(
        db.select(WorkOrder).order_by(WorkOrder.created_at.desc())
    ):
        if not matches(order, o, user):
            continue
        uid = reviewer(o)
        u = db.session.get(User, uid) if uid else None
        reason = ""
        if not u or not u.is_active:
            reason = "未找到有效审核人"
        elif o.data.get("reference_settlement_id") or (
            o.data.get("combined_settlement_id") and o.status != "CLOSED_PURCHASE"
        ):
            reason = "已加入其他合并结算"
        result.append(
            {
                "id": o.id,
                "number": o.number,
                "po": o.source_reference,
                "title": o.title,
                "status": o.status,
                "room": o.data["demand_room"],
                "supplier": " / ".join(sorted({s.data["supplier"] for s in sheets(o)})),
                "reviewer": u.display_name if u else "—",
                "reference_only": o.status == "CLOSED_PURCHASE",
                "reason": reason,
                "category": " / ".join(sorted(categories(o))),
                "sources": available(o) if not reason else [],
            }
        )
    return result


def public(order, user, selected_record=None):
    r = selected_record or record(order)
    owner = (
        user.is_active
        and order.creator_id == user.id
        and not admin(user)
        and case_account_matches(order, user)
    )
    can_create = False
    permitted = (
        owner
        or admin(user)
        or (
            r
            and (
                user.id == r.actor_id
                or user.id in set(r.data.get("reviewers", {}).values())
            )
        )
    )
    extras = {
        "can_create": can_create,
        "available_sources": available(order) if can_create and owner else [],
        "history": [
            serialize(db.session.get(WorkResource, rid))
            for rid in order.data.get("partial_settlement_ids", [])
        ]
        if permitted
        else [],
    }
    if not r:
        return extras
    os = members(r)
    if not (
        admin(user)
        or user.id == r.actor_id
        or user.id in {o.creator_id for o in os}
        or user.id in set(r.data.get("reviewers", {}).values())
    ):
        return None
    return {
        **extras,
        "record": serialize(r),
        "members": [
            {
                "id": o.id,
                "number": o.number,
                "po": o.source_reference,
                "creator_id": o.creator_id,
                "room": o.data["demand_room"],
                "reference_only": o.id in r.data.get("reference_ids", []),
                "accepted": o.id in r.data["accepted"],
            }
            for o in os
        ],
        "sources": [] if r.data.get("link_only") else record_sources(r),
        "can_accept": False,
        "can_edit": False,
        "can_resolve": False,
        "can_submit": False,
        "can_close": False,
        "can_cancel": False,
        "lead_order_id": r.order_id,
    }


def command(order, user, data, action):
    fail("多PO关联请使用独立页面；旧合并结算仅供查阅", 409)
