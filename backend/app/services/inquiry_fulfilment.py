"""Step 6: approved purchasing, delivery-note batches and physical custody.

External shipping/supplier conversations are attested with references, not uploads.
Every batch has its own stage claim; all mutations also use the order CAS guard.
"""

from copy import deepcopy
import json
from datetime import datetime, timedelta, timezone, date
from decimal import Decimal
from uuid import uuid4
from flask import current_app
from ..extensions import db
from ..models import User
from ..models.prd_v1 import (
    WorkResource,
    WorkTask,
    WorkNotification,
    utcnow,
)
from .prd_v1 import (
    rows,
    bindings,
    admin,
    case_account_matches,
    fail,
    text,
    number,
    serialize,
    digest,
)
from . import inquiry_approvals as approval, inquiry_quotations as q
from .stone_units import same_unit
from . import supplier_supplements as supplements

STAGES = {"PURCHASE_AUTHORIZED", "PURCHASING", "GOODS_PROCESSING", "STEP6_COMPLETE"}
LABELS = {
    "READY": "待登記購買及送貨",
    "PURCHASED": "已購買，待登記送貨",
    "IN_TRANSIT": "待石房驗收",
    "DIFFERENCE": "收貨差異待採購人確認",
    "IDENTIFY": "待登記上石號",
    "WAREHOUSE": "待石房確認入倉單",
    "SELECTING": "待石房選石",
    "RETURN_PENDING": "待安排同批退石",
    "RETURN_SENT": "待確認供應商收退",
    "NO_RETURN": "待通知供應商全數留用",
    "SETTLE": "待石房核對留用量",
    "SETTLED": "本批交收核對完成",
    "WITHDRAWN": "送貨登記已撤回",
}
ACTIONS = {
    "READY": "purchase",
    "PURCHASED": "dispatch",
    "WITHDRAWN": "dispatch",
    "IN_TRANSIT": "receive",
    "DIFFERENCE": "reconcile",
    "IDENTIFY": "identify",
    "WAREHOUSE": "warehouse",
    "SELECTING": "select",
    "RETURN_PENDING": "return",
    "RETURN_SENT": "return-confirm",
    "NO_RETURN": "no-return",
    "SETTLE": "settle",
}


def records(order):
    return rows(WorkResource, order_id=order.id, kind="INQUIRY_PURCHASE") + rows(
        WorkResource, order_id=order.id, kind="INQUIRY_BATCH"
    )


def batches(order, pid=None):
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="INQUIRY_BATCH")
        if (not pid or r.packet_id == pid) and r.status != "WITHDRAWN"
    ]


def owner(order, user):
    return bool(
        user
        and user.is_active
        and not admin(user)
        and case_account_matches(order, user)
        and user.id == order.creator_id
        and any(
            b.role in {"ROOM", "REQUESTER"} and b.room == order.data.get("demand_room")
            for b in bindings(user)
        )
    )


def dispatch_recaller(order, user, packet):
    if current_app.config.get("BUYER_SETTLEMENT"):
        return q.assigned(order, user, packet)
    return owner(order, user)


def awaiting_receipt_start(batch):
    return (
        batch.kind == "INQUIRY_BATCH"
        and batch.status == "IN_TRANSIT"
        and not batch.data.get("stage_started_at")
        and not room_handler(batch)
    )


def room_handler(r):
    if r.data.get("room_handler_id"):
        return r.data["room_handler_id"]
    # Existing batches retain their original receiving person's ownership.
    return next(
        (
            h.get("user_id")
            for h in r.data.get("history", [])
            if h.get("action") == "receive"
        ),
        None,
    )


def stock_prefix(items):
    return "D" if all(i["category"] == "DIAMOND" for i in items) else "G"


def delivery_closer(order, user, bs):
    if owner(order, user):
        return True
    if (
        not user
        or not user.is_active
        or admin(user)
        or not case_account_matches(order, user)
    ):
        return False
    rooms = {binding.room for binding in bindings(user) if binding.role == "ROOM"}
    return any(
        b.data.get("received_date")
        and b.data["room"] in rooms
        and room_handler(b) == user.id
        for b in bs
    )


def delivery_mismatch(balance):
    basis = "retained" if current_app.config.get("BUYER_SETTLEMENT") else "received"
    return any(
        Decimal(v["required"]) != Decimal(v[basis])
        or Decimal(v["sent"]) != Decimal(v["received"])
        for v in balance.values()
    )


def delivery_outcome(balance):
    if current_app.config.get("BUYER_SETTLEMENT"):
        differences = [
            Decimal(v["retained"]) - Decimal(v["required"]) for v in balance.values()
        ]
        if any(d < 0 for d in differences):
            return "SHORTFALL"
        if any(d > 0 for d in differences):
            return "SURPLUS"
        return "RECONCILED_DIFFERENCE" if delivery_mismatch(balance) else "MET"
    return "EXCEPTION" if delivery_mismatch(balance) else "MET"


def awaiting_delivery_close(purchase, bs, outcome):
    return bool(
        current_app.config.get("BUYER_SETTLEMENT")
        and not purchase.data.get("delivery_closed")
        and bs
        and all(b.status == "SETTLED" for b in bs)
        and outcome != "SHORTFALL"
    )


def checked_stone_number(order, batch, data):
    prefix = stock_prefix(batch.data["items"])
    stone = text(data, "stone_number", limit=200).upper()
    if (
        not stone.startswith(prefix)
        or not stone[1:].strip()
        or not any(c.isdigit() for c in stone)
    ):
        fail("請填寫紙本上的 " + prefix + " 號")
    return stone


def transport_papers(order, batch, user, data):
    return {
        "stone_number": checked_stone_number(order, batch, data),
        "memo_number": text(data, "memo_number", False),
        "transport_confirmed_by": user.display_name,
        "transport_confirmed_at": utcnow().isoformat(),
    }


LABELS["BUYER_TRANSPORT"] = "待買手確認發往石房"
ACTIONS["BUYER_TRANSPORT"] = "confirm-transport"
LABELS["BUYER_BATCH_REVIEW"] = "待買手核對石房回執"
ACTIONS["BUYER_BATCH_REVIEW"] = "confirm-batch"


def role_for(r):
    if current_app.config.get("BUYER_SETTLEMENT") and r.status in {
        "READY",
        "PURCHASED",
        "WITHDRAWN",
    }:
        return "BUYER"
    if r.status in {"BUYER_TRANSPORT", "BUYER_BATCH_REVIEW"}:
        return "BUYER"
    if r.status in {"READY", "PURCHASED", "WITHDRAWN", "DIFFERENCE"}:
        return "OWNER"
    return "ROOM"


def eligible(order, user, r):
    if (
        r.data.get("delivery_closed")
        or r.status not in ACTIONS
        or not user
        or not user.is_active
        or admin(user)
        or not case_account_matches(order, user)
    ):
        return False
    if role_for(r) == "OWNER":
        return owner(order, user)
    if role_for(r) == "BUYER":
        return any(
            p.id == r.packet_id and q.assigned(order, user, p) for p in q.packets(order)
        )
    handler = room_handler(r)
    return (not handler or handler == user.id) and any(
        b.role == "ROOM" and b.room == r.data["room"] for b in bindings(user)
    )


def recipients(order, r):
    return [
        u
        for u in db.session.scalars(db.select(User).where(User.is_active.is_(True)))
        if eligible(order, u, r)
    ]


def sync_task(order, r):
    if getattr(r, "_defer_form_tasks", False):
        return
    from .external_applications import grant
    from .inquiries import notify

    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if t.action.startswith("fulfil_") and t.target_id == r.id:
            t.status = "DONE"
            t.completed_at = utcnow()
    if r.status not in ACTIONS:
        return
    users = recipients(order, r)
    if not users:
        fail(
            "下一節點未配置有效處理人："
            + LABELS[r.status]
            + "，請管理員配置同套組帳號及石房職責",
            409,
        )
    for u in users:
        role = role_for(r)
        if role not in {"OWNER", "BUYER"}:
            grant(
                order,
                u,
                role,
                r.data["room"]
                if role in {"ROOM", "WAREHOUSE_CLERK"}
                else next(b.room for b in bindings(u) if b.role == role),
            )
        db.session.add(
            WorkTask(
                order_id=order.id,
                user_id=u.id,
                action="fulfil_" + ACTIONS[r.status].replace("-", "_"),
                target_id=r.id,
                room=r.data.get("room", ""),
                token="fulfil:" + r.id + ":" + uuid4().hex,
                label=LABELS[r.status]
                + " · "
                + r.data.get("delivery_number", "已批准訂購資料"),
                status="OPEN",
            )
        )
    instruction = (
        "請開啟工單直接處理。"
        if direct_owner_step(r)
        else "請開啟工單確認開始處理；同一批次同時僅一人可操作。"
    )
    notify(
        order, [u.id for u in users], LABELS[r.status] + " " + order.number, instruction
    )


def prepare(order):
    if order.status != "PURCHASE_AUTHORIZED":
        return
    for p in q.packets(order):
        if any(
            r.packet_id == p.id
            for r in rows(WorkResource, order_id=order.id, kind="INQUIRY_PURCHASE")
        ):
            continue
        r = WorkResource(
            order_id=order.id,
            packet_id=p.id,
            kind="INQUIRY_PURCHASE",
            status="READY",
            actor_id=order.creator_id,
            data={
                "revision": p.revision,
                "snapshot_hash": p.snapshot_hash,
                "history": [],
            },
        )
        db.session.add(r)
        db.session.flush()
        sync_task(order, r)
        db.session.add(
            WorkNotification(
                order_id=order.id,
                user_id=p.buyer_id,
                title="採購審批已通過 · " + order.number,
                message=json.dumps(
                    {
                        "kind": "purchase_authorization",
                        "action": "fulfil_authorized",
                        "target": r.id,
                        "room": "",
                        "label": "請查看已批准的購買資料，安排線下購買。",
                    },
                    ensure_ascii=False,
                ),
            )
        )


def guard(order, allow_billing=False):
    permitted = STAGES | (
        {
            "INVOICE_PROCESSING",
            "INVOICE_HK_REVIEW",
            "INVOICE_HK_REWORK",
            "CLOSED_PURCHASE",
        }
        if allow_billing
        else set()
    )
    if order.status not in permitted:
        fail("必須先完成全部訂購子單同版本 兩級 批准", 409)
    ps = q.packets(order)
    from .diamond_case import authorized

    if not ps or not all(
        (
            authorized(order, p)
            or (
                approval.valid(approval.current(order, p, "A"), p)
                and approval.valid(approval.current(order, p, "B"), p)
            )
        )
        and digest(p.snapshot) == p.snapshot_hash
        for p in ps
    ):
        fail("採購批准或資料版本已失效", 409)
    for p in ps:
        frozen = {x["item"]["id"]: x for x in p.snapshot["lines"]}
        if set(frozen) != set(p.data["quantities"]) or any(
            frozen[line.id]["item"] != serialize(line)
            or frozen[line.id]["quantity"] != p.data["quantities"][line.id]
            or frozen[line.id]["choice"] != p.data.get("choices", {}).get(line.id)
            for line in q.items(order, p)
        ):
            fail("石料、數量或價格與批准版本不符，禁止繼續購買交收", 409)


def resource(order, data):
    guard(order)
    r = next((r for r in records(order) if r.id == data.get("resource_id")), None)
    if not r:
        fail("找不到本工單的購買／送貨批次", 404)
    from .combined_settlement import settled_keys

    if any(k.startswith(r.id + ":") for k in settled_keys(order)):
        fail("本批次已有结算记录，不可修改", 409)
    p = next(p for p in q.packets(order) if p.id == r.packet_id)
    if r.data["revision"] != p.revision or r.data["snapshot_hash"] != p.snapshot_hash:
        fail("批次批准版本已失效", 409)
    return r, p


def direct_owner_step(r):
    return (
        r.kind == "INQUIRY_PURCHASE"
        and r.status in {"READY", "PURCHASED"}
        or r.kind == "INQUIRY_BATCH"
        and r.status == "WITHDRAWN"
    )


def active(r):
    if direct_owner_step(r):
        return False
    value = r.data.get("claim", {})
    if (
        r.kind == "INQUIRY_BATCH"
        and role_for(r) == "ROOM"
        and room_handler(r)
        and value.get("user_id") != room_handler(r)
    ):
        return False
    return bool(
        value.get("expires_at")
        and datetime.fromisoformat(value["expires_at"]).replace(tzinfo=timezone.utc)
        > utcnow()
    )


def claim_check(order, user, r, data):
    if not eligible(order, user, r):
        fail("本節點不屬於你的處理職責", 403)
    if direct_owner_step(r):
        return
    if (
        not active(r)
        or r.data["claim"]["user_id"] != user.id
        or not data.get("claim_token")
        or data["claim_token"] != r.data["claim"]["token"]
    ):
        fail("請先認領本節點；處理資格已過期或已交接，舊頁不可提交", 409)


def stamp(r, user, action, values):
    history = deepcopy(r.data.get("history", []))
    history.append(
        {
            "action": action,
            "name": user.display_name,
            "user_id": user.id,
            "at": utcnow().isoformat(),
            "values": deepcopy(values),
        }
    )
    r.data = {**r.data, "history": history}


def advance(order, r, user, action, values, status):
    stamp(r, user, action, values)
    r.data = {
        **r.data,
        **values,
        "claim": {},
        "draft": {},
        "stage_started_at": None,
        "stage_actor_ids": [],
    }
    r.status = status
    redo = deepcopy(r.data.get("stage_redo", []))
    if redo and redo[0]["action"] == action:
        redo.pop(0)
    next_action = ACTIONS.get(status)
    # Keep ordered drafts so multiple return rounds never reuse another round's data.
    match = next((i for i, e in enumerate(redo) if e["action"] == next_action), None)
    if match is not None:
        redo = redo[match:]
    r.data = {
        **r.data,
        "stage_redo": redo,
        "draft": deepcopy(redo[0]["draft"])
        if redo and redo[0]["action"] == next_action
        else {},
    }
    if (
        r.kind == "INQUIRY_BATCH"
        and status != "IN_TRANSIT"
        and role_for(r) == "ROOM"
        and eligible(order, user, r)
    ):
        now = utcnow()
        r.data = {
            **r.data,
            "claim": {
                "user_id": user.id,
                "name": user.display_name,
                "token": uuid4().hex,
                "expires_at": (now + timedelta(hours=24)).isoformat(),
            },
        }
    sync_task(order, r)


# Recall the latest personal handoff; another actor taking over locks the prior step.
RECALL_STAGES = {
    "receive": "IN_TRANSIT",
    "reconcile": "DIFFERENCE",
    "identify": "IDENTIFY",
    "warehouse": "WAREHOUSE",
    "select": "SELECTING",
    "return": "RETURN_PENDING",
    "return-confirm": "RETURN_SENT",
    "no-return": "NO_RETURN",
    "settle": "SETTLE",
}


def stage_submission(r):
    history = r.data.get("history", [])
    completed = []
    for i, h in enumerate(history):
        if h.get("action") in {"draft", "release"}:
            continue
        if h.get("action") == "recall-stage":
            if completed and completed[-1][1].get("action") == h.get("values", {}).get(
                "recalled_action"
            ):
                completed.pop()
        else:
            completed.append((i, h))
    if not completed:
        return None
    index, event = completed[-1]
    action = event.get("action")
    if action not in RECALL_STAGES:
        return None
    # Replay persisted handoffs, including old batches created before recall existed.
    before = {}
    for _, h in completed[:-1]:
        before.update(
            deepcopy(
                {
                    k: v
                    for k, v in h.get("values", {}).items()
                    if k
                    not in {
                        "history",
                        "claim",
                        "draft",
                        "stage_started_at",
                        "stage_actor_ids",
                        "stage_redo",
                    }
                }
            )
        )
    if not before.get("items") or not before.get("room"):
        return None
    values = event.get("values", {})
    draft = {k: deepcopy(v) for k, v in values.items() if k in FIELDS[action]}
    aliases = {
        "warehouse": {"date": "warehouse_date"},
        "reconcile": {
            "reference": "difference_reference",
            "remarks": "difference_resolution",
        },
        "return": {
            "date": "return_date",
            "tracking_number": "return_tracking",
            "remarks": "return_remarks",
        },
        "return-confirm": {
            "date": "supplier_return_date",
            "reference": "supplier_return_reference",
            "remarks": "supplier_return_remarks",
        },
        "no-return": {
            "date": "supplier_keep_date",
            "reference": "supplier_keep_reference",
            "remarks": "supplier_keep_remarks",
        },
        "select": {"remarks": "selection_reason"},
        "settle": {"remarks": "settled_remarks"},
    }
    for field, key in aliases.get(action, {}).items():
        draft[field] = values.get(key, "")
    if action in {"receive", "select"}:
        keys = (
            {"received", "weight"}
            if action == "receive"
            else {"retained", "rejected", "unused"}
        )
        draft["items"] = [
            {k: v for k, v in i.items() if k in keys | {"line_id"}}
            for i in values["items"]
        ]
    if action == "return":
        draft["items"] = deepcopy(values["return_rounds"][-1]["items"])
    if event.get("form_draft") is not None:
        draft = deepcopy(event["form_draft"])
    return {
        "event": event,
        "action": action,
        "status": RECALL_STAGES[action],
        "before": before,
        "draft": draft,
    }


def owns_stage_submission(order, user, r, submitted):
    from types import SimpleNamespace

    if not submitted:
        return False
    previous = SimpleNamespace(
        status=submitted["status"],
        data={**submitted["before"], "room_handler_id": room_handler(r)},
    )
    if not eligible(order, user, previous):
        return False
    # The receiving owner now owns the whole room workflow, including legacy clerk entries.
    return submitted["event"].get("user_id") == user.id or (
        role_for(previous) == "ROOM" and room_handler(r) == user.id
    )


def can_recall_stage(order, user, r):
    from types import SimpleNamespace

    if order.status not in STAGES or r.kind != "INQUIRY_BATCH":
        return False
    submitted = stage_submission(r)
    room_owned = bool(
        submitted
        and room_handler(r) == user.id
        and role_for(r) == "ROOM"
        and role_for(
            SimpleNamespace(status=submitted["status"], data=submitted["before"])
        )
        == "ROOM"
    )
    if (
        submitted
        and submitted["action"] == "receive"
        and any(
            p.data.get("delivery_closed")
            for p in rows(
                WorkResource,
                order_id=order.id,
                packet_id=r.packet_id,
                kind="INQUIRY_PURCHASE",
            )
        )
    ):
        return False
    if submitted and r.data.get("stage_started_at") and not room_owned:
        actors = set(r.data.get("stage_actor_ids", []))
        claim_user = r.data.get("claim", {}).get("user_id")
        if claim_user:
            actors.add(claim_user)
        # Legacy batches record draft/release actors but not the initial claim.
        history = r.data.get("history", [])
        index = next(
            i
            for i in range(len(history) - 1, -1, -1)
            if history[i] == submitted["event"]
        )
        actors.update(
            h.get("user_id") for h in history[index + 1 :] if h.get("user_id")
        )
        if not actors or actors != {user.id}:
            return False
    return owns_stage_submission(order, user, r, submitted)


def recall_stage(order, user, r, data):
    submitted = stage_submission(r)
    if not owns_stage_submission(order, user, r, submitted):
        fail("僅本批石房經辦人或該節點負責人可返回修改", 403)
    if not can_recall_stage(order, user, r):
        fail("下一節點已由其他人接手或已進入開票，不能返回上一步", 409)
    history = deepcopy(r.data.get("history", []))
    now = utcnow()
    redo = deepcopy(r.data.get("stage_redo", []))
    current_action = ACTIONS.get(r.status)
    draft = data.get("draft", r.data.get("draft", {}))
    if (
        not isinstance(draft, dict)
        or len(str(draft)) > 50000
        or set(draft) - FIELDS.get(current_action, set())
    ):
        fail("返回前暫存資料包含不接受的欄位")
    if draft:
        if not eligible(order, user, r):
            fail("不可暫存其他人的節點資料", 403)
        entry = {"action": current_action, "draft": deepcopy(draft)}
        if redo and redo[0]["action"] == current_action:
            redo[0] = entry
        else:
            redo.insert(0, entry)
    redo.insert(0, {"action": submitted["action"], "draft": submitted["draft"]})
    r.status = submitted["status"]
    r.data = {
        **submitted["before"],
        "room_handler_id": room_handler(r),
        "history": history,
        "draft": submitted["draft"],
        "stage_redo": redo,
        "stage_started_at": now.isoformat(),
        "stage_actor_ids": [user.id],
        "claim": {
            "user_id": user.id,
            "name": user.display_name,
            "token": uuid4().hex,
            "expires_at": (now + timedelta(hours=24)).isoformat(),
        },
    }
    stamp(
        r,
        user,
        "recall-stage",
        {"recalled_action": submitted["action"], "restored_data": submitted["before"]},
    )
    # Superseded downstream tasks are cancelled, not reported as completed.
    for task in rows(WorkTask, order_id=order.id, status="OPEN"):
        if task.target_id == r.id and task.action.startswith("fulfil_"):
            task.status = "CANCELLED"
            task.completed_at = now
    sync_task(order, r)


def recalled_dispatch_draft(r):
    # The recall reason is not the original dispatch description.
    submitted = next(
        (
            h["values"]
            for h in reversed(r.data.get("history", []))
            if h.get("action") == "dispatch" and "items" in h.get("values", {})
        ),
        r.data,
    )
    return {
        **{
            k: submitted.get(k, "")
            for k in [
                "delivery_number",
                "dispatched_date",
                "room",
                "route",
                "route_reason",
                "tracking_number",
                "remarks",
            ]
        },
        **(
            {"purchase_date": submitted["purchase_date"]}
            if submitted.get("purchase_date")
            else {}
        ),
        "items": [
            {
                "line_id": i["line_id"],
                "quantity": i["sent"],
                **{k: i[k] for k in ("reference_quantity", "reference_unit") if k in i},
            }
            for i in submitted.get("items", [])
        ],
    }


def quantities(order, p, r=None):
    sent = {lid: Decimal(0) for lid in p.data["quantities"]}
    for b in batches(order, p.id):
        for item in b.data["items"]:
            # Receipt sheets store weight in CT even when the original demand is pieces.
            value = (
                item.get("received_pieces")
                if b.data.get("lf_sheet_id")
                and item.get("demand_unit") in {"PCS", "PC", "粒"}
                else item["sent"]
            )
            sent[item["line_id"]] += Decimal(value or 0)
    return {
        lid: str(max(Decimal(0), Decimal(qty) - sent[lid]))
        for lid, qty in p.data["quantities"].items()
    }


def delivery_balance(order, p):
    rows_ = {
        lid: {
            "required": str(qty),
            "sent": Decimal(0),
            "received": Decimal(0),
            "retained": Decimal(0),
            "in_transit": Decimal(0),
        }
        for lid, qty in p.data["quantities"].items()
    }
    for batch in batches(order, p.id):
        for item in batch.data["items"]:
            row = rows_[item["line_id"]]
            row["sent"] += Decimal(item["sent"])
            row["received"] += Decimal(item.get("received") or "0")
            row["retained"] += Decimal(item.get("retained") or "0")
            if not batch.data.get("received_date"):
                row["in_transit"] += Decimal(item["sent"])
    for row in rows_.values():
        row["gap"] = max(Decimal(0), Decimal(row["required"]) - row["retained"])
    return {lid: {k: str(v) for k, v in row.items()} for lid, row in rows_.items()}


SUPPLEMENT_DISPATCH_LABEL = "補充供應商已批准，待買手安排送貨"


def awaiting_supplement_dispatch(order, purchase, packet):
    selected = purchase.data.get("selected_quotes", {})
    if not selected or purchase.data.get("delivery_closed"):
        return False
    shipped = {}
    for batch in batches(order, packet.id):
        for item in batch.data["items"]:
            lid = item["line_id"]
            shipped[lid] = max(
                shipped.get(lid, ""), batch.data.get("dispatched_at") or ""
            )
    return any(
        entry.status == "APPROVED"
        and entry.data["quote"].get("quote_id")
        == selected.get(entry.line_id, {}).get("quote_id")
        and entry.data.get("BOSS", {}).get("at", "") > shipped.get(entry.line_id, "")
        for entry in supplements.records(order, packet)
    )


def update(order):
    purchases = rows(WorkResource, order_id=order.id, kind="INQUIRY_PURCHASE")
    bs = batches(order)
    packets = {p.id: p for p in q.packets(order)}
    closed_packets = {
        r.packet_id
        for r in purchases
        if r.status == "PURCHASED"
        and (
            r.data.get("delivery_closed")
            if r.data.get("batch_register")
            or current_app.config.get("BUYER_SETTLEMENT")
            else not any(
                Decimal(v) > 0 for v in quantities(order, packets[r.packet_id]).values()
            )
        )
    }
    complete = (
        bool(bs and packets)
        and closed_packets == set(packets)
        and all(b.status == "SETTLED" for b in bs)
    )
    order.status = (
        "STEP6_COMPLETE"
        if complete
        else "GOODS_PROCESSING"
        if bs
        else "PURCHASING"
        if any(r.status == "PURCHASED" for r in purchases)
        else "PURCHASE_AUTHORIZED"
    )
    # No additional dispatch todo when every approved item has been shipped.
    for r in records(order):
        if r.status in {"PURCHASED", "WITHDRAWN"} and r.packet_id in closed_packets:
            for t in rows(WorkTask, order_id=order.id, status="OPEN"):
                if t.target_id == r.id and t.action == "fulfil_dispatch":
                    t.status = "DONE"
                    t.completed_at = utcnow()
    if current_app.config.get("BUYER_SETTLEMENT"):
        for purchase in purchases:
            packet = packets[purchase.packet_id]
            ready = awaiting_delivery_close(
                purchase,
                [b for b in bs if b.packet_id == packet.id],
                delivery_outcome(delivery_balance(order, packet)),
            ) and not any(
                s.status in supplements.OPEN for s in supplements.records(order, packet)
            )
            if ready != bool(purchase.data.get("ready_notified")):
                purchase.data = {**purchase.data, "ready_notified": ready}
                if ready:
                    db.session.add(
                        WorkNotification(
                            order_id=order.id,
                            user_id=order.creator_id,
                            title="需求已滿足 · " + order.number,
                            message=json.dumps(
                                {
                                    "kind": "delivery_ready",
                                    "action": "fulfil_ready",
                                    "target": purchase.id,
                                    "room": "",
                                    "label": "各批已核對，待指定買手確認進入核票。",
                                },
                                ensure_ascii=False,
                            ),
                        )
                    )
    if complete:
        from .inquiry_billing import auto_start

        auto_start(order)


def parsed_date(data, key, *, allow_future=True):
    value = text(data, key)
    try:
        d = date.fromisoformat(value)
    except ValueError:
        fail("請填寫有效日期：" + key)
    if (
        not allow_future
        and d > utcnow().astimezone(timezone(timedelta(hours=8))).date()
    ):
        fail("實際作業日期不可在未來")
    return d.isoformat()


def return_remaining(r):
    if (
        r.data.get("receipt_confirmed_at")
        and r.status == "SETTLED"
        and r.data.get("supplier_return_date")
    ):
        return {i["line_id"]: "0" for i in r.data["items"]}
    remaining = {
        i["line_id"]: Decimal(i.get("rejected", "0")) + Decimal(i.get("unused", "0"))
        for i in r.data["items"]
    }
    for round_ in r.data.get("return_rounds", []):
        for item in round_["items"]:
            remaining[item["line_id"]] -= Decimal(item["quantity"])
    return {key: str(value) for key, value in remaining.items()}


def return_items(r, data):
    remaining = return_remaining(r)
    # Older clients submit the entire outstanding balance; new UI sends explicit quantities.
    items = data.get(
        "items",
        [{"line_id": key, "quantity": value} for key, value in remaining.items()],
    )
    if not isinstance(items, list) or not items:
        fail("請填寫本次退石數量")
    result = []
    seen = set()
    for item in items:
        if not isinstance(item, dict) or set(item) != {"line_id", "quantity"}:
            fail("退石明細欄位不正確")
        lid = item["line_id"]
        qty = number(item["quantity"], True)
        if lid not in remaining or lid in seen or qty > Decimal(remaining[lid]):
            fail("退石明細重複、不屬於本批或超過剩餘待退量")
        seen.add(lid)
        if qty:
            result.append({"line_id": lid, "quantity": str(qty)})
    if not result:
        fail("本次退石數量必須大於零")
    return result


def item_values(data, r, fields):
    items = data.get("items")
    if not isinstance(items, list) or len(items) != len(r.data["items"]):
        fail("請逐項填寫本批全部石料")
    source = {i["line_id"]: i for i in r.data["items"]}
    result = []
    seen = set()
    for item in items:
        if not isinstance(item, dict) or set(item) != set(fields) | {"line_id"}:
            fail("石料欄位不完整或包含不允許的欄位")
        lid = item["line_id"]
        if lid not in source or lid in seen:
            fail("石料重複或不屬於本批次")
        seen.add(lid)
        result.append(
            {**source[lid], **{k: str(number(item[k], True)) for k in fields}}
        )
    return result


FIELDS = {
    "delete-withdrawn": set(),
    "recall-stage": {"draft"},
    "initialize": set(),
    "claim": set(),
    "draft": {"draft"},
    "remind": set(),
    "recall": {"remarks"},
    "confirm-transport": {"tracking_number", "memo_number", "remarks", "items"},
    "confirm-batch": {"verified", "date", "reference", "remarks"},
    "purchase": {"reference", "date", "remarks"},
    "dispatch": {
        "confirm_dispatch",
        "memo_number",
        "purchase_confirmed",
        "purchase_date",
        "delivery_number",
        "dispatched_date",
        "room",
        "route",
        "route_reason",
        "tracking_number",
        "items",
        "remarks",
    },
    "receive": {"items", "received_date", "remarks"},
    "reconcile": {"reference", "remarks"},
    "identify": {"stone_number", "remarks"},
    "warehouse": {"warehouse_number", "date", "remarks"},
    "select": {"items", "remarks"},
    "return": {"return_number", "tracking_number", "date", "remarks", "items"},
    "return-confirm": {"reference", "date", "remarks"},
    "no-return": {"reference", "date", "remarks"},
    "settle": {"remarks"},
}


# The UI submits one room form atomically. Legacy commands remain available for
# existing integrations and historical batches; all their validations still run.
FIELDS["dispatch"].add("batch_register")
SINGLE_FIELDS = deepcopy(FIELDS)
FORM_EXTRA = {
    "receive": {
        "combined",
        "stone_number",
        "warehouse_number",
        "warehouse_date",
        "receipt_returns",
    },
    "identify": {"combined", "warehouse_number", "warehouse_date"},
    "warehouse": {"combined"},
    "select": {
        "combined",
        "return_number",
        "tracking_number",
        "date",
        "reference",
        "return_items",
    },
    "return-confirm": {"combined"},
    "no-return": {"combined"},
}
for _action, _fields in FORM_EXTRA.items():
    FIELDS[_action] |= _fields


def command(order, user, data, action):
    from .diamond_case import mandate

    m = mandate(order)
    if m and m.status == "APPROVED":
        fail("本單請使用 LF 收退貨及分石表", 409)
    if action in {
        "supplement-submit",
        "supplement-start",
        "supplement-recall",
        "supplement-edit",
        "supplement-delete",
        "supplement-decide",
        "supplement-draft",
        "supplement-cancel",
    }:
        return supplements.command(order, user, data, action)
    if action in {"request-shortfall", "close-deliveries"}:
        if set(data) - {
            "resource_id",
            "claim_token",
            "expected_version",
            "reason",
            "confirmed",
        }:
            fail("包含此操作不接受的欄位")
        r, p = resource(order, data)
        bs = batches(order, p.id)
        if r.kind != "INQUIRY_PURCHASE":
            fail("請選擇採購子單", 409)
        if (
            r.status != "PURCHASED"
            or r.data.get("delivery_closed")
            or not bs
            or any(not b.data.get("received_date") for b in bs)
        ):
            fail("請先完成各批次實收登記", 409)
        if any(s.status in supplements.OPEN for s in supplements.records(order, p)):
            fail("請先處理待審批的補充報價", 409)
        balance = delivery_balance(order, p)
        outcome = delivery_outcome(balance)
        if outcome in {"SURPLUS", "RECONCILED_DIFFERENCE"} and any(
            b.status != "SETTLED" for b in bs
        ):
            fail("請先完成各批買手核對", 409)
        if current_app.config.get("BUYER_SETTLEMENT"):
            if any(b.status != "SETTLED" for b in bs):
                fail("請先完成各批買手核對", 409)
            reason = text(data, "reason", False)
            if action == "request-shortfall":
                if not q.assigned(order, user, p):
                    fail("僅指定買手可提出缺口", 403)
                if outcome != "SHORTFALL":
                    fail("目前沒有需求缺口", 409)
                reason = text(data, "reason")
                r.data = {
                    **r.data,
                    "shortfall_request": {
                        "reason": reason,
                        "balance": balance,
                        "buyer_id": user.id,
                    },
                }
                q.log(
                    order,
                    user,
                    "FULFIL_REQUEST_SHORTFALL",
                    {"resource_id": r.id, "reason": reason},
                )
                return
            if outcome == "SHORTFALL":
                request = r.data.get("shortfall_request") or {}
                if not owner(order, user):
                    fail("僅發起人可接受缺口", 403)
                if request.get("balance") != balance:
                    fail("請先由買手提交目前缺口的原因", 409)
                reason = request["reason"]
            elif not q.assigned(order, user, p):
                fail("僅指定買手可確認進入核票", 403)
            elif data.get("confirmed") is not True:
                fail("請確認淨留用量及超額數量")
        else:
            if action == "request-shortfall" or not delivery_closer(order, user, bs):
                fail("無權提交整張送貨單", 403)
            reason = text(data, "reason", required=outcome != "MET")
        exceptional = outcome in {"SHORTFALL", "EXCEPTION"}
        if exceptional and data.get("confirmed") is not True:
            fail("請確認送貨差異")
        values = {
            "delivery_closed": True,
            "batch_register": True,
            "delivery_outcome": outcome,
            "reason": reason,
            "confirmed": exceptional,
            "balance": balance,
        }
        stamp(r, user, action, values)
        r.data = {**r.data, **values}
        update(order)
        q.log(order, user, "FULFIL_CLOSE_DELIVERIES", {"resource_id": r.id, **values})
        return
    if action == "notify-buyer":
        r, p = resource(order, data)
        if not owner(order, user):
            fail("僅發起人可通知買手", 403)
        if (
            r.kind != "INQUIRY_PURCHASE"
            or r.status not in {"READY", "PURCHASED"}
            or not any(Decimal(v) > 0 for v in quantities(order, p).values())
        ):
            fail("本子單已無待登記送貨", 409)
        buyer = db.session.get(User, p.buyer_id)
        if not buyer or not buyer.is_active:
            fail("本子單買手帳號未啟用", 409)
        from .task_notifications import send_reminder

        send_reminder(
            order,
            user,
            [buyer.id],
            "購買跟進 · " + order.number,
            user.display_name + " 請你跟進本子單的線下購買。",
            action="fulfil_buyer_followup",
            target=r.id,
            expected_version=data.get("expected_version"),
        )
        return
    r = None
    if data.get("combined") is True:
        r, _ = resource(order, data)
        r._defer_form_tasks = True
    try:
        form_command(order, user, data, action)
    finally:
        if r is not None:
            r._defer_form_tasks = False
    if r is not None:
        sync_task(order, r)


def form_command(order, user, data, action):
    if action == "recall-stage" and data.get("combined") is True:
        single_command(
            order, user, {k: v for k, v in data.items() if k != "combined"}, action
        )
        r, _ = resource(order, data)
        restored = {}
        previous_actions = {
            "WAREHOUSE": {"identify"},
            "IDENTIFY": {"receive"},
            "RETURN_PENDING": {"select"},
            "NO_RETURN": {"select"},
            "SETTLE": {"return-confirm", "no-return"},
        }
        while True:
            draft = deepcopy(r.data.get("draft", {}))
            if r.status == "WAREHOUSE" and "date" in draft:
                draft["warehouse_date"] = draft.pop("date")
            prior = stage_submission(r)
            if (
                r.status == "RETURN_PENDING"
                and prior
                and prior["action"] == "select"
                and "items" in draft
            ):
                draft["return_items"] = draft.pop("items")
            restored = {**draft, **restored}
            if (
                not prior
                or prior["action"] not in previous_actions.get(r.status, set())
                or not can_recall_stage(order, user, r)
            ):
                break
            single_command(
                order, user, {"resource_id": r.id, "draft": {}}, "recall-stage"
            )
        current = ACTIONS.get(r.status)
        if current in FORM_EXTRA:
            r.data = {
                **r.data,
                "draft": {k: v for k, v in restored.items() if k in FIELDS[current]},
            }
        return
    if not data.get("combined"):
        single_command(order, user, data, action)
        # After the purchaser resolves a shortage, restore the saved receiving
        # person's remaining warehouse fields, without confirming them for them.
        if action == "reconcile":
            r, _ = resource(order, data)
            pending = r.data.get("receiving_form")
            if pending:
                r.data = {
                    **r.data,
                    "draft": {
                        k: v for k, v in pending.items() if k in FIELDS["identify"]
                    },
                }
        return
    if action not in FORM_EXTRA or data.get("combined") is not True:
        fail("不支援的合併表單")
    if set(data) - FIELDS[action] - {"resource_id", "claim_token", "expected_version"}:
        fail("包含此操作不接受的欄位")
    r, _ = resource(order, data)
    claim_check(order, user, r, data)
    if ACTIONS.get(r.status) != action:
        fail("工單節點已改變，請重新整理", 409)
    before_history = deepcopy(r.data.get("history", []))
    form_draft = {k: deepcopy(v) for k, v in data.items() if k in FIELDS[action]}

    def step(name, values):
        single_command(
            order,
            user,
            {
                **values,
                "resource_id": r.id,
                "claim_token": r.data.get("claim", {}).get("token"),
                "remarks": data.get("remarks", ""),
            },
            name,
        )

    joint = action == "receive" and "receipt_returns" in data
    if joint:
        purchase = next(
            x
            for x in records(order)
            if x.kind == "INQUIRY_PURCHASE" and x.packet_id == r.packet_id
        )
        purchase.data = {**purchase.data, "batch_register": True}
        sync_task(order, purchase)
    r._joint_receipt = joint
    try:
        step(action, {k: v for k, v in data.items() if k in SINGLE_FIELDS[action]})
    finally:
        r._joint_receipt = False
    if action in {"receive", "identify"}:
        if r.status == "DIFFERENCE":
            r.data = {**r.data, "receiving_form": form_draft}
        else:
            if r.status == "IDENTIFY":
                step("identify", {"stone_number": data.get("stone_number", "")})
            step(
                "warehouse",
                {
                    "warehouse_number": data.get("warehouse_number", ""),
                    "date": data.get("warehouse_date", ""),
                },
            )
    elif action == "select":
        if r.status == "RETURN_PENDING":
            step(
                "return",
                {
                    "return_number": data.get("return_number", ""),
                    "tracking_number": data.get("tracking_number", ""),
                    "date": data.get("date", ""),
                    **(
                        {"items": data["return_items"]}
                        if "return_items" in data
                        else {}
                    ),
                },
            )
        else:
            step(
                "no-return",
                {"reference": data.get("reference", ""), "date": data.get("date", "")},
            )
            step("settle", {})
    elif action in {"return-confirm", "no-return"} and r.status == "SETTLE":
        step("settle", {})
    if joint:
        r.data = {
            **r.data,
            "joint_receipt": True,
            "receipt_note": data.get("remarks", ""),
        }
        returns = data["receipt_returns"]
        if not isinstance(returns, dict) or set(returns) != {
            i["line_id"] for i in r.data["items"]
        }:
            fail("請逐項核對收退數量")
        selected = []
        returning = False
        for item in r.data["items"]:
            raw = returns[item["line_id"]]
            if not isinstance(raw, dict):
                fail("收退資料格式不正確")
            qty = number(raw.get("quantity", 0), True)
            keep = Decimal(item["received"]) - qty
            if keep < 0:
                fail("退貨量不可超過實收量")
            selected.append(
                {
                    "line_id": item["line_id"],
                    "retained": str(keep),
                    "retained_pricing_quantity": raw.get("pricing_quantity"),
                }
            )
            returning = returning or qty > 0
        step("select", {"items": selected})
        if current_app.config.get("BUYER_SETTLEMENT"):
            r.status = "BUYER_BATCH_REVIEW"
            r.data = {
                **r.data,
                "claim": {},
                "stage_started_at": None,
                "stage_actor_ids": [],
                "receipt_confirmed_by": user.display_name,
                "receipt_confirmed_at": utcnow().isoformat(),
            }
        elif returning:
            step("return", {"date": data["received_date"]})
        else:
            step("no-return", {"date": data["received_date"]})
            step("settle", {})
    # A form is one undo unit. Preserve every original substep, actor and timestamp
    # within the event, and replay the combined values when returning further back.
    steps = deepcopy(r.data["history"][len(before_history) :])
    values = {}
    for event in steps:
        values.update(event["values"])
    if r.status == "DIFFERENCE":
        values["receiving_form"] = form_draft
    event = {
        **steps[0],
        "action": action,
        "values": values,
        "form_draft": form_draft,
        "steps": steps,
    }
    r.data = {**r.data, "history": before_history + [event]}


def single_command(order, user, data, action):
    if action not in FIELDS:
        fail("不支援的交收操作", 404)
    if set(data) - FIELDS[action] - {"resource_id", "expected_version", "claim_token"}:
        fail("包含此操作不接受的欄位")
    if action == "initialize":
        guard(order)
        if not owner(order, user):
            fail("僅原發起人可接收已批准工單", 403)
        if records(order):
            fail("工單已接入購買流程，請重新整理", 409)
        prepare(order)
        q.log(
            order,
            user,
            "FULFIL_INITIALIZE",
            {"remarks": "原發起人接收已批准工單，建立購買待辦"},
        )
        return
    r, p = resource(order, data)
    if (
        action == "dispatch"
        and r.kind == "INQUIRY_PURCHASE"
        and (
            r.status == "READY"
            or "purchase_confirmed" in data
            or "purchase_date" in data
        )
    ):
        if not eligible(order, user, r):
            fail("本節點不屬於你的處理職責", 403)
        if data.get("purchase_confirmed") is not True:
            fail("請先確認已與買手溝通並已開始購買")
        purchase_date = parsed_date(data, "purchase_date", allow_future=True)
        if r.status == "READY":
            advance(
                order,
                r,
                user,
                "purchase",
                {"purchase_date": purchase_date, "purchase_confirmed": True},
                "PURCHASED",
            )
        elif not r.data.get("purchase_confirmed"):
            r.data = {
                **r.data,
                "purchase_date": purchase_date,
                "purchase_confirmed": True,
            }
    purchase = next(
        x
        for x in records(order)
        if x.kind == "INQUIRY_PURCHASE" and x.packet_id == p.id
    )
    if purchase.data.get("delivery_closed") and (
        action in {"dispatch", "recall"}
        or action == "recall-stage"
        and stage_submission(r)
        and stage_submission(r)["action"] == "receive"
    ):
        fail("整張送貨單已提交", 409)
    if action == "delete-withdrawn":
        if not q.assigned(order, user, p):
            fail("僅指定買手可刪除已撤回批次", 403)
        if r.kind != "INQUIRY_BATCH" or r.status != "WITHDRAWN":
            fail("僅可刪除已撤回的送貨批次", 409)
        if purchase.data.get("delivery_closed"):
            fail("整張送貨單已提交", 409)
        # Keep the original dispatch and withdrawal evidence outside the live batch register.
        r.kind = "INQUIRY_BATCH_ARCHIVE"
        r.status = "DELETED"
        sync_task(order, r)
        db.session.flush()
        if purchase.data.get("batch_register"):
            siblings = rows(
                WorkResource, order_id=order.id, packet_id=p.id, kind="INQUIRY_BATCH"
            )
            for index, batch in enumerate(siblings, 1):
                if batch.data.get("batch_number") != index:
                    batch.data = {**batch.data, "batch_number": index}
    elif action == "claim":
        if not eligible(order, user, r):
            fail("本節點不屬於你的處理職責", 403)
        if r.status in {"PURCHASED", "WITHDRAWN"} and all(
            Decimal(v) == 0 for v in quantities(order, p).values()
        ):
            fail("本子單已全部送貨，無待處理的送貨數量", 409)
        if direct_owner_step(r):
            fail("工單發起人可直接處理，無需認領", 409)
        if active(r):
            fail("此節點正在由 " + r.data["claim"]["name"] + " 處理", 409)
        if r.kind == "INQUIRY_BATCH" and role_for(r) == "ROOM":
            r.data = {**r.data, "room_handler_id": room_handler(r) or user.id}
            sync_task(order, r)
        now = utcnow()
        r.data = {
            **r.data,
            "stage_started_at": r.data.get("stage_started_at") or now.isoformat(),
            "stage_actor_ids": list(
                set(r.data.get("stage_actor_ids", []))
                | (
                    {r.data["claim"]["user_id"]}
                    if r.data.get("claim", {}).get("user_id")
                    else set()
                )
                | {user.id}
            ),
            "claim": {
                "user_id": user.id,
                "name": user.display_name,
                "token": uuid4().hex,
                "expires_at": (now + timedelta(hours=24)).isoformat(),
            },
        }
    elif action == "remind":
        if not owner(order, user):
            fail("僅發起人可催辦交收", 403)
        if r.status not in ACTIONS:
            fail("此節點已完成", 409)
        from .task_notifications import send_reminder

        send_reminder(
            order,
            user,
            [u.id for u in recipients(order, r)],
            "採購交收催單 " + order.number,
            LABELS[r.status] + "：請處理本批石料。",
            action="fulfil_" + ACTIONS[r.status].replace("-", "_"),
            target=r.id,
            expected_version=data.get("expected_version"),
        )
    elif action == "recall-stage":
        recall_stage(order, user, r, data)
    elif action == "recall":
        if not dispatch_recaller(order, user, p):
            fail("本節點不屬於你的處理職責", 403)
        if not awaiting_receipt_start(r):
            fail("收貨方已開始驗收，不能撤回", 409)
        draft = recalled_dispatch_draft(r)
        advance(order, r, user, action, {"remarks": text(data, "remarks")}, "WITHDRAWN")
        r.data = {**r.data, "draft": draft}
        purchase = next(
            x
            for x in records(order)
            if x.kind == "INQUIRY_PURCHASE" and x.packet_id == p.id
        )
        sync_task(order, purchase)
    else:
        claim_check(order, user, r, data)
        if (
            ACTIONS.get(r.status) == "dispatch"
            and not (
                data.get("batch_register") is True
                or purchase.data.get("batch_register")
            )
            and not any(Decimal(v) > 0 for v in quantities(order, p).values())
        ):
            fail("本子單已全部送貨，無待處理的送貨數量", 409)
        if action == "draft":
            draft = data.get("draft")
            if not isinstance(draft, dict) or len(str(draft)) > 50000:
                fail("草稿格式不正確或內容過大")
            # Older dispatch forms copy the preview's resource ID into the draft.
            if ACTIONS[r.status] == "dispatch" and draft.get("resource_id") == r.id:
                draft = {k: v for k, v in draft.items() if k != "resource_id"}
            allowed = FIELDS[ACTIONS[r.status]]
            if r.kind == "INQUIRY_PURCHASE" and r.status == "READY":
                allowed = allowed | FIELDS["dispatch"]
            if set(draft) - allowed:
                fail("草稿包含本節點不接受的欄位")
            r.data = {**r.data, "draft": deepcopy(draft)}
            stamp(r, user, action, {"remarks": "暫存本節點草稿"})
        else:
            if ACTIONS.get(r.status) != action:
                fail("工單節點已改變，請重新整理", 409)
            remarks = text(
                data,
                "remarks",
                required=action
                not in {
                    "purchase",
                    "dispatch",
                    "confirm-transport",
                    "confirm-batch",
                    "receive",
                    "identify",
                    "warehouse",
                    "select",
                    "return",
                    "no-return",
                    "settle",
                    "return-confirm",
                },
            )
            if action == "purchase":
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "reference": text(data, "reference", False),
                        "purchase_date": parsed_date(data, "date", allow_future=True),
                        "remarks": remarks,
                    },
                    "PURCHASED",
                )
            elif action == "dispatch":
                room = text(data, "room")
                route = text(data, "route")
                if room not in {"LF", "PY"}:
                    fail("本期收貨石房為嵐楓或璞雲")
                if route not in {"CUSTOMS", "DIRECT", "MAINLAND"}:
                    fail("請選擇報關、供應商直送或大陸採購送貨")
                items = data.get("items")
                remaining = quantities(order, p)
                approved = {x["item"]["id"]: x for x in p.snapshot["lines"]}
                if not isinstance(items, list) or not items:
                    fail("請至少填寫一項送貨石料")
                parsed = []
                seen = set()
                suppliers = set()
                batch_quotes = {}
                for item in items:
                    if (
                        not isinstance(item, dict)
                        or not {"line_id", "quantity"} <= set(item)
                        or set(item)
                        - {
                            "line_id",
                            "quantity",
                            "reference_quantity",
                            "reference_unit",
                        }
                    ):
                        fail("送貨石料欄位不正確")
                    lid = item["line_id"]
                    qty = number(item["quantity"])
                    if (
                        lid not in remaining
                        or lid in seen
                        or (
                            not data.get("batch_register")
                            and approved[lid]["item"]["category"] != "DIAMOND"
                            and qty > Decimal(remaining[lid])
                        )
                    ):
                        fail("送貨石料重複、超出批准量或不屬於此子單")
                    seen.add(lid)
                    line = approved[lid]
                    quote = purchase.data.get("selected_quotes", {}).get(
                        lid
                    ) or supplements.original_quote(line)
                    batch_quotes[lid] = quote
                    suppliers.add(quote["supplier_name"])
                    if route == "MAINLAND" and line["item"]["category"] != "CRYSTAL":
                        fail("大陸晶石送貨只適用晶石")
                    if route == "DIRECT" and line["item"][
                        "stone_type"
                    ].strip().upper() not in {
                        "紅寶",
                        "紅寶石",
                        "红宝",
                        "红宝石",
                        "藍寶",
                        "藍寶石",
                        "蓝宝",
                        "蓝宝石",
                        "綠寶",
                        "綠寶石",
                        "绿宝",
                        "绿宝石",
                        "祖母綠",
                        "祖母绿",
                        "RUBY",
                        "SAPPHIRE",
                        "EMERALD",
                    }:
                        fail(
                            "本期供應商直送分支適用紅寶／藍寶／綠寶，其他石料請使用常規報關路徑"
                        )
                    parsed.append(
                        {
                            "line_id": lid,
                            "stone_type": line["item"]["stone_type"],
                            "category": line["item"]["category"],
                            "unit": line["item"]["unit"],
                            "description": line["item"]["description"],
                            "sent": str(qty),
                        }
                    )
                    if item.get("reference_quantity") not in (None, "") or item.get(
                        "reference_unit"
                    ):
                        from .stone_units import STONE_UNITS, normalize_unit

                        reference_unit = normalize_unit(text(item, "reference_unit"))
                        if reference_unit not in STONE_UNITS:
                            fail("請選擇有效參考單位")
                        parsed[-1].update(
                            reference_quantity=str(
                                number(item.get("reference_quantity"))
                            ),
                            reference_unit=reference_unit,
                        )
                if len(suppliers) != 1:
                    fail("一張送貨單只可對應同一供應商，請分批登記")
                if (
                    current_app.config.get("BUYER_SETTLEMENT")
                    and len({stock_prefix([item]) for item in parsed}) > 1
                ):
                    fail("鑽石 D 號與其他石料 G 號請分批登記")
                supplier = next(iter(suppliers))
                delivery = text(data, "delivery_number", limit=200)
                if "batch_register" in data and data["batch_register"] is not True:
                    fail("送貨批次格式不正確")
                if data.get("batch_register") is True:
                    purchase.data = {**purchase.data, "batch_register": True}
                dispatched_date = (
                    parsed_date(data, "dispatched_date", allow_future=True)
                    if data.get("dispatched_date")
                    else utcnow()
                    .astimezone(timezone(timedelta(hours=8)))
                    .date()
                    .isoformat()
                )
                value = {
                    "revision": p.revision,
                    "snapshot_hash": p.snapshot_hash,
                    "room": room,
                    "route": route,
                    "purchase_date": parsed_date(data, "purchase_date")
                    if data.get("purchase_date")
                    else r.data.get("purchase_date")
                    or purchase.data.get("purchase_date"),
                    "route_reason": text(data, "route_reason", False),
                    "tracking_number": text(data, "tracking_number", False),
                    "delivery_number": delivery,
                    "supplier": supplier,
                    "private_quote_ids": [
                        qref["quote_id"]
                        for qref in batch_quotes.values()
                        if qref.get("boss_added")
                    ],
                    "items": parsed,
                    "remarks": remarks,
                    "history": [],
                    "dispatched_at": utcnow().isoformat(),
                    "dispatched_date": dispatched_date,
                    "purchaser_name": user.display_name,
                }
                if purchase.data.get("batch_register"):
                    if current_app.config.get("BUYER_SETTLEMENT"):
                        value["supplier_surplus"] = all(
                            Decimal(row["gap"]) == 0
                            for row in delivery_balance(order, p).values()
                        )
                    siblings = rows(
                        WorkResource,
                        order_id=order.id,
                        kind="INQUIRY_BATCH",
                        packet_id=p.id,
                    )
                    value["batch_number"] = (
                        r.data.get("batch_number") if r.status == "WITHDRAWN" else None
                    )
                    value["batch_number"] = (
                        value["batch_number"]
                        or max(
                            [
                                len(siblings),
                                *(b.data.get("batch_number", 0) for b in siblings),
                            ]
                        )
                        + 1
                    )
                target = (
                    "BUYER_TRANSPORT"
                    if current_app.config.get("BUYER_SETTLEMENT")
                    else "IN_TRANSIT"
                )
                if data.get("confirm_dispatch") is True:
                    if target != "BUYER_TRANSPORT" or not q.assigned(order, user, p):
                        fail("僅指定買手可確認發貨", 403)
                    value.update(
                        memo_number=text(data, "memo_number", False),
                        transport_confirmed_by=user.display_name,
                        transport_confirmed_at=value["dispatched_at"],
                    )
                    target = "IN_TRANSIT"
                if r.status == "WITHDRAWN":
                    # Re-submit this batch in place; audit history retains each version.
                    value.pop("history")
                    advance(order, r, user, action, value, target)
                else:
                    batch = WorkResource(
                        order_id=order.id,
                        packet_id=p.id,
                        kind="INQUIRY_BATCH",
                        actor_id=user.id,
                        status=target,
                        data=value,
                    )
                    db.session.add(batch)
                    db.session.flush()
                    stamp(batch, user, action, value | {"history": []})
                    sync_task(order, batch)
                    r.data = {**r.data, "draft": {}}
                    stamp(
                        r,
                        user,
                        action,
                        {"delivery_number": delivery, "remarks": remarks},
                    )
                dispatched = batch if r.kind == "INQUIRY_PURCHASE" else r
                dispatched.data = {
                    **dispatched.data,
                    "batch_quotes": {
                        lid: quote
                        for lid, quote in batch_quotes.items()
                        if lid in purchase.data.get("selected_quotes", {})
                    },
                }
            elif action == "confirm-transport":
                papers = {
                    "memo_number": text(data, "memo_number", False),
                    "transport_confirmed_by": user.display_name,
                    "transport_confirmed_at": utcnow().isoformat(),
                }
                if "tracking_number" in data:
                    papers["tracking_number"] = text(data, "tracking_number", False)
                if "items" in data:
                    items = item_values(data, r, {"sent"})
                    if any(Decimal(i["sent"]) <= 0 for i in items):
                        fail("送貨數量須大於零")
                    papers["items"] = items
                advance(order, r, user, action, papers, "IN_TRANSIT")
            elif action == "confirm-batch":
                if data.get("verified") is not True:
                    fail("請確認已與供應商核對本批收退數量")
                if not remarks and any(
                    Decimal(i["received"]) != Decimal(i["sent"])
                    for i in r.data["items"]
                ):
                    fail("發貨與實收數量不符，請在備註說明原因。")
                day = parsed_date(data, "date", allow_future=True)
                returned = any(
                    Decimal(i["received"]) > Decimal(i["retained"])
                    for i in r.data["items"]
                )
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "receipt_reference": text(data, "reference", False),
                        "supplier_return_date"
                        if returned
                        else "supplier_keep_date": day,
                        "settled_at": utcnow().isoformat(),
                        "settled_name": user.display_name,
                        "settled_remarks": remarks,
                    },
                    "SETTLED",
                )
            elif action == "receive":
                items = item_values(data, r, {"received", "weight"})
                for i in items:
                    if not getattr(r, "_joint_receipt", False) and Decimal(
                        i["received"]
                    ) > Decimal(i["sent"]):
                        fail(
                            "實收超出送貨量，請先由採購人核對送貨及批准數量，不能直接入倉"
                        )
                received = parsed_date(data, "received_date", allow_future=True)
                diff = any(Decimal(i["received"]) != Decimal(i["sent"]) for i in items)
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "items": items,
                        "received_date": received,
                        "weight_unit": "CT",
                        "remarks": remarks,
                        "difference": diff,
                    },
                    "DIFFERENCE"
                    if diff and not getattr(r, "_joint_receipt", False)
                    else "IDENTIFY",
                )
            elif action == "reconcile":
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "difference_reference": text(data, "reference", False),
                        "difference_resolution": remarks,
                    },
                    "IDENTIFY",
                )
            elif action == "identify":
                if r.data.get("transport_confirmed_by"):
                    stone = checked_stone_number(
                        order,
                        r,
                        {
                            "stone_number": data.get("stone_number")
                            or r.data.get("stone_number", "")
                        },
                    )
                else:
                    stone = text(data, "stone_number", False, 200)
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "stone_number": stone
                        or r.data["supplier"] + " / " + r.data["delivery_number"],
                        "remarks": remarks,
                    },
                    "WAREHOUSE",
                )
            elif action == "warehouse":
                warehouse = text(data, "warehouse_number", limit=200)
                day = parsed_date(data, "date", allow_future=True)
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "warehouse_number": warehouse,
                        "warehouse_date": day,
                        "remarks": remarks,
                    },
                    "SELECTING",
                )
            elif action == "select":
                raw = data.get("items")
                pricing = {
                    x["item"]["id"]: x["choice"]["quote_snapshot"]["data"].get(
                        "unit", x["item"]["unit"]
                    )
                    for x in p.snapshot["lines"]
                }
                supplied = (
                    {
                        i.get("line_id"): i.get("retained_pricing_quantity")
                        for i in raw
                        if isinstance(i, dict)
                    }
                    if isinstance(raw, list)
                    else {}
                )
                raw = (
                    [
                        {k: v for k, v in i.items() if k != "retained_pricing_quantity"}
                        if isinstance(i, dict)
                        else i
                        for i in raw
                    ]
                    if isinstance(raw, list)
                    else raw
                )
                data = {**data, "items": raw}
                retained_only = (
                    isinstance(raw, list)
                    and bool(raw)
                    and all(
                        isinstance(i, dict) and set(i) == {"line_id", "retained"}
                        for i in raw
                    )
                )
                items = item_values(
                    data,
                    r,
                    {"retained"}
                    if retained_only
                    else {"retained", "rejected", "unused"},
                )
                if retained_only:
                    for i in items:
                        remaining = Decimal(i["received"]) - Decimal(i["retained"])
                        if remaining < 0:
                            fail("留用量不可超過本批實收量")
                        i.update(rejected="0", unused=str(remaining))
                for i in items:
                    if sum(
                        Decimal(i[k]) for k in ["retained", "rejected", "unused"]
                    ) != Decimal(i["received"]):
                        fail("留用＋不合格＋未選用數量必須等於本批實收數量")
                    unit = (
                        r.data.get("batch_quotes", {}).get(i["line_id"], {}).get("unit")
                        or pricing[i["line_id"]]
                    )
                    if not same_unit(unit, i["unit"]):
                        qty = number(supplied.get(i["line_id"]), True)
                        if (Decimal(i["retained"]) > 0 and qty <= 0) or (
                            Decimal(i["retained"]) == 0 and qty != 0
                        ):
                            fail("請按實際留用石料填寫計價數量")
                        if same_unit(
                            unit, r.data.get("weight_unit", "CT")
                        ) and qty > Decimal(i["weight"]):
                            fail("實際留用重量不可超過實收重量")
                        i.update(
                            retained_pricing_quantity=str(qty),
                            retained_pricing_unit=unit,
                            pricing_confirmed_by=user.id,
                            pricing_confirmed_name=user.display_name,
                            pricing_confirmed_at=utcnow().isoformat(),
                        )
                returned = sum(
                    Decimal(i["rejected"]) + Decimal(i["unused"]) for i in items
                )
                advance(
                    order,
                    r,
                    user,
                    action,
                    {"items": items, "selection_reason": remarks},
                    "RETURN_PENDING" if returned else "NO_RETURN",
                )
            elif action == "return":
                rounds = deepcopy(r.data.get("return_rounds", []))
                day = parsed_date(data, "date", allow_future=True)
                num = text(data, "return_number", False)
                if num and any(x["return_number"] == num for x in rounds):
                    fail("此批次退石單號已使用，請填寫本輪單號")
                values = {
                    "return_number": num,
                    "return_tracking": text(data, "tracking_number", False),
                    "return_date": day,
                    "return_remarks": remarks,
                }
                rounds.append(
                    {
                        **values,
                        "round": len(rounds) + 1,
                        "items": return_items(r, data),
                        "sent_name": user.display_name,
                        "sent_at": utcnow().isoformat(),
                    }
                )
                advance(
                    order,
                    r,
                    user,
                    action,
                    {**values, "return_rounds": rounds},
                    "RETURN_SENT",
                )
            elif action == "return-confirm":
                day = parsed_date(data, "date", allow_future=True)
                values = {
                    "supplier_return_reference": text(data, "reference", False),
                    "supplier_return_date": day,
                    "supplier_return_remarks": remarks,
                }
                rounds = deepcopy(r.data.get("return_rounds", []))
                if rounds:
                    rounds[-1].update(
                        {
                            **values,
                            "confirmed_name": user.display_name,
                            "confirmed_at": utcnow().isoformat(),
                        }
                    )
                    values["return_rounds"] = rounds
                # Legacy in-flight returns without a ledger were always full-batch returns.
                pending = bool(rounds) and any(
                    Decimal(v) > 0 for v in return_remaining(r).values()
                )
                advance(
                    order,
                    r,
                    user,
                    action,
                    values,
                    "RETURN_PENDING" if pending else "SETTLE",
                )
            elif action == "no-return":
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "supplier_keep_reference": text(data, "reference", False),
                        "supplier_keep_date": parsed_date(
                            data, "date", allow_future=True
                        ),
                        "supplier_keep_remarks": remarks,
                    },
                    "SETTLE",
                )
            elif action == "settle":
                advance(
                    order,
                    r,
                    user,
                    action,
                    {
                        "settled_at": utcnow().isoformat(),
                        "settled_name": user.display_name,
                        "settled_remarks": remarks,
                    },
                    "SETTLED",
                )
    update(order)
    q.log(
        order,
        user,
        "FULFIL_" + action.upper().replace("-", "_"),
        {
            "resource_id": r.id,
            "packet_id": p.id,
            **(
                {"purchase_date": r.data["purchase_date"]}
                if action == "purchase"
                else {}
            ),
            "remarks": data.get("remarks", LABELS.get(r.status, "")),
        },
    )


def public(order, user):
    result = []
    current_records = records(order)
    history, supplier_count = (
        supplements.confirmed_history(order) if current_records else ([], 0)
    )
    approval_rounds = {
        (entry["line_id"], entry["quote_id"]): number
        for number, entry in enumerate(reversed(history), 1)
    }
    closed_packets = {
        r.packet_id
        for r in current_records
        if r.kind == "INQUIRY_PURCHASE" and r.data.get("delivery_closed")
    }
    for r in current_records:
        mine = eligible(order, user, r)
        held = active(r)
        direct = direct_owner_step(r)
        claim = {} if direct else r.data.get("claim", {})
        editing = mine and (direct or held and claim.get("user_id") == user.id)
        value = {
            k: v
            for k, v in r.data.items()
            if k
            not in {"draft", "claim", "stage_redo", "selected_quotes", "batch_quotes"}
        }
        if r.kind == "INQUIRY_BATCH":
            value["return_remaining"] = return_remaining(r)
        value["claim"] = {k: v for k, v in claim.items() if k != "token" or editing}
        if editing:
            value["draft"] = r.data.get("draft") or (
                recalled_dispatch_draft(r) if r.status == "WITHDRAWN" else {}
            )
        p = next(p for p in q.packets(order) if p.id == r.packet_id)
        if r.kind == "INQUIRY_PURCHASE" and q.assigned(order, user, p):
            value["approved_purchase_lines"] = []
            for line in p.snapshot["lines"]:
                item = line["item"]
                quote = (
                    r.data.get("selected_quotes", {}).get(item["id"])
                    or line["choice"]["quote_snapshot"]["data"]
                )
                value["approved_purchase_lines"].append(
                    {
                        "stone": item["stone_type"],
                        "specification": " / ".join(
                            str(v)
                            for v in [
                                *(
                                    item.get("data", {}).get(k)
                                    for k in ("shape", "size", "grade", "specification")
                                ),
                                item.get("description"),
                            ]
                            if v
                        ),
                        "quantity": line["quantity"],
                        "unit": item["unit"],
                        "supplier": quote["supplier_name"],
                        "purchase_supplier_name": quote["supplier_name"],
                        "price": quote["price"],
                        "currency": quote["currency"],
                        "price_unit": quote.get("unit") or item["unit"],
                    }
                )
        if r.kind == "INQUIRY_BATCH":
            pricing = {
                x["item"]["id"]: x["choice"]["quote_snapshot"]["data"].get(
                    "unit", x["item"]["unit"]
                )
                for x in p.snapshot["lines"]
            }
            value["items"] = [
                {
                    **i,
                    "pricing_unit": r.data.get("batch_quotes", {})
                    .get(i["line_id"], {})
                    .get("unit")
                    or pricing[i["line_id"]],
                }
                for i in r.data["items"]
            ]
        remaining = (
            quantities(order, p)
            if r.kind == "INQUIRY_PURCHASE" or r.status == "WITHDRAWN"
            else {}
        )
        pending = r.status in ACTIONS and not (
            r.status in {"PURCHASED", "WITHDRAWN"}
            and all(Decimal(v) == 0 for v in remaining.values())
        )
        if (
            r.kind == "INQUIRY_PURCHASE"
            and r.status == "PURCHASED"
            and order.status in STAGES - {"STEP6_COMPLETE"}
        ):
            value["delivery_balance"] = delivery_balance(order, p)
            value["review_net_quantity"] = bool(
                current_app.config.get("BUYER_SETTLEMENT")
            )
            if value["review_net_quantity"]:
                remaining = {
                    lid: str(
                        max(Decimal(0), Decimal(b["gap"]) - Decimal(b["in_transit"]))
                    )
                    for lid, b in value["delivery_balance"].items()
                }
            bs = batches(order, p.id)
            outcome = delivery_outcome(value["delivery_balance"])
            value["delivery_outcome"] = r.data.get("delivery_outcome") or outcome
            value["can_close_deliveries"] = (
                bool(bs)
                and all(b.data.get("received_date") for b in bs)
                and not r.data.get("delivery_closed")
                and delivery_closer(order, user, bs)
            )
            if outcome in {"SURPLUS", "RECONCILED_DIFFERENCE"} and any(
                b.status != "SETTLED" for b in bs
            ):
                value["can_close_deliveries"] = False
            if value["review_net_quantity"]:
                ready = (
                    bool(bs)
                    and all(b.status == "SETTLED" for b in bs)
                    and not r.data.get("delivery_closed")
                    and not any(
                        s.status in supplements.OPEN
                        for s in supplements.records(order, p)
                    )
                )
                request = r.data.get("shortfall_request") or {}
                assigned = q.assigned(order, user, p)
                value["can_request_shortfall"] = (
                    ready
                    and outcome == "SHORTFALL"
                    and assigned
                    and request.get("balance") != value["delivery_balance"]
                )
                value["can_close_deliveries"] = ready and (
                    assigned
                    if outcome != "SHORTFALL"
                    else owner(order, user)
                    and request.get("balance") == value["delivery_balance"]
                )
            value["delivery_mismatch"] = delivery_mismatch(value["delivery_balance"])
            value["batch_difference"] = any(b.data.get("difference") for b in bs)
            value["awaiting_delivery_close"] = awaiting_delivery_close(r, bs, outcome)
            covered = value["review_net_quantity"] and outcome != "SHORTFALL"
            value["can_add_surplus_batch"] = bool(
                covered and editing and not r.data.get("delivery_closed")
            )
            pending = not r.data.get("delivery_closed") and not covered
        if r.data.get("delivery_closed"):
            pending = False
            if r.data.get("balance"):
                value["delivery_outcome"] = r.data.get(
                    "delivery_outcome"
                ) or delivery_outcome(r.data["balance"])
        if r.kind == "INQUIRY_PURCHASE":
            if current_app.config.get("BUYER_SETTLEMENT"):
                value["supplier_supplements"] = supplements.public(
                    order,
                    p,
                    user,
                    editable=order.status in STAGES - {"STEP6_COMPLETE"}
                    and not r.data.get("delivery_closed"),
                    selected_quotes=r.data.get("selected_quotes", {}),
                )
            value["is_requester"] = owner(order, user)
            value["buyer_dispatch_required"] = bool(
                current_app.config.get("BUYER_SETTLEMENT")
            )
            value["can_dispatch_direct"] = bool(
                current_app.config.get("BUYER_SETTLEMENT")
                and q.assigned(order, user, p)
            )
        if not pending and not value.get("can_add_surplus_batch"):
            value["claim"] = {}
            value.pop("draft", None)
        label = (
            "整張送貨單已提交"
            if r.data.get("delivery_closed")
            else "本子單已全部送貨"
            if r.status == "PURCHASED" and not pending
            else LABELS[r.status]
        )
        if (
            pending
            and r.kind == "INQUIRY_PURCHASE"
            and awaiting_supplement_dispatch(order, r, p)
        ):
            value["awaiting_supplement_dispatch"] = True
            label = SUPPLEMENT_DISPATCH_LABEL
        if value.get("awaiting_delivery_close"):
            label = "需求已滿足，待提交整張送貨單"
        if (
            r.data.get("delivery_closed")
            and value.get("delivery_outcome") == "SHORTFALL"
        ):
            label = "需求未滿足，已提前結束送貨"
        dispatch_lines = []
        if r.kind == "INQUIRY_PURCHASE" or r.status == "WITHDRAWN":
            purchase = (
                r
                if r.kind == "INQUIRY_PURCHASE"
                else next(
                    record
                    for record in current_records
                    if record.kind == "INQUIRY_PURCHASE" and record.packet_id == p.id
                )
            )
            supplier_keys = {}
            for line in p.snapshot["lines"]:
                item = line["item"]
                quote = purchase.data.get("selected_quotes", {}).get(
                    item["id"]
                ) or supplements.original_quote(line)
                dispatch_lines.append(
                    {
                        "id": item["id"],
                        "stone_type": item["stone_type"],
                        "unit": item["unit"],
                        "supplier_key": supplier_keys.setdefault(
                            quote["supplier_name"], item["id"]
                        ),
                        "supplier_round": approval_rounds.get(
                            (item["id"], quote["quote_id"]), 0
                        ),
                        "supplier": quote["supplier_name"],
                        "quote_id": quote["quote_id"],
                    }
                )
        result.append(
            {
                **serialize(r),
                "data": value,
                "label": label,
                "action": ACTIONS.get(r.status),
                "handlers": [
                    u.display_name
                    for u in recipients(order, r)
                    if not active(r) or u.id == r.data["claim"]["user_id"]
                ],
                "can_start": mine and pending and not direct and not held,
                "can_edit": editing and pending,
                "can_remind": owner(order, user) and pending,
                "can_recall_stage": can_recall_stage(order, user, r),
                "can_delete_withdrawn": r.kind == "INQUIRY_BATCH"
                and r.status == "WITHDRAWN"
                and r.packet_id not in closed_packets
                and order.status in STAGES
                and q.assigned(order, user, p),
                "can_recall": awaiting_receipt_start(r)
                and dispatch_recaller(order, user, p),
                "remaining": remaining,
                "lines": dispatch_lines,
                "selection_days": (
                    utcnow().astimezone(timezone(timedelta(hours=8))).date()
                    - date.fromisoformat(r.data["received_date"])
                ).days
                if r.data.get("received_date")
                else None,
            }
        )
    return {
        "records": result,
        "supplement_history": history,
        "confirmed_supplier_count": supplier_count,
        "can_initialize": order.status == "PURCHASE_AUTHORIZED"
        and not result
        and owner(order, user),
        "complete": order.status
        in {
            "STEP6_COMPLETE",
            "INVOICE_PROCESSING",
            "INVOICE_HK_REVIEW",
            "INVOICE_HK_REWORK",
            "CLOSED_PURCHASE",
        },
        "purchaser": db.session.get(User, order.creator_id).display_name,
    }


def pending_handler_tasks(user, existing, commands=None, monitor=False):
    """Project legacy pending tasks to the receiving person without rewriting UAT data."""
    from ..models.prd_v1 import WorkOrder
    from .inquiries import lines

    seen = {(x["target_id"], x["action"], x["user_id"]) for x in existing}
    result = []
    for r in db.session.scalars(
        db.select(WorkResource)
        .join(WorkOrder, WorkResource.order_id == WorkOrder.id)
        .where(WorkResource.kind == "INQUIRY_BATCH", WorkOrder.status.in_(STAGES))
    ):
        handler = room_handler(r)
        actor = db.session.get(User, handler) if monitor and handler else user
        order = db.session.get(WorkOrder, r.order_id)
        if (
            not handler
            or not actor
            or not eligible(order, actor, r)
            or role_for(r) != "ROOM"
        ):
            continue
        action = "fulfil_" + ACTIONS[r.status].replace("-", "_")
        if (commands is not None and action not in commands) or (
            r.id,
            action,
            actor.id,
        ) in seen:
            continue
        stamp = order.updated_at.isoformat()
        items = {i["line_id"]: i for i in r.data["items"]}
        result.append(
            {
                "id": f"room-handler:{r.id}:{action}:{actor.id}",
                "order_id": order.id,
                "user_id": actor.id,
                "action": action,
                "target_id": r.id,
                "room": r.data["room"],
                "status": "OPEN",
                "label": LABELS[r.status],
                "number": order.number,
                "title": order.title,
                "order_status": order.status,
                "started_at": stamp,
                "waiting_days": 0,
                "overdue": False,
                "assignee": actor.display_name,
                "task_items": [
                    {
                        "line_id": line.id,
                        "index": i,
                        "stone_type": line.stone_type,
                        "description": line.description,
                        "size": line.data.get("size", ""),
                        "shape": line.data.get("shape", ""),
                        "grade": line.data.get("grade", ""),
                        "quantity": items[line.id]["sent"],
                        "unit": line.unit,
                    }
                    for i, line in enumerate(lines(order), 1)
                    if line.id in items
                ],
            }
        )
    return result
