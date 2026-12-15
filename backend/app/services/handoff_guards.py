"""Irreversible processing boundaries; expired leases never erase history."""

from ..models.prd_v1 import WorkResource, WorkEvent
from .prd_v1 import rows


def room_started(order):
    return any(
        r.data.get("round") == order.data.get("round")
        and (
            r.kind == "INQUIRY_CLAIM"
            and r.data.get("claimed_at")
            or r.kind == "INQUIRY_REPLY"
        )
        for r in rows(WorkResource, order_id=order.id)
    )


def ever_processed(order):
    if order.data.get("ever_processed"):
        return True
    return any(
        (r.kind == "INQUIRY_CLAIM" and r.data.get("claimed_at"))
        or r.kind not in {"INQUIRY_CLAIM", "INTERNAL_CASE", "NOTE", "SUPPLEMENT"}
        for r in rows(WorkResource, order_id=order.id)
    )


def reply_consumed(order):
    # Starting the next aggregate stage counts, even if later cancelled.
    return (
        order.data.get("adoption_started_round") == order.data.get("round")
        or any(
            r.data.get("round") == order.data.get("round")
            and r.kind in {"INQUIRY_ALLOCATION", "INTERNAL_CASE"}
            for r in rows(WorkResource, order_id=order.id)
        )
        or any(
            e.action == "INQUIRY_ADOPT"
            and e.data.get("round") == order.data.get("round")
            for e in rows(WorkEvent, order_id=order.id)
        )
    )


def case_started(order, case):
    return bool(case.data.get("processing_started_at")) or any(
        r.data.get("case_id") == case.id
        for r in rows(WorkResource, order_id=order.id, kind="INTERNAL_REPLY")
    )
