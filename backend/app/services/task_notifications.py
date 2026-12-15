"""Notify once when a semantic task enters a user's inbox, in the command transaction."""

import json
from datetime import timedelta, timezone
from math import ceil
from types import SimpleNamespace
from ..extensions import db
from ..models.prd_v1 import WorkTask, WorkNotification, WorkOrder, WorkEvent, utcnow


def task_key(task):
    target = task.order_id if task.action == "inquiry_reply" else task.target_id
    return (task.user_id, task.action, target, task.room)


def open_tasks(order_id):
    result = {
        task_key(t): t
        for t in db.session.scalars(
            db.select(WorkTask).where(
                WorkTask.order_id == order_id, WorkTask.status == "OPEN"
            )
        )
    }
    from . import inquiry_owner_tasks as owner_tasks
    from .prd_v1 import admin, case_account_matches

    order = db.session.get(WorkOrder, order_id)
    if (
        order
        and order.data.get("flow_kind") == "STEP1_INQUIRY"
        and order.status in owner_tasks.STATUSES - owner_tasks.DRAFT_STATUSES
    ):
        for actor in owner_tasks.participants(order):
            if admin(actor) or not case_account_matches(order, actor):
                continue
            for action, label, _, target in owner_tasks.handoffs(order, actor):
                task = SimpleNamespace(
                    order_id=order.id,
                    user_id=actor.id,
                    action=action,
                    target_id=target,
                    room="",
                    label=label,
                )
                result[task_key(task)] = task
    return result


def send_reminder(
    order, sender, users, title, message, *, action, target, expected_version, room=""
):
    from .prd_v1 import fail

    recipients = set(users)
    if not recipients:
        fail("此節點目前沒有可催辦的處理人", 409)
    key = [action, target, room]
    now = utcnow()
    recent = db.session.scalars(
        db.select(WorkEvent)
        .where(
            WorkEvent.order_id == order.id,
            WorkEvent.action == "WORK_REMINDER_SENT",
            WorkEvent.at > now - timedelta(minutes=5),
        )
        .order_by(WorkEvent.at.desc())
    )
    for event in recent:
        if event.data.get("key") == key:
            remaining = ceil(
                (
                    event.at.replace(tzinfo=timezone.utc) + timedelta(minutes=5) - now
                ).total_seconds()
            )
            minutes, seconds = divmod(remaining, 60)
            wait = (f"{minutes}分" if minutes else "") + (
                f"{seconds}秒" if seconds else ""
            )
            from ..schemas.validation import APIError

            error = APIError(f"已發送過通知，請{wait}後再試", 429, "REMINDER_COOLDOWN")
            error.retry_after = remaining
            raise error
    if type(expected_version) is not int or order.version != expected_version:
        fail("資料已更新，請重新載入；不會重複執行", 409, "STALE_WORK_ORDER")
    db.session.add(
        WorkEvent(
            order_id=order.id,
            actor_id=sender.id,
            action="WORK_REMINDER_SENT",
            version=order.version,
            at=now,
            data={"key": key},
        )
    )
    body = json.dumps(
        {
            "kind": "task_reminder",
            "action": action,
            "target": target,
            "room": room,
            "label": message,
        },
        ensure_ascii=False,
    )
    for uid in recipients:
        db.session.add(
            WorkNotification(order_id=order.id, user_id=uid, title=title, message=body)
        )


def payload(notice):
    try:
        value = json.loads(notice.message)
        valid = (
            isinstance(value, dict)
            and value.get("kind")
            in (
                "task_assignment",
                "task_reminder",
                "purchase_authorization",
                "order_closed",
                "delivery_ready",
            )
            and all(
                isinstance(value.get(k), str)
                for k in ("action", "target", "room", "label")
            )
        )
        return value if valid else None
    except (ValueError, TypeError):
        return None


def reconcile(order, before):
    db.session.flush()
    after = open_tasks(order.id)
    for notice in db.session.scalars(
        db.select(WorkNotification).where(
            WorkNotification.order_id == order.id, WorkNotification.read_at.is_(None)
        )
    ):
        data = payload(notice)
        if (
            data
            and data["kind"] == "task_assignment"
            and (notice.user_id, data["action"], data["target"], data["room"])
            not in after
        ):
            notice.read_at = utcnow()
    for key in after.keys() - before:
        task = after[key]
        db.session.add(
            WorkNotification(
                user_id=task.user_id,
                order_id=order.id,
                title="新增待辦 · " + order.number,
                message=json.dumps(
                    {
                        "kind": "task_assignment",
                        "action": task.action,
                        "target": key[2],
                        "room": task.room,
                        "label": task.label.replace(order.number, "").strip(" ·"),
                    },
                    ensure_ascii=False,
                ),
            )
        )
