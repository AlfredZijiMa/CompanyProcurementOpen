"""Packet-scoped supplier changes after the original procurement approval."""

import json
from decimal import Decimal
from uuid import uuid4

from flask import current_app

from ..extensions import db
from ..models import User
from ..models.prd_v1 import (
    WorkEvent,
    WorkLine,
    WorkNotification,
    WorkResource,
    WorkTask,
    utcnow,
)
from . import (
    approval_suppliers,
    inquiry_approvals as approval,
    inquiry_quotations as quotation,
    supplier_directory,
)
from .prd_v1 import admin, bindings, case_account_matches, fail, number, rows, text
from .stone_units import same_unit, STONE_UNITS

KIND = "SUPPLIER_SUPPLEMENT"
OPEN = {"REVIEW", "BOSS"}


def confirmed_history(order):
    entries = [
        r
        for r in rows(WorkResource, order_id=order.id, kind=KIND, status="APPROVED")
        if r.data.get("BOSS", {}).get("decision") == "APPROVED"
    ]
    if not entries:
        return [], 0
    lines = {r.id: r for r in rows(WorkLine, order_id=order.id)}
    buyers = dict(
        db.session.execute(
            db.select(User.id, User.display_name).where(
                User.id.in_({r.actor_id for r in entries})
            )
        ).all()
    )
    history, suppliers = [], set()
    for entry in sorted(entries, key=lambda r: r.data["BOSS"]["at"], reverse=True):
        line, quote = lines[entry.line_id], entry.data["quote"]
        name = quote["supplier_name"]
        suppliers.add(name.strip().casefold())
        events = [
            {
                "step": "submitted",
                "actor": buyers[entry.actor_id],
                "at": entry.created_at.isoformat(),
            }
        ]
        for stage, step in [("REVIEW", "review_approved"), ("BOSS", "boss_approved")]:
            decision = entry.data.get(stage)
            if decision:
                events.append(
                    {"step": step, "actor": decision["name"], "at": decision["at"]}
                )
        history.append(
            {
                "id": entry.id,
                "line_id": entry.line_id,
                "quote_id": quote["quote_id"],
                "stone": " · ".join(
                    filter(
                        None,
                        [
                            line.stone_type,
                            line.data.get("shape"),
                            line.data.get("size"),
                            line.data.get("grade"),
                            line.description,
                        ],
                    )
                ),
                "events": events,
                "supplier_name": "老闆已指定供應商"
                if quote.get("boss_added")
                else name,
            }
        )
    return history, len(suppliers)


def operation_log(order):
    query = (
        db.select(WorkEvent, User.display_name)
        .join(User, User.id == WorkEvent.actor_id)
        .where(
            WorkEvent.order_id == order.id, WorkEvent.action.startswith("supplement-")
        )
        .order_by(WorkEvent.version, WorkEvent.id)
    )
    entries = {r.id: r for r in rows(WorkResource, order_id=order.id, kind=KIND)}
    lines = {r.id: r for r in rows(WorkLine, order_id=order.id)}
    actions = {
        "supplement-draft": "draft",
        "supplement-start": "review_started",
        "supplement-recall": "recalled",
        "supplement-edit": "edited",
        "supplement-delete": "deleted",
        "supplement-cancel": "cancelled",
    }
    log = []
    rounds = {}
    for event, actor in db.session.execute(query):
        entry = entries.get(event.data.get("supplement_id"))
        status = event.data.get("status")
        if event.action == "supplement-submit":
            step = "adopted" if status == "APPROVED" else "submitted"
            if entry:
                rounds[entry.id] = len(rounds) + 1
        elif event.action == "supplement-decide":
            step = {"APPROVED": "boss_approved", "BOSS": "review_approved"}.get(
                status,
                "boss_returned"
                if entry and entry.data.get("BOSS")
                else "review_returned",
            )
        else:
            step = actions.get(event.action)
        if step:
            line = lines.get(entry.line_id if entry else event.data.get("line_id"))
            log.append(
                {
                    "step": step,
                    "actor": actor,
                    "at": event.at.isoformat(),
                    "stone": line.stone_type if line else "",
                    "round": rounds.get(entry.id) if entry else None,
                }
            )
    return log


def awaiting_start(entry):
    return entry.status == "REVIEW" and not entry.data.get("review_started_at")


def task_label(entry):
    if entry.status == "BOSS":
        return "補充供應商 · 待老闆審批"
    return (
        "補充供應商 · 待審批主管審批"
        if awaiting_start(entry)
        else "補充供應商 · 審批主管審批中"
    )


def records(order, packet):
    return [
        entry
        for entry in rows(
            WorkResource, order_id=order.id, packet_id=packet.id, kind=KIND
        )
        if entry.status != "DELETED"
    ]


def deletable(entry):
    return entry.status == "RECALLED" and not entry.data.get("review_started_at")


def recalled_draft(order, packet, entry):
    """Restore the submitted offer list and the buyer's recommendation."""
    quote = (
        entry.data["requested_quote"]
        if "requested_quote" in entry.data
        else entry.data["quote"]
    )
    candidates = entry.data.get("candidates") or []
    data = {"source_id": entry.id, "candidates": candidates, "recommended_index": None}
    if not candidates and quote.get("quote_id"):
        data["approved_id"] = quote["quote_id"]
    else:
        data["candidates"] = candidates or [quote]
        data["recommended_index"] = next(
            i for i, q in enumerate(data["candidates"]) if same_quote(q, quote)
        )
    return WorkResource(
        order_id=order.id,
        packet_id=packet.id,
        line_id=entry.line_id,
        actor_id=entry.actor_id,
        kind="SUPPLEMENT_DRAFT",
        status="DRAFT",
        data=data,
    )


def reviewer(order, user, status):
    role, key = (
        ("FINAL_APPROVER", "final_id")
        if status == "REVIEW"
        else ("BOSS_APPROVER", "boss_id")
    )
    return (
        status in OPEN
        and user.is_active
        and not admin(user)
        and case_account_matches(order, user)
        and order.policy.get(key) == user.id
        and any(b.role == role for b in bindings(user))
    )


def original_quote(line):
    data = line["choice"]["quote_snapshot"]["data"]
    return {key: data[key] for key in ("supplier_name", "price", "currency")} | {
        "unit": data.get("unit") or line["item"]["unit"],
        "quote_id": line["choice"]["quote_id"],
        "boss_added": bool(data.get("boss_added")),
    }


def same_quote(left, right):
    return (
        left["supplier_name"] == right["supplier_name"]
        and left["currency"] == right["currency"]
        and same_unit(left["unit"], right["unit"])
        and Decimal(left["price"]) == Decimal(right["price"])
    )


def options(line, history):
    result = [original_quote(line)]
    for row in line.get("quotes", []):
        if row.get("status") == "RECORDED":
            data = row["data"]
            quote = {k: data[k] for k in ("supplier_name", "price", "currency")} | {
                "quote_id": row["id"],
                "unit": data.get("unit") or line["item"]["unit"],
                "boss_added": bool(data.get("boss_added")),
            }
            if not any(same_quote(quote, existing) for existing in result):
                result.append(quote)
    for entry in history:
        if entry.line_id == line["item"]["id"] and entry.status == "APPROVED":
            quote = entry.data["quote"]
            if not any(same_quote(quote, existing) for existing in result):
                result.append(quote)
    return result


def review_snapshot(packet, entry):
    line = next(
        order_line
        for order_line in packet.snapshot["lines"]
        if order_line["item"]["id"] == entry.line_id
    )
    requested = entry.data.get("requested_quote") or entry.data["quote"]
    offers = entry.data.get("candidates") or [requested]
    quotes = [
        {"id": q.get("quote_id") or f"{entry.id}:{i}", "data": q}
        for i, q in enumerate(offers)
    ]

    def choice(value):
        row = next(r for r in quotes if same_quote(r["data"], value))
        return {
            "quote_id": row["id"],
            "quote_snapshot": row,
            "sales_snapshot": line["choice"].get("sales_snapshot"),
        }

    recommendation = choice(requested)
    selected = choice(entry.data["quote"])
    if entry.data.get("REVIEW"):
        selected["supplier_selected_name"] = entry.data["REVIEW"].get("name")
    return {
        "simple_quotation": True,
        "lines": [
            {
                "item": line["item"],
                "quantity": line["quantity"],
                "choice": selected,
                "buyer_recommendation": recommendation,
                "quotes": quotes,
            }
        ],
    }


def public(order, packet, user, *, editable, selected_quotes):
    buyer = quotation.assigned(order, user, packet)
    if not buyer and not any(reviewer(order, user, stage) for stage in OPEN):
        return None
    history = records(order, packet)
    drafts = (
        {
            r.line_id: r.data
            for r in rows(
                WorkResource,
                order_id=order.id,
                packet_id=packet.id,
                kind="SUPPLEMENT_DRAFT",
                actor_id=user.id,
            )
        }
        if buyer and editable
        else {}
    )
    return {
        "buyer": buyer and editable,
        "supplier_names": supplier_directory.names(user)
        if editable and (buyer or reviewer(order, user, "BOSS"))
        else [],
        "supplier_pending_names": supplier_directory.names(user, "PENDING")
        if buyer and editable
        else [],
        "lines": [
            {
                "id": line["item"]["id"],
                "label": line["item"]["stone_type"]
                + " · "
                + (line["item"].get("description") or ""),
                "draft": drafts.get(line["item"]["id"]),
                "quotes": [
                    {
                        **q,
                        "current": same_quote(
                            q,
                            selected_quotes.get(line["item"]["id"])
                            or original_quote(line),
                        ),
                    }
                    for q in options(line, history)
                ],
            }
            for line in packet.snapshot["lines"]
        ],
        "entries": [
            {
                "id": r.id,
                "line_id": r.line_id,
                "status": r.status,
                "reason": r.data.get("reason"),
                "quantity": str(r.quantity) if r.quantity is not None else None,
                "quote": r.data["quote"],
                "candidates": r.data.get("candidates", []),
                "review_started": bool(r.data.get("review_started_at")),
                **(
                    {
                        "review_snapshot": review_snapshot(packet, r),
                        "previous_quote": r.data.get("previous_quote")
                        or selected_quotes.get(r.line_id)
                        or original_quote(
                            next(
                                order_line
                                for order_line in packet.snapshot["lines"]
                                if order_line["item"]["id"] == r.line_id
                            )
                        ),
                    }
                    if editable and reviewer(order, user, r.status)
                    else {}
                ),
                "can_recall": editable
                and buyer
                and r.actor_id == user.id
                and awaiting_start(r),
                "can_delete": editable
                and buyer
                and r.actor_id == user.id
                and deletable(r),
                "can_review": editable and reviewer(order, user, r.status),
            }
            for r in history
        ],
    }


def quote_input(data, line):
    money = quotation.money(data, line, flexible=True)
    if money["unit"] not in STONE_UNITS:
        fail("請選擇有效計價單位")
    return {**money, "supplier_name": text(data, "supplier_name", limit=200)}


def command(order, user, data, action):
    from . import inquiry_fulfilment as fulfil

    purchase, packet = fulfil.resource(order, data)
    if (
        not current_app.config.get("BUYER_SETTLEMENT")
        or purchase.kind != "INQUIRY_PURCHASE"
        or purchase.data.get("delivery_closed")
        or order.status not in fulfil.STAGES - {"STEP6_COMPLETE"}
    ):
        fail("目前不可補充供應商", 409)
    history = records(order, packet)
    if action in {"supplement-submit", "supplement-draft", "supplement-cancel"}:
        if not quotation.assigned(order, user, packet):
            fail("僅指定買手可補充供應商", 403)
        if action == "supplement-cancel":
            for draft in rows(
                WorkResource,
                order_id=order.id,
                packet_id=packet.id,
                actor_id=user.id,
                kind="SUPPLEMENT_DRAFT",
            ):
                db.session.delete(draft)
            quotation.log(order, user, action, {"resource_id": purchase.id})
            return
        line = next(
            (
                order_line
                for order_line in packet.snapshot["lines"]
                if order_line["item"]["id"] == data.get("line_id")
            ),
            None,
        )
        if not line:
            fail("石料不屬於本子單")
        lid = line["item"]["id"]
        if any(r.line_id == lid and r.status in OPEN for r in history):
            fail("此石料已有補充報價審批中", 409)
        draft = next(
            iter(
                rows(
                    WorkResource,
                    order_id=order.id,
                    packet_id=packet.id,
                    line_id=lid,
                    actor_id=user.id,
                    kind="SUPPLEMENT_DRAFT",
                )
            ),
            None,
        )
        if action == "supplement-draft":
            approved_id = data.get("approved_id")
            if approved_id is not None and not any(
                q["quote_id"] == approved_id for q in options(line, history)
            ):
                fail("所選報價未獲本項石料批准")
            submitted = data.get("candidates", [] if approved_id else None)
            if not isinstance(submitted, list):
                fail("請填寫供應商報價")
            item = next(
                order_line
                for order_line in quotation.items(order, packet)
                if order_line.id == lid
            )
            candidates = []
            for row in submitted:
                if not isinstance(row, dict):
                    fail("請填寫供應商報價")
                candidates.append(quote_input(row, item))
            index = data.get("recommended_index")
            if index is not None and (
                type(index) is not int or not 0 <= index < len(candidates)
            ):
                fail("請選擇本次新增的報價")
            if approved_id and candidates:
                fail("請選擇本次新增的報價")
            if candidates or approved_id:
                if draft is None:
                    draft = WorkResource(
                        order_id=order.id,
                        packet_id=packet.id,
                        line_id=lid,
                        actor_id=user.id,
                        kind="SUPPLEMENT_DRAFT",
                        status="DRAFT",
                    )
                    db.session.add(draft)
                source_id = (draft.data or {}).get("source_id")
                draft.data = {"candidates": candidates, "recommended_index": index}
                if candidates and "step" in data:
                    if data["step"] not in ("quote", "saved"):
                        fail("請確認報價步驟")
                    draft.data = {**draft.data, "step": data["step"]}
                if source_id:
                    draft.data = {**draft.data, "source_id": source_id}
                if approved_id:
                    draft.data = {**draft.data, "approved_id": approved_id}
            elif draft is not None:
                db.session.delete(draft)
            quotation.log(order, user, action, {"line_id": lid})
            return
        qty = (
            number(data["quantity"]) if data.get("quantity") not in (None, "") else None
        )
        known = options(line, history)
        current = purchase.data.get("selected_quotes", {}).get(lid) or original_quote(
            line
        )
        candidates = []
        if data.get("approved_id"):
            quote = next(
                (q for q in known if q["quote_id"] == data["approved_id"]), None
            )
            if not quote:
                fail("所選報價未獲本項石料批准")
        else:
            item = next(
                order_line
                for order_line in quotation.items(order, packet)
                if order_line.id == lid
            )
            if "candidates" in data:
                submitted = data["candidates"]
                index = data.get("recommended_index")
                if (
                    not isinstance(submitted, list)
                    or type(index) is not int
                    or not 0 <= index < len(submitted)
                ):
                    fail("請選擇本次新增的報價")
                for row in submitted:
                    if not isinstance(row, dict):
                        fail("請填寫供應商報價")
                    candidate = quote_input(row, item)
                    if any(same_quote(candidate, q) for q in known + candidates):
                        fail("此報價已存在，請從已有報價選擇")
                    candidates.append(candidate)
                quote = candidates[index]
            else:
                quote = quote_input(data, item)
        approved = current if same_quote(quote, current) else None
        entry = WorkResource(
            order_id=order.id,
            packet_id=packet.id,
            line_id=lid,
            actor_id=user.id,
            kind=KIND,
            status="APPROVED" if approved else "REVIEW",
            quantity=qty,
            data={
                "quote": approved or quote,
                "previous_quote": current,
                "reason": text(data, "reason") if data.get("reason") else None,
                "requested_quote": quote,
                "candidates": candidates,
            },
        )
        db.session.add(entry)
        if data.get("submit_supplier_review") is True and not data.get("approved_id"):
            supplier_directory.propose(
                order, user, [q["supplier_name"] for q in candidates or [quote]]
            )
        if draft is not None:
            if draft.data.get("source_id"):
                entry.data = {**entry.data, "revised_from": draft.data["source_id"]}
            db.session.delete(draft)
        db.session.flush()
    elif action in {"supplement-delete", "supplement-edit"}:
        entry = next((r for r in history if r.id == data.get("supplement_id")), None)
        if not entry or not deletable(entry):
            fail("僅可刪除已撤回的補充申請", 409)
        if not quotation.assigned(order, user, packet) or entry.actor_id != user.id:
            fail("僅指定買手可補充供應商", 403)
        drafts = rows(
            WorkResource,
            order_id=order.id,
            packet_id=packet.id,
            line_id=entry.line_id,
            actor_id=user.id,
            kind="SUPPLEMENT_DRAFT",
        )
        if action == "supplement-edit":
            if any(r.line_id == entry.line_id and r.status in OPEN for r in history):
                fail("此石料已有補充報價審批中", 409)
            if drafts:
                fail("請先完成目前草稿", 409)
            db.session.add(recalled_draft(order, packet, entry))
        else:
            entry.status = "DELETED"
            for draft in drafts:
                if draft.data.get("source_id") == entry.id:
                    db.session.delete(draft)
        quotation.log(order, user, action, {"supplement_id": entry.id})
        return
    elif action in {"supplement-start", "supplement-recall"}:
        entry = next((r for r in history if r.id == data.get("supplement_id")), None)
        if not entry or not awaiting_start(entry):
            fail("此申請已處理，請重新整理", 409)
        if action == "supplement-start":
            if not reviewer(order, user, entry.status):
                fail("此補充報價不屬於你的審批待辦", 403)
            entry.data = {
                **entry.data,
                "review_started_at": utcnow().isoformat(),
                "review_started_by": user.id,
            }
        else:
            if not quotation.assigned(order, user, packet) or entry.actor_id != user.id:
                fail("僅指定買手可補充供應商", 403)
            entry.status = "RECALLED"
            if not any(
                r.id != entry.id and r.line_id == entry.line_id and r.status in OPEN
                for r in history
            ) and not rows(
                WorkResource,
                order_id=order.id,
                packet_id=packet.id,
                line_id=entry.line_id,
                actor_id=user.id,
                kind="SUPPLEMENT_DRAFT",
            ):
                db.session.add(recalled_draft(order, packet, entry))
            for task in rows(
                WorkTask, order_id=order.id, target_id=entry.id, status="OPEN"
            ):
                task.status = "CANCELLED"
                task.completed_at = utcnow()
            fulfil.update(order)
        quotation.log(order, user, action, {"supplement_id": entry.id})
        return
    else:
        entry = next((r for r in history if r.id == data.get("supplement_id")), None)
        if not entry or not reviewer(order, user, entry.status):
            fail("此補充報價不屬於你的審批待辦", 403)
        stage = entry.status
        if awaiting_start(entry):
            fail("請先開始審批主管審批", 409)
        decision = data.get("decision")
        if decision not in {"APPROVED", "RETURNED"}:
            fail("請選擇批准或退回")
        quote = entry.data["quote"]
        if decision == "APPROVED" and "supplier_selections" in data:
            snapshot = review_snapshot(packet, entry)
            selections = approval_suppliers.prepare_choices(
                order,
                packet,
                "A" if stage == "REVIEW" else "B",
                snapshot,
                user,
                data["supplier_selections"],
                data.get("new_supplier_quotes"),
                data.get("removed_supplier_quotes"),
                kind="SUPPLEMENT_QUOTE",
            )
            chosen = next(
                r
                for r in snapshot["lines"][0]["quotes"]
                if r["id"] == selections[entry.line_id]
            )
            quote = dict(chosen["data"])
            if stage == "BOSS":
                quote["quote_id"] = quote.get("quote_id") or (
                    chosen["id"] if quote.get("boss_added") else entry.id
                )
            entry.data = {**entry.data, stage + "_snapshot": snapshot}
        elif decision == "APPROVED" and stage == "BOSS":
            if "supplier_name" in data:
                quote = quote_input(
                    data,
                    next(
                        order_line
                        for order_line in quotation.items(order, packet)
                        if order_line.id == entry.line_id
                    ),
                )
            if not same_quote(quote, entry.data["quote"]):
                private = WorkResource(
                    order_id=order.id,
                    packet_id=packet.id,
                    line_id=entry.line_id,
                    kind="SUPPLEMENT_QUOTE",
                    status="APPROVED",
                    actor_id=user.id,
                    data={**quote, "boss_added": True},
                )
                db.session.add(private)
                db.session.flush()
                quote = {**quote, "boss_added": True, "quote_id": private.id}
            elif not quote.get("quote_id"):
                quote = {**quote, "quote_id": entry.id}
        entry.data = {
            **entry.data,
            "quote": quote,
            stage: {
                "user_id": user.id,
                "name": user.display_name,
                "decision": decision,
                "quote": quote,
                "remarks": text(data, "remarks", False),
                "at": utcnow().isoformat(),
            },
        }
        entry.status = (
            "RETURNED"
            if decision == "RETURNED"
            else "BOSS"
            if stage == "REVIEW"
            else "APPROVED"
        )
        if entry.status == "RETURNED" and not rows(
            WorkResource,
            order_id=order.id,
            packet_id=packet.id,
            line_id=entry.line_id,
            actor_id=entry.actor_id,
            kind="SUPPLEMENT_DRAFT",
        ):
            draft = recalled_draft(order, packet, entry)
            draft.data = {k: v for k, v in draft.data.items() if k != "source_id"}
            db.session.add(draft)
        for task in rows(
            WorkTask, order_id=order.id, target_id=entry.id, status="OPEN"
        ):
            task.status = "DONE"
            task.completed_at = utcnow()
    if entry.status == "APPROVED":
        purchase.data = {
            **purchase.data,
            "selected_quotes": {
                **purchase.data.get("selected_quotes", {}),
                entry.line_id: entry.data["quote"],
            },
        }
        if entry.data.get("BOSS"):
            next_action = "fulfil_" + fulfil.ACTIONS[purchase.status]
            if not rows(
                WorkTask,
                order_id=order.id,
                target_id=purchase.id,
                user_id=packet.buyer_id,
                action=next_action,
                status="OPEN",
            ):
                db.session.add(
                    WorkTask(
                        order_id=order.id,
                        target_id=purchase.id,
                        user_id=packet.buyer_id,
                        action=next_action,
                        status="OPEN",
                        room="",
                        token=uuid4().hex,
                        label=fulfil.LABELS[purchase.status],
                    )
                )
            db.session.add(
                WorkNotification(
                    order_id=order.id,
                    user_id=packet.buyer_id,
                    title="補充供應商已批准 · " + order.number,
                    message=json.dumps(
                        {
                            "kind": "purchase_authorization",
                            "action": next_action,
                            "target": purchase.id,
                            "room": "",
                            "label": fulfil.SUPPLEMENT_DISPATCH_LABEL,
                        },
                        ensure_ascii=False,
                    ),
                )
            )
    if entry.status in OPEN:
        actor = approval.approver(order, "A" if entry.status == "REVIEW" else "B")
        label = task_label(entry)
        db.session.add(
            WorkTask(
                order_id=order.id,
                user_id=actor.id,
                action="supplement_" + entry.status.lower(),
                target_id=entry.id,
                token=uuid4().hex,
                status="OPEN",
                label=label,
                room="",
            )
        )

    fulfil.update(order)
    quotation.log(
        order, user, action, {"supplement_id": entry.id, "status": entry.status}
    )
