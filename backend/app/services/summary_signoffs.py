"""Read-only compact sign-off evidence for native summary documents."""

from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkEvent, WorkOrder
from .inquiry_archive import ACTIONS, ROOMS, hk

KEYS = {
    "DIAMOND_OFFLINE",
    "DIAMOND_DECIDE",
    "DIAMOND_SHEET",
    "DIAMOND_FINISH",
    "DIAMOND_PROXY",
    "INQUIRY_SUBMIT",
    "INQUIRY_REPLY",
    "INTERNAL_CHECK",
    "INQUIRY_ADOPT",
    "EXTERNAL_SIGN",
    "QUOTATION_REVIEW",
    "APPROVAL_DECISION",
    "FULFIL_PURCHASE",
    "FULFIL_RECEIVE",
    "FULFIL_WAREHOUSE",
    "FULFIL_SELECT",
    "FULFIL_RETURN_CONFIRM",
    "FULFIL_SETTLE",
    "BILLING_VERIFY",
    "BILLING_HK_REVIEW",
    "BILLING_CLOSE",
    "COMBINED_SETTLEMENT_ACCEPT",
    "COMBINED_SETTLEMENT_CLOSE",
    "DIAMOND_CONFIRM",
    "DIAMOND_APPROVE",
    "DIAMOND_RECEIPT",
    "DIAMOND_MANDATE",
    "DIAMOND_RECORD",
}


def signoffs(order_ids, cutoff=None):
    query = (
        db.select(WorkEvent)
        .where(WorkEvent.order_id.in_(order_ids))
        .order_by(WorkEvent.at, WorkEvent.id)
    )
    groups = {}
    for e in db.session.scalars(query):
        if e.action not in KEYS:
            continue
        if cutoff and hk(e.at) > hk(cutoff):
            continue
        d = e.data or {}
        if e.action == "DIAMOND_SHEET" and d.get("draft"):
            continue
        user = db.session.get(User, e.actor_id)
        order = db.session.get(WorkOrder, e.order_id)
        label = ACTIONS.get(
            e.action,
            {
                "DIAMOND_OFFLINE": "線下批准（經辦代錄）",
                "DIAMOND_DECIDE": "老闆指定採購審批",
                "DIAMOND_SHEET": "收退貨及分石確認",
                "DIAMOND_FINISH": "收退貨完成",
                "DIAMOND_PROXY": "石房核查代錄",
                "DIAMOND_RECORD": "鑽石授權記錄",
                "DIAMOND_MANDATE": "鑽石採購授權",
                "DIAMOND_APPROVE": "鑽石採購審批",
                "DIAMOND_RECEIPT": "鑽石收退確認",
                "COMBINED_SETTLEMENT_ACCEPT": "確認合併結算",
                "COMBINED_SETTLEMENT_CLOSE": "合併結單",
            }.get(e.action, e.action),
        )
        if e.action == "APPROVAL_DECISION":
            label = d.get("approval_label") or {
                "A": "老闆預審",
                "B": "審批主管最終審批",
            }.get(d.get("stage"), str(d.get("stage", "審批")))
        result = {
            "APPROVED": "批准",
            "REJECTED": "退回",
            "NONE": "無可用料",
            "HAVE": "有貨",
        }.get(d.get("decision") or d.get("result"), "已記錄")
        room = ROOMS.get(d.get("room"), "")
        key = (
            label,
            room,
            user.display_name if user else "歷史帳號",
            result,
            hk(e.at)[:16],
        )
        groups.setdefault(key, set()).add(order.source_reference or order.number)
    return [
        dict(
            node=k[0],
            room=k[1],
            name=k[2],
            result=k[3],
            at=k[4],
            pos="、".join(sorted(v)),
        )
        for k, v in groups.items()
    ]
