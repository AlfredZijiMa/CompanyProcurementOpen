"""Step 2–3 frozen shortage application, parallel room signbacks and buyer handoff."""

from collections import defaultdict
from copy import deepcopy
from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkResource, WorkGrant, WorkTask, OrderPacket, utcnow
from .prd_v1 import (
    rows,
    number,
    text,
    fail,
    admin,
    bindings,
    case_account_matches,
    BUYERS,
    serialize,
    live,
)

STAGES = {
    "EXTERNAL_SIGNING",
    "EXTERNAL_RETURNED",
    "EXTERNAL_READY",
    "QUOTATION_READY",
    "QUOTING",
    "QUOTATION_REVIEW",
    "PRE_APPROVAL_READY",
}


def direct_diamond(order):
    from . import inquiries as iq

    items = iq.lines(order)
    return (
        bool(items)
        and all(line.category == "DIAMOND" for line in items)
        and not order.data.get("internal_started")
    )


def application(order):
    return next(
        (
            r
            for r in rows(WorkResource, order_id=order.id, kind="EXTERNAL_APPLICATION")
            if r.data["round"] == order.data.get("round") and r.status != "SUPERSEDED"
        ),
        None,
    )


def signatures(order, app=None):
    app = app or application(order)
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="EXTERNAL_SIGNOFF")
        if app and r.data["application_id"] == app.id
    ]


def member(order, user, room):
    return (
        not admin(user)
        and user.is_active
        and case_account_matches(order, user)
        and any(b.role == "ROOM" and b.room == room for b in bindings(user))
        and any(
            g.role == "ROOM" and g.room == room and g.user_id == user.id and live(g)
            for g in rows(WorkGrant, order_id=order.id)
        )
    )


def visible(order, user):
    if order.status in {"DELETED", "REVISION_DRAFT", "WITHDRAWN", "DRAFT"}:
        return False
    app = application(order)
    return bool(
        app and any(member(order, user, r.data["room"]) for r in signatures(order, app))
    )


def returned(order):
    from . import inquiries as iq, internal_sourcing as internal

    return (
        order.status in iq.ACTIVE
        and iq.completed_rooms(order) == set(order.data.get("query_rooms", []))
        and (
            not internal.started(order)
            or all(
                c.status in {"RECEIVED", "PURCHASE_PENDING", "PURCHASE_REQUESTED"}
                for c in internal.cases(order)
            )
        )
    )


def owner_task(order, app, action, label):
    token = f"external:{app.id}:{action}:{order.creator_id}"
    existing = rows(WorkTask, order_id=order.id, token=token)
    if existing:
        existing[0].status = "OPEN"
        existing[0].completed_at = None
    else:
        db.session.add(
            WorkTask(
                order_id=order.id,
                user_id=order.creator_id,
                token=token,
                action=action,
                target_id=app.id,
                room="",
                label=label,
                status="OPEN",
            )
        )


def can_revise(order):
    app = application(order)
    return (
        returned(order)
        or bool(app and app.status in {"RETURNED", "READY"})
        or order.status == "REVISION_DRAFT"
    )


def frozen(order):
    return application(order) is not None or order.status == "REVISION_DRAFT"


def guard_mutable(order):
    if frozen(order):
        fail("核查資料已鎖定；如需求改變，請由發起人撤回重提", 409)


def grant(order, user, role, room=""):
    bound = next(b for b in bindings(user) if b.role == role and b.room == room)
    old = next(
        iter(rows(WorkGrant, order_id=order.id, user_id=user.id, role=role, room=room)),
        None,
    )
    if old:
        old.expires_at = bound.expires_at
    else:
        db.session.add(
            WorkGrant(
                order_id=order.id,
                user_id=user.id,
                role=role,
                room=room,
                expires_at=bound.expires_at,
            )
        )


def finish(order, app, status="DONE"):
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if t.token.startswith("external:" + app.id + ":"):
            t.status = status
            t.completed_at = utcnow()


def start(order, user, data):
    from . import inquiries as iq, internal_sourcing as internal

    iq.owner(order, user)
    if not returned(order) or application(order):
        fail("請先收回全部核查及內調結果；外購申請不可重複派發", 409)
    if direct_diamond(order):
        state = {s["line_id"]: s for s in iq.coverage(order)}
        missing = [
            order_line
            for order_line in iq.lines(order)
            if number(state[order_line.id]["gap"], True) > 0
        ]
        if not missing:
            fail("需求已全部覆蓋，請確認非外購結案", 409)
        app = WorkResource(
            order_id=order.id,
            kind="EXTERNAL_APPLICATION",
            status="READY",
            actor_id=user.id,
            data={
                "round": order.data["round"],
                "number": order.number,
                "remarks": text(data, "remarks", False),
                "items": [
                    dict(serialize(order_line), gap=state[order_line.id]["gap"])
                    for order_line in missing
                ],
                "coverage": deepcopy(list(state.values())),
                "matrix": {},
                "reuse_room_checks": True,
                "room_checks": [serialize(r) for r in iq.replies(order)],
                "requested_at": utcnow().isoformat(),
            },
        )
        db.session.add(app)
        db.session.flush()
        iq.log(
            order,
            user,
            "EXTERNAL_START",
            {"application_id": app.id, "room_checks": app.data["room_checks"]},
        )
        submit(
            order,
            user,
            {
                "origin": text(data, "origin", False),
                "remarks": text(data, "remarks", False) or "石房核查完成，確認外購",
            },
        )
        return
    if not internal.started(order):
        fail("請先完成Step 2具名核查，再申請外購", 409)
    if data.get("confirmed") is not True:
        fail("请确认发起外购流程")
    remarks = text(data, "remarks", False)
    state = {s["line_id"]: s for s in iq.coverage(order)}
    missing = [
        order_line
        for order_line in iq.lines(order)
        if number(state[order_line.id]["gap"], True) > 0
    ]
    if not missing:
        fail("需求已全部覆蓋，請確認非外購結案", 409)
    matrix = {
        order_line.id: list(iq.required_rooms(order, order_line.id))
        for order_line in missing
    }
    if any(not rooms for rooms in matrix.values()):
        fail("必要簽回石房不可為空", 409)
    checks = {
        (r.line_id, r.data["room"]): r
        for r in iq.replies(order)
        if r.status == "CONFIRMED"
    }
    if any(
        (lid, room) not in checks for lid, rooms in matrix.items() for room in rooms
    ):
        fail("本轮石房核查尚未完成", 409)
    app = WorkResource(
        order_id=order.id,
        kind="EXTERNAL_APPLICATION",
        status="SIGNING",
        actor_id=user.id,
        data={
            "round": order.data["round"],
            "number": order.number + "-P" + str(order.data["round"]),
            "confirmed": True,
            "remarks": remarks,
            "items": [
                dict(serialize(order_line), gap=state[order_line.id]["gap"])
                for order_line in missing
            ],
            "coverage": deepcopy(list(state.values())),
            "matrix": matrix,
            "requested_at": utcnow().isoformat(),
        },
    )
    db.session.add(app)
    db.session.flush()
    iq.log(
        order,
        user,
        "EXTERNAL_START",
        {"application_id": app.id, "remarks": remarks, "items": app.data["items"]},
    )
    for line in missing:
        for room in matrix[line.id]:
            reply = checks[line.id, room]
            db.session.add(
                WorkResource(
                    order_id=order.id,
                    line_id=line.id,
                    kind="EXTERNAL_SIGNOFF",
                    status="CONFIRMED",
                    actor_id=reply.actor_id,
                    data={
                        "application_id": app.id,
                        "room": room,
                        "round": order.data["round"],
                        "item": dict(serialize(line), gap=state[line.id]["gap"]),
                        "source_reply_id": reply.id,
                        "signed_by": reply.actor_id,
                        "signed_at": reply.data.get("replied_at")
                        or reply.created_at.isoformat(),
                        "remarks": reply.data.get("comment", ""),
                        "verified": True,
                    },
                )
            )
    for draft in internal.purchase_requests(order):
        draft.status = "INCORPORATED"
    for case in internal.cases(order):
        internal.finish_tasks(order, case)
    app.status = "READY"
    order.status = "EXTERNAL_READY"
    order.version += 1
    owner_task(order, app, "external_submit", "必要簽回已完成：提交外購申請")


def record_signoff(order, user, row, decision, remarks, reference):
    from . import inquiries as iq

    row.status = decision
    row.actor_id = user.id
    row.data = {
        **row.data,
        "remarks": remarks,
        "reference": reference,
        "signed_by": user.id,
        "signed_at": utcnow().isoformat(),
        "verified": True,
    }
    iq.log(
        order,
        user,
        "EXTERNAL_SIGN",
        {
            "signoff_id": row.id,
            "room": row.data["room"],
            "item": row.data["item"],
            "decision": decision,
            "remarks": remarks,
        },
    )


def sign(order, user, data):
    from . import inquiries as iq

    app = application(order)
    if not app or app.status != "SIGNING":
        fail("本申請目前不接受簽回", 409)
    row = next(
        (r for r in signatures(order, app) if r.id == data.get("signoff_id")), None
    )
    if not row:
        fail("找不到本申請的簽回項目", 404)
    if not member(order, user, row.data["room"]):
        fail("只能由本石房有效人員簽回，Admin不可代簽", 403)
    if row.status != "PENDING":
        fail("此項已簽回，不可重複或覆寫", 409)
    decision = text(data, "decision")
    remarks = text(data, "remarks", False)
    if decision not in {"CONFIRMED", "RETURNED"}:
        fail("請選擇確認或退回")
    if data.get("verified") is not True:
        fail("請確認已核對石種、規格及缺口數量")
    reference = text(data, "reference", False, 200)
    record_signoff(order, user, row, decision, remarks, reference)
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if t.action == "external_signoff" and t.target_id == row.id:
            t.status = "DONE"
            t.completed_at = utcnow()
    db.session.flush()
    if decision == "RETURNED":
        app.status = "RETURNED"
        order.status = "EXTERNAL_RETURNED"
        finish(order, app, "CANCELLED")
    elif all(r.status == "CONFIRMED" for r in signatures(order, app)):
        app.status = "READY"
        order.status = "EXTERNAL_READY"
        finish(order, app)
    if app.status == "RETURNED":
        owner_task(order, app, "external_review", "外購申請退回：核對原因及修訂需求")
    if app.status == "READY":
        owner_task(order, app, "external_submit", "必要簽回已完成：提交外購申請")
    order.version += 1
    iq.notify(
        order,
        [order.creator_id],
        f"外購申請收到簽回 {order.number}",
        f"{user.display_name} 已"
        + ("確認" if decision == "CONFIRMED" else "退回")
        + "石料申購。",
    )


def can_recall_sign(order, user, app, row):
    return bool(
        app
        and app.status in {"SIGNING", "READY", "RETURNED"}
        and order.status in {"EXTERNAL_SIGNING", "EXTERNAL_READY", "EXTERNAL_RETURNED"}
        and not row.data.get("source_reply_id")
        and row.status in {"CONFIRMED", "RETURNED"}
        and row.data.get("signed_by") == user.id
        and member(order, user, row.data["room"])
    )


def recall_sign(order, user, data):
    from . import inquiries as iq

    app = application(order)
    row = next(
        (r for r in signatures(order, app) if r.id == data.get("signoff_id")), None
    )
    if not row:
        fail("找不到本申請的簽回項目", 404)
    if not can_recall_sign(order, user, app, row):
        fail("只有原簽回人可在外購申請提交前撤回本人簽回", 409)
    old = deepcopy(row.data)
    row.data = {
        **row.data,
        "draft": {
            "decision": row.status,
            "verified": True,
            "remarks": row.data.get("remarks", ""),
            "reference": row.data.get("reference", ""),
        },
    }
    row.status = "PENDING"
    row.data = {
        k: v for k, v in row.data.items() if k not in {"signed_by", "signed_at"}
    }
    finish(order, app, "CANCELLED")
    app.status = (
        "RETURNED"
        if any(r.status == "RETURNED" for r in signatures(order, app))
        else "SIGNING"
    )
    order.status = (
        "EXTERNAL_RETURNED" if app.status == "RETURNED" else "EXTERNAL_SIGNING"
    )
    if app.status == "SIGNING":
        pending = {r.id for r in signatures(order, app) if r.status == "PENDING"}
        for task in rows(WorkTask, order_id=order.id):
            if task.action == "external_signoff" and task.target_id in pending:
                task.status = "OPEN"
                task.completed_at = None
    else:
        owner_task(order, app, "external_review", "外購申請退回：核對原因及修訂需求")
    order.version += 1
    iq.log(order, user, "EXTERNAL_RECALL_SIGN", {"signoff_id": row.id, "previous": old})
    iq.notify(
        order,
        [order.creator_id],
        f"外購簽回已撤回 {order.number}",
        "原簽回人已撤回簽回，待重新確認。",
    )


def remind(order, user, data):
    from . import inquiries as iq

    iq.owner(order, user)
    app = application(order)
    if not app or app.status != "SIGNING":
        fail("目前沒有待催回的外購簽回", 409)
    room = text(data, "room")
    if not any(
        r.data["room"] == room and r.status == "PENDING" for r in signatures(order, app)
    ):
        fail("此石房沒有待簽回項目", 409)
    users = [u for u in iq.recipients(order, room) if member(order, u, room)]
    if not users:
        fail("本石房沒有有效接收人，請Admin檢查", 409)
    from .task_notifications import send_reminder

    send_reminder(
        order,
        user,
        [u.id for u in users],
        f"外購簽回催單 {order.number}",
        "請核對未簽回的石料申購明細。",
        action="external_signoff",
        target=app.id,
        room=room,
        expected_version=data.get("expected_version"),
    )
    order.version += 1
    iq.log(order, user, "EXTERNAL_REMIND", {"room": room})


def submit(order, user, data):
    from . import inquiries as iq, internal_sourcing as internal

    iq.owner(order, user)
    app = application(order)
    reused = bool(app and app.data.get("reuse_room_checks"))
    if (
        not app
        or app.status != "READY"
        or (
            not reused
            and (
                not signatures(order, app)
                or any(r.status != "CONFIRMED" for r in signatures(order, app))
            )
        )
    ):
        fail("必要石房尚未全部確認，禁止提交外購申請", 409)
    origin = text(data, "origin", False)
    remarks = text(data, "remarks", False)
    if origin and origin not in {"MAINLAND", "HK", "OVERSEAS"}:
        fail("請選擇採購來源")
    state = {s["line_id"]: s["gap"] for s in iq.coverage(order)}
    groups = defaultdict(list)
    for item in app.data["items"]:
        if number(state[item["id"]], True) != number(item["gap"]):
            fail("缺口已改變，請撤回重提並重新簽回", 409)
        line = next(
            order_line for order_line in iq.lines(order) if order_line.id == item["id"]
        )
        role = (
            "BUYER_CRYSTAL"
            if line.stone_type.upper() in internal.ROLE_STONES
            else BUYERS.get(line.category)
        )
        uid = order.policy.get("buyer_routes", {}).get(role)
        target = db.session.get(User, uid) if uid else None
        if (
            not target
            or not target.is_active
            or admin(target)
            or not case_account_matches(order, target)
            or not any(b.role == role for b in bindings(target))
        ):
            fail("此石種缺少有效同套組買手，請Admin配置：" + line.stone_type, 409)
        line.buyer_id = uid
        grant(order, target, role)
        groups[uid].append(item)
    packets = []
    finish(order, app)
    for uid, items in groups.items():
        packet = OrderPacket(
            order_id=order.id,
            buyer_id=uid,
            status="QUOTATION",
            data={
                "quantities": {i["id"]: i["gap"] for i in items},
                "choices": {},
                "history": [],
                "origin": origin,
                "application_id": app.id,
            },
        )
        db.session.add(packet)
        db.session.flush()
        packets.append(packet.id)
        db.session.add(
            WorkTask(
                order_id=order.id,
                user_id=uid,
                token=f"external:{app.id}:quote:{uid}:{packet.id}",
                action="external_quote",
                target_id=packet.id,
                room="",
                label="石房簽回完成：確認銷售賣價及詢價選商",
                status="OPEN",
            )
        )
        iq.notify(
            order,
            [uid],
            f"外購申請已提交，待詢價 {order.number}",
            "必要石房已完成簽回，請接收本人負責的採購明細。",
        )
    app.status = "SUBMITTED"
    app.data = {
        **app.data,
        "submitted_at": utcnow().isoformat(),
        "submitted_by": user.id,
        "packet_ids": packets,
        "origin": origin,
        "submission_remarks": remarks,
    }
    order.status = "QUOTATION_READY"
    order.version += 1
    iq.log(
        order,
        user,
        "EXTERNAL_SUBMIT",
        {
            "application_id": app.id,
            "remarks": remarks,
            "packet_ids": packets,
            "items": app.data["items"],
        },
    )


def can_recall_submission(order, app):
    packets = rows(OrderPacket, order_id=order.id)
    active = [p for p in packets if app and p.id in app.data.get("packet_ids", [])]
    return bool(
        app
        and app.status == "SUBMITTED"
        and order.status == "QUOTATION_READY"
        and active
        and all(
            p.status == "QUOTATION" and not p.data.get("quotation_started_at")
            for p in active
        )
    )


def recall_submission(order, user, data):
    from . import inquiries as iq, submission_reviews as reviews

    iq.owner(order, user)
    app = application(order)
    if not can_recall_submission(order, app):
        fail("買手已開始詢價或流程已推進，不能撤回外購提交", 409)
    packet_ids = app.data["packet_ids"]
    for packet in rows(OrderPacket, order_id=order.id):
        if packet.id in packet_ids:
            packet.status = "WITHDRAWN"
            packet.data = {
                **packet.data,
                "withdrawn_application_id": app.id,
                "application_id": None,
            }
    finish(order, app, "CANCELLED")
    app.status = "READY"
    order.status = "EXTERNAL_READY"
    owner_task(order, app, "external_submit", "必要簽回已完成：提交外購申請")
    reviews.remember(
        order,
        user,
        "external-submit",
        {
            "origin": app.data["origin"],
            "remarks": app.data.get("submission_remarks", app.data.get("remarks", "")),
        },
    )
    order.version += 1
    iq.log(
        order,
        user,
        "EXTERNAL_RECALL_SUBMISSION",
        {"application_id": app.id, "packet_ids": packet_ids},
    )


def can_start_application(order, mine, app):
    from . import inquiries as iq

    return (
        mine
        and not app
        and returned(order)
        and (direct_diamond(order) or bool(order.data.get("internal_started")))
        and any(number(s["gap"], True) > 0 for s in iq.coverage(order))
    )


def public(order, user, review=False):
    from .external_revisions import can_edit

    app = application(order)
    mine = order.creator_id == user.id and not admin(user)
    signs = signatures(order, app)
    is_visible = review or mine or admin(user) or visible(order, user)
    if not is_visible:
        return None
    values = []
    for r in signs:
        signer = (
            db.session.get(User, r.data.get("signed_by"))
            if r.data.get("signed_by")
            else None
        )
        values.append(
            dict(
                serialize(r),
                handlers=[
                    u.display_name
                    for u in db.session.scalars(
                        db.select(User).where(User.is_active.is_(True))
                    )
                    if member(order, u, r.data["room"])
                ],
                signer=signer.display_name if signer else None,
                is_my_room=member(order, user, r.data["room"])
                or r.data.get("signed_by") == user.id,
                can_recall=can_recall_sign(order, user, app, r),
                can_sign=app.status == "SIGNING"
                and r.status == "PENDING"
                and member(order, user, r.data["room"]),
            )
        )
    recalled = next(
        (
            r
            for r in reversed(
                rows(WorkResource, order_id=order.id, kind="EXTERNAL_APPLICATION")
            )
            if r.data.get("round") == order.data.get("round")
            and r.status == "SUPERSEDED"
        ),
        None,
    )
    return {
        "application": serialize(app) if app else None,
        "signatures": values,
        "can_amend": mine and can_edit(order),
        "request_draft": {"remarks": recalled.data.get("remarks", "")}
        if mine and not app and recalled
        else {},
        "direct_diamond": direct_diamond(order),
        "can_start": can_start_application(order, mine, app),
        "can_recall_submission": mine and can_recall_submission(order, app),
        "can_submit": mine and bool(app and app.status == "READY"),
        "can_revise": mine and can_revise(order),
        "can_discard": mine and can_revise(order),
        "can_recall_application": mine
        and bool(
            app
            and app.status == "SIGNING"
            and all(r.status == "PENDING" for r in signs)
        ),
        "can_remind": mine and bool(app and app.status == "SIGNING"),
    }


def recall(order, user, data):
    from . import inquiries as iq

    iq.owner(order, user)
    app = application(order)
    if (
        not app
        or app.status != "SIGNING"
        or any(r.status != "PENDING" for r in signatures(order, app))
    ):
        fail("石房已開始簽回或申請已流轉，不能撤回；請待簽回返回", 409)
    reason = text(data, "remarks")
    app.status = "SUPERSEDED"
    finish(order, app, "CANCELLED")
    order.status = "INQUIRY_TO_PURCHASE"
    order.version += 1
    iq.log(order, user, "EXTERNAL_RECALL", {"remarks": reason})


def progress(order):
    from . import inquiries as iq, internal_sourcing as internal
    from .combined_settlement import record as combined_record

    group = combined_record(order)
    if group:
        nodes = [
            "石房核查",
            "正常询价及批准",
            "实际收货人验收",
            "各PO确认合并",
            "填写原票资料",
            "差异核对",
            "验收结单",
        ]
        index = {
            "CONSENT": 3,
            "DRAFT": 4,
            "PENDING_CONFIRMATION": 5,
            "READY": 5,
            "CLOSED": 6,
        }.get(group.status, 3)
        detail = (
            "原单差异待确认，保留原值，尚未结单"
            if group.status == "PENDING_CONFIRMATION"
            else nodes[index]
        )
        return {
            "nodes": nodes,
            "current": index,
            "percent": 100 if group.status == "CLOSED" else round(index / 6 * 90),
            "detail": detail,
        }
    done = len(iq.completed_rooms(order))
    total = len(order.data.get("query_rooms", []))
    app = application(order)
    if app and app.data.get("reuse_room_checks"):
        from .diamond_case import mandate

        m = mandate(order)
        nodes = [
            "建立需求",
            "石房具名核查",
            "確認外購並派買手",
            "詢價／指定採購",
            "老闆指定批准",
            "LF 收退貨及分石",
            "發票結算",
            "發起人驗收結單",
        ]
        if m:
            if m.data.get("online_approval_skipped"):
                nodes[4] = "發起人代錄線下指定（跳過線上審批）"
            current = (
                7
                if order.status == "CLOSED_PURCHASE"
                else 6
                if order.status
                in {
                    "STEP6_COMPLETE",
                    "INVOICE_PROCESSING",
                    "INVOICE_HK_REVIEW",
                    "INVOICE_HK_REWORK",
                }
                else 5
                if m.status == "APPROVED"
                else 4
                if m.status == "PENDING"
                else 3
            )
            return {
                "nodes": nodes,
                "current": current,
                "percent": round(current / 7 * 100),
                "detail": nodes[current],
            }
    nodes = ["儲存工單", "正式提交", "石房查詢", "配石確認"]
    if internal.started(order):
        nodes.append("具名核查／內調交收")
    if app:
        nodes += ["外購申請派發", "必要石房簽回", "發起人提交外購", "待詢價"]
        current = (
            len(nodes) - 1
            if app.status == "SUBMITTED"
            else len(nodes) - 2
            if app.status == "READY"
            else len(nodes) - 3
        )
        signs = signatures(order, app)
        detail = (
            f"{sum(r.status == 'CONFIRMED' for r in signs)}/{len(signs)} 項簽回完成"
        )
        if app.status == "RETURNED":
            detail = "簽回退回，請由發起人局部修訂並重新送簽"
        if app.status == "REVISING":
            detail = "發起人局部修訂中；前段核查保留，受影響項目須重新簽回"
        if app.status == "SUBMITTED":
            from .inquiry_quotations import packets

            values = packets(order)
            ready = sum(p.status == "PRICED" for p in values)
            nodes += ["銷售賣價確認／詢價比較", "經辦回交價格", "發起人核對／打印送審"]
            current = (
                len(nodes) - 1
                if order.status in {"QUOTATION_REVIEW", "PRE_APPROVAL_READY"}
                else len(nodes) - 2
                if ready
                else len(nodes) - 3
                if order.status == "QUOTING"
                else len(nodes) - 4
            )
            detail = (
                "發起人已核對，可打印送審批主管審批；尚未取得採購批准"
                if order.status == "PRE_APPROVAL_READY"
                else f"{ready}/{len(values)} 份詢價資料已回交"
            )
            from . import inquiry_approvals as approval

            if approval.documents(order) or order.status == "PRE_APPROVAL_READY":
                nodes += approval.stage_names(order) + ["同版工單兩級批准"]
                completed = sum(
                    approval.valid(approval.current(order, p, "A"), p)
                    and approval.valid(approval.current(order, p, "B"), p)
                    for p in values
                )
                if order.status == "PURCHASE_AUTHORIZED":
                    current = len(nodes) - 1
                    detail = "所有訂購子單 兩級同版本已批准，可進入正式採購"
                elif (
                    order.status in approval.STAGES
                    or order.status == "PRE_APPROVAL_READY"
                ):
                    current = (
                        len(nodes) - 2
                        if all(
                            approval.valid(approval.current(order, p, "A"), p)
                            for p in values
                        )
                        else len(nodes) - 3
                    )
                    detail = (
                        f"{completed}/{len(values)} 份訂購子單兩級審批完成；尚未取得採購批准"
                        + (
                            "；退回原經辦修訂，須重新送審批主管審批"
                            if order.status == "APPROVAL_RETURNED"
                            else ""
                        )
                    )
    else:
        nodes.append(
            "非外購結案"
            if all(s["fully_covered"] for s in iq.coverage(order))
            else "缺口處理"
        )
        current = (
            0
            if order.status in {"DRAFT", "WITHDRAWN", "REVISION_DRAFT"}
            else 2
            if done < total
            else len(nodes) - 2
            if not returned(order)
            else len(nodes) - 1
        )
        detail = f"{done}/{total} 石房已回覆"
    if order.status == "CLOSED_STOCK":
        nodes = ["石房查詢", "配石／內調交收", "非外購結案", "電子存單"]
        current = 3
        detail = "工單已辦結，電子存單可供查閱"
    from . import inquiry_fulfilment as fulfilment

    if fulfilment.records(order):
        nodes += [
            "正式購買／送貨",
            "石房驗收／上石",
            "收發入倉",
            "選石／同批退貨",
            "核對留用量／待開票",
        ]
        bs = fulfilment.batches(order)
        finished = sum(b.status == "SETTLED" for b in bs)
        rank = {
            "BUYER_TRANSPORT": 0,
            "IN_TRANSIT": 1,
            "DIFFERENCE": 1,
            "IDENTIFY": 1,
            "WAREHOUSE": 2,
            "SELECTING": 3,
            "RETURN_PENDING": 3,
            "RETURN_SENT": 3,
            "NO_RETURN": 3,
            "SETTLE": 4,
            "BUYER_BATCH_REVIEW": 4,
            "SETTLED": 4,
        }
        all_sent = all(
            all(number(v, True) == 0 for v in fulfilment.quantities(order, p).values())
            for p in values
        )
        index = min((rank[b.status] for b in bs), default=0) if all_sent else 0
        current = len(nodes) - 5 + index
        detail = f"{finished}/{len(bs)} 批已核對留用量；" + (
            "Step 6 完成，待後續開票流程"
            if order.status == "STEP6_COMPLETE"
            else "請依各批次節點處理；選石從實收日起約30–60天"
        )
    from . import inquiry_billing as billing

    bill = billing.root(order)
    if bill and bill.data.get("workflow") == "BUYER_OFFLINE":
        nodes += ["買手核對線下單據及發票", "買手正式結單並歸檔"]
        current = (
            len(nodes)
            - 2
            + int(bill.status in billing.FINAL_BUYER_STATES or bill.status == "CLOSED")
        )
        detail = billing.LABELS[bill.status]
    elif bill and billing.simplified(order):
        nodes += [
            "發起人通知買手開票",
            "買手通知開票",
            "收票员 登記發票",
            "核票员 核對／自動關單",
        ]
        offset = (
            0
            if bill.status == "REQUEST_INVOICE"
            else 1
            if bill.status == "BUYER_NOTIFY"
            else 2
            + int(
                bill.status in {"FINAL_CHECK", "CLOSED"}
                or any(
                    i.status in {"VERIFY", "VERIFIED"} for i in billing.invoices(order)
                )
            )
        )
        current = len(nodes) - 4 + offset
        detail = "逐票核對；全部留用量核銷及發票齊備後自動關單"
    elif bill:
        nodes += [
            "通知開票",
            "收票员收票／核票员帶廠",
            "發票登記／工廠核對",
            "香港現場核對",
            "最終確認／歸檔",
        ]
        offset = {
            "NOTIFY": 0,
            "RECEIVING": 1,
            "HK_REVIEW": 3,
            "HK_REWORK": 3,
            "HK_CONFIRM": 4,
            "CLOSED": 4,
        }[bill.status]
        if bill.status == "RECEIVING" and any(
            i.status in {"REGISTER", "VERIFY", "RETURNED", "VERIFIED"}
            for i in billing.invoices(order)
        ):
            offset = 2
        current = len(nodes) - 5 + offset
        detail = (
            billing.LABELS[bill.status] + "；付款帳期從發票日期起算，財務處理線下進行"
        )
    return {
        "nodes": nodes,
        "current": current,
        "percent": 100
        if order.status in {"CLOSED_STOCK", "STEP6_COMPLETE", "CLOSED_PURCHASE"}
        else min(95, round(current / max(1, len(nodes) - 1) * 100)),
        "detail": detail,
    }
