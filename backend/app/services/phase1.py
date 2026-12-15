"""Phase 1 MVP: collection resources with explicit settlement/review gates."""

from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation
from ..extensions import db
from ..models import (
    InventoryTask,
    InventoryLocation,
    ItemWorkflow,
    ProcurementItem,
    PurchaseOrderItem,
    PurchaseOrder,
    StoneArrival,
    StoneIdentification,
    StoneSelection,
    StoneReturn,
    UsageSettlement,
    UsageAdjustment,
    SupplierInvoice,
    InvoiceReview,
    InvoiceFile,
    HkConfirmation,
)
from ..models import SystemSetting
from ..schemas.validation import APIError, text, positive_quantity
from .audit import record
from .approval_policy import digest, require_decisions

PERMISSIONS = {
    "arrival": "inventory.write",
    "selection": "inventory.write",
    "return": "inventory.write",
    "settle_usage": "inventory.write",
    "adjust_usage": "usage.adjust",
    "submit_final": "procurement.write",
    "invoice_upload": "invoices.upload",
    "invoice_file": "invoices.upload",
    "invoice_verify": "invoices.verify",
    "finish_invoices": "invoices.verify",
    "hk_confirm": "hk.confirm",
}
DEFAULT_ROUTING = {
    "inventory_sites": ["GEM_FACTORY", "LF", "PY", "HK"],
    "signature_sites": {
        "CRYSTAL": ["GEM_FACTORY", "LF", "PY"],
        "DIAMOND": ["LF", "PY"],
        "GEMSTONE": ["LF", "PY"],
        "OTHER": ["LF", "PY"],
    },
}


def assign_inventory(request):
    setting = db.session.scalar(
        db.select(SystemSetting).filter_by(key="phase1_routing")
    )
    configured = setting.value if setting else DEFAULT_ROUTING
    for item in request.items:
        flow = db.session.scalar(db.select(ItemWorkflow).filter_by(item_id=item.id))
        if request.workflow_mode == "PHASE1" and not flow.routing_profile:
            flow.routing_profile = configured
        profile = flow.routing_profile or DEFAULT_ROUTING
        locations = db.session.scalars(
            db.select(InventoryLocation).where(
                InventoryLocation.is_active.is_(True),
                InventoryLocation.code.in_(profile["inventory_sites"]),
            )
        ).all()
        existing = set(
            db.session.scalars(
                db.select(InventoryTask.location_id).where(
                    InventoryTask.item_id == item.id
                )
            )
        )
        for location in locations:
            if location.id not in existing:
                db.session.add(InventoryTask(item_id=item.id, location_id=location.id))


def batches(item):
    return db.session.scalars(
        db.select(StoneArrival)
        .join(PurchaseOrderItem)
        .where(PurchaseOrderItem.procurement_item_id == item.id)
        .order_by(StoneArrival.id)
    ).all()


def candidate(item):
    arrivals = batches(item)
    ids = [a.id for a in arrivals]
    returned = db.session.scalar(
        db.select(db.func.coalesce(db.func.sum(StoneReturn.quantity), 0)).where(
            StoneReturn.arrival_id.in_(ids)
        )
    )
    adjusted = db.session.scalar(
        db.select(
            db.func.coalesce(db.func.sum(UsageAdjustment.quantity_delta), 0)
        ).where(UsageAdjustment.item_id == item.id)
    )
    return sum((a.quantity for a in arrivals), Decimal(0)) - returned + adjusted


def extended_item(item):
    from .workflow import public_row, rows

    arrivals = batches(item)
    review_rows = rows(InvoiceReview, item_id=item.id)
    return {
        "arrivals": [
            {
                **public_row(a),
                "identifications": [
                    public_row(r) for r in rows(StoneIdentification, arrival_id=a.id)
                ],
                "selections": [
                    public_row(r) for r in rows(StoneSelection, arrival_id=a.id)
                ],
                "returns": [public_row(r) for r in rows(StoneReturn, arrival_id=a.id)],
            }
            for a in arrivals
        ],
        "candidate_usage": str(candidate(item)),
        "adjustments": [public_row(r) for r in rows(UsageAdjustment, item_id=item.id)],
        "settlement": next(
            (public_row(r) for r in rows(UsageSettlement, item_id=item.id)), None
        ),
        "invoices": [
            {
                **public_row(db.session.get(SupplierInvoice, r.invoice_id)),
                "review": public_row(r),
                "files": [
                    public_row(f) for f in rows(InvoiceFile, invoice_id=r.invoice_id)
                ],
            }
            for r in review_rows
        ],
        "hk_confirmation": next(
            (public_row(r) for r in rows(HkConfirmation, item_id=item.id)), None
        ),
    }


def batch_for(item, data):
    if type(data.get("batch_id")) is not int:
        raise APIError("請選擇到貨批次")
    batch = next((a for a in batches(item) if a.id == data["batch_id"]), None)
    if not batch:
        raise APIError("批次不屬於此石料", 404)
    return batch


def execute(request, item, data, user):
    from .workflow import amount, evidence, required_date, rows, snapshot
    from .procurement import require_version

    action = data.get("action")
    if action in {"invoice", "archive", "prepare_archive"}:
        raise APIError("Phase 1 請依發票上傳、工廠核對及香港現場確認流程操作", 409)
    if action not in PERMISSIONS:
        return None
    if PERMISSIONS[action] not in user.permission_codes:
        raise APIError("沒有此操作的授權", 403, "FORBIDDEN")
    require_version(request, data.get("request_version"))
    flow = db.session.scalar(db.select(ItemWorkflow).filter_by(item_id=item.id))
    if type(data.get("version")) is not int or flow.version != data["version"]:
        raise APIError("資料已更新，請重新載入", 409, "STALE_WORKFLOW")
    allowed = {
        "arrival": {"ARRIVAL", "RECEIVING"},
        "selection": {"RECEIVING"},
        "return": {"RECEIVING"},
        "settle_usage": {"RECEIVING"},
        "adjust_usage": {"RECEIVING"},
        "submit_final": {"FINAL_DOCUMENT"},
        "invoice_upload": {"INVOICE"},
        "invoice_file": {"INVOICE"},
        "invoice_verify": {"INVOICE"},
        "finish_invoices": {"INVOICE"},
        "hk_confirm": {"HK_REVIEW"},
    }
    if request.status in {"CLOSED", "CANCELLED"} or flow.stage not in allowed[action]:
        raise APIError("目前階段不允許此操作", 409, "INVALID_STAGE")
    now = datetime.now(timezone.utc)
    before = {"stage": flow.stage, "version": flow.version, "item_id": item.id}
    details = {"remarks": text(data, "remarks", 4000)}
    if action == "submit_final":
        require_decisions(request, item, flow, ["BOSS_APPROVAL"])
        details["evidence_attachment_id"] = evidence(
            data, "evidence_attachment_id", request.id, "FINAL_ORDER"
        )
        # Evidence B is a separate resource, linked to the same frozen business terms.
        details["document_version"] = flow.approval_version
        flow.stage = "HK_APPROVAL"
    elif action == "arrival":
        mode = data.get("delivery_mode")
        if (
            mode not in {"CUSTOMS", "DIRECT", "LOCAL"}
            or (mode == "DIRECT" and item.category != "GEMSTONE")
            or (mode == "LOCAL" and item.category != "CRYSTAL")
        ):
            raise APIError("請選擇此石種適用的送廠方式")
        quantity = positive_quantity(data.get("quantity"))
        received = sum((a.quantity for a in batches(item)), Decimal(0))
        if received + quantity > item.quantity:
            raise APIError("累計到貨不可超過批准需求；超收政策待確認")
        prefix = {"GEMSTONE": "G", "DIAMOND": "D"}.get(item.category)
        identifier = text(data, "identification", 100, bool(prefix))
        if prefix and (not identifier.startswith(prefix) or len(identifier) < 2):
            raise APIError(f"請填有效 {prefix} 號碼")
        line = db.session.scalar(
            db.select(PurchaseOrderItem).filter_by(
                purchase_order_id=flow.purchase_order_id, procurement_item_id=item.id
            )
        )
        batch = StoneArrival(
            purchase_order_item_id=line.id,
            arrival_date=required_date(data, "arrival_date", allow_future=True),
            quantity=quantity,
            delivery_mode=mode,
            transport_reference=text(data, "transport_reference", 200, True),
            remarks=details["remarks"],
        )
        db.session.add(batch)
        db.session.flush()
        if identifier:
            db.session.add(
                StoneIdentification(
                    arrival_id=batch.id, kind=prefix or "UNCONFIRMED", value=identifier
                )
            )
        details.update(
            batch_id=batch.id,
            evidence_attachment_id=evidence(
                data, "evidence_attachment_id", request.id, "TRANSPORT"
            ),
            quantity=str(quantity),
        )
        flow.arrival_id, flow.stage = batch.id, "RECEIVING"
    elif action == "selection":
        batch = batch_for(item, data)
        if rows(StoneSelection, arrival_id=batch.id):
            raise APIError("此批次已選石；更正政策待確認", 409)
        used = amount(data.get("quantity_used"))
        if used > batch.quantity:
            raise APIError("选用量不可超過批次到貨")
        selection = StoneSelection(
            arrival_id=batch.id,
            selected_by_id=user.id,
            selected_at=now,
            quantity_used=used,
            remarks=text(data, "remarks", 4000, True),
        )
        db.session.add(selection)
        details.update(
            batch_id=batch.id,
            quantity_used=str(used),
            evidence_attachment_id=evidence(
                data, "evidence_attachment_id", request.id, "SUPPORT"
            ),
        )
    elif action == "return":
        batch = batch_for(item, data)
        selections = rows(StoneSelection, arrival_id=batch.id)
        if not selections:
            raise APIError("請先完成此批次選石")
        quantity = positive_quantity(data.get("quantity"))
        returned = sum(
            (r.quantity for r in rows(StoneReturn, arrival_id=batch.id)), Decimal(0)
        )
        if returned + quantity > batch.quantity - selections[0].quantity_used:
            raise APIError("累計退貨不可超過此批次未選用量")
        return_date = required_date(data, "return_date", allow_future=True)
        db.session.add(
            StoneReturn(
                arrival_id=batch.id,
                returned_by_id=user.id,
                return_date=return_date,
                quantity=quantity,
                remarks=text(data, "remarks", 4000, True),
            )
        )
        details.update(
            batch_id=batch.id,
            quantity=str(quantity),
            evidence_attachment_id=evidence(
                data, "evidence_attachment_id", request.id, "RETURN"
            ),
        )
    elif action == "adjust_usage":
        try:
            delta = Decimal(str(data.get("quantity_delta")))
            if (
                not delta.is_finite()
                or delta == 0
                or abs(delta) >= Decimal("10000000000")
                or delta != delta.quantize(Decimal("0.0001"))
            ):
                raise ValueError
        except (InvalidOperation, ValueError):
            raise APIError("調整量須為非零、最多四位小數") from None
        if candidate(item) + delta < 0 or candidate(item) + delta > sum(
            (a.quantity for a in batches(item)), Decimal(0)
        ):
            raise APIError("調整後留用量不可負數或超過到貨")
        attachment = evidence(data, "evidence_attachment_id", request.id, "SUPPORT")
        reason = text(data, "remarks", 4000, True)
        db.session.add(
            UsageAdjustment(
                item_id=item.id,
                quantity_delta=delta,
                actor_id=user.id,
                reason=reason,
                evidence_attachment_id=attachment,
            )
        )
        details.update(quantity_delta=str(delta), evidence_attachment_id=attachment)
    elif action == "settle_usage":
        arrivals = batches(item)
        if sum((a.quantity for a in arrivals), Decimal(0)) != item.quantity:
            raise APIError("尚有未到貨數量；短收關閉政策待確認")
        for a in arrivals:
            selections = rows(StoneSelection, arrival_id=a.id)
            returned = sum(
                (r.quantity for r in rows(StoneReturn, arrival_id=a.id)), Decimal(0)
            )
            if not selections or selections[0].quantity_used + returned != a.quantity:
                raise APIError("每個批次須選石完成並記錄全部未選用石料的退貨")
        quantity = candidate(item)
        notice = text(data, "supplier_notification", 1000, True)
        db.session.add(
            UsageSettlement(
                item_id=item.id,
                quantity=quantity,
                confirmed_by_id=user.id,
                confirmed_at=now,
                notification=notice,
            )
        )
        details.update(candidate_quantity=str(quantity), supplier_notification=notice)
        flow.stage = "INVOICE" if quantity > 0 else "SETTLEMENT_HOLD"
    elif action in {"invoice_upload", "invoice_file", "invoice_verify"}:
        settlement = db.session.scalar(
            db.select(UsageSettlement).filter_by(item_id=item.id)
        )
        if action == "invoice_upload":
            purchase = db.session.get(PurchaseOrder, flow.purchase_order_id)
            quantity = positive_quantity(data.get("quantity"))
            existing_quantity = sum(
                (r.quantity for r in rows(InvoiceReview, item_id=item.id)), Decimal(0)
            )
            if existing_quantity + quantity > settlement.quantity:
                raise APIError("已登錄發票數量不可超過核對留用量")
            invoice_date = required_date(data, "invoice_date")
            attachment = evidence(data, "invoice_attachment_id", request.id, "INVOICE")
            invoice = SupplierInvoice(
                supplier_id=purchase.supplier_id,
                purchase_order_id=purchase.id,
                number=text(data, "number", 100, True),
                invoice_date=invoice_date,
                amount=amount(data.get("amount")),
                currency=purchase.currency,
                invoice_attachment_id=attachment,
            )
            db.session.add(invoice)
            db.session.flush()
            db.session.add(
                InvoiceReview(
                    invoice_id=invoice.id,
                    item_id=item.id,
                    quantity=quantity,
                    uploaded_by_id=user.id,
                )
            )
            db.session.add(InvoiceFile(invoice_id=invoice.id, attachment_id=attachment))
            details.update(invoice_id=invoice.id, invoice_attachment_id=attachment)
            flow.invoice_id = invoice.id
        else:
            if type(data.get("invoice_id")) is not int:
                raise APIError("請選擇發票")
            review = db.session.scalar(
                db.select(InvoiceReview).filter_by(
                    item_id=item.id, invoice_id=data["invoice_id"]
                )
            )
            if not review:
                raise APIError("發票不屬於此石料", 404)
            if review.verified_at:
                raise APIError("已核對發票不可改寫", 409)
            details["invoice_id"] = review.invoice_id
            if action == "invoice_file":
                attachment = evidence(
                    data, "invoice_attachment_id", request.id, "INVOICE"
                )
                db.session.add(
                    InvoiceFile(invoice_id=review.invoice_id, attachment_id=attachment)
                )
                details["invoice_attachment_id"] = attachment
            else:
                invoice = db.session.get(SupplierInvoice, review.invoice_id)
                line = db.session.scalar(
                    db.select(PurchaseOrderItem).filter_by(
                        purchase_order_id=invoice.purchase_order_id,
                        procurement_item_id=item.id,
                    )
                )
                expected = (review.quantity * line.unit_price).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                )
                if invoice.amount != expected:
                    raise APIError(
                        "MVP 同幣別／同單位核對金額不符；差異處理規則待確認", 409
                    )
                review.verified_by_id, review.verified_at, review.remarks = (
                    user.id,
                    now,
                    text(data, "remarks", 4000, True),
                )
    elif action == "finish_invoices":
        settlement = db.session.scalar(
            db.select(UsageSettlement).filter_by(item_id=item.id)
        )
        reviews = rows(InvoiceReview, item_id=item.id)
        if (
            not reviews
            or any(not r.verified_at for r in reviews)
            or sum((r.quantity for r in reviews), Decimal(0)) != settlement.quantity
        ):
            raise APIError("所有發票須經工廠核對，合計數量需符合留用量", 409)
        flow.stage = "HK_REVIEW"
    elif action == "hk_confirm":
        settlement = db.session.scalar(
            db.select(UsageSettlement).filter_by(item_id=item.id)
        )
        reviews = rows(InvoiceReview, item_id=item.id)
        if (
            not settlement
            or not reviews
            or any(not r.verified_at for r in reviews)
            or sum((r.quantity for r in reviews), Decimal(0)) != settlement.quantity
        ):
            raise APIError("工廠發票核對未完成", 409)
        remarks = text(data, "remarks", 4000, True)
        if data.get("result") != "CONFIRMED":
            raise APIError("請完成線下檢查並確認；異常退回政策待確認")
        confirmation = HkConfirmation(
            item_id=item.id,
            actor_id=user.id,
            confirmed_at=now,
            seen_version=request.version,
            snapshot_hash=digest(extended_item(item)),
            result="CONFIRMED",
            remarks=remarks,
        )
        db.session.add(confirmation)
        db.session.get(PurchaseOrder, flow.purchase_order_id).status = "CLOSED"
        flow.stage = "COMPLETED"
        details.update(
            seen_version=request.version,
            result="CONFIRMED",
            snapshot_hash=confirmation.snapshot_hash,
        )
    flow.version += 1
    request.version += 1
    db.session.flush()
    stages = db.session.scalars(
        db.select(ItemWorkflow.stage)
        .join(ProcurementItem)
        .where(ProcurementItem.request_id == request.id)
    ).all()
    request.status = (
        "CLOSED" if stages and all(s == "COMPLETED" for s in stages) else "SUBMITTED"
    )
    record(
        user.id,
        action.upper(),
        "workflow",
        request.id,
        previous=before,
        new={"item_id": item.id, "stage": flow.stage, **details},
    )
    db.session.commit()
    return snapshot(request.id)
