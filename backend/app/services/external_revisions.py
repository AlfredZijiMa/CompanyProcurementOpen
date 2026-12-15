"""Application-only amendments: original demands and sourcing evidence stay immutable."""

from copy import deepcopy
from ..extensions import db
from ..models.prd_v1 import WorkTask, utcnow
from . import external_applications as ext, inquiries as iq
from .prd_v1 import rows, text, fail, number, serialize


def can_edit(order):
    app = ext.application(order)
    return bool(
        app
        and app.status in {"SIGNING", "READY", "RETURNED", "REVISING"}
        and order.status in {"EXTERNAL_SIGNING", "EXTERNAL_READY", "EXTERNAL_RETURNED"}
    )


def current(order, user):
    iq.owner(order, user)
    if not can_edit(order):
        fail("只可修改尚未提交買手的外購申請", 409)
    return ext.application(order)


def begin(order, user, data):
    app = current(order, user)
    if app.status == "REVISING":
        fail("已在局部修訂中", 409)
    reason = text(data, "remarks")
    ids = data.get("line_ids")
    available = {i["id"] for i in app.data["items"]}
    returned = {s.line_id for s in ext.signatures(order, app) if s.status == "RETURNED"}
    if (
        not isinstance(ids, list)
        or not ids
        or any(not isinstance(i, str) for i in ids)
        or len(set(ids)) != len(ids)
        or not set(ids) <= available
        or not returned <= set(ids)
    ):
        fail("請選擇本申請的修訂石料，並包含所有已退回項目")
    tasks = rows(WorkTask, order_id=order.id, status="OPEN")
    baseline = {
        "status": app.status,
        "order_status": order.status,
        "data": deepcopy(app.data),
        "signatures": [serialize(s) for s in ext.signatures(order, app)],
        "open_tasks": [
            t.id for t in tasks if t.token.startswith("external:" + app.id + ":")
        ],
    }
    draft = {
        "line_ids": ids,
        "reason": reason,
        "items": [
            {
                "line_id": i["id"],
                "note": i.get("amendment_note", ""),
                "reference": i.get("amendment_reference", ""),
            }
            for i in app.data["items"]
            if i["id"] in ids
        ],
    }
    app.data = {**app.data, "revision_baseline": baseline, "revision_draft": draft}
    app.status = "REVISING"
    order.status = "EXTERNAL_RETURNED"
    ext.finish(order, app, "CANCELLED")
    ext.owner_task(order, app, "external_review", "外購申請局部修訂：修改後重新送簽")
    order.version += 1
    iq.log(order, user, "EXTERNAL_REVISION_BEGIN", {"line_ids": ids, "remarks": reason})


def draft_values(app, data):
    values = data.get("items")
    draft = app.data["revision_draft"]
    ids = draft["line_ids"]
    if not isinstance(values, list) or len(values) != len(ids):
        fail("請填寫所有選定石料的修訂內容")
    clean = []
    seen = set()
    for item in values:
        if not isinstance(item, dict) or set(item) - {"line_id", "note", "reference"}:
            fail("局部修訂不可覆寫原需求、規格或供料數量；請回到來源節點修正")
        lid = item.get("line_id")
        if not isinstance(lid, str) or lid not in ids or lid in seen:
            fail("修訂石料不正確或重複")
        seen.add(lid)
        clean.append(
            {
                "line_id": lid,
                "note": text(item, "note", limit=4000),
                "reference": text(item, "reference", False, 200),
            }
        )
    return {**draft, "items": clean}


def save(order, user, data):
    app = current(order, user)
    if app.status != "REVISING":
        fail("請先開始局部修訂", 409)
    draft = draft_values(app, data)
    app.data = {**app.data, "revision_draft": draft}
    order.version += 1
    iq.log(order, user, "EXTERNAL_REVISION_SAVE", {"draft": draft})


def cancel(order, user, data):
    app = current(order, user)
    if app.status != "REVISING":
        fail("目前沒有局部修訂", 409)
    baseline = app.data["revision_baseline"]
    ext.finish(order, app, "CANCELLED")
    app.data = deepcopy(baseline["data"])
    app.status = baseline["status"]
    order.status = baseline["order_status"]
    for task in rows(WorkTask, order_id=order.id):
        if task.id in baseline["open_tasks"]:
            task.status = "OPEN"
            task.completed_at = None
    order.version += 1
    iq.log(order, user, "EXTERNAL_REVISION_CANCEL", {})


def resubmit(order, user, data):
    app = current(order, user)
    if app.status != "REVISING":
        fail("目前沒有局部修訂", 409)
    draft = draft_values(app, {"items": app.data["revision_draft"]["items"]})
    baseline = app.data["revision_baseline"]
    changes = {v["line_id"]: v for v in draft["items"]}
    coverage = {v["line_id"]: v for v in iq.coverage(order)}
    lines = {line.id: serialize(line) for line in iq.lines(order)}
    items = deepcopy(app.data["items"])
    for item in items:
        original = lines.get(item["id"])
        if not original or any(
            original[k] != item[k]
            for k in (
                "category",
                "stone_type",
                "description",
                "quantity",
                "unit",
                "data",
            )
        ):
            fail("原需求已改變，請重新核查受影響的石料，不能沿用舊確認", 409)
        gap = coverage[item["id"]]["gap"]
        if item["id"] not in changes and number(gap, True) != number(item["gap"], True):
            fail("未選取石料的缺口已改變，請取消修訂並重新選取受影響項目", 409)
        if item["id"] in changes:
            if number(gap, True) <= 0:
                fail("此項已無外購缺口，請先核對來源節點", 409)
            item.update(
                gap=gap,
                amendment_note=changes[item["id"]]["note"],
                amendment_reference=changes[item["id"]]["reference"],
            )
    people = {
        r.data["room"]: iq.recipients(order, r.data["room"])
        for r in ext.signatures(order, app)
        if r.line_id in changes or r.status == "PENDING"
    }
    if any(not users for users in people.values()):
        fail("必要石房缺少有效接收人，請先配置", 409)
    version = app.data.get("application_revision", 1) + 1
    now = utcnow().isoformat()
    history = [
        *baseline["data"].get("revision_history", []),
        {
            "revision": version,
            "reason": draft["reason"],
            "by": user.id,
            "at": now,
            "before_items": baseline["data"]["items"],
            "after_items": items,
            "previous_signatures": baseline["signatures"],
            "line_ids": draft["line_ids"],
        },
    ]
    app.data = {
        **baseline["data"],
        "items": items,
        "coverage": list(coverage.values()),
        "application_revision": version,
        "revision_history": history,
    }
    ext.finish(order, app, "CANCELLED")
    app.status = "SIGNING"
    order.status = "EXTERNAL_SIGNING"
    for row in ext.signatures(order, app):
        if row.line_id in changes:
            old = serialize(row)
            old["data"] = {
                k: v for k, v in old["data"].items() if k != "revision_sign_history"
            }
            row.data = {
                k: v
                for k, v in row.data.items()
                if k
                not in {
                    "signed_by",
                    "signed_at",
                    "remarks",
                    "reference",
                    "verified",
                    "draft",
                    "source_reply_id",
                }
            }
            row.data = {
                **row.data,
                "item": next(i for i in items if i["id"] == row.line_id),
                "application_revision": version,
                "revision_sign_history": [
                    *row.data.get("revision_sign_history", []),
                    old,
                ],
            }
            row.status = "PENDING"
        if row.status == "PENDING":
            for target in people[row.data["room"]]:
                ext.grant(order, target, "ROOM", row.data["room"])
                token = f"external:{app.id}:{row.id}:{target.id}"
                existing = rows(WorkTask, order_id=order.id, token=token)
                if existing:
                    existing[0].status = "OPEN"
                    existing[0].completed_at = None
                    existing[0].started_at = utcnow()
                else:
                    db.session.add(
                        WorkTask(
                            order_id=order.id,
                            user_id=target.id,
                            token=token,
                            action="external_signoff",
                            target_id=row.id,
                            room=row.data["room"],
                            label="外購申請修訂：重新核對本項簽回",
                            status="OPEN",
                        )
                    )
    for room, users in people.items():
        iq.notify(
            order,
            [u.id for u in users],
            f"外購申請修訂待簽回 {order.number}",
            draft["reason"],
        )
    order.version += 1
    iq.log(
        order,
        user,
        "EXTERNAL_REVISION_RESUBMIT",
        {"revision": version, "line_ids": draft["line_ids"], "reason": draft["reason"]},
    )
