"""Diamond direct procurement: real room checks, boss mandate and LF paper ledger.

Uses the existing order version/idempotency transaction and invoice ledger. A boss
mandate is its own evidence, never a fabricated A/B approval or supplier quote.
"""

from copy import deepcopy
from decimal import Decimal
from uuid import uuid4
from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkResource, WorkTask, utcnow
from .prd_v1 import (
    rows,
    text,
    number,
    fail,
    serialize,
    digest,
    admin,
    bindings,
    case_account_matches,
)
from . import inquiries as iq, inquiry_quotations as q


def enabled(order):
    return bool(iq.lines(order)) and all(
        line.category == "DIAMOND" for line in iq.lines(order)
    )


def mandate(order):
    return next(
        iter(rows(WorkResource, order_id=order.id, kind="DIAMOND_MANDATE")), None
    )


def sheets(order):
    return rows(WorkResource, order_id=order.id, kind="LF_STONE_SHEET")


def boss(order, user):
    return bool(
        user
        and user.is_active
        and not admin(user)
        and case_account_matches(order, user)
        and user.id == order.policy.get("boss_id")
        and any(b.role == "BOSS_APPROVER" for b in bindings(user))
    )


def authorized(order, packet):
    m = mandate(order)
    return bool(
        m
        and m.status == "APPROVED"
        and m.data.get("packet_hashes", {}).get(packet.id) == packet.snapshot_hash
        and digest(packet.snapshot) == packet.snapshot_hash
    )


def task(order, user_id, action, label):
    db.session.add(
        WorkTask(
            order_id=order.id,
            user_id=user_id,
            action=action,
            target_id=order.id,
            room="",
            token="diamond:" + uuid4().hex,
            label=label,
            status="OPEN",
        )
    )


def finish(order):
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if (
            t.action.startswith("diamond_")
            or t.action in {"external_quote", "quotation_review"}
            or (sheets(order) and t.action.startswith("fulfil_"))
        ):
            t.status = "DONE"
            t.completed_at = utcnow()


def public(order, user):
    if not enabled(order):
        return None
    m = mandate(order)
    buyer = any(q.assigned(order, user, p) for p in q.packets(order))
    owner = order.creator_id == user.id and user.is_active and not admin(user)
    receiver = (
        user.id == order.data.get("receipt_handler_id", order.creator_id)
        and user.is_active
        and not admin(user)
        and case_account_matches(order, user)
    )
    if order.data.get("receipt_handler_id"):
        receiver = receiver and any(
            b.role == "ROOM" and b.room == order.data.get("receipt_room")
            for b in bindings(user)
        )
    commercial = owner or receiver or buyer or boss(order, user) or admin(user)
    from .combined_settlement import settled_keys

    locked_batches = {k.split(":")[0] for k in settled_keys(order)}
    choices = [
        {
            "line_id": lid,
            "supplier": c["quote_snapshot"]["data"]["supplier_name"],
            "price": order.data.get("settlement_source_corrections", {})
            .get(lid, {})
            .get("price", c["quote_snapshot"]["data"]["price"]),
            "currency": c["quote_snapshot"]["data"]["currency"],
            "unit": order.data.get("settlement_source_corrections", {})
            .get(lid, {})
            .get("unit", c["quote_snapshot"]["data"].get("unit", "CT")),
        }
        for p in q.packets(order)
        for lid, c in p.data.get("choices", {}).items()
    ]
    simple_receipts = not any(
        not b.data.get("lf_sheet_id")
        for b in rows(WorkResource, order_id=order.id, kind="INQUIRY_BATCH")
    )
    candidates = []
    if owner or receiver:
        for u in db.session.scalars(db.select(User).filter_by(is_active=True)):
            if not admin(u) and case_account_matches(order, u):
                for room in sorted(
                    {
                        b.room
                        for b in bindings(u)
                        if b.role == "ROOM" and b.room in {"LF", "PY", "HK"}
                    }
                ):
                    candidates.append(
                        {"id": u.id, "room": room, "name": u.display_name}
                    )
    return {
        "mandate": serialize(m) if m and commercial else None,
        "approved_items": choices if commercial else [],
        "sheets": [
            {**serialize(s), "settled": s.data.get("batch_id") in locked_batches}
            for s in sheets(order)
        ]
        if commercial
        else [],
        "receipt_handler_id": order.data.get("receipt_handler_id", order.creator_id),
        "receipt_room": order.data.get("receipt_room", order.data["demand_room"]),
        "receivers": candidates,
        "can_assign_receiver": (owner or receiver)
        and simple_receipts
        and order.status in {"PURCHASE_AUTHORIZED", "GOODS_PROCESSING"},
        "can_proxy": owner
        and order.status in iq.ACTIVE
        and "HK" in order.data.get("query_rooms", [])
        and "HK" not in iq.completed_rooms(order),
        "can_request": buyer
        and order.status in {"QUOTATION_READY", "QUOTING"}
        and (not m or m.status == "RETURNED"),
        "can_record_offline": owner
        and case_account_matches(order, user)
        and order.status in {"QUOTATION_READY", "QUOTING"}
        and (not m or m.status in {"PENDING", "RETURNED"})
        and bool(q.packets(order))
        and all(
            p.status == "QUOTATION" and not p.data.get("choices")
            for p in q.packets(order)
        ),
        "can_approve": boss(order, user) and bool(m and m.status == "PENDING"),
        "can_receive": receiver
        and simple_receipts
        and bool(choices)
        and order.status in {"PURCHASE_AUTHORIZED", "GOODS_PROCESSING"},
        "can_print": commercial and bool(sheets(order)),
        "can_finish": receiver
        and bool(sheets(order))
        and order.status == "GOODS_PROCESSING",
    }


FIELDS = {
    "proxy": {"items", "reason", "confirmed"},
    "request": {"remarks"},
    "decide": {"decision", "items", "remarks", "confirmed"},
    "offline": {"items", "remarks", "confirmed", "boss_contact_confirmed"},
    "sheet": {"sheet", "confirmed", "draft"},
    "finish": {"confirmed"},
    "receiver": {"user_id", "room", "confirmed"},
}


def command(order, user, data, action):
    if not enabled(order) or action not in FIELDS:
        fail("此操作只適用鑽石工單", 409)
    if set(data) - FIELDS[action] - {"expected_version"}:
        fail("包含不接受的欄位")
    state = public(order, user)
    gate = {
        "proxy": "can_proxy",
        "request": "can_request",
        "decide": "can_approve",
        "offline": "can_record_offline",
        "sheet": "can_receive",
        "finish": "can_finish",
        "receiver": "can_assign_receiver",
    }[action]
    if not state[gate]:
        fail("目前節點或本人權限不允許此操作", 403)
    if (
        action not in {"request"}
        and not (action == "sheet" and data.get("draft") is True)
        and data.get("confirmed") is not True
    ):
        fail("請核對資料並確認")
    m = mandate(order)
    if action == "receiver":
        if not any(
            c["id"] == data.get("user_id") and c["room"] == data.get("room")
            for c in state["receivers"]
        ):
            fail("请选择同环境且有石房权限的实际收货人")
        previous = {
            "user_id": state["receipt_handler_id"],
            "room": state["receipt_room"],
        }
        order.data = {
            **order.data,
            "receipt_handler_id": data["user_id"],
            "receipt_room": data["room"],
            "receipt_assignment_history": [
                *order.data.get("receipt_assignment_history", []),
                {
                    "previous": previous,
                    "user_id": data["user_id"],
                    "room": data["room"],
                    "changed_by": user.id,
                    "changed_at": utcnow().isoformat(),
                },
            ],
        }
        for t in rows(WorkTask, order_id=order.id, status="OPEN"):
            if t.action in {"diamond_receipt", "fulfil_purchase"}:
                t.status = "DONE"
                t.completed_at = utcnow()
        task(order, data["user_id"], "diamond_receipt", "实际收货人：填写收退货及验收")
    elif action == "proxy":
        from . import inquiry_claims as claims

        if claims.active(order, claims.current(order, "HK")):
            fail("HK 正在處理，請先由原處理人釋放", 409)
        reason = text(data, "reason", limit=1000)
        items = data.get("items")
        targets = iq.room_lines(order, "HK")
        if (
            not isinstance(items, list)
            or any(not isinstance(i, dict) for i in items)
            or len(items) != len(targets)
            or {i.get("line_id") for i in items}
            != {order_line.id for order_line in targets}
        ):
            fail("請逐項確認 HK 查料結果")
        for item in items:
            line = next(
                order_line for order_line in targets if order_line.id == item["line_id"]
            )
            if item.get("result") not in {"NONE", "AVAILABLE", "REWORK", "MIXED"}:
                fail("請選擇核查結果")
            offers = iq.validate_offers(item, line, reply_room="HK")
            db.session.add(
                WorkResource(
                    order_id=order.id,
                    line_id=line.id,
                    kind="INQUIRY_REPLY",
                    status="CONFIRMED",
                    actor_id=user.id,
                    data={
                        "round": order.data["round"],
                        "room": "HK",
                        "result": item["result"],
                        "offers": offers,
                        "comment": text(item, "comment", False),
                        "order_comment": reason,
                        "replied_at": utcnow().isoformat(),
                        "item_snapshot": serialize(line),
                        "proxy": True,
                        "proxy_reason": reason,
                        "actual_signer": user.display_name,
                        "proxy_confirmed": True,
                    },
                )
            )
        for t in rows(WorkTask, order_id=order.id, room="HK", status="OPEN"):
            if t.action == "inquiry_reply":
                t.status = "DONE"
                t.completed_at = utcnow()
        db.session.flush()
        iq.update_status(order)
    elif action == "request":
        q.upstream(order)
        ps = q.packets(order)
        if any(p.status != "QUOTATION" or p.data.get("choices") for p in ps):
            fail("已有選商結果，不能切換指定採購", 409)
        target = db.session.get(User, order.policy.get("boss_id"))
        if not boss(order, target):
            fail("請先配置有效老闆帳號", 409)
        if m:
            m.data = {
                **m.data,
                "history": m.data.get("history", [])
                + [{k: deepcopy(v) for k, v in m.data.items() if k != "history"}],
            }
            m.status = "PENDING"
        else:
            m = WorkResource(
                order_id=order.id,
                kind="DIAMOND_MANDATE",
                status="PENDING",
                actor_id=user.id,
                data={},
            )
            db.session.add(m)
        m.data = {
            **m.data,
            "requested_by": user.id,
            "requested_name": user.display_name,
            "requested_at": utcnow().isoformat(),
            "remarks": text(data, "remarks", False),
            "demand_hash": digest(
                [serialize(order_line) for order_line in iq.lines(order)]
            ),
        }
        finish(order)
        task(order, target.id, "diamond_boss", "指定採購：請老闆確認供應商及單價")
        iq.notify(
            order,
            [target.id],
            "待指定採購批准 " + order.number,
            "石房核查及外購提交已完成，請開啟工單指定供應商及定價。",
        )
    elif action == "offline":
        q.upstream(order)
        if data.get("boss_contact_confirmed") is not True:
            fail("必須先與老闆溝通並確認已獲指定及定價批准")
        remarks = text(data, "remarks", limit=4000)
        history = (
            m.data.get("history", [])
            + [{k: deepcopy(v) for k, v in m.data.items() if k != "history"}]
            if m
            else []
        )
        if not m:
            m = WorkResource(
                order_id=order.id, kind="DIAMOND_MANDATE", actor_id=user.id, data={}
            )
            db.session.add(m)
        m.status = "APPROVED"
        m.data = {
            "history": history,
            "approval_mode": "BOSS_OFFLINE_RECORDED",
            "online_approval_skipped": True,
            "recorded_by": user.id,
            "recorded_name": user.display_name,
            "recorded_at": utcnow().isoformat(),
            "boss_contact_confirmed": True,
            "decision_remarks": remarks,
            "demand_hash": digest(
                [serialize(order_line) for order_line in iq.lines(order)]
            ),
        }
        approve_items(order, m, data, "BOSS_OFFLINE_RECORDED")
        finish(order)
        task(order, order.creator_id, "diamond_receipt", "填寫 LF 收退貨及分石表")
    elif action == "decide":
        if order.status not in {"QUOTATION_READY", "QUOTING"} or m.data[
            "demand_hash"
        ] != digest([serialize(order_line) for order_line in iq.lines(order)]):
            fail("需求或節點已改變", 409)
        decision = text(data, "decision")
        if decision not in {"APPROVED", "RETURNED"}:
            fail("請選擇批准或退回")
        remarks = text(data, "remarks", decision == "RETURNED")
        if decision == "APPROVED":
            approve_items(order, m, data, "BOSS_DIRECT")
        m.status = decision
        m.data = {
            **m.data,
            "decision_by": user.id,
            "decision_name": user.display_name,
            "decision_at": utcnow().isoformat(),
            "decision_remarks": remarks,
        }
        finish(order)
        task(
            order,
            order.creator_id
            if decision == "APPROVED"
            else q.packets(order)[0].buyer_id,
            "diamond_receipt" if decision == "APPROVED" else "diamond_request",
            "填寫 LF 收退貨及分石表"
            if decision == "APPROVED"
            else "老闆退回：核對指定採購要求",
        )
    elif action == "sheet":
        from .inquiry_fulfilment import guard

        guard(order)
        raw = data.get("sheet")
        if not isinstance(raw, dict) or len(str(raw)) > 100000:
            fail("收退貨表格式不正確")
        if data.get("draft") is True:
            order.data = {**order.data, "lf_sheet_draft": deepcopy(raw)}
        else:
            save_sheet(order, user, raw)
            order.data = {**order.data, "lf_sheet_draft": {}}
            order.status = "GOODS_PROCESSING"
    elif action == "finish":
        from .inquiry_fulfilment import guard

        guard(order)
        required = {
            order_line.id for p in q.packets(order) for order_line in q.items(order, p)
        }
        covered = {
            i["line_id"]
            for s in sheets(order)
            for i in s.data.get("items", [{"line_id": s.line_id}])
        }
        if covered != required:
            fail("尚有石料未登記收退貨表；全部退回也須登記", 409)
        if order.data.get("lf_sheet_draft"):
            fail("仍有未確認的收退貨草稿", 409)
        order.status = "STEP6_COMPLETE"
        finish(order)
        from flask import current_app

        if current_app.config.get("BUYER_SETTLEMENT"):
            from .inquiry_billing import auto_start

            auto_start(order)
        if order.status == "STEP6_COMPLETE":
            iq.notify(
                order,
                [order.creator_id],
                "收退貨已核對 " + order.number,
                "請確認留用計價數量並啟動結算。",
            )
    order.version += 1
    iq.log(
        order,
        user,
        "DIAMOND_" + action.upper(),
        {k: v for k, v in data.items() if k != "expected_version"},
    )


def approve_items(order, m, data, mode):
    items = data.get("items")
    expected = {line.id for p in q.packets(order) for line in q.items(order, p)}
    if (
        not isinstance(items, list)
        or any(not isinstance(i, dict) for i in items)
        or len(items) != len(expected)
        or {i.get("line_id") for i in items} != expected
    ):
        fail("請逐項指定供應商及價格")
    choices = {}
    for i in items:
        supplier = text(i, "supplier", limit=200)
        currency = text(i, "currency").upper()
        if currency not in {"USD", "HKD", "CNY", "EUR"}:
            fail("請選擇有效幣種")
        choices[i["line_id"]] = {
            "quote_snapshot": {
                "data": {
                    "supplier_name": supplier,
                    "currency": currency,
                    "price": str(number(i.get("price"))),
                }
            },
            "approval_mode": mode,
            "quality_assessment": text(i, "quality", False),
        }
    hashes = {}
    for p in q.packets(order):
        p.data = {
            **p.data,
            "choices": {line.id: choices[line.id] for line in q.items(order, p)},
        }
        p.snapshot = {
            "packet_id": p.id,
            "revision": p.revision,
            "buyer_id": p.buyer_id,
            "origin": p.data["origin"],
            "source_reference": order.source_reference,
            "lines": [
                {
                    "item": serialize(line),
                    "quantity": p.data["quantities"][line.id],
                    "choice": deepcopy(choices[line.id]),
                }
                for line in q.items(order, p)
            ],
        }
        p.snapshot_hash = digest(p.snapshot)
        p.status = "PRICED"
        hashes[p.id] = p.snapshot_hash
    m.data = {**m.data, "packet_hashes": hashes, "items": deepcopy(items)}
    order.status = "PURCHASE_AUTHORIZED"


def save_sheet(order, user, raw):
    from .inquiry_fulfilment import parsed_date

    allowed = {
        "sheet_id",
        "number",
        "line_id",
        "delivery_number",
        "stone_number",
        "received_date",
        "warehouse_date",
        "return_date",
        "shipping_date",
        "lots",
        "remarks",
        "tracking",
        "attachment_count",
    }
    if set(raw) - allowed:
        fail("收退貨表包含不接受的欄位")
    no = text(raw, "number", limit=100)
    existing = next((s for s in sheets(order) if s.id == raw.get("sheet_id")), None)
    if raw.get("sheet_id") and not existing:
        fail("找不到本工單收退貨表", 404)
    from .combined_settlement import settled_keys

    if existing and any(
        k.startswith(existing.data.get("batch_id", "") + ":")
        for k in settled_keys(order)
    ):
        fail("本表已有结算记录，不可修改；新增来石请另建收退货表", 409)
    if any(
        s.id != (existing.id if existing else None) and s.data["number"] == no
        for s in sheets(order)
    ):
        fail("收退貨表號已使用", 409)
    lots = raw.get("lots")
    if (
        not isinstance(lots, list)
        or not 1 <= len(lots) <= 100
        or any(not isinstance(order_line, dict) for order_line in lots)
    ):
        fail("请填写1至100笔收退货资料")
    if any(
        not isinstance(order_line.get("line_id") or raw.get("line_id"), str)
        for order_line in lots
    ):
        fail("请为每笔来石选择对应订购石料")
    line_ids = {order_line.get("line_id") or raw.get("line_id") for order_line in lots}
    p = next(
        (p for p in q.packets(order) if line_ids <= set(p.data["quantities"])), None
    )
    if not p:
        fail("石料不屬於本單外購項目")
    line = next(
        order_line for order_line in q.items(order, p) if order_line.id in line_ids
    )
    quote = p.data["choices"][line.id]["quote_snapshot"]["data"]
    selected = {
        order_line.id: order_line
        for order_line in q.items(order, p)
        if order_line.id in line_ids
    }
    if any(
        (
            p.data["choices"][lid]["quote_snapshot"]["data"]["supplier_name"],
            p.data["choices"][lid]["quote_snapshot"]["data"]["currency"],
        )
        != (quote["supplier_name"], quote["currency"])
        for lid in line_ids
    ):
        fail("同一收退货表必须属于同一供应商和币种")
    dates = {
        k: parsed_date(raw, k, allow_future=True)
        for k in ["received_date", "warehouse_date", "return_date"]
    }
    dates["shipping_date"] = (
        parsed_date(raw, "shipping_date", allow_future=True)
        if raw.get("shipping_date")
        else ""
    )
    total = Decimal(0)
    returned = Decimal(0)
    clean = []
    grouped = {}
    for lot in lots:
        if not isinstance(lot, dict):
            fail("收退貨明細格式不正確")
        received = number(lot.get("received"))
        ret = number(lot.get("returned"), True)
        if ret > received:
            fail("退量不可超過收量")
        lid = lot.get("line_id") or raw.get("line_id")
        source = selected[lid]
        pieces = {}
        if any(
            lot.get(k) not in (None, "") for k in ["received_pieces", "returned_pieces"]
        ):
            for k in ["received_pieces", "returned_pieces"]:
                if k == "returned_pieces" and lot.get(k) in (None, ""):
                    pieces[k] = None
                    continue
                n = number(lot.get(k), True)
                if n != n.to_integral_value():
                    fail("粒数必须为非负整数")
                pieces[k] = int(n)
            if (
                pieces["returned_pieces"] is not None
                and pieces["returned_pieces"] > pieces["received_pieces"]
            ):
                fail("退货粒数不能超过收货粒数")
            pieces["retained_pieces"] = (
                pieces["received_pieces"] - pieces["returned_pieces"]
                if pieces["returned_pieces"] is not None
                else None
            )
        if source.unit.upper() in {"PCS", "PC", "粒"} and (
            not pieces or pieces.get("returned_pieces") is None
        ):
            fail("按粒申请的石料须同时记录收退粒数及CT重量")
        splits = lot.get("splits", [])
        if (
            not isinstance(splits, list)
            or len(splits) > 100
            or any(not isinstance(s, dict) for s in splits)
        ):
            fail("分石資料格式不正確")
        portions = []
        for s in splits:
            count = None
            if s.get("pieces") not in (None, ""):
                n = number(s["pieces"], True)
                if n != n.to_integral_value():
                    fail("分石粒数必须为非负整数")
                count = int(n)
            portions.append(
                {
                    "size": text(s, "size", limit=100),
                    "description": text(s, "description", False, 200),
                    "weight": str(number(s.get("weight"))),
                    "pieces": count,
                    "suborder_number": text(s, "suborder_number", False, 100),
                }
            )
        known = [s["pieces"] for s in portions if s["pieces"] is not None]
        retained_pieces = pieces.get("retained_pieces")
        if retained_pieces is not None and (
            sum(known) > retained_pieces
            or (len(known) == len(portions) and sum(known) != retained_pieces)
        ):
            fail("分石粒数合计必须与本笔留用粒数一致")
        if sum((Decimal(s["weight"]) for s in portions), Decimal(0)) != received - ret:
            fail("分石重量合計必須等於收量減退量")
        lot_quote = p.data["choices"][lid]["quote_snapshot"]["data"]
        clean.append(
            {
                "line_id": lid,
                "size": source.data.get("size", ""),
                "shape": source.data.get("shape", ""),
                "price": lot_quote["price"],
                "received": str(received),
                "returned": str(ret),
                "retained": str(received - ret),
                "splits": portions,
                **pieces,
            }
        )
        item = grouped.setdefault(
            lid,
            {
                "line_id": lid,
                "stone_type": source.stone_type,
                "category": source.category,
                "unit": "CT",
                "demand_unit": source.unit,
                "description": source.description,
                "size": source.data.get("size", ""),
                "received": Decimal(0),
                "unused": Decimal(0),
                "rejected": "0",
                "received_pieces": 0,
                "returned_pieces": 0,
                "pieces_recorded": False,
            },
        )
        item["received"] += received
        item["unused"] += ret
        total += received
        returned += ret
    items = []
    for item in grouped.values():
        item.update(
            sent=str(item["received"]),
            weight=str(item["received"]),
            retained=str(item["received"] - item["unused"]),
        )
        line_lots = [
            order_line
            for order_line in clean
            if order_line["line_id"] == item["line_id"]
        ]
        for k in ["received_pieces", "returned_pieces", "retained_pieces"]:
            item[k] = (
                sum(order_line[k] for order_line in line_lots)
                if all(order_line.get(k) is not None for order_line in line_lots)
                else None
            )
        item["pieces_recorded"] = item["retained_pieces"] is not None
        item["received"] = str(item["received"])
        item["unused"] = str(item["unused"])
        items.append(item)
    data = {
        "number": no,
        "line_id": line.id,
        "supplier": quote["supplier_name"],
        "price": quote["price"],
        "currency": quote["currency"],
        "stone_type": line.stone_type,
        "shape": line.data.get("shape", ""),
        "size": line.data.get("size", ""),
        "grade": line.data.get("grade", ""),
        "delivery_number": text(raw, "delivery_number", limit=200),
        "stone_number": text(raw, "stone_number", False, 200),
        **dates,
        "lots": clean,
        "received": str(total),
        "returned": str(returned),
        "retained": str(total - returned),
        "remarks": text(raw, "remarks", False),
        "tracking": text(raw, "tracking", False),
        "attachment_count": text(raw, "attachment_count", False, 30),
        "items": items,
        "room": order.data.get("receipt_room", order.data["demand_room"]),
        "confirmed_by": user.id,
        "confirmed_name": user.display_name,
        "confirmed_at": utcnow().isoformat(),
    }
    history = (
        existing.data.get("history", [])
        + [{k: deepcopy(v) for k, v in existing.data.items() if k != "history"}]
        if existing
        else []
    )
    sheet = existing or WorkResource(
        order_id=order.id, kind="LF_STONE_SHEET", status="CONFIRMED", actor_id=user.id
    )
    sheet.packet_id = p.id
    sheet.line_id = line.id
    old_batch = existing.data.get("batch_id") if existing else None
    sheet.data = {**data, "history": history}
    db.session.add(sheet)
    db.session.flush()
    batch = (
        db.session.get(WorkResource, old_batch)
        if old_batch
        else WorkResource(
            order_id=order.id, kind="INQUIRY_BATCH", status="SETTLED", actor_id=user.id
        )
    )
    batch.packet_id = p.id
    batch.data = {
        "revision": p.revision,
        "snapshot_hash": p.snapshot_hash,
        "room": order.data.get("receipt_room", order.data["demand_room"]),
        "room_handler_id": user.id,
        "route": "CUSTOMS",
        "supplier": quote["supplier_name"],
        "delivery_number": data["delivery_number"],
        "stone_number": data["stone_number"],
        "warehouse_number": no,
        **dates,
        "supplier_return_date": dates["return_date"],
        "items": items,
        "lf_sheet_id": sheet.id,
        "history": [],
        "return_rounds": [],
    }
    db.session.add(batch)
    db.session.flush()
    sheet.data = {**data, "history": history, "batch_id": batch.id}
