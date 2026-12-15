"""The final PRD is the business contract. No implicit ADMIN business override.

All commands are executed under one versioned aggregate transaction. Evidence and
previous commercial/physical versions are retained. No financial receipt/payment
event is manufactured by this service.
"""

from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from hashlib import sha256
import json
from ..extensions import db
from ..models import User
from ..models.prd_v1 import (
    InvoiceAllocation,
    OrderPacket,
    WorkBinding,
    WorkEvent,
    WorkFile,
    WorkGrant,
    WorkInvoiceLine,
    WorkLine,
    WorkPolicy,
    WorkResource,
    WorkTask,
    utcnow,
)
from ..schemas.validation import APIError
from .stone_units import normalize_unit, same_unit, unit_field, STONE_UNITS

ROOMS = ("LF", "GEM_FACTORY", "PY", "HK")
CATEGORIES = ("CRYSTAL", "DIAMOND", "GEMSTONE", "SEMIPRECIOUS", "PEARL", "OTHER")
ROLES = (
    "REQUESTER",
    "ROOM",
    "INTERNAL_TRANSFER",
    "BUYER_CRYSTAL",
    "BUYER_DIAMOND",
    "BUYER_GEMS",
    "BOSS_APPROVER",
    "FINAL_APPROVER",
    "WAREHOUSE_CLERK",
    "RETURN_LF",
    "RETURN_PY",
    "INVOICE_RECEIVER",
    "INVOICE_TRANSFER",
    "INVOICE_UPLOADER",
    "INVOICE_VERIFIER",
    "HK_CLOSER",
    "AUDITOR",
)
BUYERS = {
    "CRYSTAL": "BUYER_CRYSTAL",
    "DIAMOND": "BUYER_DIAMOND",
    "GEMSTONE": "BUYER_GEMS",
    "SEMIPRECIOUS": "BUYER_GEMS",
    "PEARL": "BUYER_GEMS",
}
FINAL = {"CLOSED", "CLOSED_STOCK", "CLOSED_INTERNAL", "CANCELLED"}
COMMERCIAL = {"QUOTE", "APPROVAL", "PURCHASE", "INVOICE"}


def fail(message, status=422, code="VALIDATION_ERROR"):
    raise APIError(message, status, code)


def text(data, key, required=True, limit=4000):
    if not isinstance(data, dict):
        fail("欄位資料必須是物件")
    v = data.get(key, "")
    if not isinstance(v, str) or len(v.strip()) > limit or (required and not v.strip()):
        fail(f"請填寫有效的 {key}")
    v = v.strip()
    if v and unit_field(key):
        v = normalize_unit(v)
        if v not in STONE_UNITS:
            fail("石料單位僅支援：粒、CT、PCS、KG、G")
    return v


def number(value, zero=False, places=4):
    try:
        if isinstance(value, bool):
            raise ValueError
        v = Decimal(str(value))
        if (
            not v.is_finite()
            or v < 0
            or (v == 0 and not zero)
            or v >= Decimal("10000000000")
            or v != v.quantize(Decimal(1).scaleb(-places))
        ):
            raise ValueError
        return v
    except (ValueError, InvalidOperation):
        fail("數量／金額必須有效、非負並符合小數精度")


def day(value, *, allow_future=True):
    try:
        result = date.fromisoformat(value)
        if not allow_future and result > date.today():
            raise ValueError
        return result
    except (ValueError, TypeError):
        fail("請填寫有效日期" if allow_future else "請填寫有效日期，不可晚於今天")


def digest(value):
    return sha256(
        json.dumps(
            value, sort_keys=True, separators=(",", ":"), ensure_ascii=False
        ).encode()
    ).hexdigest()


def put(row, **values):
    row.data = {**deepcopy(row.data or {}), **values}


def admin(user):
    return any(r.code == "ADMIN" for r in user.roles)


def live(row):
    return not row.expires_at or row.expires_at.replace(tzinfo=timezone.utc) > utcnow()


def bindings(user):
    from .work_list_snapshot import cached_bindings

    cached = cached_bindings(user.id)
    if cached is not None:
        return [r for r in cached if live(r)]
    return [
        r
        for r in db.session.scalars(
            db.select(WorkBinding).filter_by(user_id=user.id, active=True)
        )
        if live(r)
    ]


def account_set(user):
    """UAT copies share the workflow contract, never the business assignments."""
    return "UAT" if user.username.startswith("uat_") else "PRODUCTION"


def case_account_matches(order, user):
    return not order.data.get("account_set") or order.data[
        "account_set"
    ] == account_set(user)


def policy_for_user(user):
    value = deepcopy(policy())
    if account_set(user) != "UAT":
        return value

    def counterpart(uid, role):
        source = db.session.get(User, uid) if uid else None
        target = (
            db.session.scalar(
                db.select(User).filter_by(username="uat_" + source.username)
            )
            if source
            else None
        )
        if not target or not target.is_active or admin(target):
            return None
        return target.id if any(b.role == role for b in bindings(target)) else None

    value["buyer_routes"] = {
        role: counterpart(uid, role)
        for role, uid in value.get("buyer_routes", {}).items()
    }
    for key, role in [
        ("boss_id", "BOSS_APPROVER"),
        ("final_id", "FINAL_APPROVER"),
        ("hk_closer_id", "HK_CLOSER"),
    ]:
        value[key] = counterpart(value.get(key), role)
    return value


def policy():
    row = db.session.scalar(
        db.select(WorkPolicy)
        .where(WorkPolicy.effective_from <= date.today())
        .order_by(WorkPolicy.effective_from.desc(), WorkPolicy.version.desc())
    )
    default = {
        "coefficient": "0.85",
        "currency_precision": 2,
        "currency_precisions": {
            "HKD": 2,
            "CNY": 2,
            "USD": 2,
            "EUR": 2,
            "GBP": 2,
            "JPY": 0,
        },
        "reminder_days": 7,
        "max_file_mb": 8,
        "term_ranges": {
            "DIAMOND": [180, 180],
            "GEMSTONE": [90, 120],
            "CRYSTAL_MAINLAND": [30, 60],
        },
        "buyer_routes": {},
        "signature_sites": {
            "CRYSTAL": ["GEM_FACTORY", "LF", "PY"],
            **{c: ["LF", "PY"] for c in CATEGORIES if c != "CRYSTAL"},
        },
    }
    return {
        **default,
        **(row.data if row else {}),
        "version": row.version if row else 0,
    }


def rows(model, **where):
    from .work_list_snapshot import cached_rows

    cached = cached_rows(model, where)
    if cached is not None:
        return cached
    query = db.select(model).filter_by(**where)
    query = (
        query.order_by(model.created_at, model.id)
        if hasattr(model, "created_at")
        else query.order_by(model.id)
    )
    return list(db.session.scalars(query))


def event(order, user, action, data):
    db.session.add(
        WorkEvent(
            order_id=order.id,
            actor_id=user.id,
            action=action,
            version=order.version,
            data=deepcopy(data),
        )
    )


class Workflow:
    def __init__(self, order, user):
        self.order, self.user = order, user

    @property
    def lines(self):
        if self.order.data.get("flow_kind") == "STEP1_INQUIRY":
            from .inquiries import lines

            return lines(self.order)
        return rows(WorkLine, order_id=self.order.id)

    @property
    def packets(self):
        return rows(OrderPacket, order_id=self.order.id)

    def grants(self, role=None, room=None):
        if self.order.data.get("flow_kind") == "STEP1_INQUIRY":
            from .inquiries import all_grants

            return [
                g
                for g in all_grants(self.order, self.user)
                if (role is None or g.role == role) and (room is None or g.room == room)
            ]
        if not case_account_matches(self.order, self.user):
            return []
        return [
            g
            for g in rows(WorkGrant, order_id=self.order.id, user_id=self.user.id)
            if live(g)
            and (role is None or g.role == role)
            and (room is None or g.room == room)
            and any(b.role == g.role and b.room == g.room for b in bindings(self.user))
        ]

    def readable(self):
        from .order_pool_scope import read_only_browse

        if read_only_browse(self.order, self.user):
            return
        if self.order.status == "DELETED":
            fail("找不到工單", 404)
        if self.order.data.get("flow_kind") == "STEP1_INQUIRY":
            from .inquiries import readable

            return readable(self.order, self.user)
        if not admin(self.user) and not case_account_matches(self.order, self.user):
            fail("正式與UAT工單分開授權，請使用對應帳號", 403, "ASSIGNMENT_SCOPE")
        participant = (
            self.user.is_active
            and bool(bindings(self.user))
            and self.order.status != "DRAFT"
            and bool(rows(WorkTask, order_id=self.order.id, user_id=self.user.id))
        )
        if (
            not admin(self.user)
            and self.order.creator_id != self.user.id
            and not self.grants()
            and not participant
        ):
            fail("沒有此工單的指派權限", 403, "ASSIGNMENT_SCOPE")

    def allow(self, *roles, room=None):
        if admin(self.user) or not any(self.grants(role, room) for role in roles):
            fail(
                "須由獲指派的本人及所屬石房操作；管理員不可代簽",
                403,
                "ASSIGNMENT_SCOPE",
            )

    def room(self, room, *roles):
        self.allow(*(roles or ("ROOM",)), room=room)

    def line(self, value):
        row = db.session.get(WorkLine, value) if isinstance(value, str) else None
        if not row or row.order_id != self.order.id:
            fail("找不到此工單石料明細", 404)
        return row

    def packet(self, value):
        row = db.session.get(OrderPacket, value) if isinstance(value, str) else None
        if not row or row.order_id != self.order.id:
            fail("找不到此工單訂購單", 404)
        return row

    def resource(self, value, kind=None):
        row = db.session.get(WorkResource, value) if isinstance(value, str) else None
        if not row or row.order_id != self.order.id or (kind and row.kind != kind):
            fail("找不到對應業務記錄", 404)
        if kind == "RECEIPT" and row.status == "SUPERSEDED":
            fail("此實收行已有受控更正版，請操作新版", 409)
        return row

    def resources(self, kind=None, **where):
        values = rows(
            WorkResource,
            order_id=self.order.id,
            **({"kind": kind} if kind else {}),
            **where,
        )
        return [
            r
            for r in values
            if not (
                kind in {"RECEIPT", "SETTLEMENT", "QC"} and r.status == "SUPERSEDED"
            )
        ]

    def add(
        self,
        kind,
        data,
        *,
        line=None,
        packet=None,
        quantity=None,
        unit=None,
        status="RECORDED",
    ):
        row = WorkResource(
            order_id=self.order.id,
            line_id=line.id if line else None,
            packet_id=packet.id if packet else None,
            kind=kind,
            status=status,
            actor_id=self.user.id,
            quantity=quantity,
            unit=unit,
            data=deepcopy(data),
        )
        db.session.add(row)
        db.session.flush()
        return row

    def evidence(self, data, key="evidence_id", purpose=None):
        row = (
            db.session.get(WorkFile, data.get(key))
            if isinstance(data.get(key), str)
            else None
        )
        if (
            not row
            or row.order_id != self.order.id
            or row.status != "READY"
            or (purpose and row.purpose != purpose)
        ):
            fail(
                f"{key} 必須是本案已通過受控檢查的有效附件"
                + (f"（{purpose}）" if purpose else "")
            )
        return row.id

    def buyer(self, packet=None, line=None):
        self.allow("BUYER_CRYSTAL", "BUYER_DIAMOND", "BUYER_GEMS")
        target = packet or line
        if not target or target.buyer_id != self.user.id:
            fail("只能操作指派給自己的採購單", 403, "ASSIGNMENT_SCOPE")

    def checks(self, line):
        return [
            r
            for r in self.resources("INVENTORY", line_id=line.id)
            if r.data["line_revision"] == line.revision
        ]

    def supplied(self, line, pending=False):
        return sum(
            (
                r.quantity
                for r in self.resources("SUPPLY", line_id=line.id)
                if r.status in ({"PENDING", "CONFIRMED"} if pending else {"CONFIRMED"})
            ),
            Decimal(0),
        )

    def planned(self, line):
        return sum(
            (
                number(p.data["quantities"][line.id])
                for p in self.packets
                if line.id in p.data.get("quantities", {}) and p.status != "CANCELLED"
            ),
            Decimal(0),
        )

    def gap(self, line, pending=False):
        return line.quantity - self.supplied(line, pending) - self.planned(line)

    def stage(self, packet, *stages):
        if packet.status not in stages:
            fail("目前階段不允許此操作，請依最新待辦處理", 409, "INVALID_STAGE")

    def ready_checks(self, line):
        checked = {r.data["room"] for r in self.checks(line)}
        if not set(ROOMS).issubset(checked):
            fail("四地庫存本人確認尚未齊備", 409)
        required = set(self.order.policy["signature_sites"][line.category])
        if not required.issubset(checked):
            fail("必要申購簽回尚未齊備", 409)

    def differences(self, receipt=None, invoice=None):
        return [
            r
            for r in self.resources("DIFFERENCE")
            if r.status == "OPEN"
            and (receipt is None or r.data.get("receipt_id") == receipt)
            and (invoice is None or r.data.get("invoice_id") == invoice)
        ]

    def difference(self, kind, reason, receipt=None, invoice=None, packet=None):
        return self.add(
            "DIFFERENCE",
            {
                "type": kind,
                "reason": reason,
                "receipt_id": receipt,
                "invoice_id": invoice,
            },
            packet=packet,
            status="OPEN",
        )

    def retained(self, receipt):
        returned = sum(
            (
                number(
                    r.data.get(
                        "confirmed_quantity",
                        str(r.quantity) if r.status == "CONFIRMED" else "0",
                    ),
                    True,
                )
                for r in self.resources("RETURN")
                if r.data["receipt_id"] == receipt.id
                and r.status in {"CONFIRMED", "PARTIALLY_CONFIRMED"}
            ),
            Decimal(0),
        )
        return receipt.quantity - returned

    def invoiced(self, receipt):
        return sum(
            (
                a.quantity
                for a in rows(InvoiceAllocation, receipt_id=receipt.id, status="ACTIVE")
            ),
            Decimal(0),
        )

    def settled(self, receipt):
        return next(
            (
                r
                for r in self.resources("SETTLEMENT")
                if r.data["receipt_id"] == receipt.id
            ),
            None,
        )

    def activate(self, d):
        self.room(self.order.data["demand_room"], "ROOM", "REQUESTER")
        if self.order.status != "DRAFT":
            fail("工單已啟動", 409)
        if not self.order.source_reference and not any(
            f.purpose == "SOURCE" and f.status == "READY"
            for f in rows(WorkFile, order_id=self.order.id)
        ):
            fail("須有生產單來源號碼或已檢查的原件")
        if not self.lines:
            fail("至少需要一條需求")
        self.order.status = "INVENTORY"

    def edit_draft(self, d):
        self.room(self.order.data["demand_room"], "ROOM", "REQUESTER")
        if self.order.status != "DRAFT":
            fail("已啟動；核心更正須使用受控需求修訂", 409)
        self.order.title = text(d, "title", limit=200)
        self.order.source_reference = text(d, "source_reference", False, 100)
        put(
            self.order,
            customer=text(d, "customer", False),
            style=text(d, "style", False),
        )

    def revise_demand(self, d):
        line = self.line(d.get("line_id"))
        self.room(line.demand_room)
        if self.planned(line) or self.supplied(line, True):
            fail("已有正式單／供料，請使用正式單修訂或受控供料更正", 409)
        history = line.data.get("revisions", []) + [
            {
                "revision": line.revision,
                "description": line.description,
                "quantity": str(line.quantity),
                "reason": text(d, "remarks"),
            }
        ]
        line.quantity = number(d.get("quantity"))
        line.description = text(d, "description", limit=500)
        line.revision += 1
        if d.get("category"):
            if d["category"] not in CATEGORIES:
                fail("石料類別不正確")
            line.category = d["category"]
        if d.get("stone_type"):
            line.stone_type = text(d, "stone_type")
        if d.get("unit"):
            line.unit = text(d, "unit")
        role = (
            "BUYER_CRYSTAL"
            if line.stone_type.upper() in {"PERIDOT", "AQUAMARINE", "橄欖石", "海藍寶"}
            else BUYERS.get(line.category)
        )
        line.buyer_id = self.order.policy["buyer_routes"].get(role) if role else None
        if line.buyer_id:
            for binding in rows(
                WorkBinding, user_id=line.buyer_id, role=role, active=True
            ):
                if live(binding) and not rows(
                    WorkGrant,
                    order_id=self.order.id,
                    user_id=binding.user_id,
                    role=role,
                    room="",
                ):
                    db.session.add(
                        WorkGrant(
                            order_id=self.order.id,
                            user_id=binding.user_id,
                            role=role,
                            room="",
                            expires_at=binding.expires_at,
                        )
                    )
        put(line, revisions=history, revision_evidence=self.evidence(d))

    def cancel_order(self, d):
        self.room(self.order.data["demand_room"], "ROOM", "REQUESTER")
        from .handoff_guards import ever_processed

        if ever_processed(self.order):
            fail("下一節點已開始處理，不能取消原工單；異常須由Admin治理", 409)
        if self.resources("PURCHASE") or any(
            r.status in {"CONFIRMED", "PENDING"} for r in self.resources("SUPPLY")
        ):
            fail("已有實際訂購／供料，不能直接取消歷史", 409)
        text(d, "remarks")
        self.evidence(d)
        self.order.status = "CANCELLED"
        for packet in self.packets:
            packet.status = "CANCELLED"

    def cancel_packet(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        if self.resources("APPROVAL", packet_id=packet.id):
            fail("審批節點已處理，不能撤回訂購單", 409)
        if self.resources("PURCHASE", packet_id=packet.id):
            fail("已實際訂購，不可直接取消歷史指令", 409)
        text(d, "remarks")
        self.evidence(d)
        packet.status = "CANCELLED"

    def inventory_confirm(self, d):
        line = self.line(d.get("line_id"))
        room = text(d, "room")
        self.room(room)
        if room not in ROOMS:
            fail("石房不正確")
        packets = [
            p
            for p in self.packets
            if line.id in p.data.get("quantities", {}) and p.status != "CANCELLED"
        ]
        if any(p.status != "QUOTATION" for p in packets):
            fail("已送審／訂購，請先建立受控修訂", 409)
        if any(r.data["room"] == room for r in self.checks(line)):
            fail("本版已確認；更正須修訂，不可覆寫", 409)
        result = text(d, "result")
        available = number(d.get("available_quantity"), True)
        if result not in {"NONE", "PARTIAL", "SUITABLE", "ALTERNATIVE"}:
            fail("查石結果不正確")
        if (result == "NONE" and available != 0) or (
            result != "NONE" and available <= 0
        ):
            fail("查石結果與可用量不一致")
        if not same_unit(text(d, "unit"), line.unit):
            fail("庫存與需求單位不同，不可直接抵扣")
        self.add(
            "INVENTORY",
            {
                "room": room,
                "result": result,
                "line_revision": line.revision,
                "remarks": text(d, "remarks"),
                "alternative_spec": text(
                    d, "alternative_spec", result == "ALTERNATIVE"
                ),
                "evidence_id": self.evidence(d, purpose="INVENTORY"),
                "signed_by": self.user.id,
                "signed_at": utcnow().isoformat(),
            },
            line=line,
            quantity=available,
            unit=line.unit,
            status="CONFIRMED",
        )

    def confirm_alternative(self, d):
        check = self.resource(d.get("inventory_id"), "INVENTORY")
        line = self.line(check.line_id)
        self.room(line.demand_room)
        if (
            check.data["result"] != "ALTERNATIVE"
            or check.data["line_revision"] != line.revision
        ):
            fail("不是當前替代方案", 409)
        if "alternative_decision" in check.data:
            fail("替代方案已確認，請用新版記錄更正", 409)
        decision = text(d, "decision")
        if decision not in {"ACCEPTED", "REJECTED"}:
            fail("替代決定不正確")
        put(
            check,
            alternative_decision=decision,
            confirmed_by=self.user.id,
            confirmation_evidence=self.evidence(d),
            confirmation_reason=text(d, "remarks"),
        )

    def internal_finding(self, d):
        line = self.line(d.get("line_id"))
        self.room("GEM_FACTORY", "ROOM", "INTERNAL_TRANSFER")
        if line.category != "CRYSTAL":
            fail("內調找料只適用晶石")
        self.ready_checks(line)
        if any(
            r.data.get("line_revision") == line.revision
            for r in self.resources("INTERNAL_FINDING", line_id=line.id)
        ):
            fail("本版找料已記錄", 409)
        quantity = number(d.get("available_quantity"), True)
        self.add(
            "INTERNAL_FINDING",
            {
                "line_revision": line.revision,
                "qq_reference": text(d, "qq_reference"),
                "notification_chain": text(d, "notification_chain"),
                "remarks": text(d, "remarks"),
                "evidence_id": self.evidence(d),
            },
            line=line,
            quantity=quantity,
            unit=line.unit,
        )

    def allocate_supply(self, d):
        line = self.line(d.get("line_id"))
        source = text(d, "source")
        room = text(d, "room")
        self.room(room, "ROOM", "INTERNAL_TRANSFER")
        self.ready_checks(line)
        quantity = number(d.get("quantity"))
        if not same_unit(text(d, "unit"), line.unit) or quantity > self.gap(line, True):
            fail("供料超需求缺口或單位不符")
        if source == "STOCK":
            check = next((r for r in self.checks(line) if r.data["room"] == room), None)
            if (
                not check
                or check.data["result"] == "NONE"
                or (
                    check.data["result"] == "ALTERNATIVE"
                    and check.data.get("alternative_decision") != "ACCEPTED"
                )
            ):
                fail("沒有已確認可用／替代庫存")
            used = sum(
                (
                    r.quantity
                    for r in self.resources("SUPPLY", line_id=line.id)
                    if r.data["source"] == "STOCK"
                    and r.data["room"] == room
                    and r.status in {"PENDING", "CONFIRMED"}
                ),
                Decimal(0),
            )
            if used + quantity > check.quantity:
                fail("超過該石房可用數量")
            details = {"inventory_id": check.id}
        elif source == "INTERNAL":
            if line.category != "CRYSTAL" or room != "GEM_FACTORY":
                fail("內調來源不正確")
            finding = next(
                (
                    r
                    for r in self.resources("INTERNAL_FINDING", line_id=line.id)
                    if r.data["line_revision"] == line.revision
                ),
                None,
            )
            used = sum(
                (
                    r.quantity
                    for r in self.resources("SUPPLY", line_id=line.id)
                    if r.data["source"] == "INTERNAL"
                    and r.status in {"PENDING", "CONFIRMED"}
                ),
                Decimal(0),
            )
            if not finding or used + quantity > finding.quantity:
                fail("超過已確認可供原料")
            details = {
                k: text(d, k)
                for k in [
                    "qq_reference",
                    "process_number",
                    "delivery_number",
                    "handover_person",
                ]
            }
            details.update(
                weight=str(number(d.get("weight"))), weight_unit=text(d, "weight_unit")
            )
        else:
            fail("供料來源只能為庫存或晶石內調")
        self.add(
            "SUPPLY",
            {
                **details,
                "source": source,
                "room": room,
                "evidence_id": self.evidence(d),
                "remarks": text(d, "remarks"),
            },
            line=line,
            quantity=quantity,
            unit=line.unit,
            status="PENDING",
        )

    def confirm_supply(self, d):
        supply = self.resource(d.get("supply_id"), "SUPPLY")
        line = self.line(supply.line_id)
        self.room(line.demand_room)
        if supply.status != "PENDING":
            fail("交收已處理", 409)
        decision = text(d, "decision")
        if decision not in {"CONFIRMED", "REJECTED"}:
            fail("交收結果不正確")
        if decision == "CONFIRMED" and number(d.get("quantity")) != supply.quantity:
            fail("交收數量不一致，請拒收並建立新供料記錄")
        supply.status = decision
        put(
            supply,
            confirmation_by=self.user.id,
            confirmation_at=utcnow().isoformat(),
            confirmation_evidence=self.evidence(d),
            confirmation_reason=text(d, "remarks"),
        )

    def reverse_supply(self, d):
        supply = self.resource(d.get("supply_id"), "SUPPLY")
        line = self.line(supply.line_id)
        self.room(line.demand_room)
        if supply.status != "CONFIRMED":
            fail("只可受控沖銷已確認供料；待交收請使用拒收", 409)
        supply.status = "REVERSED"
        put(
            supply,
            reversal_by=self.user.id,
            reversal_at=utcnow().isoformat(),
            reversal_reference=text(d, "reference"),
            reversal_reason=text(d, "remarks"),
            reversal_evidence=self.evidence(d),
        )

    def split_purchase(self, d):
        # A buyer can only create their own complete packet, never another buyer's.
        self.allow("BUYER_CRYSTAL", "BUYER_DIAMOND", "BUYER_GEMS")
        selected = [
            order_line
            for order_line in self.lines
            if order_line.buyer_id == self.user.id and self.gap(order_line) > 0
        ]
        if not selected:
            fail("沒有指派給自己的外購缺口", 409)
        for line in selected:
            self.ready_checks(line)
            if self.supplied(line, True) != self.supplied(line):
                fail("先完成需求石房交收確認", 409)
            if line.category == "CRYSTAL" and not any(
                r.data["line_revision"] == line.revision
                for r in self.resources("INTERNAL_FINDING", line_id=line.id)
            ):
                fail("晶石須先記錄找料及通知證據", 409)
        packet = OrderPacket(
            order_id=self.order.id,
            buyer_id=self.user.id,
            status="QUOTATION",
            data={
                "quantities": {
                    order_line.id: str(self.gap(order_line)) for order_line in selected
                },
                "choices": {},
                "history": [],
                "origin": text(d, "origin"),
            },
        )
        if packet.data["origin"] not in {"MAINLAND", "HK", "OVERSEAS"}:
            fail("請明確登記採購來源")
        db.session.add(packet)
        db.session.flush()

    def quote(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        self.stage(packet, "QUOTATION")
        line = self.line(d.get("line_id"))
        if line.id not in packet.data["quantities"]:
            fail("報價不屬此訂購單")
        self.ready_checks(line)
        currency = text(d, "currency").upper()
        if currency not in {"HKD", "CNY", "USD", "EUR", "JPY", "GBP"}:
            fail("不支援此幣種")
        self.add(
            "QUOTE",
            {
                "supplier_name": text(d, "supplier_name"),
                "currency": currency,
                "price": str(number(d.get("price"), True)),
                "quotation_date": day(d.get("quotation_date")).isoformat(),
                "channel": text(d, "channel"),
                "unit": text(d, "unit"),
                "evidence_id": self.evidence(d),
                "remarks": text(d, "remarks"),
                "packet_revision": packet.revision,
            },
            line=line,
            packet=packet,
            status="RECORDED",
        )

    def select_quote(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        self.stage(packet, "QUOTATION")
        quote = self.resource(d.get("quote_id"), "QUOTE")
        line = self.line(quote.line_id)
        if quote.packet_id != packet.id:
            fail("報價不屬此訂購單")
        quality = text(d, "quality_assessment")
        if d.get("quality_suitable") is not True:
            fail("必須明確確認符合品質")
        quotes = self.resources("QUOTE", packet_id=packet.id, line_id=line.id)
        suppliers = {q.data["supplier_name"] for q in quotes}
        few = text(d, "few_quote_reason", len(suppliers) < 3)
        comparable = [
            q
            for q in quotes
            if q.data["currency"] == quote.data["currency"]
            and same_unit(q.data["unit"], quote.data["unit"])
        ]
        non_lowest = number(quote.data["price"], True) > min(
            number(q.data["price"], True) for q in comparable
        )
        mixed = any(
            q.data["currency"] != quote.data["currency"]
            or not same_unit(q.data["unit"], quote.data["unit"])
            for q in quotes
        )
        reason = text(d, "selection_reason", non_lowest or mixed)
        basis = text(
            d, "comparison_basis", mixed or not same_unit(quote.data["unit"], line.unit)
        )
        if not same_unit(quote.data["unit"], line.unit):
            fail("正式訂購前須先以需求同單位補錄可核對報價，原異單位報價仍保留")
        from .inquiry_quotations import factory_calculation

        calculation = factory_calculation(self.order, quote)
        choice = {
            "quote_id": quote.id,
            "selling_price": str(number(d.get("selling_price"), True)),
            "selling_currency": text(d, "selling_currency"),
            "sales_provider": text(d, "sales_provider"),
            "sales_date": day(d.get("sales_date")).isoformat(),
            "quality_assessment": quality,
            "selection_reason": reason,
            "comparison_basis": basis,
            "quote_count": len(suppliers),
            "few_quote_reason": few,
            "factory_price": calculation["price"],
            "coefficient": calculation["coefficient"],
            "coefficient_version": calculation["coefficient_version"],
            "currency_precision": calculation["precision"],
        }
        choices = deepcopy(packet.data["choices"])
        choices[line.id] = choice
        put(packet, choices=choices)

    def commercial(self, packet):
        lines = []
        for lid, qty in packet.data["quantities"].items():
            line = self.line(lid)
            choice = packet.data["choices"].get(lid)
            if not choice:
                fail("整張訂購單的所有明細均須完成選商與賣價記錄", 409)
            q = self.resource(choice["quote_id"], "QUOTE")
            lines.append(
                {
                    "line_id": lid,
                    "line_revision": line.revision,
                    "description": line.description,
                    "category": line.category,
                    "stone_type": line.stone_type,
                    "quantity": qty,
                    "unit": line.unit,
                    "choice": choice,
                    "quote": deepcopy(q.data),
                }
            )
        return {
            "source_reference": self.order.source_reference,
            "packet_id": packet.id,
            "revision": packet.revision,
            "buyer_id": packet.buyer_id,
            "origin": packet.data["origin"],
            "lines": lines,
            "policy_version": self.order.policy["version"],
        }

    def submit_a(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        self.stage(packet, "QUOTATION")
        for lid in packet.data["quantities"]:
            self.ready_checks(self.line(lid))
        packet.snapshot = self.commercial(packet)
        packet.snapshot_hash = digest(packet.snapshot)
        put(
            packet,
            document_a=self.evidence(d, purpose="A"),
            submission_reason=text(d, "remarks"),
        )
        packet.status = "PRE_APPROVAL_PENDING"

    def approval(self, d):
        packet = self.packet(d.get("packet_id"))
        stage = text(d, "stage")
        if stage == "A":
            self.allow("BOSS_APPROVER")
            self.stage(packet, "PRE_APPROVAL_PENDING")
        elif stage == "B":
            self.allow("FINAL_APPROVER")
            self.stage(packet, "FINAL_APPROVAL_PENDING")
        else:
            fail("批准階段不正確")
        if (
            not packet.snapshot_hash
            or digest(self.commercial(packet)) != packet.snapshot_hash
        ):
            fail("商業版本已改變，必須重新送審", 409)
        if stage == "B" and not self.approved(packet, "A"):
            fail("仍欠同版A批准", 409)
        if stage == "B" and any(
            r.actor_id == self.user.id
            and r.data["stage"] == "A"
            and r.data["revision"] == packet.revision
            for r in self.resources("APPROVAL", packet_id=packet.id)
        ):
            fail("審批主管審批不能以同一帳號代替老闆預審；須獨立具名批准", 403)
        decision = text(d, "decision")
        if decision not in {"APPROVED", "RETURNED"}:
            fail("審批結果不正確")
        proof = self.evidence(d, purpose=stage if decision == "APPROVED" else None)
        if (
            stage == "B"
            and decision == "APPROVED"
            and proof != packet.data.get("document_b")
        ):
            fail("B批准必須指向本版已提交的同一份正式文件", 409)
        self.add(
            "APPROVAL",
            {
                "stage": stage,
                "revision": packet.revision,
                "snapshot_hash": packet.snapshot_hash,
                "decision": decision,
                "remarks": text(d, "remarks"),
                "evidence_id": proof,
            },
            packet=packet,
            status=decision,
        )
        packet.status = (
            ("PRE_APPROVAL_RETURNED" if stage == "A" else "FINAL_APPROVAL_RETURNED")
            if decision == "RETURNED"
            else ("FINAL_DOCUMENT" if stage == "A" else "PURCHASE_AUTHORIZED")
        )

    def approved(self, packet, stage):
        return any(
            r.status == "APPROVED"
            and r.data["stage"] == stage
            and r.data["revision"] == packet.revision
            and r.data["snapshot_hash"] == packet.snapshot_hash
            for r in self.resources("APPROVAL", packet_id=packet.id)
        )

    def submit_b(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        self.stage(packet, "FINAL_DOCUMENT")
        if not self.approved(packet, "A"):
            fail("仍欠A批准", 409)
        put(packet, document_b=self.evidence(d, purpose="B"))
        packet.status = "FINAL_APPROVAL_PENDING"

    def revise_packet(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        if packet.status in {"COMPLETED", "CANCELLED"}:
            fail("已結案不可修訂", 409)
        reason = text(d, "remarks")
        history = packet.data.get("history", []) + [
            {
                "revision": packet.revision,
                "snapshot": packet.snapshot,
                "snapshot_hash": packet.snapshot_hash,
                "reason": reason,
            }
        ]
        if self.resources("RECEIPT", packet_id=packet.id) and not text(
            d, "received_change_plan", False
        ):
            fail("已實收的核心變更須先記錄處理方案，保留原採購快照", 409)
        changes = d.get("line_changes", [])
        if not isinstance(changes, list):
            fail("修訂行格式不正確")
        quantities = deepcopy(packet.data["quantities"])
        for change in changes:
            line = self.line(change.get("line_id"))
            if line.id not in quantities:
                fail("不能修改其他訂購單明細")
            if self.supplied(line) > 0 and any(
                k in change for k in ["description", "specification", "stone_type"]
            ):
                fail(
                    "已有庫存／內調交收；變更實物規格前須由需求石房受控沖銷相關供料並保留交還證據",
                    409,
                )
            if "description" in change:
                line.description = text(change, "description")
            if "specification" in change:
                put(line, specification=text(change, "specification"))
            if change.get("stone_type"):
                stone = text(change, "stone_type")
                role = (
                    "BUYER_CRYSTAL"
                    if stone.upper() in {"PERIDOT", "AQUAMARINE", "橄欖石", "海藍寶"}
                    else BUYERS.get(line.category)
                )
                if self.order.policy["buyer_routes"].get(role) != packet.buyer_id:
                    fail("石種變更涉及其他買手，請取消未購買正式單後修訂需求並重新拆單")
                line.stone_type = stone
            if "quantity" in change:
                q = number(change["quantity"])
                if q < self.supplied(line):
                    fail("新需求量不能小於已確認供料")
                other = self.planned(line) - number(quantities[line.id])
                residual = q - self.supplied(line) - other
                if residual <= 0:
                    fail("修訂後沒有外購量，請受控取消未購買單據")
                line.quantity = q
                quantities[line.id] = str(residual)
            line.revision += 1
        packet.revision += 1
        packet.snapshot = None
        packet.snapshot_hash = None
        packet.status = "QUOTATION"
        put(
            packet,
            history=history,
            quantities=quantities,
            choices={},
            document_a=None,
            document_b=None,
            received_change_plan=text(d, "received_change_plan", False),
            delivery_complete=False,
        )

    def purchase(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        self.stage(packet, "PURCHASE_AUTHORIZED")
        if (
            not self.approved(packet, "A")
            or not self.approved(packet, "B")
            or digest(self.commercial(packet)) != packet.snapshot_hash
        ):
            fail("兩級批准必須同版有效", 409)
        self.add(
            "PURCHASE",
            {
                "revision": packet.revision,
                "snapshot_hash": packet.snapshot_hash,
                "snapshot": packet.snapshot,
                "document_a": packet.data["document_a"],
                "document_b": packet.data["document_b"],
                "reference": text(d, "reference"),
            },
            packet=packet,
            status="ISSUED",
        )
        packet.status = "RECEIVING"

    def delivery(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        self.stage(packet, "RECEIVING")
        purchase = next(
            (
                r
                for r in reversed(self.resources("PURCHASE", packet_id=packet.id))
                if r.data["revision"] == packet.revision
            ),
            None,
        )
        if not purchase or not self.approved(packet, "B"):
            fail("沒有本版有效購買指令", 409)
        values = d.get("lines")
        if not isinstance(values, list) or not values:
            fail("至少一條送貨行")
        mode = text(d, "mode")
        identification = text(d, "identification", False)
        note = text(d, "delivery_note_number")
        if mode not in {"CUSTOMS", "DIRECT", "LOCAL"}:
            fail("送貨方式不正確")
        if any(
            r.data["delivery_note_number"] == note
            and r.data["supplier_name"] == text(d, "supplier_name")
            for r in self.resources("DELIVERY")
        ):
            fail("供應商送貨單已登記", 409)
        categories = {self.line(v.get("line_id")).category for v in values}
        prefixes = {
            "D" if c == "DIAMOND" else "G"
            for c in categories
            if c in {"DIAMOND", "GEMSTONE", "SEMIPRECIOUS", "PEARL"}
        }
        if len(prefixes) > 1:
            fail("不同上石號類別須分送貨單")
        if prefixes and (
            not identification.startswith(next(iter(prefixes)))
            or len(identification) < 2
        ):
            fail("送貨單須登記正確G/D上石號")
        if mode == "DIRECT" and not categories.issubset(
            {"GEMSTONE", "SEMIPRECIOUS", "PEARL"}
        ):
            fail("供應商直送適用寶石類")
        if mode == "LOCAL" and categories != {"CRYSTAL"}:
            fail("本地送貨適用晶石")
        seen = set()
        details = []
        for value in values:
            line = self.line(value.get("line_id"))
            if line.id in seen or line.id not in packet.data["quantities"]:
                fail("送貨行重複或不屬本正式單")
            seen.add(line.id)
            choice = next(
                v for v in purchase.data["snapshot"]["lines"] if v["line_id"] == line.id
            )
            if text(d, "supplier_name") != choice["quote"]["supplier_name"]:
                fail("送貨供應商與已批准選商不符")
            details.append(
                {
                    "line_id": line.id,
                    "quantity": str(number(value.get("quantity"))),
                    "unit": text(value, "unit"),
                    "choice": choice,
                }
            )
        self.add(
            "DELIVERY",
            {
                "delivery_note_number": note,
                "supplier_name": text(d, "supplier_name"),
                "mode": mode,
                "identification": identification,
                "notice_method": text(d, "notice_method"),
                "room": text(d, "room"),
                "evidence_id": self.evidence(d),
                "purchase_id": purchase.id,
                "lines": details,
            },
            packet=packet,
            status="SHIPPED",
        )
        if d["room"] not in {"LF", "PY"}:
            fail("請指派實際收貨石房LF或PY")

    def receipt(self, d):
        delivery = self.resource(d.get("delivery_id"), "DELIVERY")
        room = delivery.data["room"]
        self.room(room)
        line = self.line(d.get("line_id"))
        shipped = next(
            (v for v in delivery.data["lines"] if v["line_id"] == line.id), None
        )
        if not shipped:
            fail("實收行不屬這張送貨單")
        if any(
            r.data["delivery_id"] == delivery.id and r.line_id == line.id
            for r in self.resources("RECEIPT")
        ):
            fail("送貨行已實收，請以差異事件更正", 409)
        quantity = number(d.get("quantity"), True)
        unit = text(d, "unit")
        weight = number(d.get("weight"), True)
        receipt = self.add(
            "RECEIPT",
            {
                "delivery_id": delivery.id,
                "room": room,
                "shipped_quantity": shipped["quantity"],
                "shipped_unit": shipped["unit"],
                "received_date": day(
                    d.get("received_date"), allow_future=True
                ).isoformat(),
                "weight": str(weight),
                "weight_unit": text(d, "weight_unit"),
                "evidence_id": self.evidence(d),
                "choice": shipped["choice"],
                "remarks": text(d, "remarks"),
            },
            line=line,
            packet=self.packet(delivery.packet_id),
            quantity=quantity,
            unit=unit,
            status="RECEIVED",
        )
        cumulative = sum(
            (
                r.quantity
                for r in self.resources(
                    "RECEIPT", packet_id=delivery.packet_id, line_id=line.id
                )
            ),
            Decimal(0),
        )
        if (
            quantity != number(shipped["quantity"])
            or not same_unit(unit, shipped["unit"])
            or cumulative
            > number(self.packet(delivery.packet_id).data["quantities"][line.id])
        ):
            self.difference(
                "RECEIPT",
                "送貨、實收、單位或累計訂購量不同：" + text(d, "remarks"),
                receipt=receipt.id,
                packet=self.packet(delivery.packet_id),
            )

    def warehouse(self, d):
        receipt = self.resource(d.get("receipt_id"), "RECEIPT")
        self.room(receipt.data["room"], "WAREHOUSE_CLERK")
        if any(r.data["receipt_id"] == receipt.id for r in self.resources("WAREHOUSE")):
            fail("倉單已登記，補件請新增附件事件", 409)
        self.add(
            "WAREHOUSE",
            {
                "receipt_id": receipt.id,
                "number": text(d, "number"),
                "evidence_id": self.evidence(d, purpose="WAREHOUSE"),
            },
            line=self.line(receipt.line_id),
            packet=self.packet(receipt.packet_id),
        )

    def receipt_correct(self, d):
        old = self.resource(d.get("receipt_id"), "RECEIPT")
        self.room(old.data["room"])
        if self.invoiced(old) > 0:
            fail("實收行已占用發票量，須先受控沖銷相關發票", 409)
        quantity = number(d.get("quantity"), True)
        unit = text(d, "unit")
        line = self.line(old.line_id)
        if not same_unit(unit, line.unit):
            fail("更正版須登記需求同單位的實收量，轉換依據另留說明")
        returns = [
            r
            for r in self.resources("RETURN")
            if r.data["receipt_id"] == old.id and r.status != "REVERSED"
        ]
        if (
            any(not same_unit(r.unit, unit) for r in returns)
            or sum((r.quantity for r in returns), Decimal(0)) > quantity
        ):
            fail("更正與既有退貨衝突，須先受控處理退貨", 409)
        reason = text(d, "remarks")
        proof = self.evidence(d)
        old.status = "SUPERSEDED"
        corrected = self.add(
            "RECEIPT",
            {
                **deepcopy(old.data),
                "supersedes_id": old.id,
                "correction_reason": reason,
                "evidence_id": proof,
                "corrected_by": self.user.id,
                "weight": str(number(d.get("weight"), True)),
                "weight_unit": text(d, "weight_unit"),
                "received_date": day(
                    d.get("received_date"), allow_future=True
                ).isoformat(),
            },
            line=line,
            packet=self.packet(old.packet_id),
            quantity=quantity,
            unit=unit,
            status="RECEIVED",
        )
        for ret in returns:
            copied = self.add(
                "RETURN",
                {
                    **deepcopy(ret.data),
                    "receipt_id": corrected.id,
                    "carried_from": ret.id,
                    "original_actor_id": ret.actor_id,
                },
                line=line,
                packet=self.packet(old.packet_id),
                quantity=ret.quantity,
                unit=unit,
                status=ret.status,
            )
            copied.actor_id = ret.actor_id
        for diff in self.differences(receipt=old.id):
            diff.status = "RESOLVED"
            put(
                diff,
                resolution="SUPERSEDED_RECEIPT",
                new_receipt_id=corrected.id,
                reason=reason,
            )
        if quantity != number(old.data["shipped_quantity"]) or not same_unit(
            unit, old.data["shipped_unit"]
        ):
            self.difference(
                "RECEIPT",
                "更正版與送貨數量／單位不同：" + reason,
                receipt=corrected.id,
                packet=self.packet(old.packet_id),
            )
        packet = self.packet(old.packet_id)
        packet.status = "RECEIVING"
        put(packet, delivery_complete=False)

    def reopen_receipt(self, d):
        receipt = self.resource(d.get("receipt_id"), "RECEIPT")
        self.room(receipt.data["room"])
        if self.invoiced(receipt) > 0:
            fail("須先受控沖銷相關發票占額", 409)
        text(d, "remarks")
        self.evidence(d)
        for kind in ["SETTLEMENT", "QC"]:
            for r in self.resources(kind):
                if r.data["receipt_id"] == receipt.id:
                    r.status = "SUPERSEDED"
        packet = self.packet(receipt.packet_id)
        packet.status = "RECEIVING"
        put(packet, delivery_complete=False)

    def quality(self, d):
        receipt = self.resource(d.get("receipt_id"), "RECEIPT")
        self.room(receipt.data["room"])
        if any(r.data["receipt_id"] == receipt.id for r in self.resources("QC")):
            fail("品質已記錄，請先提出受控更正", 409)
        used = number(d.get("quantity_used"), True)
        if used > receipt.quantity:
            fail("留用量不可超實收")
        operation_date = day(d.get("completed_date"), allow_future=True).isoformat()
        self.add(
            "QC",
            {
                "receipt_id": receipt.id,
                "quality_result": text(d, "quality_result"),
                "completed_date": operation_date,
                "start_date": receipt.data["received_date"],
                "reference_from": (
                    date.fromisoformat(receipt.data["received_date"])
                    + timedelta(days=30)
                ).isoformat(),
                "reference_to": (
                    date.fromisoformat(receipt.data["received_date"])
                    + timedelta(days=60)
                ).isoformat(),
                "remarks": text(d, "remarks"),
                "evidence_id": self.evidence(d),
            },
            line=self.line(receipt.line_id),
            packet=self.packet(receipt.packet_id),
            quantity=used,
            unit=receipt.unit,
        )

    def return_stones(self, d):
        receipt = self.resource(d.get("receipt_id"), "RECEIPT")
        room = receipt.data["room"]
        self.room(room, "RETURN_" + room)
        qc = next(
            (r for r in self.resources("QC") if r.data["receipt_id"] == receipt.id),
            None,
        )
        if not qc or self.settled(receipt):
            fail("須先選石，已結算則須受控更正", 409)
        qty = number(d.get("quantity"))
        total = sum(
            (
                r.quantity
                for r in self.resources("RETURN")
                if r.data["receipt_id"] == receipt.id and r.status != "REVERSED"
            ),
            Decimal(0),
        )
        if total + qty > receipt.quantity - qc.quantity:
            fail("超過原實收行可退量")
        operation_date = day(d.get("return_date"), allow_future=True).isoformat()
        self.add(
            "RETURN",
            {
                "receipt_id": receipt.id,
                "return_date": operation_date,
                "number": text(d, "number"),
                "evidence_id": self.evidence(d),
                "remarks": text(d, "remarks"),
            },
            line=self.line(receipt.line_id),
            packet=self.packet(receipt.packet_id),
            quantity=qty,
            unit=receipt.unit,
            status="IN_TRANSIT",
        )

    def confirm_return(self, d):
        ret = self.resource(d.get("return_id"), "RETURN")
        self.buyer(self.packet(ret.packet_id))
        if ret.status not in {"IN_TRANSIT", "PARTIALLY_CONFIRMED"}:
            fail("退貨已確認或已沖銷", 409)
        received = number(d.get("quantity"), True)
        if received > ret.quantity or received < number(
            ret.data.get("confirmed_quantity", "0"), True
        ):
            fail("供應商累計收退量不可超額或倒退；更正須受控沖銷")
        operation_date = day(d.get("received_date"), allow_future=True).isoformat()
        ret.status = "CONFIRMED" if received == ret.quantity else "PARTIALLY_CONFIRMED"
        put(
            ret,
            confirmed_quantity=str(received),
            supplier_received_date=operation_date,
            supplier_evidence=self.evidence(d),
            confirmed_by=self.user.id,
            remarks=text(d, "remarks"),
        )
        if received < ret.quantity and not any(
            r.data.get("return_id") == ret.id for r in self.differences()
        ):
            diff = self.difference(
                "RETURN",
                "供應商尚未全數收退：" + d["remarks"],
                receipt=ret.data["receipt_id"],
                packet=self.packet(ret.packet_id),
            )
            put(diff, return_id=ret.id)
        if received == ret.quantity:
            for diff in self.differences():
                if diff.data.get("return_id") == ret.id:
                    diff.status = "RESOLVED"
                    put(
                        diff,
                        resolution="SUPPLIER_RECEIVED_ALL",
                        evidence_id=d["evidence_id"],
                    )

    def reverse_return(self, d):
        ret = self.resource(d.get("return_id"), "RETURN")
        receipt = self.resource(ret.data["receipt_id"], "RECEIPT")
        self.room(receipt.data["room"], "RETURN_" + receipt.data["room"])
        if self.settled(receipt) or ret.status == "REVERSED":
            fail("已結算／已沖銷退石不可直接更改", 409)
        ret.status = "REVERSED"
        put(ret, reversal_reason=text(d, "remarks"), reversal_evidence=self.evidence(d))

    def resolve_difference(self, d):
        diff = self.resource(d.get("difference_id"), "DIFFERENCE")
        if diff.status != "OPEN":
            fail("差異已處理", 409)
        if diff.packet_id:
            self.buyer(self.packet(diff.packet_id))
        else:
            self.allow("BUYER_CRYSTAL", "BUYER_DIAMOND", "BUYER_GEMS")
        if d.get("resolution") != "ACCEPT_ACTUAL":
            fail("請用實收事實、受控更正或沖銷處理，不可覆寫原數字")
        if diff.data["type"] == "INVOICE":
            fail("發票差異須更正／沖銷發票後重新核對", 409)
        receipt = self.resource(diff.data["receipt_id"], "RECEIPT")
        if not same_unit(receipt.unit, self.line(receipt.line_id).unit):
            fail("不同單位須先以受控收貨更正記錄同單位，不能直接相減")
        diff.status = "RESOLVED"
        put(
            diff,
            resolution="ACCEPT_ACTUAL",
            resolution_reason=text(d, "remarks"),
            resolution_evidence=self.evidence(d),
            resolved_by=self.user.id,
        )

    def settle_receipt(self, d):
        receipt = self.resource(d.get("receipt_id"), "RECEIPT")
        self.room(receipt.data["room"])
        if self.settled(receipt):
            fail("實收行已結算", 409)
        if self.differences(receipt=receipt.id):
            fail("本批差異未結清", 409)
        qc = next(
            (r for r in self.resources("QC") if r.data["receipt_id"] == receipt.id),
            None,
        )
        returns = [
            r
            for r in self.resources("RETURN")
            if r.data["receipt_id"] == receipt.id and r.status != "REVERSED"
        ]
        if (
            not qc
            or any(r.status != "CONFIRMED" for r in returns)
            or qc.quantity != self.retained(receipt)
        ):
            fail("須選石完成且所有未留用量已獲供應商收退確認", 409)
        self.add(
            "SETTLEMENT",
            {
                "receipt_id": receipt.id,
                "remarks": text(d, "remarks"),
                "evidence_id": self.evidence(d),
            },
            line=self.line(receipt.line_id),
            packet=self.packet(receipt.packet_id),
            quantity=self.retained(receipt),
            unit=receipt.unit,
            status="CONFIRMED",
        )

    def notify_invoice(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        receipts = self.resources("RECEIPT", packet_id=packet.id)
        settled = [r for r in receipts if self.settled(r)]
        if not settled:
            fail("沒有已核對留用量", 409)
        self.add(
            "NOTICE",
            {
                "method": text(d, "method"),
                "remarks": text(d, "remarks"),
                "evidence_id": self.evidence(d),
                "receipt_ids": [r.id for r in settled],
                "quantities": {r.id: str(self.retained(r)) for r in settled},
            },
            packet=packet,
        )

    def finish_receiving(self, d):
        packet = self.packet(d.get("packet_id"))
        self.buyer(packet)
        self.stage(packet, "RECEIVING")
        receipts = self.resources("RECEIPT", packet_id=packet.id)
        if not receipts or any(not self.settled(r) for r in receipts):
            fail("各實收行尚未核對留用量", 409)
        if any(r.packet_id == packet.id for r in self.differences()):
            fail("本單有未結差異", 409)
        deliveries = self.resources("DELIVERY", packet_id=packet.id)
        if any(
            not any(
                r.data["delivery_id"] == delivery.id and r.line_id == v["line_id"]
                for r in receipts
            )
            for delivery in deliveries
            for v in delivery.data["lines"]
        ):
            fail("還有送貨行未確認實收", 409)
        for lid, qty in packet.data["quantities"].items():
            actual = sum((r.quantity for r in receipts if r.line_id == lid), Decimal(0))
            if actual != number(qty) and not text(d, "shortfall_reason", False):
                fail("累計實收與批准量不同，須明確記錄接受短收／超收及原因")
        notices = self.resources("NOTICE", packet_id=packet.id)
        if any(
            not any(
                r.id in n.data["receipt_ids"]
                and number(n.data.get("quantities", {}).get(r.id, "-1"), True)
                == self.retained(r)
                for n in notices
            )
            for r in receipts
        ):
            fail("尚未按目前各批有效留用量完整通知供應商", 409)
        put(
            packet,
            delivery_complete=True,
            shortfall_reason=text(d, "shortfall_reason", False),
        )
        packet.status = "INVOICE_WAITING"

    def invoice_received(self, d):
        packet = self.packet(d.get("packet_id"))
        self.allow("INVOICE_RECEIVER")
        self.stage(packet, "RECEIVING", "INVOICE_WAITING", "INVOICE_REVIEW")
        if not self.resources("NOTICE", packet_id=packet.id):
            fail("買手須先記錄通知供應商事件", 409)
        name = text(d, "number")
        if any(
            r.data["number"] == name and r.status not in {"VOID", "SUPERSEDED"}
            for r in self.resources("INVOICE", packet_id=packet.id)
        ):
            fail("發票號碼重複", 409)
        self.add(
            "INVOICE",
            {
                "number": name,
                "invoice_date": day(d.get("invoice_date")).isoformat(),
                "received_date": day(d.get("received_date")).isoformat(),
                "source": text(d, "source"),
                "received_by": self.user.id,
                "history": [],
            },
            packet=packet,
            status="RECEIVED",
        )

    def invoice_transfer(self, d):
        invoice = self.resource(d.get("invoice_id"), "INVOICE")
        self.allow("INVOICE_TRANSFER")
        if invoice.status != "RECEIVED":
            fail("須先收票，且不能重複交接", 409)
        invoice.status = "TRANSFERRED"
        put(
            invoice,
            transferred_by=self.user.id,
            transfer_date=day(d.get("transfer_date")).isoformat(),
            transfer_reference=text(d, "reference"),
            transfer_evidence=self.evidence(d),
        )

    def invoice_values(self, invoice, d):
        packet = self.packet(invoice.packet_id)
        currency = text(d, "currency").upper()
        if currency not in {"HKD", "CNY", "USD", "EUR", "GBP", "JPY"}:
            fail("請選擇有效發票幣種")
        precision = self.order.policy.get("currency_precisions", {}).get(
            currency, self.order.policy["currency_precision"]
        )
        quantum = Decimal(1).scaleb(-precision)
        amount = number(d.get("amount"), True)
        terms = d.get("term_days")
        if type(terms) is not int or not 0 < terms <= 3660:
            fail("帳期須為正整數天數")
        invoice_lines = d.get("invoice_lines")
        if not isinstance(invoice_lines, list) or not invoice_lines:
            fail("必須登記發票行及實收行分攤")
        expected = Decimal(0)
        source_amount = Decimal(0)
        seen = set()
        manual = False
        price_difference = False
        reserved = {}
        for il in invoice_lines:
            line_number = text(il, "line_number", limit=40)
            invoiced_qty = number(il.get("quantity"))
            invoiced_price = number(il.get("unit_price"), True)
            unit = text(il, "unit")
            if line_number in seen:
                fail("發票行號重複")
            seen.add(line_number)
            allocations = il.get("allocations")
            if not isinstance(allocations, list) or not allocations:
                fail("發票行須分攤到實收行")
            if (
                sum((number(a.get("quantity")) for a in allocations), Decimal(0))
                != invoiced_qty
            ):
                fail("發票行數量與分攤量不一致")
            invoice_line = WorkInvoiceLine(
                order_id=self.order.id,
                invoice_id=invoice.id,
                line_number=line_number,
                quantity=invoiced_qty,
                unit=unit,
                unit_price=invoiced_price,
                currency=currency,
            )
            db.session.add(invoice_line)
            db.session.flush()
            source_amount += invoiced_qty * invoiced_price
            for a in allocations:
                receipt = self.resource(a.get("receipt_id"), "RECEIPT")
                quantity = number(a.get("quantity"))
                if receipt.packet_id != packet.id:
                    fail("實收行不屬本正式單")
                if not same_unit(unit, receipt.unit):
                    fail(
                        "發票與實收單位不同，須保存已核實換算依據後以同單位登記，不可直接相減"
                    )
                if not self.settled(receipt) or self.differences(receipt=receipt.id):
                    fail("實收行未核銷或有未結差異", 409)
                if not any(
                    receipt.id in n.data["receipt_ids"]
                    for n in self.resources("NOTICE", packet_id=packet.id)
                ):
                    fail("此實收行尚未通知供應商開票", 409)
                # Include earlier rows of THIS invoice as well as committed invoices.
                if quantity + reserved.get(receipt.id, Decimal(0)) + self.invoiced(
                    receipt
                ) > self.retained(receipt):
                    fail("超過可新開票量，不能重複核銷", 409)
                reserved[receipt.id] = reserved.get(receipt.id, Decimal(0)) + quantity
                cat = self.line(receipt.line_id).category
                ranges = self.order.policy.get(
                    "term_ranges",
                    {
                        "DIAMOND": [180, 180],
                        "GEMSTONE": [90, 120],
                        "CRYSTAL_MAINLAND": [30, 60],
                    },
                )
                key = (
                    "DIAMOND"
                    if cat == "DIAMOND"
                    else "GEMSTONE"
                    if cat in {"GEMSTONE", "SEMIPRECIOUS"}
                    else "CRYSTAL_MAINLAND"
                    if cat == "CRYSTAL" and packet.data["origin"] == "MAINLAND"
                    else None
                )
                if key and not ranges[key][0] <= terms <= ranges[key][1]:
                    fail("帳期不符合本案配置版次所保存的天數範圍")
                if (
                    cat in {"OTHER", "PEARL"}
                    or (cat == "CRYSTAL" and packet.data["origin"] != "MAINLAND")
                ) and not text(d, "term_source", False):
                    fail("此類帳期須填來源，不自動沿用寶石／晶石天數")
                q = receipt.data["choice"]["quote"]
                manual |= q["currency"] != currency or not same_unit(
                    q["unit"], receipt.unit
                )
                if (
                    q["currency"] == currency
                    and same_unit(q["unit"], receipt.unit)
                    and invoiced_price != number(q["price"], True)
                ):
                    price_difference = True
                expected += quantity * number(q["price"], True)
        # Persist allocations after validation, so within-command reservations are not counted twice.
        line_rows = {
            r.line_number: r for r in rows(WorkInvoiceLine, invoice_id=invoice.id)
        }
        for il in invoice_lines:
            for a in il["allocations"]:
                db.session.add(
                    InvoiceAllocation(
                        order_id=self.order.id,
                        invoice_id=invoice.id,
                        invoice_line_id=line_rows[text(il, "line_number")].id,
                        receipt_id=a["receipt_id"],
                        quantity=number(a["quantity"]),
                        status="ACTIVE",
                    )
                )
        inv_date = date.fromisoformat(invoice.data["invoice_date"])
        put(
            invoice,
            currency=currency,
            amount=str(amount),
            term_days=terms,
            term_source=text(d, "term_source", False),
            due_date=(inv_date + timedelta(days=terms)).isoformat(),
            evidence_id=self.evidence(d, purpose="INVOICE"),
            uploaded_by=self.user.id,
            comparison_basis=text(d, "comparison_basis", manual),
            expected_amount=str(expected.quantize(quantum, rounding=ROUND_HALF_UP)),
            manual_comparison=manual,
        )
        invoice.status = "UPLOADED"
        if (
            amount != source_amount.quantize(quantum, rounding=ROUND_HALF_UP)
            or price_difference
            or (
                not manual
                and amount != expected.quantize(quantum, rounding=ROUND_HALF_UP)
            )
        ):
            invoice.status = "EXCEPTION"
            self.difference(
                "INVOICE",
                "發票總額、發票行價量與批准價格不符",
                invoice=invoice.id,
                packet=packet,
            )
        packet.status = "INVOICE_REVIEW"

    def invoice_upload(self, d):
        invoice = self.resource(d.get("invoice_id"), "INVOICE")
        self.allow("INVOICE_UPLOADER")
        if invoice.status != "TRANSFERRED":
            fail("須先收票並記錄帶廠交接", 409)
        self.invoice_values(invoice, d)

    def invoice_correct(self, d):
        old = self.resource(d.get("invoice_id"), "INVOICE")
        self.allow("INVOICE_UPLOADER")
        if old.status not in {"UPLOADED", "EXCEPTION"}:
            fail("只可更正尚未有效核對的發票；已核對須先受控沖銷", 409)
        reason = text(d, "remarks")
        old.status = "SUPERSEDED"
        for a in rows(InvoiceAllocation, invoice_id=old.id, status="ACTIVE"):
            a.status = "VOID"
        for diff in self.differences(invoice=old.id):
            diff.status = "RESOLVED"
            put(diff, resolution="CORRECTED_INVOICE", remarks=reason)
        corrected = self.add(
            "INVOICE",
            {
                **deepcopy(old.data),
                "supersedes_id": old.id,
                "correction_reason": reason,
            },
            packet=self.packet(old.packet_id),
            status="TRANSFERRED",
        )
        self.invoice_values(corrected, d)

    def invoice_verify(self, d):
        invoice = self.resource(d.get("invoice_id"), "INVOICE")
        self.allow("INVOICE_VERIFIER")
        if invoice.status != "UPLOADED" or self.differences(invoice=invoice.id):
            fail("發票須已上傳且無未結差異", 409)
        if invoice.data.get("manual_comparison") and not text(
            d, "manual_verification_basis", False
        ):
            fail("跨幣種／單位須明確人工核對依據，不得默認換算")
        invoice.status = "VERIFIED"
        put(
            invoice,
            verified_by=self.user.id,
            verified_at=utcnow().isoformat(),
            verification_evidence=self.evidence(d),
            verification_reason=text(d, "remarks"),
            manual_verification_basis=text(d, "manual_verification_basis", False),
        )

    def request_invoice_void(self, d):
        invoice = self.resource(d.get("invoice_id"), "INVOICE")
        self.buyer(self.packet(invoice.packet_id))
        if invoice.status not in {"VERIFIED", "UPLOADED", "EXCEPTION"}:
            fail("此發票不能申請沖銷", 409)
        put(
            invoice,
            void_request_by=self.user.id,
            void_reason=text(d, "remarks"),
            void_request_evidence=self.evidence(d),
        )
        invoice.status = "VOID_PENDING"

    def invoice_void(self, d):
        invoice = self.resource(d.get("invoice_id"), "INVOICE")
        self.allow("INVOICE_VERIFIER")
        if invoice.status != "VOID_PENDING" or not invoice.data.get("void_request_by"):
            fail("須先由原買手提出受控沖銷", 409)
        invoice.status = "VOID"
        put(
            invoice,
            void_verified_by=self.user.id,
            void_verified_at=utcnow().isoformat(),
            void_evidence=self.evidence(d),
            void_verification_reason=text(d, "remarks"),
        )
        for allocation in rows(
            InvoiceAllocation, invoice_id=invoice.id, status="ACTIVE"
        ):
            allocation.status = "VOID"
        for diff in self.differences(invoice=invoice.id):
            diff.status = "RESOLVED"
            put(diff, resolution="VOIDED_INVOICE")
        self.packet(invoice.packet_id).status = "INVOICE_WAITING"

    def supplement(self, d):
        self.allow(
            "ROOM",
            "WAREHOUSE_CLERK",
            "INVOICE_UPLOADER",
            "INVOICE_VERIFIER",
            "BUYER_CRYSTAL",
            "BUYER_DIAMOND",
            "BUYER_GEMS",
        )
        self.add(
            "SUPPLEMENT",
            {"remarks": text(d, "remarks"), "evidence_id": self.evidence(d)},
        )

    def ready_close(self):
        if self.differences():
            fail("有未結差異，不可香港核對或關單", 409)
        if any(self.gap(order_line) > 0 for order_line in self.lines):
            fail("還有未分配供料缺口", 409)
        if any(r.status == "PENDING" for r in self.resources("SUPPLY")):
            fail("供料尚未交收", 409)
        for packet in self.packets:
            if packet.status == "CANCELLED":
                continue
            if not packet.data.get("delivery_complete"):
                fail("訂購單未完成實收核銷", 409)
            receipts = self.resources("RECEIPT", packet_id=packet.id)
            for receipt in receipts:
                if not self.settled(receipt) or not any(
                    r.data["receipt_id"] == receipt.id
                    for r in self.resources("WAREHOUSE")
                ):
                    fail("留用核銷或獨立收發倉單未齊", 409)
                if self.invoiced(receipt) != self.retained(receipt):
                    fail("發票未覆蓋所有有效留用量", 409)
            if any(
                i.status not in {"VERIFIED", "VOID", "SUPERSEDED"}
                for i in self.resources("INVOICE", packet_id=packet.id)
            ):
                fail("發票尚未完成工廠核對", 409)

    def request_hk(self, d):
        self.allow("BUYER_CRYSTAL", "BUYER_DIAMOND", "BUYER_GEMS")
        if self.order.status == "HK_REWORK":
            fail("請使用補件後重新提交", 409)
        self.ready_close()
        self.order.status = "HK_REVIEW"

    def hk_review(self, d):
        self.allow("HK_CLOSER")
        if self.order.status != "HK_REVIEW":
            fail("尚未進香港確認", 409)
        decision = text(d, "decision")
        proof = self.evidence(d)
        reason = text(d, "remarks")
        if decision not in {"CONFIRMED", "RETURNED"}:
            fail("香港結果不正確")
        if decision == "CONFIRMED":
            self.ready_close()
        self.add(
            "HK_REVIEW",
            {
                "version": self.order.version,
                "decision": decision,
                "remarks": reason,
                "evidence_id": proof,
                "snapshot_hash": digest(self.public(audit=False)),
            },
            status=decision,
        )
        self.order.status = "CLOSED" if decision == "CONFIRMED" else "HK_REWORK"
        if decision == "CONFIRMED":
            for packet in self.packets:
                packet.status = "COMPLETED"

    def resubmit_hk(self, d):
        self.allow("BUYER_CRYSTAL", "BUYER_DIAMOND", "BUYER_GEMS")
        if self.order.status != "HK_REWORK":
            fail("不是香港補件階段", 409)
        self.ready_close()
        self.supplement(d)
        self.order.status = "HK_REVIEW"

    def close_supply(self, d):
        self.room(self.order.data["demand_room"])
        if (
            any(p.status != "CANCELLED" for p in self.packets)
            or any(self.gap(order_line) != 0 for order_line in self.lines)
            or any(r.status == "PENDING" for r in self.resources("SUPPLY"))
        ):
            fail("尚有缺口、外購或待交收供料", 409)
        self.evidence(d)
        text(d, "remarks")
        self.order.status = (
            "CLOSED_INTERNAL"
            if any(
                r.data["source"] == "INTERNAL" and r.status == "CONFIRMED"
                for r in self.resources("SUPPLY")
            )
            else "CLOSED_STOCK"
        )

    def note(self, d):
        self.allow(*[r for r in ROLES if r != "AUDITOR"])
        self.add("NOTE", {"remarks": text(d, "remarks")})

    def run(self, action, data):
        if self.order.data.get("flow_kind") == "STEP1_INQUIRY":
            fail("此單是石房查詢工單，請使用逐項查詢回覆；不可直接操作後續採購", 409)
        if self.order.status in FINAL:
            fail("已結案／取消，僅可查閱歷史", 409)
        if self.order.status == "DRAFT" and action not in {
            "activate",
            "edit_draft",
            "cancel_order",
            "note",
        }:
            fail("請先啟動需求", 409)
        if not isinstance(action, str) or action not in COMMANDS:
            fail("不支援此業務操作", 422)
        handler = getattr(self, action, None)
        from .prd_v1_forms import FORMS

        self.validate_fields(data, FORMS[action]["fields"])
        before = {
            "status": self.order.status,
            "packets": {p.id: p.status for p in self.packets},
        }
        handler(data)
        if before["status"] in {"HK_REVIEW", "HK_REWORK"} and action not in {
            "hk_review",
            "resubmit_hk",
            "note",
            "supplement",
        }:
            self.order.status = "PROCUREMENT"
        if self.order.status not in FINAL | {"DRAFT", "HK_REVIEW", "HK_REWORK"}:
            self.order.status = (
                "PROCUREMENT"
                if any(p.status != "CANCELLED" for p in self.packets)
                else "SUPPLY_REVIEW"
                if all(len(self.checks(order_line)) == 4 for order_line in self.lines)
                else "INVENTORY"
            )
        self.order.version += 1
        event(
            self.order,
            self.user,
            action,
            {
                "input": deepcopy(data),
                "before": before,
                "after_status": self.order.status,
            },
        )
        db.session.flush()
        self.sync_tasks()

    @staticmethod
    def validate_fields(data, fields):
        if not isinstance(data, dict):
            fail("操作資料必須為物件")
        allowed = {f["name"] for f in fields}
        if set(data) - allowed:
            fail("包含此操作不接受的欄位；整單批准不接受逐行局部批准資料")
        for f in fields:
            value = data.get(f["name"])
            if value is None or value == "":
                if f["required"]:
                    fail("請填寫" + f["label"])
                continue
            if f["type"] == "array":
                if not isinstance(value, list) or (f["required"] and not value):
                    fail(f["label"] + "必須為明細清單")
                if len(value) > 100:
                    fail("單次明細不可超過100行")
                for item in value:
                    Workflow.validate_fields(item, f.get("children", []))
            elif f["type"] == "integer":
                if type(value) is not int:
                    fail(f["label"] + "須為整數")
            elif f["type"] == "decimal":
                number(value, True)
            elif f["type"] == "checkbox":
                if type(value) is not bool:
                    fail(f["label"] + "須明確勾選")
            elif not isinstance(value, str):
                fail(f["label"] + "格式不正確")

    def public(self, audit=True):
        if self.order.data.get("flow_kind") == "STEP1_INQUIRY":
            from .inquiries import public

            return public(self.order, self.user)
        self.readable()
        grants = self.grants()
        commercial_roles = {
            *BUYERS.values(),
            "REQUESTER",
            "BOSS_APPROVER",
            "FINAL_APPROVER",
            "INVOICE_RECEIVER",
            "INVOICE_TRANSFER",
            "INVOICE_UPLOADER",
            "INVOICE_VERIFIER",
            "HK_CLOSER",
            "AUDITOR",
        }
        commercial = (
            admin(self.user)
            or any(g.role in commercial_roles for g in grants)
            or self.order.creator_id == self.user.id
        )
        rooms = {g.room for g in grants if g.role == "ROOM"}
        resources = []
        for r in self.resources():
            if not commercial and r.kind in COMMERCIAL:
                continue
            if not commercial and r.kind == "INVENTORY" and r.data["room"] not in rooms:
                continue
            value = serialize(r)
            if not commercial:
                value = redact_commercial(value)
            resources.append(value)
        data = {
            "id": self.order.id,
            "number": self.order.number,
            "title": self.order.title,
            "source_reference": self.order.source_reference,
            "status": self.order.status,
            "version": self.order.version,
            "policy": self.order.policy
            if commercial
            else {"version": self.order.policy["version"]},
            "data": self.order.data,
            "created_at": self.order.created_at.isoformat(),
            "lines": [
                {
                    **serialize(order_line),
                    "gap": str(self.gap(order_line)),
                    "supplied": str(self.supplied(order_line)),
                }
                for order_line in self.lines
            ],
            "packets": [serialize(p) for p in self.packets] if commercial else [],
            "resources": resources,
            "allocations": [
                serialize(a) for a in rows(InvoiceAllocation, order_id=self.order.id)
            ]
            if commercial
            else [],
            "invoice_lines": [
                serialize(a) for a in rows(WorkInvoiceLine, order_id=self.order.id)
            ]
            if commercial
            else [],
            "files": [
                serialize(f)
                for f in rows(WorkFile, order_id=self.order.id)
                if commercial
                or f.purpose
                in {"SOURCE", "INVENTORY", "SUPPLY", "RECEIPT", "WAREHOUSE", "RETURN"}
            ],
            "tasks": [
                serialize(t)
                for t in rows(WorkTask, order_id=self.order.id)
                if admin(self.user) or t.user_id == self.user.id
            ],
            "actions": self.actions(),
            "room_scopes": sorted(
                {g.room for g in grants if g.role in {"ROOM", "INTERNAL_TRANSFER"}}
            ),
            "approval_stages": [
                stage
                for stage, role in [("A", "BOSS_APPROVER"), ("B", "FINAL_APPROVER")]
                if any(g.role == role for g in grants)
            ],
            "people": {
                str(g.user_id): db.session.get(User, g.user_id).display_name
                for g in rows(WorkGrant, order_id=self.order.id)
            },
        }
        if audit:
            data["events"] = (
                [serialize(e) for e in rows(WorkEvent, order_id=self.order.id)]
                if commercial
                else []
            )
        return data

    def actions(self):
        if admin(self.user) or self.order.status in FINAL:
            return []
        from .work_navigation import workspaces

        allowed = {a for w in workspaces(self.user) for a in w["commands"]}
        allowed.update(
            {
                "activate",
                "edit_draft",
                "revise_demand",
                "cancel_order",
                "note",
                "supplement",
            }
        )
        available = []
        roles = {g.role for g in self.grants()}
        for name, spec in COMMANDS.items():
            if name in allowed and roles.intersection(spec["roles"]):
                available.append(name)
        if not any(
            g.role in {"ROOM", "REQUESTER"} and g.room in {"LF", "PY"}
            for g in self.grants()
        ):
            available = [
                a
                for a in available
                if a not in {"activate", "edit_draft", "revise_demand", "cancel_order"}
            ]
        if self.order.status == "DRAFT":
            return [
                a
                for a in available
                if a in {"activate", "edit_draft", "cancel_order", "note"}
            ]
        available = [a for a in available if a not in {"activate", "edit_draft"}]
        from .handoff_guards import ever_processed

        if ever_processed(self.order):
            available = [a for a in available if a != "cancel_order"]
        stages = {
            "quote": {"QUOTATION"},
            "select_quote": {"QUOTATION"},
            "submit_a": {"QUOTATION"},
            "approval": {"PRE_APPROVAL_PENDING", "FINAL_APPROVAL_PENDING"},
            "submit_b": {"FINAL_DOCUMENT"},
            "purchase": {"PURCHASE_AUTHORIZED"},
            "delivery": {"RECEIVING"},
            "finish_receiving": {"RECEIVING"},
        }
        for action, required in stages.items():
            if not any(
                p.status in required
                and (action == "approval" or p.buyer_id == self.user.id)
                for p in self.packets
            ):
                available = [a for a in available if a != action]
        for action, kind in [
            ("receipt", "DELIVERY"),
            ("warehouse", "RECEIPT"),
            ("quality", "RECEIPT"),
            ("return_stones", "RECEIPT"),
            ("settle_receipt", "RECEIPT"),
            ("confirm_return", "RETURN"),
            ("reverse_return", "RETURN"),
            ("invoice_transfer", "INVOICE"),
            ("invoice_upload", "INVOICE"),
            ("invoice_verify", "INVOICE"),
            ("invoice_correct", "INVOICE"),
            ("invoice_void", "INVOICE"),
            ("request_invoice_void", "INVOICE"),
            ("resolve_difference", "DIFFERENCE"),
            ("receipt_correct", "RECEIPT"),
            ("reopen_receipt", "RECEIPT"),
        ]:
            if not self.resources(kind):
                available = [a for a in available if a != action]
        if self.order.status != "HK_REVIEW":
            available = [a for a in available if a != "hk_review"]
        if self.order.status != "HK_REWORK":
            available = [a for a in available if a != "resubmit_hk"]
        return available

    def sync_tasks(self):
        desired = []
        grants = [g for g in rows(WorkGrant, order_id=self.order.id) if live(g)]

        def add(action, target, label, roles, room="", revision=1, owner=None):
            for grant in grants:
                if (
                    grant.role in roles
                    and (not room or grant.room == room)
                    and (not owner or grant.user_id == owner)
                ):
                    token = f"{action}:{target}:{revision}:{grant.user_id}"
                    desired.append((token, grant.user_id, action, target, label, room))

        if self.order.status not in FINAL:
            if self.order.status == "DRAFT":
                add(
                    "activate",
                    self.order.id,
                    "補來源並啟動需求",
                    {"ROOM", "REQUESTER"},
                    self.order.data["demand_room"],
                )
            elif self.order.status == "HK_REVIEW":
                add("hk_review", self.order.id, "香港本人現場核對", {"HK_CLOSER"})
            elif self.order.status == "HK_REWORK":
                add(
                    "resubmit_hk",
                    self.order.id,
                    "香港退回補件後重送",
                    set(BUYERS.values()),
                )
            else:
                for line in self.lines:
                    checked = {c.data["room"] for c in self.checks(line)}
                    for room in set(ROOMS) - checked:
                        add(
                            "inventory_confirm",
                            line.id,
                            "本石房查石及同版申購簽回",
                            {"ROOM"},
                            room,
                            line.revision,
                        )
                    if len(checked) == 4 and self.gap(line) > 0:
                        add(
                            "split_purchase",
                            line.id,
                            "處理供料缺口／正式拆單",
                            set(BUYERS.values()),
                            owner=line.buyer_id,
                        )
                        for check in self.checks(line):
                            if (
                                check.data["result"] == "ALTERNATIVE"
                                and "alternative_decision" not in check.data
                            ):
                                add(
                                    "confirm_alternative",
                                    check.id,
                                    "需求石房評估替代石",
                                    {"ROOM"},
                                    line.demand_room,
                                    line.revision,
                                )
                            usable = (
                                check.data["result"] in {"PARTIAL", "SUITABLE"}
                                or check.data.get("alternative_decision") == "ACCEPTED"
                            )
                            used = sum(
                                (
                                    s.quantity
                                    for s in self.resources("SUPPLY", line_id=line.id)
                                    if s.data["source"] == "STOCK"
                                    and s.data["room"] == check.data["room"]
                                    and s.status in {"PENDING", "CONFIRMED"}
                                ),
                                Decimal(0),
                            )
                            if (
                                usable
                                and check.quantity > used
                                and self.gap(line, True) > 0
                            ):
                                add(
                                    "allocate_supply",
                                    line.id,
                                    "登記本石房庫存配石",
                                    {"ROOM"},
                                    check.data["room"],
                                    line.revision,
                                )
                        if line.category == "CRYSTAL" and not any(
                            r.data["line_revision"] == line.revision
                            for r in self.resources("INTERNAL_FINDING", line_id=line.id)
                        ):
                            add(
                                "internal_finding",
                                line.id,
                                "晶石找料及通知記錄",
                                {"ROOM", "INTERNAL_TRANSFER"},
                                "GEM_FACTORY",
                                line.revision,
                            )
                        finding = next(
                            (
                                r
                                for r in self.resources(
                                    "INTERNAL_FINDING", line_id=line.id
                                )
                                if r.data["line_revision"] == line.revision
                            ),
                            None,
                        )
                        internal_used = sum(
                            (
                                s.quantity
                                for s in self.resources("SUPPLY", line_id=line.id)
                                if s.data["source"] == "INTERNAL"
                                and s.status in {"PENDING", "CONFIRMED"}
                            ),
                            Decimal(0),
                        )
                        if (
                            finding
                            and finding.quantity > internal_used
                            and self.gap(line, True) > 0
                        ):
                            add(
                                "allocate_supply",
                                line.id,
                                "登記晶石內調供料",
                                {"ROOM", "INTERNAL_TRANSFER"},
                                "GEM_FACTORY",
                                line.revision,
                            )
                for resource in self.resources("SUPPLY"):
                    if resource.status == "PENDING":
                        add(
                            "confirm_supply",
                            resource.id,
                            "需求石房確認交收",
                            {"ROOM"},
                            self.line(resource.line_id).demand_room,
                        )
                for packet in self.packets:
                    mapping = {
                        "QUOTATION": (
                            "submit_a",
                            "準備報價及老闆預審工單",
                            set(BUYERS.values()),
                        ),
                        "PRE_APPROVAL_PENDING": (
                            "approval",
                            "老闆預審",
                            {"BOSS_APPROVER"},
                        ),
                        "FINAL_DOCUMENT": (
                            "submit_b",
                            "提交同版工單給審批主管審批",
                            set(BUYERS.values()),
                        ),
                        "FINAL_APPROVAL_PENDING": (
                            "approval",
                            "審批主管審批",
                            {"FINAL_APPROVER"},
                        ),
                        "PURCHASE_AUTHORIZED": (
                            "purchase",
                            "雙批通過，建立購買指令",
                            set(BUYERS.values()),
                        ),
                        "PRE_APPROVAL_RETURNED": (
                            "revise_packet",
                            "A退回：修訂後重新雙審",
                            set(BUYERS.values()),
                        ),
                        "FINAL_APPROVAL_RETURNED": (
                            "revise_packet",
                            "B退回：修訂後重新雙審",
                            set(BUYERS.values()),
                        ),
                        "RECEIVING": (
                            "delivery",
                            "跟進送貨／留用核對",
                            set(BUYERS.values()),
                        ),
                        "INVOICE_WAITING": (
                            "invoice_received",
                            "等待供應商發票／收票",
                            {"INVOICE_RECEIVER"},
                        ),
                    }
                    if packet.status in mapping:
                        action, label, rs = mapping[packet.status]
                        add(
                            action,
                            packet.id,
                            label,
                            rs,
                            revision=packet.revision,
                            owner=packet.buyer_id
                            if rs == set(BUYERS.values())
                            else None,
                        )
                    if packet.status == "RECEIVING":
                        received = self.resources("RECEIPT", packet_id=packet.id)
                        if received and all(self.settled(r) for r in received):
                            notices = self.resources("NOTICE", packet_id=packet.id)
                            notified = all(
                                any(
                                    r.id in n.data["receipt_ids"]
                                    and number(n.data["quantities"][r.id], True)
                                    == self.retained(r)
                                    for n in notices
                                )
                                for r in received
                            )
                            add(
                                "finish_receiving" if notified else "notify_invoice",
                                packet.id,
                                "確認收貨核銷完成"
                                if notified
                                else "通知供應商按有效留用量開票",
                                set(BUYERS.values()),
                                revision=packet.revision,
                                owner=packet.buyer_id,
                            )
                for r in self.resources("DELIVERY"):
                    for item in r.data["lines"]:
                        if not any(
                            s.data["delivery_id"] == r.id
                            and s.line_id == item["line_id"]
                            for s in self.resources("RECEIPT")
                        ):
                            add(
                                "receipt",
                                r.id,
                                "石房確認送貨行實收",
                                {"ROOM"},
                                r.data["room"],
                            )
                for r in self.resources("RECEIPT"):
                    if not any(
                        w.data["receipt_id"] == r.id
                        for w in self.resources("WAREHOUSE")
                    ):
                        add(
                            "warehouse",
                            r.id,
                            "收發登記獨立倉單",
                            {"WAREHOUSE_CLERK"},
                            r.data["room"],
                        )
                    if not any(
                        q.data["receipt_id"] == r.id for q in self.resources("QC")
                    ):
                        add(
                            "quality",
                            r.id,
                            "品質選石及留用量",
                            {"ROOM"},
                            r.data["room"],
                        )
                    elif not self.settled(r):
                        add(
                            "settle_receipt",
                            r.id,
                            "跟進有效退貨及留用核銷",
                            {"ROOM"},
                            r.data["room"],
                        )
                        qc = next(
                            q
                            for q in self.resources("QC")
                            if q.data["receipt_id"] == r.id
                        )
                        returning = sum(
                            (
                                ret.quantity
                                for ret in self.resources("RETURN")
                                if ret.data["receipt_id"] == r.id
                                and ret.status != "REVERSED"
                            ),
                            Decimal(0),
                        )
                        if r.quantity - qc.quantity > returning:
                            add(
                                "return_stones",
                                r.id,
                                "安排未留用石料退回",
                                {"RETURN_" + r.data["room"]},
                                r.data["room"],
                            )
                for r in self.resources("RETURN"):
                    if r.status in {"IN_TRANSIT", "PARTIALLY_CONFIRMED"}:
                        add(
                            "confirm_return",
                            r.id,
                            "確認供應商累計已收退貨",
                            set(BUYERS.values()),
                            owner=self.packet(r.packet_id).buyer_id,
                        )
                for r in self.resources("INVOICE"):
                    mapping = {
                        "RECEIVED": (
                            "invoice_transfer",
                            {"INVOICE_TRANSFER"},
                            "發票帶廠交接",
                        ),
                        "TRANSFERRED": (
                            "invoice_upload",
                            {"INVOICE_UPLOADER"},
                            "登記發票及核銷分攤",
                        ),
                        "UPLOADED": (
                            "invoice_verify",
                            {"INVOICE_VERIFIER"},
                            "工廠核對發票",
                        ),
                        "EXCEPTION": (
                            "invoice_correct",
                            {"INVOICE_UPLOADER"},
                            "更正發票差異",
                        ),
                    }
                    mapping["VOID_PENDING"] = (
                        "invoice_void",
                        {"INVOICE_VERIFIER"},
                        "覆核買手提出的受控發票沖銷",
                    )
                    if r.status in mapping:
                        action, rs, label = mapping[r.status]
                        add(action, r.id, label, rs)
                for diff in self.differences():
                    if diff.packet_id:
                        add(
                            "resolve_difference",
                            diff.id,
                            "復核差異／補正資料",
                            set(BUYERS.values()),
                            owner=self.packet(diff.packet_id).buyer_id,
                        )
                try:
                    self.ready_close()
                except APIError:
                    pass
                else:
                    if any(p.status != "CANCELLED" for p in self.packets):
                        add(
                            "request_hk",
                            self.order.id,
                            "資料齊備，送香港本人核對",
                            set(BUYERS.values()),
                        )
                    else:
                        add(
                            "close_supply",
                            self.order.id,
                            "需求石房確認非外購供料結案",
                            {"ROOM"},
                            self.order.data["demand_room"],
                        )
        desired_map = {v[0]: v for v in desired}
        existing = {t.token: t for t in rows(WorkTask, order_id=self.order.id)}
        for token, t in existing.items():
            if token not in desired_map and t.status == "OPEN":
                t.status = "COMPLETED"
                t.completed_at = utcnow()
        for token, user, action, target, label, room in desired_map.values():
            if token not in existing:
                db.session.add(
                    WorkTask(
                        order_id=self.order.id,
                        user_id=user,
                        token=token,
                        action=action,
                        target_id=target,
                        label=label,
                        room=room,
                    )
                )
            elif existing[token].status != "OPEN":
                existing[token].status = "OPEN"
                existing[token].started_at = utcnow()
                existing[token].completed_at = None


def serialize(row):
    result = {}
    for col in row.__table__.columns:
        value = getattr(row, col.name)
        result[col.name] = (
            str(value)
            if isinstance(value, Decimal)
            else value.isoformat()
            if isinstance(value, (date, datetime))
            else value
        )
    if isinstance(row, WorkFile):
        result.pop("storage_key", None)
    return result


# Shared by API and the task-oriented form renderer; field schemas live in a
# separate module to keep business validation authoritative in these handlers.
COMMANDS = {
    "activate": {"roles": ["ROOM", "REQUESTER"]},
    "inventory_confirm": {"roles": ["ROOM"]},
    "edit_draft": {"roles": ["ROOM", "REQUESTER"]},
    "revise_demand": {"roles": ["ROOM"]},
    "cancel_order": {"roles": ["ROOM", "REQUESTER"]},
    "reverse_supply": {"roles": ["ROOM"]},
    "cancel_packet": {"roles": list(set(BUYERS.values()))},
    "receipt_correct": {"roles": ["ROOM"]},
    "reopen_receipt": {"roles": ["ROOM"]},
    "request_invoice_void": {"roles": list(set(BUYERS.values()))},
    "invoice_void": {"roles": ["INVOICE_VERIFIER"]},
    "confirm_alternative": {"roles": ["ROOM"]},
    "internal_finding": {"roles": ["ROOM", "INTERNAL_TRANSFER"]},
    "allocate_supply": {"roles": ["ROOM", "INTERNAL_TRANSFER"]},
    "confirm_supply": {"roles": ["ROOM"]},
    "split_purchase": {"roles": list(set(BUYERS.values()))},
    **{
        a: {"roles": list(set(BUYERS.values()))}
        for a in [
            "quote",
            "select_quote",
            "submit_a",
            "submit_b",
            "revise_packet",
            "purchase",
            "delivery",
            "confirm_return",
            "resolve_difference",
            "notify_invoice",
            "finish_receiving",
            "request_hk",
            "resubmit_hk",
        ]
    },
    "approval": {"roles": ["BOSS_APPROVER", "FINAL_APPROVER"]},
    "receipt": {"roles": ["ROOM"]},
    "warehouse": {"roles": ["WAREHOUSE_CLERK"]},
    "quality": {"roles": ["ROOM"]},
    "return_stones": {"roles": ["RETURN_LF", "RETURN_PY"]},
    "reverse_return": {"roles": ["RETURN_LF", "RETURN_PY"]},
    "settle_receipt": {"roles": ["ROOM"]},
    "invoice_received": {"roles": ["INVOICE_RECEIVER"]},
    "invoice_transfer": {"roles": ["INVOICE_TRANSFER"]},
    "invoice_upload": {"roles": ["INVOICE_UPLOADER"]},
    "invoice_correct": {"roles": ["INVOICE_UPLOADER"]},
    "invoice_verify": {"roles": ["INVOICE_VERIFIER"]},
    "supplement": {
        "roles": [
            "ROOM",
            "WAREHOUSE_CLERK",
            "INVOICE_UPLOADER",
            "INVOICE_VERIFIER",
            *set(BUYERS.values()),
        ]
    },
    "hk_review": {"roles": ["HK_CLOSER"]},
    "close_supply": {"roles": ["ROOM"]},
    "note": {"roles": [r for r in ROLES if r != "AUDITOR"]},
}


def redact_commercial(value):
    # Delivery/receipt payloads carry private approved-price snapshots internally.
    # Hiding only QUOTE resources would still disclose those nested copies.
    if isinstance(value, dict):
        return {
            k: redact_commercial(v)
            for k, v in value.items()
            if k
            not in {
                "choice",
                "choices",
                "snapshot",
                "quote",
                "selling_price",
                "factory_price",
                "unit_price",
                "price",
                "comparison_basis",
            }
        }
    if isinstance(value, list):
        return [redact_commercial(v) for v in value]
    return value
