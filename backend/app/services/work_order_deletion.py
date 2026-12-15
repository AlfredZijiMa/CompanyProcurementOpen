"""Soft deletion of work-order aggregates; evidence and audit history survive."""

from ..models.prd_v1 import WorkTask, WorkNotification, WorkGrant, utcnow
from .prd_v1 import admin, case_account_matches, rows, fail, event
from .audit import record
from .work_order_archiving import archived


def can_delete(order, user):
    if order.status == "DELETED":
        return False
    if admin(user):
        return True
    if archived(order):
        return False
    if (
        order.data.get("flow_kind") == "STEP1_INQUIRY"
        and order.data.get("discard_authorized")
        and order.creator_id == user.id
        and case_account_matches(order, user)
    ):
        return True
    from .handoff_guards import ever_processed

    return (
        order.status in {"DRAFT", "WITHDRAWN"}
        and not ever_processed(order)
        and order.creator_id == user.id
        and case_account_matches(order, user)
    )


def validate_delete(order, user):
    if order.status == "DELETED":
        fail("找不到工單", 404)
    if not can_delete(order, user):
        fail(
            "只可刪除本人未派發草稿或尚未處理便撤回的工單；已派發或曾開始處理的工單僅Admin可刪除",
            403,
            "ASSIGNMENT_SCOPE",
        )


def delete_order(order, user):
    validate_delete(order, user)
    from .inquiry_claims import invalidate

    invalidate(order, user, "工單已刪除")
    old_status = order.status
    now = utcnow()
    order.data = {
        **order.data,
        "deleted_from_status": old_status,
        "deleted_by": user.id,
        "deleted_at": now.isoformat(),
    }
    order.status = "DELETED"
    order.version += 1
    for task in rows(WorkTask, order_id=order.id, status="OPEN"):
        task.status = "CANCELLED"
        task.completed_at = now
    for grant in rows(WorkGrant, order_id=order.id):
        grant.expires_at = now
    for notice in rows(WorkNotification, order_id=order.id):
        notice.active = False
    action = (
        "INQUIRY_DELETE"
        if order.data.get("flow_kind") == "STEP1_INQUIRY"
        else "WORK_ORDER_DELETE"
    )
    details = {
        "previous_status": old_status,
        "retained_history": True,
        "number": order.number,
    }
    event(order, user, action, details)
    record(user.id, action, "work_order", None, new={"order_id": order.id, **details})
