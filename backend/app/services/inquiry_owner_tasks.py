"""Read-only handoffs which have no resource/task row yet, including old orders."""

from . import inquiries as iq
from .prd_v1 import number

DRAFT_STATUSES = {"DRAFT", "WITHDRAWN", "REVISION_DRAFT"}
STATUSES = (
    iq.ACTIVE
    | {
        "PURCHASE_AUTHORIZED",
        "GOODS_PROCESSING",
        "STEP6_COMPLETE",
        "INVOICE_PROCESSING",
    }
    | DRAFT_STATUSES
)
TOPICS = {
    "inquiry_edit": "supply",
    "inquiry_adopt": "supply",
    "internal_start": "supply",
    "inquiry_close": "supply",
    "external_start": "supply",
    "fulfil_initialize": "ordering",
    "fulfil_close_deliveries": "ordering",
    "billing_initialize": "invoice-followup",
}


def participants(order):
    from ..extensions import db
    from ..models import User
    from . import inquiry_quotations as q

    ids = {order.creator_id}
    if order.status in {"GOODS_PROCESSING", "STEP6_COMPLETE", "INVOICE_PROCESSING"}:
        ids.update(p.buyer_id for p in q.packets(order))
    return [
        u for uid in ids if uid and (u := db.session.get(User, uid)) and u.is_active
    ]


def handoffs(order, actor):
    if order.status == "INVOICE_PROCESSING":
        from . import inquiry_billing as billing

        r = billing.root(order)
        if r and r.status == "OWNER_REVIEW" and billing.eligible(order, actor, r):
            yield "billing_finish_check", "待買手正式結單", {}, r.id
        return
    if order.status == "GOODS_PROCESSING":
        from . import inquiry_fulfilment as fulfil
        from . import inquiry_quotations as quotations
        from flask import current_app

        if not current_app.config.get("BUYER_SETTLEMENT"):
            return
        from .diamond_case import mandate

        special = mandate(order)
        if special and special.status == "APPROVED":
            return
        packets = {
            p.id: (index, p) for index, p in enumerate(quotations.packets(order), 1)
        }
        for purchase in fulfil.records(order):
            if (
                purchase.kind != "INQUIRY_PURCHASE"
                or purchase.status != "PURCHASED"
                or purchase.data.get("delivery_closed")
            ):
                continue
            if purchase.packet_id not in packets:
                continue
            index, packet = packets[purchase.packet_id]
            batches = fulfil.batches(order, packet.id)
            outcome = fulfil.delivery_outcome(fulfil.delivery_balance(order, packet))
            if any(
                s.status in fulfil.supplements.OPEN
                for s in fulfil.supplements.records(order, packet)
            ):
                continue
            request = purchase.data.get("shortfall_request")
            if (
                outcome == "SHORTFALL"
                and request
                and fulfil.owner(order, actor)
                and batches
                and all(b.status == "SETTLED" for b in batches)
                and request["balance"] == fulfil.delivery_balance(order, packet)
            ):
                yield (
                    "fulfil_close_deliveries",
                    "確認是否接受需求缺口",
                    packet.data["quantities"],
                    purchase.id,
                )
            if quotations.assigned(
                order, actor, packet
            ) and fulfil.awaiting_delivery_close(purchase, batches, outcome):
                label = "需求已滿足，待買手確認進入核票"
                if len(packets) > 1:
                    label += f" · #{index}"
                yield (
                    "fulfil_close_deliveries",
                    label,
                    packet.data["quantities"],
                    purchase.id,
                )
        return
    if order.status == "STEP6_COMPLETE":
        from . import inquiry_billing as billing

        if billing.can_initialize(order, actor):
            yield (
                "billing_initialize",
                "交收已完成，確認計價數量並開始核票",
                {line.id: str(line.quantity) for line in iq.lines(order)},
                order.id,
            )
        return
    if actor.id != order.creator_id:
        return
    task = handoff(order, actor)
    if task:
        yield (*task, order.id)


def handoff(order, actor):
    if order.status in DRAFT_STATUSES:
        from .prd_v1 import Workflow, admin, case_account_matches

        if (
            actor.id != order.creator_id
            or not actor.is_active
            or admin(actor)
            or not case_account_matches(order, actor)
        ):
            return None
        Workflow(order, actor).readable()
        labels = {
            "DRAFT": "草稿待處理：核對並提交工單",
            "WITHDRAWN": "工單已撤回：修改並重新提交工單",
            "REVISION_DRAFT": "需求修訂草稿：修改需求並重新提交",
        }
        return (
            "inquiry_edit",
            labels[order.status],
            {line.id: str(line.quantity) for line in iq.lines(order)},
        )
    from . import internal_sourcing as internal, external_applications as external
    from . import inquiry_fulfilment as fulfil
    from .prd_v1 import admin

    iq.readable(order, actor)
    mine = order.creator_id == actor.id and not admin(actor)
    action = label = None
    if iq.can_close_inquiry(order, mine):
        action, label = "inquiry_close", "交收已完成：確認非外購結案"
    elif order.status in iq.ACTIVE and not internal.started(order):
        if iq.offers(order):
            action, label = "inquiry_adopt", "石房已回覆：核對石料並確認配石採用"
        elif internal.can_start_case(order, mine):
            action, label = "internal_start", "石房核查已返回：處理缺口並派發具名核查"
    if action is None and external.can_start_application(
        order, mine, external.application(order)
    ):
        action, label = "external_start", "核查已返回，處理剩餘缺口外購申請"
    if (
        action is None
        and order.status == "PURCHASE_AUTHORIZED"
        and not fulfil.records(order)
        and fulfil.owner(order, actor)
    ):
        action, label = "fulfil_initialize", "兩級審批已通過：接收工單並建立購買待辦"
    if action is None:
        return None
    quantities = {line.id: str(line.quantity) for line in iq.lines(order)}
    if action in {"external_start", "internal_start"}:
        quantities = {
            r["line_id"]: r["gap"]
            for r in iq.coverage(order)
            if number(r["gap"], True) > 0
        }
    return action, label, quantities
