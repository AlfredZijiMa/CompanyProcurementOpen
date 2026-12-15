"""Step 5: two separate, version-bound documents and personal whole-packet decisions.

Email remains outside the system. References record that exchange; no email is
sent and no uploaded signature is substituted for the actual approver's account.
"""

from copy import deepcopy
from datetime import timedelta, datetime, timezone
from uuid import uuid4
from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkResource, WorkTask, WorkGrant, OrderPacket, utcnow
from .prd_v1 import (
    rows,
    admin,
    bindings,
    live,
    case_account_matches,
    text,
    fail,
    digest,
    serialize,
)
from . import inquiry_quotations as q

STAGES = {"APPROVAL_IN_PROGRESS", "APPROVAL_RETURNED", "PURCHASE_AUTHORIZED"}
ROLES = {"A": "FINAL_APPROVER", "B": "BOSS_APPROVER"}
LABELS = {"A": "審批主管預審", "B": "老闆審批確認"}
LEGACY_ROLES = {"A": "BOSS_APPROVER", "B": "FINAL_APPROVER"}
LEGACY_LABELS = {"A": "老闆預審", "B": "審批主管審批"}
APPROVAL_ORDER = "REVIEWER_THEN_BOSS"


def legacy(order, packet):
    return bool(
        packet
        and any(
            d.data["revision"] == packet.revision
            and d.data.get("approval_order") != APPROVAL_ORDER
            for d in documents(order, packet)
        )
    )


def labels(order, packet):
    return LEGACY_LABELS if legacy(order, packet) else LABELS


def stage_names(order):
    variants = {tuple(labels(order, p).values()) for p in q.packets(order)}
    return (
        list(next(iter(variants))) if len(variants) == 1 else ["首級審批", "第二級審批"]
    )


def document_label(document):
    return (
        LABELS
        if document.data.get("approval_order") == APPROVAL_ORDER
        else LEGACY_LABELS
    )[document.data["stage"]]


def audit_log(order, user, action, data):
    packet = (
        db.session.get(OrderPacket, data.get("packet_id"))
        if data.get("packet_id")
        else None
    )
    if packet and data.get("stage") in LABELS:
        data = {**data, "approval_label": labels(order, packet)[data["stage"]]}
    q.log(order, user, action, data)


def documents(order, packet=None):
    return [
        r
        for r in rows(WorkResource, order_id=order.id, kind="INQUIRY_APPROVAL")
        if packet is None or r.packet_id == packet.id
    ]


def current(order, packet, stage):
    return next(
        (
            r
            for r in reversed(documents(order, packet))
            if r.data["revision"] == packet.revision
            and r.data["stage"] == stage
            and r.status != "WITHDRAWN"
        ),
        None,
    )


def valid(document, packet):
    if (
        not document
        or document.status != "APPROVED"
        or document.data["revision"] != packet.revision
    ):
        return False
    if digest(document.data["snapshot"]) != document.data["snapshot_hash"]:
        return False
    if document.data["snapshot_hash"] == packet.snapshot_hash:
        return True
    # Final supplier choice may differ, but the first approver's signed evidence
    # stays immutable. Validate the exact submitted-to-final snapshot chain.
    if (
        document.data.get("stage") == "A"
        and document.data.get("approval_order") == APPROVAL_ORDER
    ):
        final = next(
            (
                d
                for d in rows(
                    WorkResource,
                    order_id=packet.order_id,
                    packet_id=packet.id,
                    kind="INQUIRY_APPROVAL",
                )
                if d.status == "APPROVED"
                and d.data.get("stage") == "B"
                and d.data.get("revision") == packet.revision
                and d.data.get("previous_document_id") == document.id
            ),
            None,
        )
        return bool(
            final
            and final.data.get("approval_order") == APPROVAL_ORDER
            and final.data.get("submitted_snapshot_hash")
            == document.data["snapshot_hash"]
            and final.data.get("submitted_snapshot") == document.data["snapshot"]
            and final.data.get("snapshot_hash") == packet.snapshot_hash
            and digest(final.data["snapshot"]) == packet.snapshot_hash
        )
    return False


def approver(order, stage, packet=None):
    role = (LEGACY_ROLES if legacy(order, packet) else ROLES)[stage]
    uid = order.policy.get("boss_id" if role == "BOSS_APPROVER" else "final_id")
    user = db.session.get(User, uid) if uid else None
    if (
        not user
        or admin(user)
        or not user.is_active
        or not case_account_matches(order, user)
        or not any(b.role == role for b in bindings(user))
    ):
        fail(
            "缺少有效的同套組具名審批人，請管理員核對工單審批配置："
            + labels(order, packet)[stage],
            409,
        )
    return user


def assigned(order, user, document):
    role = (
        (
            ROLES
            if document and document.data.get("approval_order") == APPROVAL_ORDER
            else LEGACY_ROLES
        ).get(document.data["stage"])
        if document
        else None
    )
    return bool(
        document
        and not admin(user)
        and user.is_active
        and case_account_matches(order, user)
        and document.data["approver_id"] == user.id
        and any(b.role == role for b in bindings(user))
        and any(
            g.role == role and live(g)
            for g in rows(WorkGrant, order_id=order.id, user_id=user.id)
        )
    )


def reader(order, user):
    return any(assigned(order, user, d) for d in documents(order))


def checked_packet(order, data):
    if order.status not in q.STAGES | STAGES:
        fail("目前不能處理送審資料", 409)
    q.upstream(order)
    packet = next((p for p in q.packets(order) if p.id == data.get("packet_id")), None)
    if (
        not packet
        or packet.status != "PRICED"
        or not packet.snapshot
        or digest(packet.snapshot) != packet.snapshot_hash
    ):
        fail("詢價資料尚未完成或版本已失效，請重新核對", 409)
    # A/B must cover the very same items, quantities, specifications and choices.
    frozen = {line["item"]["id"]: line for line in packet.snapshot["lines"]}
    if set(frozen) != set(packet.data["quantities"]) or any(
        frozen[line.id]["item"] != serialize(line)
        or frozen[line.id]["quantity"] != packet.data["quantities"][line.id]
        or frozen[line.id]["choice"] != packet.data.get("choices", {}).get(line.id)
        for line in q.items(order, packet)
    ):
        fail("石料、數量或價格已改變，原審批版本不可繼續使用", 409)
    return packet


def finish(order, packet, status="DONE"):
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if t.target_id == packet.id and t.action.startswith("approval_"):
            t.status = status
            t.completed_at = utcnow()


def task(order, packet, user_id, action, label):
    db.session.add(
        WorkTask(
            order_id=order.id,
            user_id=user_id,
            action=action,
            target_id=packet.id,
            room="",
            token=f"{action}:{packet.id}:{packet.revision}:{uuid4().hex}",
            label=label,
            status="OPEN",
        )
    )


def quotation_ready(order):
    from .quotation_table import ready

    return bool(order.data.get("quotation_confirmed_at")) or ready(order)


def prepare_tasks(order):
    for packet in q.packets(order):
        if current(order, packet, "A") is None:
            finish(order, packet, "CANCELLED")
            task(
                order,
                packet,
                packet.buyer_id,
                "approval_submit_a",
                "價格核對完成：提交工單申請表給審批主管預審",
            )


def update_status(order):
    packets = q.packets(order)
    if any(p.status == "QUOTATION" for p in packets):
        order.status = "QUOTING"
    elif any(
        d and d.status == "RETURNED"
        for p in packets
        for d in (current(order, p, "A"), current(order, p, "B"))
    ):
        order.status = "APPROVAL_RETURNED"
    elif packets and all(
        valid(current(order, p, "A"), p) and valid(current(order, p, "B"), p)
        for p in packets
    ):
        order.status = "PURCHASE_AUTHORIZED"
    elif any(current(order, p, "A") for p in packets):
        order.status = "APPROVAL_IN_PROGRESS"
    else:
        order.status = "PRE_APPROVAL_READY"


def clean(data, fields):
    if set(data) - {"packet_id", "expected_version"} - set(fields):
        fail("包含此審批操作不接受的欄位")


def submit(order, user, data):
    clean(data, {"stage", "reference", "remarks"})
    packet = checked_packet(order, data)
    if not q.assigned(order, user, packet):
        fail("僅本子單指定經辦可送審", 403)
    if order.status not in {
        "PRE_APPROVAL_READY",
        "APPROVAL_IN_PROGRESS",
        "APPROVAL_RETURNED",
    }:
        fail("請先由發起人完成全部詢價核對", 409)
    stage = text(data, "stage")
    if stage not in ROLES:
        fail("審批階段不正確")
    if stage == "A" and not quotation_ready(order):
        fail("須先由發起人確認本輪詢價資料", 409)
    if current(order, packet, stage):
        fail("本版已送審；退回資料須修訂後重新送審批主管預審", 409)
    a = current(order, packet, "A")
    if stage == "B" and not valid(a, packet):
        fail("第二級審批前必須取得同版工單的首級批准", 409)
    target = approver(order, stage, packet)
    # Do not allow either document to be self-approved or the same person to do A/B.
    boss, final = approver(order, "A", packet), approver(order, "B", packet)
    if boss.id == final.id or user.id in {boss.id, final.id}:
        fail("經辦、審批主管及老闆須為獨立具名帳號", 409)
    from .external_applications import grant
    from .inquiries import notify

    grant(order, target, (LEGACY_ROLES if legacy(order, packet) else ROLES)[stage])
    reference, remarks = (
        text(data, "reference", False, 500),
        text(data, "remarks", False),
    )
    if stage == "A" and packet.data.get("simple_quotation"):
        # A pending submission from an older client may still carry a manual price.
        snapshot = deepcopy(packet.snapshot)
        for line in snapshot["lines"]:
            line["choice"] = q.formula_choice(order, line["choice"])
        packet.data = {
            **packet.data,
            "choices": {
                line["item"]["id"]: line["choice"] for line in snapshot["lines"]
            },
        }
        packet.snapshot = snapshot
        packet.snapshot_hash = digest(snapshot)
    document = WorkResource(
        order_id=order.id,
        packet_id=packet.id,
        kind="INQUIRY_APPROVAL",
        status="PENDING",
        actor_id=user.id,
        data={
            "approval_order": "BOSS_THEN_REVIEWER"
            if legacy(order, packet)
            else APPROVAL_ORDER,
            "stage": stage,
            "revision": packet.revision,
            "snapshot": deepcopy(packet.snapshot),
            "snapshot_hash": packet.snapshot_hash,
            "document_title": "工單申請表｜" + labels(order, packet)[stage],
            "document_number": f"{order.number}-{packet.id[:8]}-R{packet.revision}-{stage}",
            "previous_document_id": a.id if stage == "B" else None,
            "approver_id": target.id,
            "approver_name": target.display_name,
            "submitted_name": user.display_name,
            "submitted_at": utcnow().isoformat(),
            "reference": reference,
            "remarks": remarks,
        },
    )
    db.session.add(document)
    db.session.flush()
    finish(order, packet)
    task(
        order,
        packet,
        target.id,
        "approval_a" if stage == "A" else "approval_b",
        labels(order, packet)[stage] + "：核對整張訂購子單",
    )
    update_status(order)
    notify(
        order,
        [target.id],
        labels(order, packet)[stage] + "待處理 " + order.number,
        user.display_name + "已提交本版訂購文件，請核對並具名確認。",
    )
    audit_log(
        order,
        user,
        "APPROVAL_SUBMIT",
        {
            "packet_id": packet.id,
            "stage": stage,
            "document_number": document.data["document_number"],
            "reference": reference,
            "remarks": remarks,
        },
    )


def document_for(order, user, data):
    packet = checked_packet(order, data)
    stage = data.get("stage")
    if stage not in ROLES:
        fail("審批階段不正確")
    document = current(order, packet, stage)
    if not assigned(order, user, document):
        fail("僅此份文件指定審批人可處理，管理員不能代簽", 403)
    if (
        document.status != "PENDING"
        or document.data["snapshot_hash"] != packet.snapshot_hash
        or digest(document.data["snapshot"]) != packet.snapshot_hash
    ):
        fail("此文件已處理或資料版本已失效", 409)
    if stage == "B" and not valid(current(order, packet, "A"), packet):
        fail("欠缺同版首級審批批准", 409)
    return packet, document


def active_claim(document):
    expiry = document.data.get("claim_expires_at")
    return bool(
        expiry
        and datetime.fromisoformat(expiry).replace(tzinfo=timezone.utc) > utcnow()
    )


def start(order, user, data):
    clean(data, {"stage"})
    packet, document = document_for(order, user, data)
    if active_claim(document):
        fail("已開始處理，請使用目前頁面；舊頁請重新整理", 409)
    now = utcnow()
    document.data = {
        **document.data,
        "started_at": document.data.get("started_at") or now.isoformat(),
        "claim_token": uuid4().hex,
        "claim_expires_at": (now + timedelta(hours=24)).isoformat(),
    }
    audit_log(
        order,
        user,
        "APPROVAL_START",
        {
            "packet_id": packet.id,
            "stage": data["stage"],
            "remarks": "本人開始核對整張訂購子單，處理資格有效24小時",
        },
    )


def forward_to_boss(order, packet, source, actor):
    """Create the final approval from Reviewer's exact approved snapshot, once."""
    if source.data.get("approval_order") != APPROVAL_ORDER or not valid(source, packet):
        fail("審批主管同版審批尚未通過，不能自動送交老闆", 409)
    existing = current(order, packet, "B")
    if existing:
        return existing
    target = approver(order, "B", packet)
    if target.id in {packet.buyer_id, source.data["approver_id"]}:
        fail("經辦、審批主管及老闆須為獨立具名帳號", 409)
    from .external_applications import grant
    from .inquiries import notify

    grant(order, target, ROLES["B"])
    document = WorkResource(
        order_id=order.id,
        packet_id=packet.id,
        kind="INQUIRY_APPROVAL",
        status="PENDING",
        actor_id=actor.id,
        data={
            "approval_order": APPROVAL_ORDER,
            "stage": "B",
            "revision": packet.revision,
            "snapshot": deepcopy(packet.snapshot),
            "snapshot_hash": packet.snapshot_hash,
            "document_title": "工單申請表｜" + LABELS["B"],
            "document_number": f"{order.number}-{packet.id[:8]}-R{packet.revision}-B",
            "previous_document_id": source.id,
            "auto_forwarded": True,
            "approver_id": target.id,
            "approver_name": target.display_name,
            "submitted_name": "系統自動轉交（審批主管已批准）",
            "submitted_at": utcnow().isoformat(),
            "reference": "",
            "remarks": "審批主管同版審批通過後自動送交老闆最終確認",
        },
    )
    db.session.add(document)
    db.session.flush()
    finish(order, packet, "CANCELLED")
    task(order, packet, target.id, "approval_b", LABELS["B"] + "：核對整張訂購子單")
    notify(
        order,
        [target.id],
        LABELS["B"] + "待處理 " + order.number,
        "審批主管已批准，本版工單已自動送交，請核對並確認。",
    )
    audit_log(
        order,
        actor,
        "APPROVAL_AUTO_FORWARD",
        {
            "packet_id": packet.id,
            "stage": "B",
            "previous_document_id": source.id,
            "document_id": document.id,
            "snapshot_hash": packet.snapshot_hash,
        },
    )
    update_status(order)
    return document


def decision(order, user, data):
    clean(
        data,
        {
            "stage",
            "decision",
            "remarks",
            "reference",
            "claim_token",
            "supplier_selections",
            "new_supplier_quotes",
            "removed_supplier_quotes",
        },
    )
    packet, document = document_for(order, user, data)
    if (
        not active_claim(document)
        or not data.get("claim_token")
        or data["claim_token"] != document.data.get("claim_token")
    ):
        fail("請先確認開始處理；處理資格已過期時須重新認領，舊頁不可提交", 409)
    result = data.get("decision")
    if result not in {"APPROVED", "RETURNED"}:
        fail("請選擇整張批准或退回")
    remarks, reference = text(data, "remarks"), text(data, "reference", limit=500)
    if result == "APPROVED":
        from .approval_suppliers import select

        select(
            order,
            packet,
            document,
            user,
            data.get("supplier_selections"),
            data.get("new_supplier_quotes"),
            data.get("removed_supplier_quotes"),
        )
    document.status = result
    document.data = {
        **document.data,
        "decision_by": user.id,
        "decision_name": user.display_name,
        "decision_at": utcnow().isoformat(),
        "decision_reference": reference,
        "decision_remarks": remarks,
    }
    finish(order, packet)
    from .inquiries import notify

    if result == "RETURNED":
        task(
            order,
            packet,
            packet.buyer_id,
            "approval_revise",
            "審批退回：修訂並重新送審批主管預審",
        )
        order.status = "APPROVAL_RETURNED"
    elif data["stage"] == "A":
        if document.data.get("approval_order") == APPROVAL_ORDER:
            forward_to_boss(order, packet, document, user)
        else:
            task(
                order,
                packet,
                packet.buyer_id,
                "approval_submit_b",
                labels(order, packet)["A"]
                + "已批准：提交同版工單給"
                + labels(order, packet)["B"],
            )
    update_status(order)
    notify(
        order,
        list({packet.buyer_id, order.creator_id}),
        labels(order, packet)[data["stage"]]
        + ("已批准 " if result == "APPROVED" else "退回修訂 ")
        + order.number,
        remarks,
    )
    if order.status == "PURCHASE_AUTHORIZED":
        from .inquiry_fulfilment import prepare

        prepare(order)
    audit_log(
        order,
        user,
        "APPROVAL_DECISION",
        {
            "packet_id": packet.id,
            "stage": data["stage"],
            "decision": result,
            "document_number": document.data["document_number"],
            "snapshot_hash": packet.snapshot_hash,
            "approval_label": document_label(document),
            "reference": reference,
            "remarks": remarks,
        },
    )


def quick_decision(order, user, data):
    """One atomic personal decision on the exact A/B document previewed."""
    clean(
        data,
        {
            "stage",
            "document_id",
            "decision",
            "remarks",
            "supplier_selections",
            "new_supplier_quotes",
            "removed_supplier_quotes",
        },
    )
    stage = data.get("stage")
    if stage not in ROLES:
        fail("審批階段不正確", 403)
    packet, document = document_for(order, user, data)
    if document.id != data.get("document_id"):
        fail("送審版本已改變，請重新預覽", 409)
    if data.get("decision") not in {"APPROVED", "RETURNED"}:
        fail("請選擇整張批准或退回")
    if not active_claim(document):
        start(order, user, {"packet_id": packet.id, "stage": stage})
    decision(
        order,
        user,
        {
            "packet_id": packet.id,
            "stage": stage,
            "claim_token": document.data["claim_token"],
            "decision": data["decision"],
            "supplier_selections": data.get("supplier_selections"),
            "new_supplier_quotes": data.get("new_supplier_quotes"),
            "removed_supplier_quotes": data.get("removed_supplier_quotes"),
            "remarks": text(data, "remarks", required=False)
            or (
                "整張訂購單批准"
                if data["decision"] == "APPROVED"
                else "整張訂購單退回，請經辦重新核對"
            ),
            "reference": "系統內快捷審批 · " + document.data["document_number"],
        },
    )


def revise(order, user, data):
    clean(data, {"remarks"})
    packet = checked_packet(order, data)
    if not q.assigned(order, user, packet):
        fail("僅本子單原經辦可修訂", 403)
    if not any(
        d and d.status == "RETURNED"
        for d in [current(order, packet, "A"), current(order, packet, "B")]
    ):
        fail("僅退回的審批文件可開啟修訂；已批准不可直接修改", 409)
    remarks = text(data, "remarks")
    history = deepcopy(packet.data.get("history", [])) + [
        {
            "revision": packet.revision,
            "snapshot": packet.snapshot,
            "snapshot_hash": packet.snapshot_hash,
            "reason": remarks,
        }
    ]
    finish(order, packet)
    packet.revision += 1
    packet.snapshot = None
    packet.snapshot_hash = None
    packet.status = "QUOTATION"
    packet.data = {
        **packet.data,
        "history": history,
        "choices": {},
        "quotation_started_at": None,
        "returned_at": None,
        "quotation_drafts": {},
    }
    order.data = {
        k: v
        for k, v in order.data.items()
        if not k.startswith("quotation_confirmed") and k != "quotation_remarks"
    }
    order.status = "QUOTING"
    task(
        order,
        packet,
        user.id,
        "external_quote",
        "審批退回：重新核對價格及選商，回交發起人",
    )
    audit_log(
        order,
        user,
        "APPROVAL_REVISE",
        {"packet_id": packet.id, "revision": packet.revision, "remarks": remarks},
    )


def remind(order, user, data):
    clean(data, {"stage"})
    packet = checked_packet(order, data)
    if admin(user) or not (
        q.assigned(order, user, packet) or user.id == order.creator_id
    ):
        fail("僅經辦或發起人可催審", 403)
    d = current(order, packet, data.get("stage"))
    if not d or d.status != "PENDING":
        fail("沒有待審文件", 409)
    from .task_notifications import send_reminder

    send_reminder(
        order,
        user,
        [d.data["approver_id"]],
        "審批催單 " + order.number,
        "請核對" + d.data["document_title"],
        action="approval_" + d.data["stage"].lower(),
        target=packet.id,
        expected_version=data.get("expected_version"),
    )
    audit_log(
        order,
        user,
        "APPROVAL_REMIND",
        {
            "packet_id": packet.id,
            "stage": d.data["stage"],
            "remarks": "催審通知已發送，原待辦保留",
        },
    )


def recall(order, user, data):
    clean(data, {"stage", "remarks"})
    packet = checked_packet(order, data)
    if not q.assigned(order, user, packet):
        fail("僅本子單原經辦可撤回送審", 403)
    document = current(order, packet, data.get("stage"))
    if not document or document.status != "PENDING" or document.data.get("started_at"):
        fail("審批人已開始處理或文件已完成，不能撤回", 409)
    remarks = text(data, "remarks")
    document.status = "WITHDRAWN"
    document.data = {
        **document.data,
        "withdrawn_at": utcnow().isoformat(),
        "withdrawn_name": user.display_name,
        "withdrawn_reason": remarks,
    }
    finish(order, packet, "CANCELLED")
    update_status(order)
    task(
        order,
        packet,
        user.id,
        "approval_submit_a" if data["stage"] == "A" else "approval_submit_b",
        "送審已撤回：核對後重新送交" + labels(order, packet)[data["stage"]],
    )
    audit_log(
        order,
        user,
        "APPROVAL_RECALL",
        {"packet_id": packet.id, "stage": data["stage"], "remarks": remarks},
    )


def public(order, user):
    visible = q.commercial_reader(order, user)
    result = []
    for p in q.packets(order):
        docs = documents(order, p)
        a, b = current(order, p, "A"), current(order, p, "B")
        mine = q.assigned(order, user, p)
        state = (
            "APPROVED"
            if valid(b, p) and valid(a, p)
            else "RETURNED"
            if any(d and d.status == "RETURNED" for d in (a, b))
            else "B_PENDING"
            if b
            else "B_READY"
            if valid(a, p)
            else "A_PENDING"
            if a
            else "A_READY"
        )
        values = []
        for d in docs:
            latest = d.data["revision"] == p.revision and d.status != "WITHDRAWN"
            data = {
                k: v
                for k, v in d.data.items()
                if k != "claim_token" or assigned(order, user, d)
            }
            data["document_title"] = "工單申請表｜" + document_label(d)
            data["stage_label"] = document_label(d)
            if not visible:
                data = {
                    k: v
                    for k, v in data.items()
                    if k
                    in {
                        "stage",
                        "revision",
                        "document_title",
                        "document_number",
                        "stage_label",
                        "approver_name",
                        "submitted_name",
                        "submitted_at",
                        "decision_name",
                        "decision_at",
                    }
                }
            values.append(
                {
                    **serialize(d),
                    "data": data,
                    "is_current": latest,
                    "can_start": latest
                    and d.status == "PENDING"
                    and assigned(order, user, d)
                    and not active_claim(d),
                    "can_decide": latest
                    and d.status == "PENDING"
                    and assigned(order, user, d)
                    and active_claim(d),
                    "can_recall": latest
                    and d.status == "PENDING"
                    and mine
                    and not d.data.get("started_at"),
                    "can_remind": latest
                    and d.status == "PENDING"
                    and not admin(user)
                    and (mine or order.creator_id == user.id),
                }
            )
        ready = p.status == "PRICED" and order.status in {
            "PRE_APPROVAL_READY",
            "APPROVAL_IN_PROGRESS",
            "APPROVAL_RETURNED",
        }
        preview = None
        if visible and ready and (a is None or valid(a, p) and b is None):
            stage = "A" if a is None else "B"
            preview = {
                "id": "preview-" + p.id,
                "status": "DRAFT",
                "is_current": True,
                "data": {
                    "stage": stage,
                    "revision": p.revision,
                    "document_title": ("工單申請表｜" + labels(order, p)[stage])
                    + "（待送交預覽）",
                    "document_number": f"{order.number}-{p.id[:8]}-R{p.revision}-{stage}",
                    "snapshot": deepcopy(p.snapshot),
                    "submitted_name": "尚未提交",
                    "submitted_at": None,
                    "approver_name": "送審時按本工單具名配置派發",
                },
                "can_start": False,
                "can_decide": False,
                "can_remind": False,
            }
        submit_drafts = {}
        returned = next(
            (
                d
                for d in reversed(docs)
                if d.status == "RETURNED"
                and (
                    d.data["revision"] == p.revision
                    or (d.data["revision"] == p.revision - 1 and a is None)
                )
            ),
            None,
        )
        revision_notice = None
        if returned and (visible or user.id == order.creator_id or mine):
            reason = returned.data.get("decision_remarks", "")
            revision_notice = {
                "document_number": returned.data["document_number"],
                "reason": "" if reason == "整張訂購單退回，請經辦重新核對" else reason,
            }
        if mine:
            for d in docs:
                if d.status == "WITHDRAWN" and d.data["revision"] == p.revision:
                    submit_drafts[d.data["stage"]] = {
                        k: d.data.get(k, "") for k in ["remarks", "reference"]
                    }
        result.append(
            {
                "stage_labels": labels(order, p),
                "legacy_sequence": legacy(order, p),
                "id": p.id,
                "revision": p.revision,
                "assignee": db.session.get(User, p.buyer_id).display_name,
                "status": state,
                "revision_notice": revision_notice,
                "submit_drafts": submit_drafts,
                "documents": values,
                "preview": preview,
                "can_submit_a": mine and ready and quotation_ready(order) and a is None,
                "can_submit_b": mine and ready and valid(a, p) and b is None,
                "can_revise": mine and state == "RETURNED" and p.status == "PRICED",
            }
        )
    from .supplier_directory import names

    return {
        "supplier_names": names(user)
        if any(
            d["can_start"] or d["can_decide"]
            for p in result
            for d in p["documents"]
            if d["data"].get("stage") == "B"
        )
        else [],
        "packets": result,
        "can_view_documents": visible,
        "purchase_authorized": bool(result)
        and all(p["status"] == "APPROVED" for p in result),
    }
