"""Step 7–8: retained quantities, invoice custody and authorized HK closure.

No payment execution. Offline documents are attested by reference in this phase.
All commands run inside the existing order CAS/idempotency transaction.
"""

from .stone_units import same_unit

import json
from copy import deepcopy
from datetime import timedelta, date
from decimal import Decimal, ROUND_HALF_UP
from uuid import uuid4
from flask import current_app
from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkResource, WorkTask, WorkNotification, utcnow
from .prd_v1 import (
    rows,
    bindings,
    admin,
    case_account_matches,
    fail,
    text,
    number,
    serialize,
)
from . import inquiry_fulfilment as f, inquiry_quotations as q

STAGES = {
    "STEP6_COMPLETE",
    "INVOICE_PROCESSING",
    "INVOICE_HK_REVIEW",
    "INVOICE_HK_REWORK",
    "CLOSED_PURCHASE",
}
LABELS = {
    "NOTIFY": "待通知供應商開票",
    "RECEIVING": "等待發票／登記收件",
    "TRANSFER": "待 核票员 帶廠交接",
    "REGISTER": "待登記發票明細",
    "VERIFY": "待工廠核對發票",
    "RETURNED": "發票退回補正",
    "VERIFIED": "工廠已核對",
    "HK_REVIEW": "待香港現場核對",
    "HK_REWORK": "待工廠修正香港問題",
    "HK_CONFIRM": "待香港最終確認",
    "CLOSED": "已關單",
    "VOID": "已作廢（歷史保留）",
}
ACTIONS = {
    "NOTIFY": "notify",
    "RECEIVING": "receive",
    "TRANSFER": "transfer",
    "REGISTER": "register",
    "RETURNED": "register",
    "VERIFY": "verify",
    "HK_REVIEW": "hk-review",
    "HK_REWORK": "correct-hk",
    "HK_CONFIRM": "close",
}
ROLES = {
    "NOTIFY": "OWNER",
    "RECEIVING": "INVOICE_RECEIVER",
    "TRANSFER": "INVOICE_TRANSFER",
    "REGISTER": "INVOICE_UPLOADER",
    "RETURNED": "INVOICE_UPLOADER",
    "VERIFY": "INVOICE_VERIFIER",
    "HK_REVIEW": "HK_CLOSER",
    "HK_CONFIRM": "HK_CLOSER",
    "HK_REWORK": "INVOICE_VERIFIER",
}
FIELDS = {
    "notify": {"reference", "remarks"},
    "receive": {"supplier", "number", "invoice_date", "date", "reference", "remarks"},
    "transfer": {"date", "reference", "remarks"},
    "register": {
        "currency",
        "amount",
        "term_days",
        "reference",
        "items",
        "remarks",
        "number",
        "invoice_date",
        "invoice_date_reason",
    },
    "verify": {"decision", "verified", "remarks", "invoice_date_confirmed"},
    "hk-review": {"decision", "verified", "reference", "date", "remarks"},
    "correct-hk": {"reference", "remarks", "invoice_id"},
    "close": {"verified", "remarks", "settlement_number"},
    "void": {"remarks"},
}


def buyer_records(order):
    return rows(WorkResource, order_id=order.id, kind="BUYER_SETTLEMENT")


def records(order):
    return (
        rows(WorkResource, order_id=order.id, kind="INQUIRY_BILLING")
        + buyer_records(order)
        + invoices(order)
    )


def root(order):
    return next(
        iter(rows(WorkResource, order_id=order.id, kind="INQUIRY_BILLING")), None
    )


def invoices(order):
    return rows(WorkResource, order_id=order.id, kind="INQUIRY_INVOICE")


def simplified(order):
    r = root(order)
    return bool(r and r.data.get("workflow") == "TWO_PERSON")


def stage_action(order, r):
    if simplified(order):
        if r.status in {"RECEIVING", "REGISTER", "RETURNED", "RECEIPT_EDIT"}:
            return "submit-invoice"
        if r.status == "FINAL_CHECK":
            return "finish-check"
    return ACTIONS.get(r.status)


def stage_role(order, r):
    if r.status == "REQUEST_INVOICE":
        return "OWNER"
    if r.status == "BUYER_NOTIFY":
        return "BUYER"
    if simplified(order):
        return (
            "INVOICE_RECEIVER"
            if r.status in {"RECEIVING", "REGISTER", "RETURNED", "RECEIPT_EDIT"}
            else "INVOICE_TRANSFER"
            if r.status in {"VERIFY", "FINAL_CHECK"}
            else None
        )
    return ROLES.get(r.status)


def stage_label(order, r):
    if simplified(order):
        return {
            "RECEIVING": "待 收票员 登記發票",
            "REGISTER": "待 收票员 補齊發票",
            "RETURNED": "退回 收票员 補正",
            "RECEIPT_EDIT": "已撤回，待 收票员 修改",
            "VERIFY": "待 核票员 核對發票",
        }.get(r.status, LABELS[r.status])
    return LABELS[r.status]


def auto_start(order):
    if (
        current_app.config.get("BUYER_SETTLEMENT")
        and order.status == "STEP6_COMPLETE"
        and not root(order)
    ):
        if not any(x["pricing_required"] for x in sources(order, preview=True)):
            begin_buyer_settlement(order, [])
        return
    if (
        not current_app.config.get("SIMPLIFIED_BILLING")
        or order.status != "STEP6_COMPLETE"
        or root(order)
    ):
        return
    r = WorkResource(
        order_id=order.id,
        kind="INQUIRY_BILLING",
        actor_id=order.creator_id,
        status="REQUEST_INVOICE",
        data={"workflow": "TWO_PERSON", "history": []},
    )
    db.session.add(r)
    db.session.flush()
    order.status = "INVOICE_PROCESSING"
    sync(order, r)


def migrate_open(order):
    """Explicit deployment migration; never called during a read request."""
    if order.status == "STEP6_COMPLETE" and not root(order):
        auto_start(order)
        return bool(root(order))
    r = root(order)
    if (
        not r
        or r.data.get("workflow") == "BUYER_OFFLINE"
        or simplified(order)
        or order.status
        not in {"INVOICE_PROCESSING", "INVOICE_HK_REVIEW", "INVOICE_HK_REWORK"}
    ):
        return False
    for record in records(order):
        previous = {
            "status": record.status,
            "data": deepcopy({k: v for k, v in record.data.items() if k != "history"}),
        }
        history = [
            *record.data.get("history", []),
            {
                "action": "workflow-simplified",
                "name": "System",
                "at": utcnow().isoformat(),
                "values": {"previous": previous},
            },
        ]
        record.data = {**record.data, "claim": {}, "history": history}
        if record is r:
            record.data = {**record.data, "workflow": "TWO_PERSON"}
            record.status = (
                "FINAL_CHECK"
                if record.status in {"HK_REVIEW", "HK_CONFIRM", "HK_REWORK"}
                else "RECEIVING"
            )
        elif record.status == "TRANSFER":
            record.status = "REGISTER"
    order.status = "INVOICE_PROCESSING"
    supplier_keys = {x["supplier"]: x["supplier_key"] for x in sources(order)}
    for record in records(order):
        draft = record.data.get("draft", {})
        if draft.get("supplier") in supplier_keys:
            record.data = {
                **record.data,
                "draft": {**draft, "supplier": supplier_keys[draft["supplier"]]},
            }
        sync(order, record)
    order.version += 1
    return True


LABELS["FINAL_CHECK"] = "待 核票员 核對並關單"
ACTIONS["FINAL_CHECK"] = "finish-check"
ROLES["FINAL_CHECK"] = "INVOICE_TRANSFER"
FIELDS["submit-invoice"] = FIELDS["receive"] | FIELDS["register"]
FIELDS["finish-check"] = {"verified", "remarks"}
LABELS.update(REQUEST_INVOICE="待發起人通知買手開票", BUYER_NOTIFY="待買手通知開票")
ACTIONS.update(REQUEST_INVOICE="request-invoice", BUYER_NOTIFY="buyer-notify")
ROLES.update(REQUEST_INVOICE="OWNER", BUYER_NOTIFY="BUYER")
FIELDS["request-invoice"] = {"reference", "remarks"}
FIELDS["buyer-notify"] = {"reference", "remarks"}

LABELS.update(
    BUYER_PAPERS="待買手確認報關／運送",
    BUYER_INVOICE="待買手核對紙質發票",
    BUYER_DONE="買手驗收已完成",
    WAIT_BUYERS="等待買手提交驗收",
    OWNER_REVIEW="待發起人覆核及歸檔",
)
FINAL_BUYER_STATES = {"BUYER_FINAL", "OWNER_REVIEW"}
LABELS.update(BUYER_FINAL="待買手正式結單", OWNER_REVIEW="待買手正式結單")
ACTIONS.update(
    BUYER_FINAL="finish-check",
    BUYER_PAPERS="confirm-papers",
    BUYER_INVOICE="submit-invoice",
    OWNER_REVIEW="finish-check",
)
ROLES.update(
    BUYER_PAPERS="BUYER",
    BUYER_INVOICE="BUYER",
    OWNER_REVIEW="BUYER",
    BUYER_FINAL="BUYER",
)
FIELDS["confirm-papers"] = {"papers", "remarks"}
FIELDS["submit-invoice"] |= {
    "allocations",
    "verified",
    "supplier_code",
    "settlement_number",
    "invoice_supplier",
    "paper_numbers_only",
    "receipt_number",
}


def begin_buyer_settlement(order, quantities):
    packets = invoice_buyers(order)
    if not packets:
        fail("未找到本單的採購買手", 409)
    primary = WorkResource(
        order_id=order.id,
        kind="INQUIRY_BILLING",
        actor_id=order.creator_id,
        status="WAIT_BUYERS",
        data={
            "workflow": "BUYER_OFFLINE",
            "pricing_quantities": quantities,
            "history": [],
        },
    )
    db.session.add(primary)
    db.session.flush()
    order.status = "INVOICE_PROCESSING"
    for packet in packets:
        batches = f.batches(order, packet.id)
        papers = [
            {
                "batch_id": b.id,
                "delivery_number": b.data["delivery_number"],
                "prefix": f.stock_prefix(b.data["items"]),
                "stone_number": b.data.get("stone_number", ""),
            }
            for b in batches
        ]
        record = WorkResource(
            order_id=order.id,
            packet_id=packet.id,
            kind="BUYER_SETTLEMENT",
            actor_id=packet.buyer_id,
            status="BUYER_PAPERS",
            data={"papers": papers, "history": []},
        )
        db.session.add(record)
        db.session.flush()
        if all(b.data.get("transport_confirmed_by") for b in batches):
            update_buyer_balance(order, record)
        else:
            sync(order, record)


def update_buyer_balance(order, r, keep_claim=False):
    own = {b.id for b in f.batches(order, r.packet_id)}
    remaining = any(
        x["batch_id"] in own and Decimal(x["remaining"]) > 0 for x in balances(order)
    )
    r.status = "BUYER_INVOICE" if remaining else "BUYER_DONE"
    r.data = {
        **r.data,
        "claim": r.data.get("claim", {}) if remaining and keep_claim else {},
        "draft": {},
    }
    sync(order, r)
    if (
        not remaining
        and not any(Decimal(x["remaining"]) > 0 for x in balances(order))
        and all(row.status == "BUYER_DONE" for row in buyer_records(order))
        and len(buyer_records(order)) == len(invoice_buyers(order))
    ):
        primary = root(order)
        primary.status = "BUYER_FINAL"
        sync(order, primary)


def invoice_buyers(order):
    packet_ids = {b.packet_id for b in f.batches(order)}
    return [p for p in q.packets(order) if p.id in packet_ids]


LABELS["RECEIPT_EDIT"] = "收件已撤回，待修改"
ACTIONS["RECEIPT_EDIT"] = "receive"
ROLES["RECEIPT_EDIT"] = "INVOICE_RECEIVER"


def can_recall_receipt(order, user, r):
    return bool(
        user
        and user.is_active
        and not admin(user)
        and case_account_matches(order, user)
        and order.status == "INVOICE_PROCESSING"
        and r.kind == "INQUIRY_INVOICE"
        and r.actor_id == user.id
        and r.status
        == (
            "VERIFY"
            if simplified(order)
            else "REGISTER"
            if owner_settlement(order)
            else "TRANSFER"
        )
        and not f.active(r)
        and (
            simplified(order)
            or not any(
                h.get("action") in {"transfer", "register", "batch-submit"}
                for h in r.data.get("history", [])
            )
        )
        and eligible(order, user, root(order))
    )


def owner_settlement(order):
    from .external_applications import application

    app = application(order)
    return bool(app and app.data.get("reuse_room_checks"))


def eligible(order, user, r):
    if (
        order.status not in STAGES - {"CLOSED_PURCHASE"}
        or not stage_role(order, r)
        or not user
        or not user.is_active
        or admin(user)
        or not case_account_matches(order, user)
    ):
        return False
    role = stage_role(order, r)
    if role == "OWNER":
        return f.owner(order, user)
    if role == "BUYER":
        if r.kind == "BUYER_SETTLEMENT":
            return any(
                p.id == r.packet_id and q.assigned(order, user, p)
                for p in invoice_buyers(order)
            )
        if r.status in FINAL_BUYER_STATES:
            return any(q.assigned(order, user, p) for p in invoice_buyers(order))
        return user.id not in r.data.get("notified_buyer_ids", []) and any(
            q.assigned(order, user, p) for p in invoice_buyers(order)
        )
    if simplified(order):
        return any(b.role == role for b in bindings(user))
    if role == "OWNER" or owner_settlement(order):
        return f.owner(order, user)
    if (
        role == "HK_CLOSER"
        and order.policy.get("hk_closer_id")
        and order.policy["hk_closer_id"] != user.id
    ):
        return False
    return any(b.role == role for b in bindings(user))


def recipients(order, r):
    return [
        u
        for u in db.session.scalars(db.select(User).where(User.is_active.is_(True)))
        if eligible(order, u, r)
    ]


def sync(order, r):
    from .external_applications import grant
    from .inquiries import notify

    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if t.action.startswith("billing_") and t.target_id == r.id:
            t.status = "DONE"
            t.completed_at = utcnow()
    if not stage_action(order, r):
        return
    people = recipients(order, r)
    if not people:
        fail(
            "下一節點未配置同套組有效人員："
            + LABELS[r.status]
            + "；請管理員配置 "
            + ROLES[r.status],
            409,
        )
    for u in people:
        role = stage_role(order, r)
        if role not in {"OWNER", "BUYER"} and (
            simplified(order) or not owner_settlement(order)
        ):
            grant(order, u, role, next(b.room for b in bindings(u) if b.role == role))
        db.session.add(
            WorkTask(
                order_id=order.id,
                user_id=u.id,
                action="billing_" + stage_action(order, r).replace("-", "_"),
                target_id=r.id,
                room="",
                token="billing:" + uuid4().hex,
                label=stage_label(order, r)
                + " · "
                + r.data.get("number", order.number),
                status="OPEN",
            )
        )
    notify(
        order,
        [u.id for u in people],
        stage_label(order, r) + " " + order.number,
        "請核對資料後確認開始處理。",
    )


def sources(order, preview=False):
    out = []
    billing = root(order)
    confirmed = {
        (x["batch_id"], x["line_id"]): x
        for x in (billing.data.get("pricing_quantities", []) if billing else [])
    }
    for b in f.batches(order):
        if b.status != "SETTLED":
            fail("仍有批次未完成留用核銷，不可進入開票", 409)
        p = next(p for p in q.packets(order) if p.id == b.packet_id)
        for i in b.data["items"]:
            if Decimal(i["retained"]) != Decimal(i["received"]) - Decimal(
                i["rejected"]
            ) - Decimal(i["unused"]):
                fail("批次留用量不一致，請核查原始單據", 409)
            quote = b.data.get("batch_quotes", {}).get(i["line_id"]) or next(
                x["choice"]["quote_snapshot"]["data"]
                for x in p.snapshot["lines"]
                if x["item"]["id"] == i["line_id"]
            )
            correction = order.data.get("settlement_source_corrections", {}).get(
                i["line_id"]
            )
            if correction and i["line_id"] not in b.data.get("batch_quotes", {}):
                quote = {
                    **quote,
                    **{k: correction[k] for k in ("price", "unit") if k in correction},
                }
            pricing_unit = quote.get("unit", i["unit"])
            retained = i["retained"]
            mismatch = not same_unit(pricing_unit, i["unit"])
            suggested = None
            if Decimal(retained) == 0:
                retained = "0"
                suggested = "0"
            elif mismatch and (b.id, i["line_id"]) in confirmed:
                saved = confirmed[(b.id, i["line_id"])]
                if not same_unit(saved["unit"], pricing_unit):
                    fail("已確認計價單位與批准報價不一致", 409)
                retained = saved["quantity"]
            elif (
                mismatch
                and i.get("retained_pricing_quantity") is not None
                and same_unit(i.get("retained_pricing_unit", ""), pricing_unit)
            ):
                retained = str(i["retained_pricing_quantity"])
                suggested = retained
            elif (
                pricing_unit.upper() in {"PCS", "PC", "粒"}
                and i["unit"].upper() == "CT"
            ):
                if preview:
                    suggested = i.get("retained_pieces")
                    retained = suggested
                else:
                    if i.get("retained_pieces") is None:
                        fail("按粒计价须先记录实际留用粒数", 409)
                    retained = str(i["retained_pieces"])
            elif mismatch:
                if preview:
                    # Only a full retention can reuse the measured receipt weight.
                    # Never estimate retained weight from a proportion of pieces.
                    if Decimal(i["retained"]) == Decimal(i["received"]) and same_unit(
                        pricing_unit, b.data.get("weight_unit", "CT")
                    ):
                        suggested = i.get("weight")
                    retained = suggested
                else:
                    fail(
                        "請先確認實際計價數量；部分退石須填實際留用重量，不自動換算",
                        409,
                    )
            else:
                suggested = retained
            out.append(
                {
                    **i,
                    "retained": retained,
                    "unit": pricing_unit,
                    "receipt_unit": i["unit"],
                    "receipt_retained": i["retained"],
                    "batch_id": b.id,
                    "supplier": b.data["supplier"],
                    "stone_number": b.data["stone_number"],
                    "pricing_required": mismatch and Decimal(i["retained"]) > 0,
                    "suggested_quantity": suggested,
                    "receipt_weight_unit": b.data.get("weight_unit", "CT"),
                    "warehouse_number": b.data["warehouse_number"],
                    "delivery_number": b.data["delivery_number"],
                    "unit_price": quote["price"],
                    "currency": quote["currency"],
                    "origin": p.data["origin"],
                    "earliest_date": b.data.get(
                        "supplier_return_date",
                        b.data.get("supplier_keep_date", b.data["received_date"]),
                    ),
                }
            )
    supplier_keys = {}
    for item in out:
        item["supplier_key"] = supplier_keys.setdefault(
            item["supplier"], "batch:" + item["batch_id"]
        )
    return out


def confirm_pricing(order, user, data):
    candidates = sources(order, preview=True)
    values = data.get("pricing_quantities")
    if values is None and not any(x["pricing_required"] for x in candidates):
        return []
    if data.get("pricing_confirmed") is not True:
        fail("請確認實際計價數量及單位")
    if not isinstance(values, list) or len(values) != len(candidates):
        fail("請逐項確認所有批次的計價數量")
    available = {(x["batch_id"], x["line_id"]): x for x in candidates}
    seen = set()
    result = []
    for value in values:
        if not isinstance(value, dict):
            fail("計價數量格式不正確")
        key = (value.get("batch_id"), value.get("line_id"))
        item = available.get(key)
        if not item or key in seen:
            fail("計價批次已變更或重複，請刷新後確認")
        seen.add(key)
        if not same_unit(text(value, "unit"), item["unit"]):
            fail("計價單位須與批准報價一致")
        qty = number(value.get("quantity"), True)
        if Decimal(item["receipt_retained"]) == 0:
            if qty != 0:
                fail("沒有留用石料，不可填寫開票量")
        elif qty <= 0:
            fail("實際計價數量須大於零")
        if not item["pricing_required"] and qty != Decimal(item["receipt_retained"]):
            fail("同單位計價數量須等於實際留用量")
        if (
            item["pricing_required"]
            and same_unit(item["unit"], item["receipt_weight_unit"])
            and item.get("weight") is not None
            and qty > Decimal(item["weight"])
        ):
            fail("實際留用重量不可超過實收重量")
        result.append(
            {
                "batch_id": key[0],
                "line_id": key[1],
                "quantity": str(qty),
                "unit": item["unit"],
                "stone_type": item["stone_type"],
                "delivery_number": item["delivery_number"],
                "receipt_retained": item["receipt_retained"],
                "receipt_unit": item["receipt_unit"],
                "confirmed_by": user.id,
                "confirmed_name": user.display_name,
                "confirmed_at": utcnow().isoformat(),
            }
        )
    return result


def balances(order, exclude=None, verified_only=False):
    result = deepcopy(sources(order))
    from .combined_settlement import settled_keys, source_key

    settled = settled_keys(order)
    for item in result:
        used = sum(
            (
                Decimal(x["quantity"])
                for r in invoices(order)
                if r.id != exclude
                and (
                    r.status == "VERIFIED"
                    if verified_only
                    else r.status in {"VERIFY", "VERIFIED"}
                )
                for x in r.data.get("items", [])
                if x["batch_id"] == item["batch_id"] and x["line_id"] == item["line_id"]
            ),
            Decimal(0),
        )
        if source_key(item) in settled:
            used += Decimal(item["retained"])
        item["invoiced"] = str(used)
        item["remaining"] = str(Decimal(item["retained"]) - used)
        if used > Decimal(item["retained"]):
            fail("已分攤開票量超過實際留用量", 409)
    return result


def advance(order, r, user, action, values, status):
    f.stamp(r, user, action, values)
    r.data = {**r.data, **values, "draft": {}, "claim": {}, "stage_started_at": None}
    r.status = status
    sync(order, r)


def ready_hk(order, user=None):
    r = root(order)
    if (
        r.status == "RECEIVING"
        and all(
            Decimal(x["remaining"]) == 0 for x in balances(order, verified_only=True)
        )
        and all(i.status in {"VERIFIED", "VOID"} for i in invoices(order))
    ):
        if simplified(order):
            if user and any(b.role == "INVOICE_TRANSFER" for b in bindings(user)):
                return close_simple(order, user)
            r.status = "FINAL_CHECK"
            sync(order, r)
            return
        order.status = "INVOICE_HK_REVIEW"
        r.status = "HK_CONFIRM" if owner_settlement(order) else "HK_REVIEW"
        r.data = {**r.data, "claim": {}, "draft": {}}
        sync(order, r)


def close_simple(order, user, remarks=""):
    if any(
        Decimal(x["remaining"]) != 0 for x in balances(order, verified_only=True)
    ) or any(i.status not in {"VERIFIED", "VOID"} for i in invoices(order)):
        fail("仍有未完成發票或未核銷留用量，不能關單", 409)
    r = root(order)
    action = "finish-check" if r.status in FINAL_BUYER_STATES else "auto-close"
    advance(
        order,
        r,
        user,
        action,
        {
            "closed_by": user.display_name,
            "closed_by_id": user.id,
            "closed_at": utcnow().isoformat(),
            "remarks": remarks,
        },
        "CLOSED",
    )
    order.status = "CLOSED_PURCHASE"
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        t.status = "DONE"
        t.completed_at = utcnow()
    if r.data.get("workflow") == "BUYER_OFFLINE":
        db.session.add(
            WorkNotification(
                user_id=order.creator_id,
                order_id=order.id,
                title="買手已正式結單 · " + order.number,
                message=json.dumps(
                    {
                        "kind": "order_closed",
                        "action": "billing_acknowledge",
                        "target": r.id,
                        "room": "",
                        "label": "工單已歸檔，可勾選已知悉及列印結算單。",
                    },
                    ensure_ascii=False,
                ),
            )
        )


def allocated_invoice_items(order, sources, data, currency):
    """Allocate one paper invoice against this buyer's remaining batch quantities."""
    requested = data.get("allocations")
    if not isinstance(requested, dict) or not requested:
        fail("請填寫本張發票的對應數量")
    available = {s["batch_id"] + ":" + s["line_id"]: s for s in sources}
    items = []
    total = Decimal(0)
    for key, value in requested.items():
        if value in (None, ""):
            continue
        quantity = number(value, True)
        if not quantity:
            continue
        source = available.get(key)
        if not source or quantity > Decimal(source["remaining"]):
            fail("發票分攤超出該供應商可核對數量")
        total += quantity * Decimal(source["unit_price"])
        items.append({**source, "quantity": str(quantity)})
    precision = int(
        order.policy.get("currency_precisions", {}).get(
            currency, order.policy.get("currency_precision", 2)
        )
    )
    expected = total.quantize(Decimal(1).scaleb(-precision), rounding=ROUND_HALF_UP)
    if not items:
        fail("請填寫本張發票的對應數量")
    return items, expected


def other_invoice_drafts(record, current):
    """Retain drafts for other supplier/currency groups, including a legacy single draft."""
    drafts = [*record.data.get("buyer_invoice_drafts", [])]
    legacy = record.data.get("draft") or {}
    if legacy.get("supplier") and not any(
        (d.get("supplier"), d.get("currency"))
        == (legacy["supplier"], legacy.get("currency"))
        for d in drafts
    ):
        drafts.append(legacy)
    return [
        d
        for d in drafts
        if (d.get("supplier"), d.get("currency"))
        != (current.get("supplier"), current.get("currency"))
    ]


def submit_invoice(order, r, user, data):
    buyer = r.kind == "BUYER_SETTLEMENT"
    if not buyer and not simplified(order):
        fail("本工單未使用此發票流程", 409)
    if buyer and data.get("verified") is not True:
        fail("請確認已在線下核對紙質發票")
    supplier = text(data, "supplier")
    available = balances(order, exclude=r.id)
    source = next((x for x in available if x["supplier_key"] == supplier), None)
    if not source:
        fail("請選擇本工單有效供應商")
    supplier = source["supplier"]
    paper_only = buyer and data.get("paper_numbers_only") is True
    dates = {}
    allocated = buyer and "allocations" in data
    if allocated:
        dates = {"invoice_date": f.parsed_date(data, "invoice_date", allow_future=True)}
    elif not paper_only:
        day = f.parsed_date(data, "invoice_date")
        received = f.parsed_date(data, "date")
        dates = {"invoice_date": day, "received_date": received}
    invoice = (
        r
        if r.kind == "INQUIRY_INVOICE"
        else WorkResource(
            order_id=order.id,
            kind="INQUIRY_INVOICE",
            status="REGISTER",
            actor_id=user.id,
            data={"history": []},
        )
    )
    invoice.data = {
        **invoice.data,
        "supplier": supplier,
        "number": text(data, "number"),
        **dates,
    }
    db.session.add(invoice)
    db.session.flush()
    if buyer and ("invoice_supplier" in data or paper_only or allocated):
        name = (
            supplier
            if paper_only or allocated
            else text(data, "invoice_supplier", limit=500)
        )
        currency = text(data, "currency").upper()
        own = {b.id for b in f.batches(order, r.packet_id)}
        matching = [
            x
            for x in available
            if x["batch_id"] in own
            and x["supplier_key"] == data["supplier"]
            and x["currency"] == currency
            and Decimal(x["remaining"]) > 0
        ]
        if not matching:
            fail("此供應商及幣種沒有待核對的批次", 409)
        if any(
            i.id != invoice.id
            and i.status != "VOID"
            and i.data["number"].casefold() == invoice.data["number"].casefold()
            and (
                i.data["supplier"] == supplier
                or i.data.get("invoice_supplier", i.data["supplier"]).casefold()
                == name.casefold()
            )
            for i in invoices(order)
        ):
            fail("此供應商發票號已使用", 409)
        values = {
            "invoice_supplier": name,
            "currency": currency,
            "items": [{**x, "quantity": x["remaining"]} for x in matching],
            "issues": [],
            "registration_remarks": text(data, "remarks", False),
        }
        if allocated:
            if paper_only:
                fail("請選擇單一核票方式")
            items, expected = allocated_invoice_items(order, matching, data, currency)
            actual = number(data.get("amount"), True)
            values.update(
                items=items,
                amount=str(actual),
                calculated_invoice_amount=str(expected),
                receipt_number=text(data, "receipt_number", False),
            )
            r.data = {**r.data, "buyer_invoice_drafts": other_invoice_drafts(r, data)}
        elif paper_only:
            values.update(
                paper_numbers_only=True,
                receipt_number=text(data, "receipt_number", False),
            )
        else:
            values["amount"] = str(number(data.get("amount")))
    else:
        values = register(order, invoice, data)
    if buyer:
        own = {b.id for b in f.batches(order, r.packet_id)}
        if any(x["batch_id"] not in own for x in values["items"]):
            fail("只能核對本人負責的批次", 403)
        invoice.packet_id = r.packet_id
        values.update(
            supplier_code=text(data, "supplier_code", False),
            settlement_number=text(data, "settlement_number", False),
            verified_by=user.display_name,
            verified_at=utcnow().isoformat(),
            verified=True,
        )
        if values["issues"]:
            values["difference_confirmation"] = {
                "confirmed_by": user.id,
                "confirmed_name": user.display_name,
                "confirmed_at": values["verified_at"],
                "items": deepcopy(values["issues"]),
            }
    advance(
        order,
        invoice,
        user,
        "submit-invoice",
        values,
        "VERIFIED" if buyer else "VERIFY",
    )
    if invoice is not r:
        r.data = {**r.data, "draft": {}}
        f.stamp(r, user, "submit-invoice", {"number": invoice.data["number"]})
    if buyer:
        update_buyer_balance(order, r, keep_claim=allocated)
    return invoice


def register(order, r, data):
    name = text(data, "number", False) or r.data["number"]
    day = (
        f.parsed_date(data, "invoice_date")
        if data.get("invoice_date")
        else r.data["invoice_date"]
    )
    if any(
        i.id != r.id
        and i.data["supplier"] == r.data["supplier"]
        and i.data["number"].casefold() == name.casefold()
        and i.status != "VOID"
        for i in invoices(order)
    ):
        fail("此供應商發票號已使用", 409)
    currency = text(data, "currency").upper()
    amount = number(data.get("amount"), True)
    values = data.get("items")
    if not isinstance(values, list) or not 1 <= len(values) <= 200:
        fail("請填寫發票石料明細及批次分攤")
    available = {
        (x["batch_id"], x["line_id"]): x for x in balances(order, exclude=r.id)
    }
    seen = set()
    items = []
    total = Decimal(0)
    terms = set()
    for value in values:
        if not isinstance(value, dict):
            fail("發票明細格式不正確")
        key = (value.get("batch_id"), value.get("line_id"))
        source = available.get(key)
        if not source or key in seen:
            fail("請選擇本單有效且不重複的批次石料")
        seen.add(key)
        qty = number(value.get("quantity"))
        price = number(value.get("unit_price"), True)
        if source["supplier"] != r.data["supplier"]:
            fail("不能將其他供應商石料加入本發票")
        if qty > Decimal(source["remaining"]):
            fail("開票量超過尚未開票的實際留用量")
        if (
            currency != source["currency"]
            or not same_unit(text(value, "unit"), source["unit"])
            or price != Decimal(source["unit_price"])
        ):
            fail("發票幣種、單位及單價必須與已批准資料一致；請退回供應商更正")
        category = source["category"]
        terms.add(
            (1, 730)
            if owner_settlement(order)
            else (180, 180)
            if category == "DIAMOND"
            else (30, 60)
            if category == "CRYSTAL" and source["origin"] == "MAINLAND"
            else (90, 120)
            if category in {"GEMSTONE", "SEMIPRECIOUS"}
            else (1, 365)
        )
        total += qty * price
        items.append(
            {
                **source,
                "quantity": str(qty),
                "unit_price": str(price),
                "line_remarks": text(value, "remarks", False, 500),
            }
        )
    precision = int(
        order.policy.get("currency_precisions", {}).get(
            currency, order.policy.get("currency_precision", 2)
        )
    )
    expected = total.quantize(Decimal(1).scaleb(-precision), rounding=ROUND_HALF_UP)
    if amount != expected:
        fail(
            f"發票總額須等於各行數量乘以單價的合計（{currency} 按工單設定保留 {precision} 位小數並四捨五入）"
        )
    term = data.get("term_days")
    if (
        isinstance(term, bool)
        or not isinstance(term, int)
        or not all(lo <= term <= hi for lo, hi in terms)
    ):
        fail(
            "請按石種填付款帳期：鑽石180天、寶石90–120天、大陸晶石30–60天；不同帳期請分票"
        )
    early = max(x["earliest_date"] for x in items)
    issues = (
        [
            {
                "field": "invoice_date",
                "original": day,
                "calculated": early,
                "reason": text(data, "invoice_date_reason", False),
            }
        ]
        if day < early
        else []
    )
    return {
        "number": name,
        "invoice_date": day,
        "currency": currency,
        "amount": str(amount),
        "items": items,
        "term_days": term,
        "issues": issues,
        "invoice_date_reason": text(data, "invoice_date_reason", False)
        if issues
        else "",
        "difference_confirmation": None,
        "due_date": (date.fromisoformat(day) + timedelta(days=term)).isoformat(),
        "document_reference": text(data, "reference", False),
        "registration_remarks": text(
            data,
            "remarks",
            not owner_settlement(order)
            and root(order).data.get("workflow") != "BUYER_OFFLINE",
        ),
        "revision": r.data.get("revision", 0) + 1,
    }


def confirm_date_difference(invoice, user, data, decision):
    issues = invoice.data.get("issues", [])
    if (
        decision != "APPROVED"
        or not issues
        or data.get("invoice_date_confirmed") is not True
    ):
        return {"difference_confirmation": None}
    return {
        "difference_confirmation": {
            "confirmed_by": user.id,
            "confirmed_name": user.display_name,
            "confirmed_at": utcnow().isoformat(),
            "items": deepcopy(issues),
        }
    }


def can_initialize(order, user):
    if order.status != "STEP6_COMPLETE" or root(order):
        return False
    if current_app.config.get("BUYER_SETTLEMENT"):
        return any(q.assigned(order, user, p) for p in invoice_buyers(order))
    return f.owner(order, user)


def command(order, user, data, action):
    if action == "acknowledge":
        r = root(order)
        if (
            not r
            or order.status != "CLOSED_PURCHASE"
            or r.status != "CLOSED"
            or r.data.get("workflow") != "BUYER_OFFLINE"
            or not r.data.get("closed_by_id")
        ):
            fail("工單尚未由買手正式結單", 409)
        if not f.owner(order, user):
            fail("僅工單發起人可確認已知悉", 403)
        if data.get("confirmed") is not True:
            fail("請勾選已知悉")
        if not r.data.get("acknowledged_at"):
            r.data = {
                **r.data,
                "acknowledged_at": utcnow().isoformat(),
                "acknowledged_by": user.id,
            }
            q.log(order, user, "BILLING_ACKNOWLEDGED", {"resource_id": r.id})
        return
    if action in {"batch-save", "batch-submit"}:
        return batch_command(order, user, data, action)
    if action not in set(FIELDS) | {
        "initialize",
        "claim",
        "draft",
        "remind",
        "recall-receipt",
    }:
        fail("不支援的開票操作", 404)
    if action == "initialize":
        if not can_initialize(order, user):
            fail("目前無權進入核票", 403)
        f.guard(order)
        quantities = confirm_pricing(order, user, data)
        if current_app.config.get("BUYER_SETTLEMENT"):
            begin_buyer_settlement(order, quantities)
            q.log(order, user, "BILLING_INITIALIZE", {})
            return
        simple = current_app.config.get("SIMPLIFIED_BILLING")
        r = WorkResource(
            order_id=order.id,
            kind="INQUIRY_BILLING",
            status="BUYER_NOTIFY"
            if simple
            else "RECEIVING"
            if owner_settlement(order)
            else "NOTIFY",
            actor_id=user.id,
            data={
                "history": [],
                "pricing_quantities": quantities,
                **({"workflow": "TWO_PERSON"} if simple else {}),
            },
        )
        db.session.add(r)
        db.session.flush()
        order.status = "INVOICE_PROCESSING"
        sync(order, r)
        sources(order)
        if owner_settlement(order):
            ready_hk(order)
    else:
        if order.status not in STAGES - {"STEP6_COMPLETE", "CLOSED_PURCHASE"}:
            fail("目前不可處理發票／關單", 409)
        f.guard(order, allow_billing=True)
        r = next((r for r in records(order) if r.id == data.get("resource_id")), None)
        if not r:
            fail("找不到本工單發票／關單節點", 404)
        if action == "recall-receipt":
            if not can_recall_receipt(order, user, r):
                fail("收件不可撤回：僅原提交人可在下一步開始前修改", 409)
            f.stamp(
                r,
                user,
                action,
                {
                    "previous": deepcopy(
                        {
                            k: v
                            for k, v in r.data.items()
                            if k not in {"history", "claim", "draft"}
                        }
                    )
                },
            )
            r.status = "RECEIPT_EDIT"
            r.data = {**r.data, "claim": {}, "draft": {}}
            sync(order, r)
        elif action == "remind":
            if not f.owner(order, user) or r.status not in ACTIONS:
                fail("不可催辦此節點", 403)
            from .task_notifications import send_reminder

            send_reminder(
                order,
                user,
                [u.id for u in recipients(order, r)],
                "發票／關單催辦 " + order.number,
                LABELS[r.status],
                action="billing_" + stage_action(order, r).replace("-", "_"),
                target=r.id,
                expected_version=data.get("expected_version"),
            )
        else:
            if not eligible(order, user, r):
                fail("沒有本節點處理權限", 403)
            if action == "claim":
                if f.active(r):
                    fail("此節點已由 " + r.data["claim"]["name"] + " 處理", 409)
                r.data = {
                    **r.data,
                    "claim": {
                        "user_id": user.id,
                        "name": user.display_name,
                        "token": uuid4().hex,
                        "expires_at": (utcnow() + timedelta(hours=24)).isoformat(),
                    },
                    "stage_started_at": utcnow().isoformat(),
                }
                f.stamp(r, user, action, {"remarks": "確認開始處理"})
            else:
                direct_review = (
                    r.status in FINAL_BUYER_STATES and action == "finish-check"
                )
                if not direct_review and (
                    not f.active(r)
                    or r.data["claim"]["user_id"] != user.id
                    or r.data["claim"]["token"] != data.get("claim_token")
                ):
                    fail("處理資格已過期或已釋放，請重新認領；舊頁不能提交", 409)
                if action == "draft":
                    draft = data.get("draft", {})
                    if (
                        not isinstance(draft, dict)
                        or len(str(draft)) > 60000
                        or set(draft) - FIELDS[stage_action(order, r)]
                    ):
                        fail("草稿欄位不正確")
                    if (
                        r.kind == "BUYER_SETTLEMENT"
                        and r.status == "BUYER_INVOICE"
                        and draft.get("supplier")
                        and draft.get("currency")
                    ):
                        own = {b.id for b in f.batches(order, r.packet_id)}
                        if not any(
                            x["batch_id"] in own
                            and x["supplier_key"] == draft["supplier"]
                            and x["currency"] == draft["currency"]
                            and Decimal(x["remaining"]) > 0
                            for x in balances(order)
                        ):
                            fail("此供應商及幣種沒有待核對的批次", 409)
                        r.data = {
                            **r.data,
                            "buyer_invoice_drafts": [
                                *other_invoice_drafts(r, draft),
                                deepcopy(draft),
                            ],
                            "draft": {},
                        }
                    else:
                        r.data = {**r.data, "draft": deepcopy(draft)}
                    f.stamp(r, user, action, {"remarks": "保存草稿"})
                elif action == "void":
                    if r.kind != "INQUIRY_INVOICE" or r.status not in {
                        "TRANSFER",
                        "REGISTER",
                        "RETURNED",
                        "VERIFY",
                    }:
                        fail("只能作廢尚未確認的發票", 409)
                    advance(
                        order,
                        r,
                        user,
                        action,
                        {"remarks": text(data, "remarks")},
                        "VOID",
                    )
                    ready_hk(order)
                else:
                    if stage_action(order, r) != action:
                        fail("節點已改變，請重新整理", 409)
                    if (
                        set(data)
                        - FIELDS[action]
                        - {"expected_version", "resource_id", "claim_token"}
                    ):
                        fail("含本節點不接受的欄位")
                    remarks = text(
                        data,
                        "remarks",
                        root(order).data.get("workflow") != "BUYER_OFFLINE"
                        and action not in {"request-invoice", "buyer-notify"}
                        and (
                            not owner_settlement(order)
                            or data.get("decision") == "RETURNED"
                        ),
                    )
                    if action == "confirm-papers":
                        papers = data.get("papers")
                        batches = {b.id: b for b in f.batches(order, r.packet_id)}
                        if not isinstance(papers, list) or len(papers) != len(batches):
                            fail("請逐批確認上石號")
                        saved = []
                        for entry in papers:
                            batch = (
                                batches.pop(entry.get("batch_id"), None)
                                if isinstance(entry, dict)
                                else None
                            )
                            if not batch:
                                fail("批次不存在或重複")
                            values = f.transport_papers(order, batch, user, entry)
                            batch.data = {**batch.data, **values}
                            saved.append(
                                {
                                    "batch_id": batch.id,
                                    "delivery_number": batch.data["delivery_number"],
                                    **values,
                                }
                            )
                        f.stamp(r, user, action, {"papers": saved, "remarks": remarks})
                        r.data = {**r.data, "papers": saved}
                        update_buyer_balance(order, r)
                    elif action == "request-invoice":
                        sources(order)
                        if not invoice_buyers(order):
                            fail("尚未指派本工單買手", 409)
                        advance(
                            order,
                            r,
                            user,
                            action,
                            {
                                "reference": text(data, "reference", False),
                                "remarks": remarks,
                            },
                            "BUYER_NOTIFY",
                        )
                    elif action == "buyer-notify":
                        confirmed = set(r.data.get("notified_buyer_ids", [])) | {
                            user.id
                        }
                        r.data = {**r.data, "notified_buyer_ids": sorted(confirmed)}
                        complete = {
                            p.buyer_id for p in invoice_buyers(order)
                        } <= confirmed
                        target = (
                            (
                                "FINAL_CHECK"
                                if all(
                                    Decimal(x["retained"]) == 0 for x in sources(order)
                                )
                                else "RECEIVING"
                            )
                            if complete
                            else "BUYER_NOTIFY"
                        )
                        advance(
                            order,
                            r,
                            user,
                            action,
                            {
                                "reference": text(data, "reference", False),
                                "remarks": remarks,
                            },
                            target,
                        )
                    elif action == "submit-invoice":
                        submit_invoice(order, r, user, data)
                    elif action == "finish-check":
                        if data.get("verified") is not True:
                            fail("請確認入倉單、訂購單及發票均已核對")
                        close_simple(order, user, remarks)
                    elif action == "notify":
                        zero = all(Decimal(x["retained"]) == 0 for x in sources(order))
                        if zero:
                            order.status = "INVOICE_HK_REVIEW"
                        advance(
                            order,
                            r,
                            user,
                            action,
                            {
                                "notification_reference": text(
                                    data, "reference", False
                                ),
                                "remarks": remarks,
                                "notified_at": utcnow().isoformat(),
                            },
                            "HK_REVIEW" if zero else "RECEIVING",
                        )
                    elif action == "receive":
                        supplier = text(data, "supplier")
                        name = text(data, "number")
                        day = f.parsed_date(data, "invoice_date")
                        received = (
                            f.parsed_date(data, "date")
                            if data.get("date") or not owner_settlement(order)
                            else ""
                        )
                        available = balances(order)
                        matched = next(
                            (x for x in available if x["supplier_key"] == supplier),
                            None,
                        )
                        if matched:
                            supplier = matched["supplier"]
                        if not any(
                            x["supplier"] == supplier and Decimal(x["remaining"]) > 0
                            for x in available
                        ):
                            fail("此供應商沒有待開票留用量")
                        if any(
                            i.id != r.id
                            and i.data["supplier"] == supplier
                            and i.data["number"].casefold() == name.casefold()
                            and i.status != "VOID"
                            for i in invoices(order)
                        ):
                            fail("此供應商發票號已登記", 409)
                        editing = (
                            r.kind == "INQUIRY_INVOICE" and r.status == "RECEIPT_EDIT"
                        )
                        invoice = (
                            r
                            if editing
                            else WorkResource(
                                order_id=order.id,
                                kind="INQUIRY_INVOICE",
                                actor_id=user.id,
                                data={"history": [], "revision": 0},
                            )
                        )
                        invoice.status = (
                            "REGISTER" if owner_settlement(order) else "TRANSFER"
                        )
                        invoice.data = {
                            **invoice.data,
                            "supplier": supplier,
                            "number": name,
                            "invoice_date": day,
                            "received_date": received,
                            "claim": {},
                            "draft": {},
                        }
                        db.session.add(invoice)
                        db.session.flush()
                        f.stamp(
                            invoice,
                            user,
                            action,
                            {
                                "number": name,
                                "invoice_date": day,
                                "reference": text(data, "reference", False),
                                "remarks": remarks,
                            },
                        )
                        sync(order, invoice)
                        if not editing:
                            r.data = {**r.data, "draft": {}}
                            f.stamp(
                                r, user, action, {"number": name, "remarks": remarks}
                            )
                    elif action == "transfer":
                        day = f.parsed_date(data, "date")
                        advance(
                            order,
                            r,
                            user,
                            action,
                            {
                                "transfer_date": day,
                                "transfer_reference": text(data, "reference", False),
                                "remarks": remarks,
                            },
                            "REGISTER",
                        )
                    elif action == "register":
                        advance(
                            order, r, user, action, register(order, r, data), "VERIFY"
                        )
                    elif action in {"verify", "hk-review"}:
                        decision = text(data, "decision")
                        if decision not in {"APPROVED", "RETURNED"}:
                            fail("請選擇確認或退回")
                        if decision == "APPROVED" and data.get("verified") is not True:
                            fail("請確認已核對原始文件及價量")
                        values = {
                            "decision": decision,
                            "remarks": remarks,
                            "verified": data.get("verified") is True,
                        }
                        if action == "verify":
                            values.update(
                                confirm_date_difference(r, user, data, decision)
                            )
                        if action == "hk-review":
                            values.update(
                                reference=text(data, "reference", False),
                                visit_date=f.parsed_date(data, "date"),
                            )
                            order.status = (
                                "INVOICE_HK_REWORK"
                                if decision == "RETURNED"
                                else "INVOICE_HK_REVIEW"
                            )
                            advance(
                                order,
                                r,
                                user,
                                action,
                                values,
                                "HK_REWORK" if decision == "RETURNED" else "HK_CONFIRM",
                            )
                        else:
                            advance(
                                order,
                                r,
                                user,
                                action,
                                values,
                                "RETURNED" if decision == "RETURNED" else "VERIFIED",
                            )
                            ready_hk(order, user)
                    elif action == "correct-hk":
                        invoice_id = data.get("invoice_id")
                        if invoice_id:
                            inv = next(
                                (
                                    i
                                    for i in invoices(order)
                                    if i.id == invoice_id and i.status == "VERIFIED"
                                ),
                                None,
                            )
                            if not inv:
                                fail("請選擇已核對的本單發票")
                            order.status = "INVOICE_PROCESSING"
                            advance(
                                order,
                                inv,
                                user,
                                "hk-invoice-return",
                                {"remarks": remarks},
                                "RETURNED",
                            )
                            advance(
                                order,
                                r,
                                user,
                                action,
                                {
                                    "correction_reference": text(
                                        data, "reference", False
                                    ),
                                    "remarks": remarks,
                                },
                                "RECEIVING",
                            )
                        else:
                            order.status = "INVOICE_HK_REVIEW"
                            advance(
                                order,
                                r,
                                user,
                                action,
                                {
                                    "correction_reference": text(
                                        data, "reference", False
                                    ),
                                    "remarks": remarks,
                                },
                                "HK_REVIEW",
                            )
                    elif action == "close":
                        if r.data.get("invoice_batch_draft"):
                            fail("请先核对并提交暂存的发票列表", 409)
                        if data.get("verified") is not True:
                            fail("請確認入倉單、訂購單及發票均已核對")
                        if owner_settlement(order) or data.get("settlement_number"):
                            settlement = text(data, "settlement_number", limit=100)
                            r.data = {
                                **r.data,
                                "settlement_number": settlement,
                                "po_reference": order.source_reference,
                            }
                        if any(
                            Decimal(x["remaining"]) != 0
                            for x in balances(order, verified_only=True)
                        ) or any(
                            i.status not in {"VERIFIED", "VOID"}
                            for i in invoices(order)
                        ):
                            fail("仍有未完成發票或未核銷留用量，不能關單", 409)
                        advance(
                            order,
                            r,
                            user,
                            action,
                            {
                                "closed_by": user.display_name,
                                "closed_by_id": user.id,
                                "closed_at": utcnow().isoformat(),
                                "remarks": remarks,
                            },
                            "CLOSED",
                        )
                        order.status = "CLOSED_PURCHASE"
                        for t in rows(WorkTask, order_id=order.id, status="OPEN"):
                            t.status = "DONE"
                            t.completed_at = utcnow()
                        from .inquiries import notify

                        notify(
                            order,
                            [order.creator_id],
                            "工單已關閉 " + order.number,
                            "已完成最終確認，可查閱及打印完整流轉資料。",
                        )
    q.log(
        order,
        user,
        "BILLING_" + action.upper().replace("-", "_"),
        {"resource_id": r.id, "remarks": data.get("remarks", LABELS.get(r.status, ""))},
    )


def batch_allowed(order, user):
    if root(order) and root(order).data.get("workflow") == "BUYER_OFFLINE":
        return False
    if simplified(order):
        return False
    r = root(order)
    return bool(
        r
        and owner_settlement(order)
        and r.status in {"RECEIVING", "HK_CONFIRM"}
        and eligible(order, user, r)
    )


def batch_command(order, user, data, action):
    if not batch_allowed(order, user):
        fail("当前不能编辑发票列表", 403)
    f.guard(order, allow_billing=True)
    r = root(order)
    existing = {i.id: i for i in invoices(order) if i.status != "VOID"}
    if any(
        f.active(i) and i.data["claim"]["user_id"] != user.id
        for i in [r, *existing.values()]
    ):
        fail("发票正在由其他人员处理，请刷新后重试", 409)
    values = data.get("invoices")
    removed = data.get("removed_ids", [])
    if set(data) - {"expected_version", "invoices", "removed_ids", "confirmed"}:
        fail("不支持的发票列表字段")
    if not isinstance(values, list) or len(values) > 100 or len(str(values)) > 200000:
        fail("发票列表格式不正确")
    if (
        not isinstance(removed, list)
        or any(not isinstance(x, str) for x in removed)
        or len(set(removed)) != len(removed)
    ):
        fail("删除列表格式不正确")
    ids = []
    for value in values:
        if not isinstance(value, dict) or set(value) - {
            "id",
            "supplier",
            "number",
            "invoice_date",
            "currency",
            "amount",
            "term_days",
            "items",
            "remarks",
            "reference",
        }:
            fail("发票字段不正确")
        if value.get("id"):
            if not isinstance(value["id"], str):
                fail("发票编号格式不正确")
            ids.append(value["id"])
    if (
        len(set(ids)) != len(ids)
        or set(ids) & set(removed)
        or set(ids + removed) != set(existing)
    ):
        fail("发票列表已改变，请刷新后重试", 409)
    if action == "batch-save":
        r.data = {
            **r.data,
            "invoice_batch_draft": deepcopy(
                {"invoices": values, "removed_ids": removed}
            ),
        }
        f.stamp(r, user, action, {"remarks": "暂存发票列表"})
    else:
        if data.get("confirmed") is not True:
            fail("请核对发票列表后确认提交")
        # Release all old allocations inside the transaction; register() checks the new full set.
        for i in existing.values():
            f.stamp(
                i,
                user,
                "batch-before-edit",
                {
                    "previous": deepcopy(
                        {
                            k: v
                            for k, v in i.data.items()
                            if k not in {"history", "claim", "draft"}
                        }
                    )
                },
            )
            i.status = "VOID"
        db.session.flush()
        for value in values:
            supplier = text(value, "supplier")
            name = text(value, "number")
            day = f.parsed_date(value, "invoice_date")
            invoice = existing.get(value.get("id"))
            if invoice is None:
                invoice = WorkResource(
                    order_id=order.id,
                    kind="INQUIRY_INVOICE",
                    status="REGISTER",
                    actor_id=user.id,
                    data={"history": [], "revision": 0},
                )
                db.session.add(invoice)
            invoice.status = "REGISTER"
            invoice.data = {
                **invoice.data,
                "supplier": supplier,
                "number": name,
                "invoice_date": day,
            }
            db.session.flush()
            normalized = register(order, invoice, value)
            advance(
                order,
                invoice,
                user,
                action,
                {**normalized, "verified": True, "decision": "APPROVED"},
                "VERIFIED",
            )
            db.session.flush()
        for invoice_id in removed:
            advance(
                order,
                existing[invoice_id],
                user,
                "batch-remove",
                {"remarks": "发起人在发票列表中删除，历史保留"},
                "VOID",
            )
        order.status = "INVOICE_PROCESSING"
        r.status = "RECEIVING"
        r.data = {**r.data, "invoice_batch_draft": None, "claim": {}, "draft": {}}
        f.stamp(
            r,
            user,
            action,
            {"remarks": "已核对并提交发票列表", "invoice_count": len(values)},
        )
        sync(order, r)
        ready_hk(order)
    q.log(
        order,
        user,
        "BILLING_" + action.upper().replace("-", "_"),
        {"resource_id": r.id},
    )


def public(order, user):
    rs = records(order)
    result = []
    available = balances(order) if rs else []
    supplier_keys = {x["supplier"]: x["supplier_key"] for x in available}
    for r in rs:
        held = f.active(r)
        mine = eligible(order, user, r)
        edit = mine and held and r.data["claim"]["user_id"] == user.id
        data = {
            k: v
            for k, v in r.data.items()
            if k
            not in {"claim", "draft", "invoice_batch_draft", "buyer_invoice_drafts"}
        }
        if r.kind == "INQUIRY_INVOICE":
            data["supplier_key"] = supplier_keys.get(r.data.get("supplier"))
        if batch_allowed(order, user) and r.kind == "INQUIRY_BILLING":
            data["invoice_batch_draft"] = r.data.get("invoice_batch_draft")
        data["claim"] = {
            k: v for k, v in r.data.get("claim", {}).items() if k != "token" or edit
        }
        if edit:
            data["draft"] = r.data.get("draft", {})
        if edit and r.kind == "BUYER_SETTLEMENT":
            data["buyer_invoice_drafts"] = r.data.get("buyer_invoice_drafts", [])
        label = (
            {
                "RECEIVING": "待 收票员 登記發票",
                "REGISTER": "待 收票员 補齊發票",
                "RETURNED": "退回 收票员 補正",
                "RECEIPT_EDIT": "已撤回，待 收票员 修改",
                "VERIFY": "待 核票员 核對發票",
            }.get(r.status, LABELS[r.status])
            if simplified(order)
            else {"VERIFY": "待發起人核對發票", "HK_CONFIRM": "待發起人驗收結單"}.get(
                r.status, LABELS[r.status]
            )
            if owner_settlement(order)
            else LABELS[r.status]
        )
        if r.kind == "BUYER_SETTLEMENT":
            data["batch_ids"] = [b.id for b in f.batches(order, r.packet_id)]
        result.append(
            {
                **serialize(r),
                "data": data,
                "label": label,
                "action": stage_action(order, r),
                "can_recall_receipt": can_recall_receipt(order, user, r),
                "handlers": [
                    u.display_name
                    for u in recipients(order, r)
                    if not f.active(r) or u.id == r.data["claim"]["user_id"]
                ],
                "can_start": mine and not held and r.status not in FINAL_BUYER_STATES,
                "can_edit": edit or (mine and r.status in FINAL_BUYER_STATES),
                "can_remind": f.owner(order, user) and r.status in ACTIONS,
            }
        )
    initialize_allowed = can_initialize(order, user)
    return {
        "workflow": root(order).data.get("workflow", "LEGACY") if rs else "LEGACY",
        "records": result,
        "balances": available,
        "pricing_candidates": sources(order, preview=True)
        if initialize_allowed
        else [],
        "can_acknowledge": bool(
            rs
            and order.status == "CLOSED_PURCHASE"
            and rs[0].data.get("workflow") == "BUYER_OFFLINE"
            and rs[0].data.get("closed_by_id")
            and f.owner(order, user)
        ),
        "can_batch_edit": batch_allowed(order, user),
        "can_initialize": initialize_allowed,
        "complete": order.status == "CLOSED_PURCHASE",
    }
