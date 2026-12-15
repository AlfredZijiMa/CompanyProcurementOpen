"""Post-closure references; never mutate orders, invoices, or workflow tasks."""

from decimal import Decimal
from ..extensions import db
from ..models.prd_v1 import WorkOrder, WorkResource, utcnow
from ..models import User
from . import inquiries as iq
from .combined_settlement import related, categories
from .work_order_archiving import COMPLETED
from .prd_v1 import fail, serialize, admin, case_account_matches


def eligible(order, user):
    return iq.is_inquiry(order) and order.status in COMPLETED and related(order, user)


def member(order):
    return {
        "id": order.id,
        "number": order.number,
        "po": order.source_reference,
        "title": order.title,
        "status": order.status,
        "version": order.version,
        "categories": sorted(categories(order)),
        "lines": [serialize(line) for line in iq.lines(order)],
    }


def visible(record, user):
    lead = db.session.get(WorkOrder, record.order_id)
    return (
        user.is_active
        and case_account_matches(lead, user)
        and (
            record.actor_id == user.id
            or user.id in record.data["reviewers"].values()
            or eligible(lead, user)
        )
    )


def present(record, user):
    orders = [db.session.get(WorkOrder, oid) for oid in record.data["order_ids"]]
    action_order = next((o for o in orders if eligible(o, user)), orders[0])
    quantities = {}
    for order in orders:
        for line in iq.lines(order):
            quantities[line.unit] = (
                quantities.get(line.unit, Decimal(0)) + line.quantity
            )
    return {
        **serialize(record),
        "action_order_id": action_order.id,
        "action_version": action_order.version,
        "quantities": {
            unit: format(quantity, ".2f") for unit, quantity in quantities.items()
        },
        "members": [member(o) for o in orders],
        "can_accept": record.status == "CONSENT"
        and not admin(user)
        and any(
            uid == user.id and oid not in record.data["accepted"]
            for oid, uid in record.data["reviewers"].items()
        ),
        "can_cancel": record.actor_id == user.id
        and record.status in {"CONSENT", "LINKED"},
    }


def listing(user):
    orders = db.session.scalars(
        db.select(WorkOrder)
        .where(WorkOrder.status.in_(COMPLETED))
        .order_by(WorkOrder.created_at.desc())
    ).all()
    records = db.session.scalars(
        db.select(WorkResource).filter_by(kind="PO_ASSOCIATION")
    ).all()
    legacy = db.session.scalars(
        db.select(WorkResource).filter_by(kind="COMBINED_SETTLEMENT")
    ).all()
    return {
        "items": [member(o) for o in orders if eligible(o, user)],
        "legacy": [
            {
                "id": r.id,
                "order_id": r.order_id,
                "status": r.status,
                "number": db.session.get(WorkOrder, r.order_id).number,
            }
            for r in legacy
            if related(db.session.get(WorkOrder, r.order_id), user)
        ],
        "records": [present(r, user) for r in records if visible(r, user)],
    }


def command(order, user, data, action):
    if not eligible(order, user):
        fail("仅已办结且与本人流程关联的工单可以关联", 403)
    if action == "create":
        if set(data) - {"order_ids", "expected_version"}:
            fail("关联字段不正确")
        ids = data.get("order_ids")
        if (
            not isinstance(ids, list)
            or not 2 <= len(ids) <= 10
            or any(not isinstance(i, str) for i in ids)
            or len(set(ids)) != len(ids)
            or order.id not in ids
        ):
            fail("请选择二至十张不同的已办结工单")
        orders = [db.session.get(WorkOrder, oid) for oid in ids]
        if any(o is None or not eligible(o, user) for o in orders):
            fail("仅已办结且与本人流程关联的工单可以关联", 403)
        if any(categories(o) != categories(order) for o in orders):
            fail("请选择相同石料大类的工单")
        if any(not db.session.get(User, o.creator_id).is_active for o in orders):
            fail("工单发起人已停用，无法确认关联", 409)
        for existing in db.session.scalars(
            db.select(WorkResource).filter_by(kind="PO_ASSOCIATION")
        ):
            if existing.status in {"CONSENT", "LINKED"} and set(
                existing.data["order_ids"]
            ) == set(ids):
                fail("这些工单已有有效关联", 409)
        accepted = [o.id for o in orders if o.creator_id == user.id]
        r = WorkResource(
            order_id=order.id,
            kind="PO_ASSOCIATION",
            actor_id=user.id,
            status="LINKED" if len(accepted) == len(ids) else "CONSENT",
            data={
                "order_ids": ids,
                "reviewers": {o.id: o.creator_id for o in orders},
                "accepted": accepted,
                "revision": 1,
                "history": [],
            },
        )
        db.session.add(r)
    else:
        if set(data) - {"record_id", "revision", "expected_version"}:
            fail("关联字段不正确")
        r = db.session.scalar(
            db.select(WorkResource)
            .where(
                WorkResource.id == data.get("record_id"),
                WorkResource.kind == "PO_ASSOCIATION",
            )
            .with_for_update()
        )
        if not r or order.id not in r.data["order_ids"] or not visible(r, user):
            fail("没有此关联记录的权限", 403)
        if data.get("revision") != r.data["revision"]:
            fail("关联记录已更新，请刷新后重试", 409)
        if action == "accept" and any(
            db.session.get(WorkOrder, oid).status not in COMPLETED
            for oid in r.data["order_ids"]
        ):
            fail("仅已办结且与本人流程关联的工单可以关联", 409)
        state = present(r, user)
        if action in {"accept", "reject"} and state["can_accept"]:
            accepted = list(
                set(r.data["accepted"])
                | {oid for oid, uid in r.data["reviewers"].items() if uid == user.id}
            )
            r.data = {**r.data, "accepted": accepted}
            r.status = (
                "REJECTED"
                if action == "reject"
                else (
                    "LINKED" if set(accepted) == set(r.data["order_ids"]) else "CONSENT"
                )
            )
        elif action == "cancel" and state["can_cancel"]:
            r.status = "CANCELLED"
        else:
            fail("目前状态或本人权限不允许此操作", 403)
        r.data = {**r.data, "revision": r.data["revision"] + 1}
    r.data = {
        **r.data,
        "history": [
            *r.data["history"],
            {
                "action": action,
                "actor_id": user.id,
                "name": user.display_name,
                "at": utcnow().isoformat(),
            },
        ],
    }
    db.session.flush()
    return present(r, user)
