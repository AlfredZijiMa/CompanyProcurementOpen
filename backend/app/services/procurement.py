from uuid import uuid4
from datetime import datetime, timezone
from ..extensions import db
from ..models import (
    StoneProcurementRequest,
    ProcurementItem,
    ProductionOrder,
    Supplier,
    ItemWorkflow,
    InventoryCheck,
    ApprovalRecord,
)
from ..models.procurement import STONE_CATEGORIES
from ..repositories.catalog import get_or_404
from ..schemas.validation import (
    APIError,
    text,
    positive_quantity,
    optional_date,
    object_body,
)
from .audit import record


def source_fields(item):
    """Preserve attachment terms without converting auxiliary units or prices."""
    from .workflow import amount

    references = item.get("demand_references", [])
    if not isinstance(references, list) or len(references) > 100:
        raise APIError("客戶／柯打／款號參考須為最多一百項資料")
    parsed = []
    for raw in references:
        reference = object_body(raw)
        values = {
            key: text(reference, key, 120)
            for key in ("customer", "order_reference", "style_reference")
        }
        if not any(values.values()):
            raise APIError("每項需求參考至少填寫客戶、柯打或款號")
        parsed.append(values)
    price = item.get("factory_price")
    currency = text(item, "factory_currency", 3).upper()
    if price is not None and price != "":
        price = amount(price)
        if currency not in {"CNY", "HKD", "USD"}:
            raise APIError("記錄廠價時須填寫廠價幣別")
    else:
        price = None
        if currency:
            raise APIError("廠價幣別須連同廠價填寫")
    auxiliary = item.get("auxiliary_quantity")
    auxiliary_unit = text(item, "auxiliary_unit", 30)
    if auxiliary is not None and auxiliary != "":
        auxiliary = positive_quantity(auxiliary)
        if not auxiliary_unit:
            raise APIError("輔助數量須填寫單位；不作結算換算")
    else:
        auxiliary = None
        if auxiliary_unit:
            raise APIError("輔助單位須連同數量填寫")
    return {
        **{
            key: text(item, key, limit)
            for key, limit in (
                ("source_line", 40),
                ("shape", 100),
                ("size", 100),
                ("grade", 100),
                ("source_notes", 4000),
            )
        },
        "factory_price": price,
        "factory_currency": currency or None,
        "auxiliary_quantity": auxiliary,
        "auxiliary_unit": auxiliary_unit or None,
        "demand_references": parsed,
    }


def item_values(raw):
    item = object_body(raw)
    if item.get("category") not in STONE_CATEGORIES:
        raise APIError("石料類別不正確")
    return dict(
        category=item["category"],
        description=text(item, "description", 300, True),
        supplier_description=text(item, "supplier_description", 300, True, True),
        specification=text(item, "specification", 300),
        supplier_specification=text(item, "supplier_specification", 300, english=True),
        quantity=positive_quantity(item.get("quantity")),
        unit=text(item, "unit", 30, True),
        supplier_unit=text(item, "supplier_unit", 30, True, True),
        **source_fields(item),
    )


def edit_policy(row):
    flows = db.session.scalars(
        db.select(ItemWorkflow)
        .join(ProcurementItem)
        .where(ProcurementItem.request_id == row.id)
    ).all()
    approved = db.session.scalar(
        db.select(ApprovalRecord.id)
        .where(ApprovalRecord.item_id.in_([i.id for i in row.items]))
        .limit(1)
    )
    header = (
        row.status not in {"CLOSED", "CANCELLED"}
        and not approved
        and all(
            f.stage in {"INVENTORY", "SIGNOFF", "HANDOFF", "QUOTATION"} for f in flows
        )
    )
    checks = db.session.scalar(
        db.select(InventoryCheck.id)
        .where(InventoryCheck.item_id.in_([i.id for i in row.items]))
        .limit(1)
    )
    items = header and not checks and all(f.stage == "INVENTORY" for f in flows)
    return {
        "header": header,
        "items": items,
        "reason": "已有庫存確認或流程記錄，石料需求已鎖定；申請資料可在首次審批前更正。"
        if header and not items
        else "已进入審批、內部料車或完成流程，申請資料已鎖定，請保留原記錄並建立更正申請。"
        if not header
        else "",
    }


def require_version(row, version):
    if type(version) is not int or version != row.version:
        raise APIError("資料已更新，請重新載入後操作", 409, "STALE_REQUEST")


def link_order(reference):
    order = db.session.scalar(
        db.select(ProductionOrder).where(ProductionOrder.reference == reference)
    )
    if not order:
        order = ProductionOrder(reference=reference)
        db.session.add(order)
        db.session.flush()
    return order.id


def update_request(request_id, data, user_id):
    from ..schemas.serializers import procurement_json

    row = get_or_404(StoneProcurementRequest, request_id)
    require_version(row, data.get("version"))
    policy = edit_policy(row)
    if not policy["header"]:
        raise APIError(policy["reason"], 409, "REQUEST_LOCKED")
    reason = text(data, "change_reason", 1000, True)
    before = procurement_json(row)
    values = dict(
        title=text(data, "title", 200, True),
        remarks=text(data, "remarks", 4000),
        source_form_reference=text(data, "source_form_reference", 100),
        applicant_contact=text(data, "applicant_contact", 120),
        required_delivery_date=optional_date(data.get("required_delivery_date")),
    )
    reference = text(data, "production_order_reference", 80, True)
    if "items" in data:
        if not policy["items"]:
            raise APIError(
                "已有庫存確認或流程記錄，不可更改石料需求", 409, "ITEMS_LOCKED"
            )
        items = data["items"]
        if not isinstance(items, list) or not 1 <= len(items) <= 100:
            raise APIError("請填寫一至一百項石料需求")
        existing = {i.id: i for i in row.items}
        parsed, seen = [], set()
        for raw in items:
            value = item_values(raw)
            item_id = raw.get("id")
            if item_id is not None and (
                type(item_id) is not int or item_id not in existing or item_id in seen
            ):
                raise APIError("石料項目編號不屬於此申請或重複")
            if item_id is not None:
                seen.add(item_id)
            parsed.append((item_id, value))
        for item_id in existing.keys() - seen:
            from ..models import InventoryTask

            db.session.execute(
                db.delete(InventoryTask).where(InventoryTask.item_id == item_id)
            )
            flow = db.session.scalar(db.select(ItemWorkflow).filter_by(item_id=item_id))
            if flow:
                db.session.delete(flow)
        db.session.flush()
        row.items = [existing[item_id] for item_id, _ in parsed if item_id is not None]
        for item_id, value in parsed:
            if item_id is None:
                item = ProcurementItem(**value)
                row.items.append(item)
                db.session.flush()
                db.session.add(ItemWorkflow(item_id=item.id))
            else:
                item = existing[item_id]
                for key, val in value.items():
                    setattr(item, key, val)
    row.production_order_id = link_order(
        reference
    )  # Relink this request; never rename a shared production order.
    for key, value in values.items():
        setattr(row, key, value)
    row.version += 1
    from .phase1 import assign_inventory

    assign_inventory(row)
    for flow in db.session.scalars(
        db.select(ItemWorkflow)
        .join(ProcurementItem)
        .where(ProcurementItem.request_id == row.id)
    ):
        flow.version += (
            1  # Invalidate workflow forms rendered before any request correction.
        )
    db.session.flush()
    after = procurement_json(row)
    record(
        user_id,
        "EDIT_REQUEST",
        "workflow",
        row.id,
        previous=before,
        new={**after, "change_reason": reason},
    )
    db.session.commit()
    return row


def create_request(data: dict, user_id: int) -> StoneProcurementRequest:
    values = dict(
        title=text(data, "title", 200, True),
        remarks=text(data, "remarks", 4000),
        required_delivery_date=optional_date(data.get("required_delivery_date")),
        source_form_reference=text(data, "source_form_reference", 100),
        applicant_contact=text(data, "applicant_contact", 120),
    )
    order_id = data.get("production_order_id")
    order_reference = text(data, "production_order_reference", 80)
    if order_reference and order_id is not None:
        raise APIError("請只提供生產單編號或參考號碼其中一項")
    if order_reference:
        order = db.session.scalar(
            db.select(ProductionOrder).where(
                ProductionOrder.reference == order_reference
            )
        )
        if not order:
            order = ProductionOrder(reference=order_reference)
            db.session.add(order)
            db.session.flush()
        order_id = order.id
    if order_id is not None:
        if type(order_id) is not int or order_id <= 0:
            raise APIError("生產單編號格式不正確")
        get_or_404(ProductionOrder, order_id)
    items = data.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 100:
        raise APIError("請填寫一至一百項石料需求")
    parsed = []
    for raw in items:
        item = object_body(raw)
        category = item.get("category")
        if category not in STONE_CATEGORIES:
            raise APIError("石料類別不正確")
        parsed.append(
            ProcurementItem(
                category=category,
                description=text(item, "description", 300, True),
                supplier_description=text(
                    item, "supplier_description", 300, True, True
                ),
                specification=text(item, "specification", 300),
                supplier_specification=text(
                    item, "supplier_specification", 300, english=True
                ),
                quantity=positive_quantity(item.get("quantity")),
                unit=text(item, "unit", 30, True),
                supplier_unit=text(item, "supplier_unit", 30, True, True),
                **source_fields(item),
            )
        )
    number = f"PR-{datetime.now(timezone.utc):%Y%m%d}-{uuid4().hex[:12].upper()}"
    row = StoneProcurementRequest(
        number=number,
        requested_by_id=user_id,
        production_order_id=order_id,
        items=parsed,
        **values,
    )
    mode = data.get("workflow_mode", "LEGACY")
    if mode not in {"LEGACY", "PHASE1"}:
        raise APIError("無效工單流程版本")
    row.workflow_mode = mode
    db.session.add(row)
    db.session.flush()
    for item in row.items:
        db.session.add(ItemWorkflow(item_id=item.id))
    from .phase1 import assign_inventory

    assign_inventory(row)
    record(
        user_id,
        "CREATE",
        "procurement_request",
        row.id,
        new={"number": number, "status": "DRAFT"},
    )
    db.session.commit()
    return row


def rfq_data(request_id: int, supplier_id: int) -> dict:
    row = get_or_404(StoneProcurementRequest, request_id)
    supplier = get_or_404(Supplier, supplier_id)
    if not supplier.is_active:
        raise APIError("供應商已停用", 409, "SUPPLIER_INACTIVE")
    return {
        "rfq_number": f"RFQ-{row.number}-{supplier.id}",
        "date": datetime.now(timezone.utc).date().isoformat(),
        "supplier": supplier.english_name,
        "contact_person": supplier.english_contact_person or "",
        "required_delivery_date": (
            row.required_delivery_date.isoformat() if row.required_delivery_date else ""
        ),
        "items": [
            {
                "stone_material": i.category.title(),
                "description": i.supplier_description,
                "specification": i.supplier_specification or "",
                "quantity": str(i.quantity),
                "unit": i.supplier_unit,
            }
            for i in row.items
        ],
    }
