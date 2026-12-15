"""Shared read-only projection of open tasks for the inbox and work-order pool."""

from datetime import timezone
from flask import current_app
from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkOrder, WorkResource, utcnow
from .prd_v1 import Workflow, FINAL, serialize


def task_items(flow, task, case=None):
    """Describe only the lines targeted by this already-authorized task."""
    ids = set(case.data["line_ids"]) if case else {task.target_id}
    return [
        {
            "line_id": line.id,
            "index": index,
            "stone_type": line.stone_type,
            "description": line.description,
            "size": line.data.get("size", ""),
            "shape": line.data.get("shape", ""),
            "grade": line.data.get("grade", ""),
            "quantity": str(line.quantity),
            "unit": line.unit,
        }
        for index, line in enumerate(flow.lines, 1)
        if line.id in ids
    ]


def actionable_tasks(tasks, topic=None, *, details=False):
    """Yield only actionable rows. The inbox also requests the display details."""
    for t in tasks:
        sourcing = topic and topic["id"] == "sourcing" and t.action == "submit_a"
        if topic and t.action not in topic["commands"] and not sourcing:
            continue
        actor = db.session.get(User, t.user_id)
        if not actor or not actor.is_active:
            continue
        order = db.session.get(WorkOrder, t.order_id)
        flow = Workflow(order, actor)
        if order.data.get("flow_kind") == "STEP1_INQUIRY":
            if t.action.startswith("combined_"):
                continue
            if t.action.startswith("diamond_"):
                from . import diamond_case

                state = diamond_case.public(order, actor)
                if (
                    not state
                    or not state[
                        {
                            "diamond_boss": "can_approve",
                            "diamond_request": "can_request",
                            "diamond_receipt": "can_receive",
                        }.get(t.action, "can_receive")
                    ]
                ):
                    continue
                yield (
                    {
                        **serialize(t),
                        "number": order.number,
                        "title": order.title,
                        "order_status": order.status,
                        "task_items": [],
                        "waiting_days": 0,
                        "overdue": False,
                        "assignee": actor.display_name,
                    }
                    if details
                    else t
                )
                continue
            if t.action.startswith("billing_"):
                from . import inquiry_billing as billing

                r = next(
                    (r for r in billing.records(order) if r.id == t.target_id), None
                )
                if (
                    not r
                    or not billing.eligible(order, actor, r)
                    or t.action
                    != "billing_"
                    + (billing.stage_action(order, r) or "").replace("-", "_")
                ):
                    continue
                yield (
                    {
                        **serialize(t),
                        "number": order.number,
                        "title": order.title,
                        "order_status": order.status,
                        "task_items": [],
                        "waiting_days": (
                            utcnow() - t.started_at.replace(tzinfo=timezone.utc)
                        ).days,
                        "overdue": False,
                        "assignee": actor.display_name,
                    }
                    if details
                    else t
                )
                continue
            if t.action in {"supplement_review", "supplement_boss"}:
                from .supplier_supplements import KIND, reviewer, task_label

                entry = db.session.get(WorkResource, t.target_id)
                if (
                    entry
                    and entry.kind == KIND
                    and reviewer(order, actor, entry.status)
                ):
                    yield (
                        {
                            **serialize(t),
                            "label": task_label(entry),
                            "number": order.number,
                            "title": order.title,
                            "order_status": order.status,
                            "task_items": [],
                            "waiting_days": 0,
                            "overdue": False,
                            "assignee": actor.display_name,
                        }
                        if details
                        else t
                    )
                continue
            if t.action.startswith("fulfil_"):
                from . import inquiry_fulfilment as fulfilment

                if order.status not in fulfilment.STAGES:
                    continue
                fulfilment_records = fulfilment.records(order)
                r = next((r for r in fulfilment_records if r.id == t.target_id), None)
                if (
                    not r
                    or not fulfilment.eligible(order, actor, r)
                    or t.action
                    != "fulfil_"
                    + fulfilment.ACTIONS.get(r.status, "").replace("-", "_")
                ):
                    continue
                packets = flow.packets
                packet = next(p for p in packets if p.id == r.packet_id)
                if (
                    t.action == "fulfil_dispatch"
                    and r.kind == "INQUIRY_PURCHASE"
                    and current_app.config.get("BUYER_SETTLEMENT")
                ):
                    balance = fulfilment.delivery_balance(order, packet)
                    if fulfilment.delivery_outcome(balance) != "SHORTFALL":
                        continue
                target_items = r.data.get("items") or [
                    {"line_id": lid, "sent": qty}
                    for lid, qty in packet.data["quantities"].items()
                ]
                item_map = {i["line_id"]: i for i in target_items}
                receipt = {}
                if t.action == "fulfil_receive":
                    # Older batches predate stored sequence numbers. Include completed
                    # siblings so their number stays stable as the inbox changes.
                    siblings = [
                        b
                        for b in fulfilment_records
                        if b.kind == "INQUIRY_BATCH" and b.packet_id == r.packet_id
                    ]
                    receipt = {
                        "batch_number": r.data.get("batch_number")
                        or siblings.index(r) + 1,
                        "delivery_number": r.data.get("delivery_number", ""),
                    }
                    if len(packets) > 1:
                        receipt["packet_number"] = packets.index(packet) + 1
                yield (
                    {
                        **serialize(t),
                        "number": order.number,
                        "title": order.title,
                        "order_status": order.status,
                        **receipt,
                        **(
                            {"label": fulfilment.SUPPLEMENT_DISPATCH_LABEL}
                            if r.kind == "INQUIRY_PURCHASE"
                            and fulfilment.awaiting_supplement_dispatch(
                                order, r, packet
                            )
                            else {}
                        ),
                        "task_items": [
                            {
                                "line_id": line.id,
                                "index": i,
                                "stone_type": line.stone_type,
                                "description": line.description,
                                "size": line.data.get("size", ""),
                                "shape": line.data.get("shape", ""),
                                "grade": line.data.get("grade", ""),
                                "quantity": item_map[line.id]["sent"],
                                "unit": line.unit,
                            }
                            for i, line in enumerate(flow.lines, 1)
                            if line.id in item_map
                        ],
                        "waiting_days": (
                            utcnow() - t.started_at.replace(tzinfo=timezone.utc)
                        ).days,
                        "overdue": False,
                        "assignee": actor.display_name,
                    }
                    if details
                    else t
                )
                continue
            if t.action.startswith("approval_"):
                from . import inquiry_approvals as approval

                if order.status == "DELETED":
                    continue
                state = next(
                    (
                        p
                        for p in approval.public(order, actor)["packets"]
                        if p["id"] == t.target_id
                    ),
                    None,
                )
                if not state:
                    continue
                allowed = (
                    state["can_submit_a"]
                    if t.action == "approval_submit_a"
                    else state["can_submit_b"]
                    if t.action == "approval_submit_b"
                    else state["can_revise"]
                    if t.action == "approval_revise"
                    else any(
                        d["is_current"]
                        and d["status"] == "PENDING"
                        and approval.assigned(
                            order, actor, db.session.get(WorkResource, d["id"])
                        )
                        and d["data"]["stage"]
                        == ("A" if t.action == "approval_a" else "B")
                        for d in state["documents"]
                    )
                )
                if not allowed:
                    continue
                packet = next(p for p in flow.packets if p.id == t.target_id)
                yield (
                    {
                        **serialize(t),
                        "number": order.number,
                        "title": order.title,
                        "order_status": order.status,
                        "task_items": [
                            {
                                "line_id": line.id,
                                "index": i,
                                "stone_type": line.stone_type,
                                "description": line.description,
                                "quantity": str(packet.data["quantities"][line.id]),
                                "unit": line.unit,
                            }
                            for i, line in enumerate(flow.lines, 1)
                            if line.id in packet.data["quantities"]
                        ],
                        "waiting_days": (
                            utcnow() - t.started_at.replace(tzinfo=timezone.utc)
                        ).days,
                        "overdue": False,
                        "assignee": actor.display_name,
                    }
                    if details
                    else t
                )
                continue
            if t.action in {
                "external_signoff",
                "external_quote",
                "external_review",
                "external_submit",
                "quotation_review",
            }:
                from . import external_applications as external

                app = external.application(order)
                if not app:
                    continue
                target = None
                if t.action == "external_signoff":
                    target = next(
                        (
                            r
                            for r in external.signatures(order, app)
                            if r.id == t.target_id
                        ),
                        None,
                    )
                    if (
                        not target
                        or target.status != "PENDING"
                        or app.status != "SIGNING"
                        or not external.member(order, actor, target.data["room"])
                    ):
                        continue
                    ids = {target.line_id}
                    quantities = {target.line_id: target.data["item"]["gap"]}
                elif t.action == "external_quote":
                    # A returned packet resumes in QUOTING. Match the editor's
                    # buyer and revision checks even after the first review.
                    from .quotation_table import editable

                    packet = next(
                        (
                            p
                            for p in flow.packets
                            if p.id == t.target_id and p.buyer_id == actor.id
                        ),
                        None,
                    )
                    if (
                        not packet
                        or app.status != "SUBMITTED"
                        or not editable(order, actor, packet)
                    ):
                        continue
                    ids = set(packet.data["quantities"])
                    quantities = packet.data["quantities"]
                elif t.action == "quotation_review":
                    if (
                        order.creator_id != actor.id
                        or order.status != "QUOTATION_REVIEW"
                    ):
                        continue
                    ids = {item["id"] for item in app.data["items"]}
                    quantities = {item["id"]: item["gap"] for item in app.data["items"]}
                else:
                    allowed_statuses = (
                        {"READY"}
                        if t.action == "external_submit"
                        else {"RETURNED", "REVISING"}
                    )
                    if (
                        order.creator_id != actor.id
                        or app.status not in allowed_statuses
                    ):
                        continue
                    ids = {item["id"] for item in app.data["items"]}
                    quantities = {item["id"]: item["gap"] for item in app.data["items"]}
                yield (
                    {
                        **serialize(t),
                        "number": order.number,
                        "title": order.title,
                        "order_status": order.status,
                        "task_items": [
                            {
                                "line_id": line.id,
                                "index": i,
                                "stone_type": line.stone_type,
                                "description": line.description,
                                "size": line.data.get("size", ""),
                                "shape": line.data.get("shape", ""),
                                "grade": line.data.get("grade", ""),
                                "quantity": str(quantities[line.id]),
                                "unit": line.unit,
                            }
                            for i, line in enumerate(flow.lines, 1)
                            if line.id in ids
                        ],
                        "waiting_days": (
                            utcnow() - t.started_at.replace(tzinfo=timezone.utc)
                        ).days,
                        "overdue": False,
                        "assignee": actor.display_name,
                    }
                    if details
                    else t
                )
                continue
            from .inquiries import room_grants, completed_rooms, ACTIVE
            from . import internal_sourcing as internal

            if order.status not in ACTIVE:
                continue
            case = None
            if t.action in {"internal_check", "internal_receive", "internal_complete"}:
                case = next(
                    (c for c in internal.cases(order) if c.id == t.target_id), None
                )
                if not case:
                    continue
                if t.action == "internal_check" and (
                    not internal.assigned(order, actor, case)
                    or case.status
                    not in {"CHECKING", "READY_TO_SHIP", "PURCHASE_PENDING"}
                ):
                    continue
                if t.action == "internal_receive" and (
                    actor.id != order.creator_id or case.status != "IN_TRANSIT"
                ):
                    continue
                if t.action == "internal_complete" and (
                    not internal.assigned(order, actor, case)
                    or case.status != "RECEIPT_ACCEPTED"
                ):
                    continue
            elif (
                t.action != "inquiry_reply"
                or internal.started(order)
                or not any(gr.room == t.room for gr in room_grants(order, actor))
                or t.room in completed_rooms(order)
            ):
                continue
            waiting = (utcnow() - t.started_at.replace(tzinfo=timezone.utc)).days
            yield (
                {
                    **serialize(t),
                    "number": order.number,
                    "title": order.title,
                    "order_status": order.status,
                    "task_items": task_items(flow, t, case),
                    "waiting_days": waiting,
                    "overdue": waiting >= order.policy["reminder_days"],
                    "assignee": actor.display_name,
                }
                if details
                else t
            )
            continue
        if not flow.grants() or order.status in FINAL or t.action not in flow.actions():
            continue
        if (
            topic
            and t.action == "approval"
            and not any(
                p.id == t.target_id
                and p.status
                == (
                    "PRE_APPROVAL_PENDING"
                    if topic["id"] == "boss"
                    else "FINAL_APPROVAL_PENDING"
                )
                for p in flow.packets
            )
        ):
            continue
        action = t.action
        task_label = t.label
        if sourcing or (topic and topic["id"] == "ordering" and t.action == "submit_a"):
            packet = flow.packet(t.target_id)
            missing = [
                lid
                for lid in packet.data["quantities"]
                if lid not in packet.data["choices"]
            ]
            if sourcing:
                if not missing:
                    continue
                action = (
                    "quote"
                    if any(
                        not flow.resources("QUOTE", packet_id=packet.id, line_id=lid)
                        for lid in missing
                    )
                    else "select_quote"
                )
                task_label = (
                    "記錄供應商報價" if action == "quote" else "完成品質、賣價及選商"
                )
            elif missing:
                continue
        waiting = (utcnow() - t.started_at.replace(tzinfo=timezone.utc)).days
        yield (
            {
                **serialize(t),
                "action": action,
                "label": task_label,
                "number": order.number,
                "title": order.title,
                "order_status": order.status,
                "task_items": task_items(flow, t),
                "waiting_days": waiting,
                "overdue": waiting >= order.policy["reminder_days"],
                "assignee": actor.display_name,
            }
            if details
            else t
        )
