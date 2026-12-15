"""One 24-hour editing lease per inquiry round and room, with shared drafts.

All mutations share WorkOrder's optimistic transaction. No long database lock,
GET-side writes, schema change, or automatic privilege escalation is required.
"""

from datetime import datetime, timedelta, timezone
from math import isfinite
from uuid import uuid4
import json

from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkResource, utcnow
from .prd_v1 import admin, rows, fail, text

KIND = "INQUIRY_CLAIM"


def instant(value):
    value = datetime.fromisoformat(value) if isinstance(value, str) else value
    return (
        value.replace(tzinfo=timezone.utc)
        if value.tzinfo is None
        else value.astimezone(timezone.utc)
    )


def current(order, room):
    return next(
        (
            r
            for r in rows(WorkResource, order_id=order.id, kind=KIND)
            if r.data["round"] == order.data.get("round") and r.data["room"] == room
        ),
        None,
    )


def active(order, row):
    from . import inquiries as iq

    if (
        not row
        or row.status != "CLAIMED"
        or order.status not in iq.ACTIVE
        or order.data.get("internal_started")
    ):
        return False
    holder = db.session.get(User, row.data["holder_id"])
    return bool(
        holder
        and holder.is_active
        and row.data["room"] in {g.room for g in iq.room_grants(order, holder)}
        and instant(row.data["expires_at"]) > utcnow()
    )


def eligible(order, user, room):
    from . import inquiries as iq
    from .internal_sourcing import guard_step1

    guard_step1(order)
    if order.status not in iq.ACTIVE:
        fail("工單目前不可處理石房查詢", 409)
    if room not in {g.room for g in iq.room_grants(order, user)}:
        fail("只能處理本人獲派的同套組石房任務", 403)
    previous = [r for r in iq.replies(order) if r.data["room"] == room]
    if room in iq.completed_rooms(order) and not any(
        r.data["result"] == "HAVE" and not r.data.get("offers") for r in previous
    ):
        fail("本石房已完成回覆，不能重新認領", 409)


def require(order, user, data):
    room = text(data, "room")
    eligible(order, user, room)
    row = current(order, room)
    if not active(order, row):
        fail(
            "尚未開始處理或鎖定已失效，請重新載入並認領；本次未保存",
            409,
            "CLAIM_REQUIRED",
        )
    if row.data["holder_id"] != user.id:
        holder = db.session.get(User, row.data["holder_id"])
        fail(
            f"工單正在由 {holder.display_name} 處理，其他同一石房人員只能查閱",
            409,
            "CLAIM_LOCKED",
        )
    if (
        not isinstance(data.get("claim_token"), str)
        or data["claim_token"] != row.data["token"]
    ):
        fail("此頁的處理資格已失效，請重新載入；不會覆寫交接後資料", 409, "STALE_CLAIM")
    return row


def event(order, user, action, row, **extra):
    from . import inquiries as iq

    holder = db.session.get(User, row.data.get("holder_id"))
    iq.log(
        order,
        user,
        action,
        {
            "room": row.data["room"],
            "round": row.data["round"],
            "handler": holder.display_name if holder else "",
            "expires_at": row.data.get("expires_at"),
            **extra,
        },
    )


def withdrawn_draft(order, room):
    """Recover the latest submitted values, including recalls made before this fix."""
    from . import inquiries as iq

    if room in iq.completed_rooms(order):
        return {}
    allowed = {
        line.id
        for line in iq.room_lines(order, room)
        if not line.data.get("retain_confirmations")
    }
    results = {}
    comment = ""
    for reply in rows(
        WorkResource, order_id=order.id, kind="INQUIRY_REPLY", status="WITHDRAWN"
    ):
        if (
            reply.data.get("round") != order.data.get("round")
            or reply.data.get("room") != room
            or reply.line_id not in allowed
        ):
            continue
        results[reply.line_id] = {
            "result": "NONE" if reply.data["result"] == "NONE" else "PRESENT",
            "offers": [
                {k: v for k, v in offer.items() if k != "id"}
                for offer in reply.data.get("offers", [])
            ],
            "comment": reply.data.get("comment", ""),
        }
        comment = reply.data.get("order_comment", "")
    return (
        clean_draft(order, {"results": results, "comment": comment}) if results else {}
    )


def claim(order, user, data):
    room = text(data, "room")
    eligible(order, user, room)
    row = current(order, room)
    if active(order, row):
        fail("本石房已被認領，請重新載入查看處理人；不可重複開始", 409, "CLAIM_LOCKED")
    if not row:
        row = WorkResource(
            id=uuid4().hex,
            order_id=order.id,
            kind=KIND,
            status="RELEASED",
            actor_id=user.id,
            data={"room": room, "round": order.data["round"], "draft": {}},
        )
        db.session.add(row)
    elif row.status == "CLAIMED":
        event(
            order,
            user,
            "INQUIRY_CLAIM_EXPIRED",
            row,
            reason="24小時鎖定期限已到"
            if instant(row.data["expires_at"]) <= utcnow()
            else "原處理人已停用或石房授權失效",
            effective_at=row.data.get("expires_at"),
        )
    if not row.data.get("draft"):
        row.data = {**row.data, "draft": withdrawn_draft(order, room)}
    now = utcnow()
    row.status = "CLAIMED"
    row.actor_id = user.id
    row.data = {
        **row.data,
        "holder_id": user.id,
        "token": uuid4().hex,
        "claimed_at": now.isoformat(),
        "expires_at": (now + timedelta(hours=24)).isoformat(),
    }
    order.version += 1
    order.data = {**order.data, "ever_processed": True}
    event(order, user, "INQUIRY_CLAIM_START", row)


def clean_draft(order, value, *, internal_case=None, reply_room=None):
    """Partial input is allowed; only known fields/scalars can cross a handoff."""
    from . import inquiries as iq

    allowed = {"results", "comment"} | ({"can_transport"} if internal_case else set())
    if not isinstance(value, dict) or set(value) - allowed:
        fail("查詢草稿格式不正確")
    if len(json.dumps(value, ensure_ascii=False)) > 150000:
        fail("查詢草稿過大，請縮減內容")
    comment = value.get("comment", "")
    if not isinstance(comment, str) or len(comment) > 4000:
        fail("整單備註最多4000字")
    results = value.get("results", {})
    line_ids = (
        set(internal_case.data["line_ids"])
        if internal_case
        else {line.id for line in iq.lines(order)}
    )
    if not isinstance(results, dict) or set(results) - line_ids:
        fail("草稿不能新增或混入其他工單石料")
    clean = {}
    limits = {
        "kind": 20,
        "source_reference": 120,
        "stone_type": 120,
        "description": 500,
        "shape": 500,
        "size": 500,
        "grade": 500,
        "specification": 500,
        "quantity": 64,
        "unit": 30,
        "input_quantity": 64,
        "input_unit": 30,
        "rework_plan": 4000,
        "target_specification": 500,
        "supply_room": 30,
        "weight": 64,
        "weight_unit": 30,
    }
    for lid, item in results.items():
        if not isinstance(item, dict) or set(item) - {"result", "offers", "comment"}:
            fail("石料草稿格式不正確")
        choice = item.get("result")
        if choice is not None and (
            not isinstance(choice, str) or choice not in {"NONE", "PRESENT"}
        ):
            fail("草稿查詢選項不正確")
        note = item.get("comment", "")
        if not isinstance(note, str) or len(note) > 4000:
            fail("石料備註最多4000字")
        offers = item.get("offers", [])
        if not isinstance(offers, list) or len(offers) > 50:
            fail("候選石料最多50條")
        candidates = []
        for offer in offers:
            if not isinstance(offer, dict) or set(offer) - set(limits):
                fail("候選草稿包含不允許欄位")
            candidate = {}
            for key, entry in offer.items():
                if entry is None:
                    continue
                if (
                    type(entry) not in {str, int, float}
                    or isinstance(entry, float)
                    and not isfinite(entry)
                ):
                    fail("候選草稿值不正確")
                if len(str(entry)) > limits[key]:
                    fail("候選草稿欄位過長")
                candidate[key] = entry
            if candidate.get("kind") not in {None, "AVAILABLE", "REWORK"}:
                fail("候選配石方式不正確")
            if (
                reply_room is not None
                and candidate.get("supply_room", reply_room) != reply_room
            ):
                fail("石房核查只能確認本次受派石房的石料")
            candidates.append(candidate)
        clean[lid] = {
            "result": item.get("result"),
            "offers": candidates,
            "comment": note,
        }
    draft = {"results": clean, "comment": comment}
    return draft


def save(order, user, data, release=False):
    from . import inquiries as iq

    row = require(order, user, data)
    draft = clean_draft(order, data.get("draft"), reply_room=row.data["room"])
    if data.get("excel_proof"):
        fail("Excel辅助核查暂已停用，请直接在工单系统内填写并提交", 410)
    target_id = data.get("target_user_id")
    if target_id is not None:
        if not release or type(target_id) is not int or target_id == user.id:
            fail("請選擇另一位有效同一石房人員")
        target = next(
            (
                u
                for u in iq.recipients(order, row.data["room"])
                if u.id == target_id
                and row.data["room"] in {g.room for g in iq.room_grants(order, u)}
            ),
            None,
        )
        if not target:
            fail("只可轉派給同套組、已獲派此任務且啟用的同一石房人員", 403)
    row.data = {
        **row.data,
        "draft": draft,
        "draft_saved_at": utcnow().isoformat(),
        "review_pending": not release and data.get("review_pending") is True,
    }
    order.version += 1
    event(order, user, "INQUIRY_CLAIM_SAVE", row, item_count=len(draft["results"]))
    if release:
        if target_id is not None:
            now = utcnow()
            row.data = {
                **row.data,
                "holder_id": target_id,
                "token": uuid4().hex,
                "claimed_at": now.isoformat(),
                "expires_at": (now + timedelta(hours=24)).isoformat(),
            }
            event(
                order,
                user,
                "INQUIRY_CLAIM_TRANSFER",
                row,
                previous_handler=user.display_name,
            )
            iq.notify(
                order,
                [target_id],
                f"石房查詢轉派 {order.number}",
                f"{user.display_name} 已保存草稿並將本石房查詢交給你，請接續處理。",
            )
        else:
            row.status = "RELEASED"
            row.data = {**row.data, "token": None}
            event(order, user, "INQUIRY_CLAIM_RELEASE", row)
            iq.notify(
                order,
                [
                    u.id
                    for u in iq.recipients(order, row.data["room"])
                    if u.id != user.id
                ],
                f"石房查詢待接手 {order.number}",
                f"{user.display_name} 已保存草稿並釋放，本石房人員可認領接續處理。",
            )


def finish(order, user, row):
    row.status = "COMPLETED"
    row.data = {**row.data, "token": None, "draft": {}, "review_pending": False}
    event(order, user, "INQUIRY_CLAIM_COMPLETE", row)


def invalidate(order, user, reason, room=None):
    for row in rows(WorkResource, order_id=order.id, kind=KIND):
        if (
            row.data["round"] == order.data.get("round")
            and (room is None or row.data["room"] == room)
            and row.status in {"CLAIMED", "RELEASED"}
        ):
            row.status = "CANCELLED"
            row.data = {**row.data, "token": None}
            event(order, user, "INQUIRY_CLAIM_CANCEL", row, reason=reason)


def force_release(order, user, data):
    if not admin(user):
        fail("只有Admin可以解除卡住的認領", 403)
    row = current(order, text(data, "room"))
    if not row or row.status != "CLAIMED":
        fail("本石房沒有待解除的認領", 409)
    reason = text(data, "remarks")
    row.status = "RELEASED"
    row.data = {**row.data, "token": None}
    order.version += 1
    event(order, user, "INQUIRY_CLAIM_ADMIN_RELEASE", row, remarks=reason)


def public(order, user, room):
    from . import inquiries as iq

    row = current(order, room)
    locked = active(order, row)
    holder = (
        db.session.get(User, row.data["holder_id"])
        if row and row.data.get("holder_id")
        else None
    )
    permitted = room in {g.room for g in iq.room_grants(order, user)}
    mine = locked and permitted and row.data["holder_id"] == user.id
    draft = (
        (row.data.get("draft") or withdrawn_draft(order, room))
        if row and permitted
        else {}
    )
    # A candidate previously attributed to another room needs a fresh review.
    corrected = False
    results = {}
    for lid, item in draft.get("results", {}).items():
        offers = []
        for offer in item.get("offers", []):
            if offer.get("supply_room", room) != room:
                offer = {**offer, "supply_room": room}
                corrected = True
            offers.append(offer)
        results[lid] = {**item, "offers": offers}
    if corrected:
        draft = {**draft, "results": results}
    return {
        "room": room,
        "locked": locked,
        "is_mine": mine,
        "handler": holder.display_name if locked else None,
        "expires_at": row.data.get("expires_at") if locked else None,
        "token": row.data["token"] if mine else None,
        "review_pending": bool(
            mine and row.data.get("review_pending") and not corrected
        ),
        "draft": draft,
        "draft_saved_at": row.data.get("draft_saved_at") if row else None,
        "can_admin_release": admin(user) and bool(row) and row.status == "CLAIMED",
        "members": [
            {"id": u.id, "name": u.display_name}
            for u in iq.recipients(order, room)
            if permitted
            and u.id != user.id
            and room in {g.room for g in iq.room_grants(order, u)}
        ],
    }
