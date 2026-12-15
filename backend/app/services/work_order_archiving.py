"""Shared pool filing, separate from business closure and evidence snapshots."""

from ..models.prd_v1 import utcnow
from .prd_v1 import admin, case_account_matches, event, fail
from .audit import record

COMPLETED = {"CLOSED", "CLOSED_STOCK", "CLOSED_INTERNAL", "CLOSED_PURCHASE"}


def archived(order):
    # Legacy archived_at denotes a closure snapshot, not the owner's filing decision.
    return order.status in COMPLETED or bool(order.data.get("pool_archive"))


def can_archive(order, user):
    return (
        order.status in COMPLETED
        and not archived(order)
        and user.is_active
        and not admin(user)
        and order.creator_id == user.id
        and case_account_matches(order, user)
    )


def can_unarchive(order, user):
    return False


def auto_archive(order):
    if order.status in COMPLETED and not order.data.get("pool_archive"):
        order.data = {
            **order.data,
            "pool_archive": {
                "automatic": True,
                "at": utcnow().isoformat(),
                "status": order.status,
            },
        }


def validate_archive(order, user, undo=False):
    if undo:
        fail("已完成工單自動歸檔，請從全量工單查閱", 409)
    if (
        not user.is_active
        or admin(user)
        or order.creator_id != user.id
        or not case_account_matches(order, user)
    ):
        fail("僅工單發起人可歸檔本人已完成的工單", 403)
    if undo:
        if not archived(order):
            fail("工單尚未歸檔，請重新整理工單池", 409)
        return
    if order.status not in COMPLETED:
        fail("工單尚未完成，不能歸檔；交收完成不等於整單辦結", 409)
    if archived(order):
        fail("工單已歸檔，請重新整理工單池", 409)


def archive_order(order, user, undo=False):
    validate_archive(order, user, undo)
    details = {
        "by": user.id,
        "name": user.display_name,
        "at": utcnow().isoformat(),
        "status": order.status,
    }
    details["previous_archive"] = order.data.get("pool_archive")
    order.data = {**order.data, "pool_archive": None if undo else details}
    order.version += 1
    action = "WORK_ORDER_UNARCHIVE" if undo else "WORK_ORDER_ARCHIVE"
    event(order, user, action, details)
    record(user.id, action, "work_order", None, new={"order_id": order.id, **details})


def public(order, user):
    return {
        "archived": archived(order),
        "archive": order.data.get("pool_archive"),
        "can_archive": can_archive(order, user),
        "can_unarchive": can_unarchive(order, user),
    }
