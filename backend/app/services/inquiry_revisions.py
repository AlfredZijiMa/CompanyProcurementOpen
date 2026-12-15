"""Returned-demand revision and explicit discard preserve prior evidence."""

from copy import deepcopy
from ..models.prd_v1 import WorkTask, WorkNotification, utcnow
from .prd_v1 import rows, text, fail, serialize
from . import inquiries as iq, external_applications as external


def revise(order, user, data):
    iq.owner(order, user)
    if order.status == "REVISION_DRAFT":
        fail("已在修訂草稿，請直接編輯、保存並重新提交", 409)
    if not external.can_revise(order):
        fail("請先收回核查／簽回結果，且不得存在在途或已提交詢價的工單", 409)
    remarks = text(data, "remarks")
    snapshot = {
        "round": order.data["round"],
        "items": [serialize(line) for line in iq.lines(order)],
        "coverage": iq.coverage(order),
        "replies": [serialize(r) for r in iq.replies(order)],
        "adoptions": [serialize(r) for r in iq.allocations(order)],
        "room_targets": {
            line.id: iq.required_rooms(order, line.id) for line in iq.lines(order)
        },
        "reason": remarks,
    }
    app = external.application(order)
    if app:
        app.status = "SUPERSEDED"
        external.finish(order, app, "CANCELLED")
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        t.status = "CANCELLED"
        t.completed_at = utcnow()
    from .inquiry_claims import invalidate

    invalidate(order, user, "需求已撤回重提")
    for n in rows(WorkNotification, order_id=order.id):
        n.active = False
    order.data = {
        **order.data,
        "revision_history": [
            *order.data.get("revision_history", []),
            deepcopy(snapshot),
        ],
        "internal_started": False,
        "revision_pending": True,
        "adoption_started_round": None,
    }
    order.status = "REVISION_DRAFT"
    order.version += 1
    iq.log(
        order,
        user,
        "INQUIRY_REVISE",
        {
            "remarks": remarks,
            "previous_round": snapshot["round"],
            "items": snapshot["items"],
        },
    )


def discard(order, user, data):
    iq.owner(order, user)
    if not external.can_revise(order):
        fail("只可在核查／簽回已返回且尚未進入詢價時作廢；其他情況請Admin處理", 409)
    reason = text(data, "remarks")
    order.data = {**order.data, "discard_authorized": True, "discard_reason": reason}
    iq.log(order, user, "INQUIRY_DISCARD", {"remarks": reason})
    from .work_order_deletion import delete_order

    delete_order(order, user)
