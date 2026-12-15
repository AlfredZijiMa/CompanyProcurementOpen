"""Freeze business terms separately from mutable task/attachment revision counters."""

from hashlib import sha256
import json

from ..extensions import db
from ..models import (
    ApprovalRecord,
    ProductionOrder,
    SupplierQuotation,
    SupplierQuotationItem,
)
from ..schemas.validation import APIError


def digest(value):
    return sha256(
        json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
        ).encode("utf-8")
    ).hexdigest()


def terms(request, item, flow):
    from .workflow import public_row, rows

    header = public_row(request)
    for name in ("status", "version", "created_at", "updated_at"):
        header.pop(name, None)
    order = (
        db.session.get(ProductionOrder, request.production_order_id)
        if request.production_order_id
        else None
    )
    header["production_order_reference"] = order.reference if order else None
    detail = public_row(item)
    for name in ("created_at", "updated_at"):
        detail.pop(name, None)
    quotes = []
    for line in rows(SupplierQuotationItem, procurement_item_id=item.id):
        quote = db.session.get(SupplierQuotation, line.quotation_id)
        quotes.append(
            {
                "id": quote.id,
                "supplier_id": quote.supplier_id,
                "currency": quote.currency,
                "quotation_date": quote.quotation_date.isoformat(),
                "notes": quote.notes,
                "evidence_attachment_id": quote.evidence_attachment_id,
                "unit_price": str(line.unit_price),
                "quantity": str(line.quantity),
            }
        )
    return {
        "request": header,
        "item": detail,
        "quotations": quotes,
        "quotation_id": flow.quotation_id,
        "selling_price": format(flow.selling_price, ".4f")
        if flow.selling_price is not None
        else None,
        "selling_currency": flow.selling_currency,
        "sales_contact": flow.sales_contact,
    }


def require_current_document(request, item, flow):
    if (
        not flow.approval_version
        or not flow.approval_snapshot
        or not flow.approval_hash
        or digest(flow.approval_snapshot) != flow.approval_hash
        or terms(request, item, flow) != flow.approval_snapshot.get("terms")
    ):
        raise APIError(
            "審批資料版本不一致或缺少版本快照；已阻擋，請聯絡負責人確認更正規則",
            409,
            "APPROVAL_VERSION_MISMATCH",
        )


def require_decisions(request, item, flow, stages):
    require_current_document(request, item, flow)
    decisions = db.session.scalars(
        db.select(ApprovalRecord)
        .where(ApprovalRecord.item_id == item.id)
        .order_by(ApprovalRecord.id)
    ).all()
    for stage in stages:
        latest = next((row for row in reversed(decisions) if row.stage == stage), None)
        if (
            not latest
            or latest.status != "APPROVED"
            or latest.document_version != flow.approval_version
            or latest.snapshot_hash != flow.approval_hash
            or latest.snapshot != flow.approval_snapshot
            or digest(latest.snapshot) != latest.snapshot_hash
        ):
            raise APIError(
                "文件 兩級 必須依序批准且屬於同一資料版本", 409, "APPROVAL_REQUIRED"
            )
