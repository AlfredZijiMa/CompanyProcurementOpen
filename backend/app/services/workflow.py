"""Original email SOP controls, with explicit evidence and item-level gates."""

from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from uuid import uuid4
from sqlalchemy.orm.exc import StaleDataError
from ..extensions import db
from ..models import (
    ItemWorkflow,
    ProcurementItem,
    StoneProcurementRequest,
    InventoryLocation,
    InventoryCheck,
    Supplier,
    SupplierQuotation,
    SupplierQuotationItem,
    ApprovalRecord,
    PurchaseOrder,
    PurchaseOrderItem,
    StoneArrival,
    StoneIdentification,
    StoneSelection,
    StoneReturn,
    SupplierInvoice,
    Attachment,
    AuditLog,
    User,
    SystemSetting,
    StoneRoomSignature,
    FactoryCartOrder,
    FinancePackage,
)
from ..repositories.catalog import get_or_404
from ..schemas.validation import APIError, text, positive_quantity, optional_date
from .audit import record
from .approval_policy import digest, terms, require_current_document, require_decisions

LOCATIONS = {"GEM_FACTORY", "LF", "PY", "HK"}
ACTION_PERMISSIONS = {
    "inventory": "inventory.check",
    "route": "inventory.write",
    "quote": "procurement.write",
    "submit": "procurement.write",
    "approve": "approvals.write",
    "purchase": "procurement.write",
    "arrival": "inventory.write",
    "selection": "inventory.write",
    "invoice": "finance.write",
    "archive": "finance.write",
    "sales": "sales.write",
    "signoff": "inventory.check",
    "receive": "procurement.write",
    "factory_cart": "inventory.check",
    "prepare_archive": "documents.prepare",
    "factory_selection": "inventory.write",
}
OPEN_RULES = [
    "Phase 1 PRD 已更新：石房必查／必簽矩陣、代理、報價門檻及退回／重送規則仍待確認。",
    "審批退回後保持阻擋；文件 兩級 版本不一致或缺少快照時不得正式購買。",
    "多批到貨、發票上傳與工廠核對分離、香港現場確認關單仍待改造；目前財務歸檔是舊版流程。",
    "內部料車先記錄到廠，再由石房選石；全部使用可交付生產，有餘石則等待內部退石／結算規則確認。",
    "180／90–120／30–60 天性質及起算點待確認；不自動計算付款期限。",
    "晶石／其他石頭識別號碼、獨立審批表與完整財務附件範圍待確認。",
]


def signature_sites(category, item_id=None):
    if item_id:
        flow = db.session.scalar(db.select(ItemWorkflow).filter_by(item_id=item_id))
        if flow and flow.routing_profile:
            return set(flow.routing_profile["signature_sites"][category])
    return {"GEM_FACTORY", "LF", "PY"} if category == "CRYSTAL" else {"LF", "PY"}


def timing_guidance(category, purchase=None):
    days = {"DIAMOND": (180, 180), "GEMSTONE": (90, 120)}.get(category)
    if category == "CRYSTAL" and purchase and purchase.procurement_origin == "MAINLAND":
        days = (30, 60)
    return {
        "selection_days": [30, 60],
        "supplier_days": list(days) if days else None,
        "basis": "原 SOP 作業參考；天數性質及起算點未定義，不作付款到期日",
    }


def amount(value, zero=True):
    try:
        if isinstance(value, bool):
            raise ValueError
        result = Decimal(str(value))
        if (
            not result.is_finite()
            or result < 0
            or (not zero and result == 0)
            or result >= Decimal("10000000000")
            or result != result.quantize(Decimal("0.0001"))
        ):
            raise ValueError
        return result
    except (InvalidOperation, ValueError):
        raise APIError("金額／用量必須為非負數，最多四位小數") from None


def required_date(data, key, *, allow_future=True):
    value = optional_date(data.get(key))
    if value is None:
        raise APIError("請提供有效日期")
    if not allow_future and value > date.today():
        raise APIError("請提供不晚於今天的有效日期")
    return value


def sales_currency(data, flow):
    if "selling_currency" not in data:
        return flow.selling_currency  # Legacy values remain explicitly unspecified.
    currency = text(data, "selling_currency", 3, True).upper()
    if currency not in {"HKD", "CNY", "USD"}:
        raise APIError("賣價幣別請選擇 HKD、CNY 或 USD")
    return currency


def evidence(data, key, request_id, purpose):
    attachment_id = data.get(key)
    if type(attachment_id) is not int:
        raise APIError("請先上傳所需支持文件")
    row = get_or_404(Attachment, attachment_id)
    if row.deleted_at or row.request_id != request_id or row.purpose != purpose:
        raise APIError("附件不屬於此申請或文件種類不符")
    return row.id


def rows(model, **filters):
    return db.session.scalars(
        db.select(model).filter_by(**filters).order_by(model.id)
    ).all()


def public_row(row):
    result = {}
    for column in row.__table__.columns:
        if column.name == "storage_key":
            continue
        value = getattr(row, column.name)
        if isinstance(value, datetime) and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        result[column.name] = (
            value.isoformat()
            if isinstance(value, (date, datetime))
            else str(value)
            if isinstance(value, Decimal)
            else value
        )
    return result


def snapshot(request_id):
    from .attachments import attachment_used

    request = get_or_404(StoneProcurementRequest, request_id)
    output = []
    for item in request.items:
        flow = db.session.scalar(
            db.select(ItemWorkflow).where(ItemWorkflow.item_id == item.id)
        )
        checks = []
        for check in rows(InventoryCheck, item_id=item.id):
            checks.append(
                {
                    **public_row(check),
                    "location": db.session.get(
                        InventoryLocation, check.location_id
                    ).name,
                    "checker": db.session.get(User, check.checker_id).display_name,
                }
            )
        quotations = []
        for line in rows(SupplierQuotationItem, procurement_item_id=item.id):
            quote = db.session.get(SupplierQuotation, line.quotation_id)
            quotations.append(
                {
                    **public_row(quote),
                    "unit_price": str(line.unit_price),
                    "supplier": db.session.get(Supplier, quote.supplier_id).name,
                }
            )
        arrival = (
            db.session.get(StoneArrival, flow.arrival_id)
            if flow and flow.arrival_id
            else None
        )
        purchase = (
            db.session.get(PurchaseOrder, flow.purchase_order_id)
            if flow and flow.purchase_order_id
            else None
        )
        output.append(
            {
                "item_id": item.id,
                "description": item.description,
                "category": item.category,
                "quantity": str(item.quantity),
                "unit": item.unit,
                "flow": public_row(flow)
                if flow
                else {"stage": "INVENTORY", "version": 0},
                "checks": checks,
                "quotations": quotations,
                "required_signature_sites": sorted(
                    signature_sites(item.category, item.id)
                ),
                "required_inventory_sites": sorted(
                    flow.routing_profile["inventory_sites"]
                    if flow and flow.routing_profile
                    else LOCATIONS
                ),
                "signatures": [
                    {
                        **public_row(s),
                        "site": db.session.get(InventoryLocation, s.location_id).code,
                        "signer": db.session.get(User, s.signer_id).display_name,
                    }
                    for s in rows(StoneRoomSignature, item_id=item.id)
                ],
                "factory_cart": next(
                    (public_row(r) for r in rows(FactoryCartOrder, item_id=item.id)),
                    None,
                ),
                "finance_package": next(
                    (public_row(r) for r in rows(FinancePackage, item_id=item.id)), None
                ),
                "timing_guidance": timing_guidance(item.category, purchase),
                "approvals": [
                    {
                        **public_row(a),
                        "approver": db.session.get(User, a.approver_id).display_name,
                    }
                    for a in rows(ApprovalRecord, item_id=item.id)
                ],
                "purchase": public_row(purchase) if purchase else None,
                "arrival": public_row(arrival) if arrival else None,
                "identifications": [
                    public_row(r)
                    for r in rows(StoneIdentification, arrival_id=arrival.id)
                ]
                if arrival
                else [],
                "selections": [
                    public_row(r) for r in rows(StoneSelection, arrival_id=arrival.id)
                ]
                if arrival
                else [],
                "returns": [
                    public_row(r) for r in rows(StoneReturn, arrival_id=arrival.id)
                ]
                if arrival
                else [],
                "invoice": public_row(db.session.get(SupplierInvoice, flow.invoice_id))
                if flow and flow.invoice_id
                else None,
            }
        )
    if request.workflow_mode == "PHASE1":
        from .phase1 import extended_item

        for value in output:
            value.update(
                extended_item(db.session.get(ProcurementItem, value["item_id"]))
            )
    result = {
        "items": output,
        "locations": [
            public_row(r) for r in rows(InventoryLocation) if r.code in LOCATIONS
        ],
        "workflow_mode": request.workflow_mode,
        "request_version": request.version,
        "request_status": request.status,
        "attachments": [
            {**public_row(r), "in_use": attachment_used(r)}
            for r in rows(Attachment, request_id=request_id)
            if not r.deleted_at
        ],
        "open_rules": OPEN_RULES,
        "history": [
            {
                **public_row(r),
                "actor": db.session.get(User, r.user_id).display_name
                if r.user_id
                else "系統",
            }
            for r in rows(AuditLog, entity_type="workflow", entity_id=request_id)
        ],
    }
    if request.workflow_mode == "PHASE1":
        result["open_rules"] = [
            "MVP 試行：四石房查庫、二／三石房經手簽名依原郵件；正式矩陣與代理待工廠確認。",
            "MVP 試行：分批累計到貨需等於需求；同幣別／同單位發票量需覆蓋留用量。超短收、零用量、稅費／損耗規則待確認。",
            "庫存出倉、內部調料結束點、審批退回及重送仍保留待確認；不自動結案或重審。",
            "香港確認只關閉採購流程；財務文件在線下交接，不表示收件、入帳或付款。",
        ]
    from .data_scope import project_workflow

    return project_workflow(result)


def execute(request_id, item_id, data, user):
    request = get_or_404(StoneProcurementRequest, request_id)
    if "request_version" in data:
        from .procurement import require_version

        require_version(request, data["request_version"])
    item = get_or_404(ProcurementItem, item_id)
    if item.request_id != request.id:
        raise APIError("石料不屬於此申請", 404)
    from .data_scope import require_item

    require_item(item, user)
    if request.workflow_mode == "PHASE1":
        from .phase1 import execute as execute_phase1

        result = execute_phase1(request, item, data, user)
        if result is not None:
            return result
    action = data.get("action")
    if not isinstance(action, str):
        raise APIError("無效流程操作")
    permission = ACTION_PERMISSIONS.get(action)
    if not permission:
        raise APIError("無效流程操作")
    if permission not in user.permission_codes:
        raise APIError("沒有操作權限", 403, "FORBIDDEN")
    flow = db.session.scalar(
        db.select(ItemWorkflow).where(ItemWorkflow.item_id == item.id)
    )
    if not flow:
        flow = ItemWorkflow(item_id=item.id, stage="INVENTORY", version=1)
        db.session.add(flow)
        if type(data.get("version")) is not int or data["version"] != 0:
            raise APIError("資料已更新，請重新載入", 409)
    elif type(data.get("version")) is not int or data["version"] != flow.version:
        raise APIError("資料已更新，請重新載入後操作", 409, "STALE_WORKFLOW")
    expected = {
        "inventory": "INVENTORY",
        "route": "INVENTORY",
        "quote": "QUOTATION",
        "sales": "QUOTATION",
        "submit": "QUOTATION",
        "signoff": "SIGNOFF",
        "receive": "HANDOFF",
        "factory_cart": "INTERNAL_REVIEW",
        "factory_selection": "FACTORY_SELECTION",
        "prepare_archive": "ARCHIVE",
        "purchase": "PURCHASE",
        "arrival": "ARRIVAL",
        "selection": "SELECTION",
        "invoice": "INVOICE",
        "archive": "ARCHIVE",
    }
    if request.status in {"CANCELLED", "CLOSED"} or (
        action in expected and flow.stage != expected[action]
    ):
        raise APIError("目前流程階段不允許此操作", 409, "INVALID_STAGE")
    before = {"item_id": item.id, "stage": flow.stage, "version": flow.version}
    now = datetime.now(timezone.utc)
    details = {}
    if action == "inventory":
        location = (
            get_or_404(InventoryLocation, data.get("location_id"))
            if type(data.get("location_id")) is int
            else None
        )
        if not location or location.code not in LOCATIONS or not location.is_active:
            raise APIError("請選擇四地庫存位置")
        if (
            flow.routing_profile
            and location.code not in flow.routing_profile["inventory_sites"]
        ):
            raise APIError("此石房未派發庫存任務", 403, "ROOM_SCOPE")
        if (
            "inventory.write" not in user.permission_codes
            and f"inventory.site.{location.code}" not in user.permission_codes
        ):
            raise APIError("只可確認所屬位置的庫存", 403, "FORBIDDEN")
        stock, alternative = (
            data.get("stock_exists"),
            data.get("alternative_usable", False),
        )
        if type(stock) is not bool or type(alternative) is not bool:
            raise APIError("請確認是否有適用庫存／可改存貨")
        check = db.session.scalar(
            db.select(InventoryCheck).filter_by(
                item_id=item.id, location_id=location.id
            )
        )
        if check:
            raise APIError(
                "此石房已確認；原始確認不可覆寫，更正規則待確認",
                409,
                "INVENTORY_CONFIRMED",
            )
        check = InventoryCheck(item_id=item.id, location_id=location.id)
        db.session.add(check)
        check.checker_id, check.checked_at = user.id, now
        check.stock_exists, check.alternative_usable, check.remarks = (
            stock,
            alternative,
            text(data, "remarks", 4000),
        )
        details = {
            "location": location.code,
            "stock_exists": stock,
            "alternative_usable": alternative,
            "remarks": check.remarks,
        }
    elif action == "route":
        if not request.production_order_id:
            raise APIError("請先補錄生產單參考號碼")
        checks = rows(InventoryCheck, item_id=item.id)
        required_rooms = (
            set(flow.routing_profile["inventory_sites"])
            if flow.routing_profile
            else LOCATIONS
        )
        if {
            db.session.get(InventoryLocation, c.location_id).code for c in checks
        } != required_rooms:
            raise APIError("請先完成四地庫存查找與人員確認")
        suitable = any(c.stock_exists or c.alternative_usable for c in checks)
        route = data.get("route")
        if (
            not isinstance(route, str)
            or route not in {"STOCK", "EXTERNAL", "FACTORY_CART"}
            or (suitable and route != "STOCK")
            or (not suitable and route == "STOCK")
        ):
            raise APIError("請根據庫存確認結果選擇使用庫存或無庫存分流")
        if route == "FACTORY_CART" and item.category != "CRYSTAL":
            raise APIError("內部料車只適用於晶石")
        if item.category == "CRYSTAL" and route in {"EXTERNAL", "FACTORY_CART"}:
            details["factory_check"] = text(data, "factory_check", 1000, True)
            if request.workflow_mode == "PHASE1":
                available = data.get("factory_available")
                if (
                    type(available) is not bool
                    or (available and route != "FACTORY_CART")
                    or (not available and route != "EXTERNAL")
                ):
                    raise APIError("請依寶石廠有無原料結果走內部找料或外購")
                details["factory_available"] = available
        if route == "FACTORY_CART":
            db.session.add(
                FactoryCartOrder(
                    item_id=item.id,
                    requested_by_id=user.id,
                    reference=text(data, "factory_reference", 200, True),
                )
            )
        flow.route, flow.stage = (
            route,
            {
                "STOCK": "COMPLETED",
                "EXTERNAL": "SIGNOFF",
                "FACTORY_CART": "INTERNAL_REVIEW",
            }[route],
        )
        if request.workflow_mode == "PHASE1" and route == "STOCK":
            flow.stage = "STOCK_HOLD"
        details["remarks"] = text(data, "remarks", 4000, True)
    elif action == "factory_cart":
        if (
            "inventory.write" not in user.permission_codes
            and "inventory.site.GEM_FACTORY" not in user.permission_codes
        ):
            raise APIError("只有石房或寶石廠可確認料車結果", 403)
        cart = db.session.scalar(db.select(FactoryCartOrder).filter_by(item_id=item.id))
        if not cart:
            # Legacy pending carts may supply the original factory order reference.
            cart = FactoryCartOrder(
                item_id=item.id,
                requested_by_id=user.id,
                reference=text(data, "factory_reference", 200, True),
            )
            db.session.add(cart)
        outcome = data.get("outcome")
        if outcome not in ("FULFILLED", "UNAVAILABLE"):
            raise APIError("請確認料車交付生產或無合適料車")
        if outcome == "FULFILLED":
            cart.fulfilled_quantity = positive_quantity(data.get("quantity"))
            if cart.fulfilled_quantity != item.quantity:
                raise APIError("料車交付數量須符合完整生產需求")
        cart.status, cart.processed_by_id, cart.processed_at = outcome, user.id, now
        cart.evidence_attachment_id = evidence(
            data, "evidence_attachment_id", request.id, "SUPPORT"
        )
        cart.remarks = text(data, "remarks", 4000, True)
        flow.stage = "FACTORY_SELECTION" if outcome == "FULFILLED" else "SIGNOFF"
        if outcome == "UNAVAILABLE":
            flow.route = "EXTERNAL"
        details = {
            "outcome": outcome,
            "factory_reference": cart.reference,
            "remarks": cart.remarks,
        }
    elif action == "factory_selection":
        cart = db.session.scalar(db.select(FactoryCartOrder).filter_by(item_id=item.id))
        if not cart or cart.status != "FULFILLED" or cart.fulfilled_quantity is None:
            raise APIError("請先記錄完整料車到廠結果", 409)
        used = amount(data.get("quantity_used"))
        if used > cart.fulfilled_quantity:
            raise APIError("實際用量不可超過料車到廠數量")
        cart.quantity_used, cart.selected_by_id, cart.selected_at = used, user.id, now
        cart.selection_remarks = text(data, "remarks", 4000, True)
        cart.selection_evidence_attachment_id = evidence(
            data, "evidence_attachment_id", request.id, "SUPPORT"
        )
        unused = cart.fulfilled_quantity - used
        cart.status = "SELECTED" if not unused else "SETTLEMENT_PENDING"
        flow.stage = "COMPLETED" if not unused else "INTERNAL_SETTLEMENT"
        if request.workflow_mode == "PHASE1":
            flow.stage = "INTERNAL_SETTLEMENT"
        details = {
            "quantity_used": str(used),
            "quantity_unused": str(unused),
            "evidence_attachment_id": cart.selection_evidence_attachment_id,
            "remarks": cart.selection_remarks,
        }
    elif action == "signoff":
        location = (
            get_or_404(InventoryLocation, data.get("location_id"))
            if type(data.get("location_id")) is int
            else None
        )
        if (
            not location
            or not location.is_active
            or location.code not in signature_sites(item.category, item.id)
        ):
            raise APIError("晶石須三個石房簽名；鑽石／寶石須嵐楓及璞雲簽名")
        if (
            "inventory.write" not in user.permission_codes
            and f"inventory.site.{location.code}" not in user.permission_codes
        ):
            raise APIError("只可簽署所屬石房", 403)
        signature = db.session.scalar(
            db.select(StoneRoomSignature).filter_by(
                item_id=item.id, location_id=location.id
            )
        )
        if signature:
            raise APIError("此石房已簽署", 409)
        db.session.add(
            StoneRoomSignature(
                item_id=item.id,
                location_id=location.id,
                signer_id=user.id,
                signed_at=now,
                evidence_attachment_id=evidence(
                    data, "evidence_attachment_id", request.id, "SIGNATURE"
                ),
                remarks=text(data, "remarks", 4000, True),
            )
        )
        db.session.flush()
        signed = {
            db.session.get(InventoryLocation, s.location_id).code
            for s in rows(StoneRoomSignature, item_id=item.id)
        }
        if signed == signature_sites(item.category, item.id):
            flow.stage = "HANDOFF"
        details = {"site": location.code, "remarks": data["remarks"]}
    elif action == "receive":
        flow.stage = "QUOTATION"
        details = {
            "received_by": user.display_name,
            "remarks": text(data, "remarks", 4000, True),
        }
    elif action == "quote":
        supplier = (
            get_or_404(Supplier, data.get("supplier_id"))
            if type(data.get("supplier_id")) is int
            else None
        )
        if not supplier or not supplier.is_active:
            raise APIError("請選擇啟用供應商")
        existing_lines = rows(SupplierQuotationItem, procurement_item_id=item.id)
        existing_line = next(
            (
                q
                for q in existing_lines
                if db.session.get(SupplierQuotation, q.quotation_id).supplier_id
                == supplier.id
            ),
            None,
        )
        if request.workflow_mode == "PHASE1":
            existing_line = None
        currency = text(data, "currency", 3, True).upper()
        if currency not in {"HKD", "CNY", "USD"}:
            raise APIError("幣別請選擇 HKD、CNY 或 USD")
        if any(
            db.session.get(SupplierQuotation, q.quotation_id).currency != currency
            for q in existing_lines
            if q is not existing_line
        ):
            raise APIError("此石料已有其他幣別報價，請使用相同幣別")
        channel = data.get("channel")
        if not isinstance(channel, str) or channel not in {
            "WECHAT_CALL",
            "WECHAT_MESSAGE",
        }:
            raise APIError("詢價方式請選擇微信電話或微信信息")
        quote = (
            db.session.get(SupplierQuotation, existing_line.quotation_id)
            if existing_line
            else SupplierQuotation(request_id=request.id, supplier_id=supplier.id)
        )
        if existing_line:
            before["quotation"] = {
                **public_row(quote),
                "unit_price": str(existing_line.unit_price),
            }
        quote.quotation_date, quote.currency = (
            required_date(data, "quotation_date"),
            currency,
        )
        quote.notes = channel + ": " + text(data, "remarks", 3000, True)
        quote.evidence_attachment_id = evidence(
            data, "evidence_attachment_id", request.id, "WECHAT"
        )
        db.session.add(quote)
        db.session.flush()
        if existing_line:
            existing_line.unit_price = amount(data.get("unit_price"))
            price = existing_line.unit_price
        else:
            price = amount(data.get("unit_price"))
            db.session.add(
                SupplierQuotationItem(
                    quotation_id=quote.id,
                    procurement_item_id=item.id,
                    quantity=item.quantity,
                    unit_price=price,
                )
            )
        details = {
            "quotation_id": quote.id,
            "supplier_id": supplier.id,
            "unit_price": str(price),
            "evidence_attachment_id": quote.evidence_attachment_id,
            "remarks": quote.notes,
        }
    elif action == "sales":
        before["selling_price"] = (
            str(flow.selling_price) if flow.selling_price is not None else None
        )
        before["selling_currency"] = flow.selling_currency
        before["sales_contact"] = flow.sales_contact
        flow.selling_price = amount(data.get("selling_price"))
        flow.selling_currency = sales_currency(data, flow)
        flow.sales_contact = user.display_name
        details = {
            "selling_price": str(flow.selling_price),
            "selling_currency": flow.selling_currency,
            "sales_contact": flow.sales_contact,
            "remarks": text(data, "remarks", 4000, True),
        }
    elif action == "submit":
        lines = rows(SupplierQuotationItem, procurement_item_id=item.id)
        quote_id = data.get("quotation_id")
        if type(quote_id) is not int:
            raise APIError("請選擇此石料的供應商報價")
        chosen = next((line for line in lines if line.quotation_id == quote_id), None)
        if not chosen:
            raise APIError("請選擇此石料的供應商報價")
        quote = db.session.get(SupplierQuotation, quote_id)
        if not db.session.get(Supplier, quote.supplier_id).is_active:
            raise APIError("所選供應商已停用")
        if any(
            db.session.get(SupplierQuotation, line.quotation_id).currency
            != quote.currency
            for line in lines
        ):
            raise APIError("比較報價須使用相同幣別；請另立申請以保存統一幣別報價")
        flow.selling_price, flow.sales_contact = (
            amount(data.get("selling_price")),
            text(data, "sales_contact", 120, True),
        )
        flow.selling_currency = sales_currency(data, flow)
        flow.quotation_id, flow.stage = quote_id, "BOSS_APPROVAL"
        details = {
            "comparison": text(data, "comparison", 4000, True),
            "approval_attachment_id": evidence(
                data, "approval_attachment_id", request.id, "APPROVAL"
            ),
            "quotation_id": quote_id,
            "selling_price": str(flow.selling_price),
            "selling_currency": flow.selling_currency,
            "sales_contact": flow.sales_contact,
        }
        db.session.flush()
        flow.approval_version = flow.version
        flow.approval_snapshot = {
            "terms": terms(request, item, flow),
            "comparison": details["comparison"],
            "document_a_attachment_id": details["approval_attachment_id"],
        }
        flow.approval_hash = digest(flow.approval_snapshot)
        details.update(
            document_version=flow.approval_version, snapshot_hash=flow.approval_hash
        )
    elif action == "approve":
        if flow.stage not in {"BOSS_APPROVAL", "HK_APPROVAL"}:
            raise APIError("請按老闆預審、香港最終審批次序操作", 409)
        stage_permission = (
            "approvals.boss" if flow.stage == "BOSS_APPROVAL" else "approvals.hk"
        )
        if stage_permission not in user.permission_codes:
            raise APIError("沒有此階段的審批權限", 403, "FORBIDDEN")
        require_current_document(request, item, flow)
        if flow.stage == "HK_APPROVAL":
            require_decisions(request, item, flow, ["BOSS_APPROVAL"])
        decision = data.get("decision")
        if not isinstance(decision, str) or decision not in {"APPROVED", "RETURNED"}:
            raise APIError("請選擇通過或退回補正")
        stage = flow.stage
        attachment = evidence(
            data,
            "evidence_attachment_id",
            request.id,
            "FINAL_ORDER"
            if stage == "HK_APPROVAL" and decision == "APPROVED"
            else "APPROVAL",
        )
        if (
            request.workflow_mode == "PHASE1"
            and stage == "HK_APPROVAL"
            and decision == "APPROVED"
        ):
            submissions = [
                r
                for r in rows(AuditLog, entity_type="workflow", entity_id=request.id)
                if r.action == "SUBMIT_FINAL" and r.new_value.get("item_id") == item.id
            ]
            if (
                not submissions
                or submissions[-1].new_value["evidence_attachment_id"] != attachment
            ):
                raise APIError("請批准採購提交的同一份文件 B", 409)
        approval = ApprovalRecord(
            request_id=request.id,
            item_id=item.id,
            stage=stage,
            approver_id=user.id,
            status=decision,
            approved_at=now,
            comment=text(data, "remarks", 4000, True),
            evidence_attachment_id=attachment,
            document_version=flow.approval_version,
            snapshot=flow.approval_snapshot,
            snapshot_hash=flow.approval_hash,
        )
        db.session.add(approval)
        flow.stage = (
            "APPROVAL_BLOCKED"
            if decision == "RETURNED"
            else "HK_APPROVAL"
            if stage == "BOSS_APPROVAL"
            else "PURCHASE"
        )
        if (
            request.workflow_mode == "PHASE1"
            and stage == "BOSS_APPROVAL"
            and decision == "APPROVED"
        ):
            flow.stage = "FINAL_DOCUMENT"
        details = {
            "decision": decision,
            "remarks": approval.comment,
            "evidence_attachment_id": attachment,
            "document_version": flow.approval_version,
            "snapshot_hash": flow.approval_hash,
        }
    elif action == "purchase":
        require_decisions(request, item, flow, ["BOSS_APPROVAL", "HK_APPROVAL"])
        quote = db.session.get(SupplierQuotation, flow.quotation_id)
        if not db.session.get(Supplier, quote.supplier_id).is_active:
            raise APIError("所選供應商已停用")
        line = db.session.scalar(
            db.select(SupplierQuotationItem).filter_by(
                quotation_id=quote.id, procurement_item_id=item.id
            )
        )
        purchase = PurchaseOrder(
            number=f"PO-{uuid4().hex[:16].upper()}",
            request_id=request.id,
            supplier_id=quote.supplier_id,
            currency=quote.currency,
            status="ISSUED",
            remarks=text(data, "remarks", 4000),
        )
        origin = data.get("procurement_origin", "UNSPECIFIED")
        if origin not in ("MAINLAND", "HK", "OVERSEAS", "UNSPECIFIED"):
            raise APIError("請選擇採購來源地")
        purchase.procurement_origin = origin
        db.session.add(purchase)
        db.session.flush()
        db.session.add(
            PurchaseOrderItem(
                purchase_order_id=purchase.id,
                procurement_item_id=item.id,
                quantity=item.quantity,
                unit_price=line.unit_price,
            )
        )
        flow.purchase_order_id, flow.stage = purchase.id, "ARRIVAL"
        details = {"purchase_order_id": purchase.id, "number": purchase.number}
    elif action == "arrival":
        mode = data.get("delivery_mode")
        if (
            not isinstance(mode, str)
            or mode not in {"CUSTOMS", "DIRECT", "LOCAL"}
            or (mode == "DIRECT" and item.category != "GEMSTONE")
            or (mode == "LOCAL" and item.category != "CRYSTAL")
        ):
            raise APIError("鑽石須報關；直接送廠只適用於寶石")
        quantity = positive_quantity(data.get("quantity"))
        if quantity != item.quantity:
            raise APIError("此基礎流程需一次核對完整訂購數量；分批到廠待擴充")
        line = db.session.scalar(
            db.select(PurchaseOrderItem).filter_by(
                purchase_order_id=flow.purchase_order_id, procurement_item_id=item.id
            )
        )
        identification = text(
            data, "identification", 100, item.category in {"GEMSTONE", "DIAMOND"}
        )
        setting = db.session.scalar(
            db.select(SystemSetting).where(
                SystemSetting.key == "identification_category_mapping"
            )
        )
        mapping = setting.value if setting else {"GEMSTONE": "G", "DIAMOND": "D"}
        prefix = mapping.get(item.category)
        if prefix and not identification:
            raise APIError(f"到廠石料須提供 {prefix} 號碼")
        if prefix and (
            not identification.startswith(prefix) or len(identification) < 2
        ):
            raise APIError(f"到廠石料須提供 {prefix} 號碼，包括寶石直送")
        arrival = StoneArrival(
            purchase_order_item_id=line.id,
            arrival_date=required_date(data, "arrival_date", allow_future=True),
            quantity=quantity,
            delivery_mode=mode,
            transport_reference=text(data, "transport_reference", 200, True),
            remarks=text(data, "remarks", 4000),
        )
        db.session.add(arrival)
        db.session.flush()
        if identification:
            db.session.add(
                StoneIdentification(
                    arrival_id=arrival.id,
                    kind=prefix or "UNCONFIRMED",
                    value=identification,
                )
            )
        flow.arrival_id, flow.stage = arrival.id, "SELECTION"
        details = {
            "arrival_id": arrival.id,
            "identification": identification,
            "delivery_mode": mode,
        }
    elif action == "selection":
        arrival = db.session.get(StoneArrival, flow.arrival_id)
        used = amount(data.get("quantity_used"))
        unused = arrival.quantity - used
        if unused < 0:
            raise APIError("實際用量不可超過到廠數量")
        db.session.add(
            StoneSelection(
                arrival_id=arrival.id,
                selected_by_id=user.id,
                selected_at=now,
                quantity_used=used,
                remarks=text(data, "remarks", 4000),
            )
        )
        if unused:
            return_date = required_date(data, "return_date", allow_future=True)
            return_reference = text(data, "return_reference", 1000, True)
            db.session.add(
                StoneReturn(
                    arrival_id=arrival.id,
                    returned_by_id=user.id,
                    return_date=return_date,
                    quantity=unused,
                    remarks=return_reference,
                )
            )
        flow.stage = "INVOICE"
        details = {
            "quantity_used": str(used),
            "quantity_returned": str(unused),
            "supplier_notification": text(data, "supplier_notification", 1000, True),
        }
    elif action == "invoice":
        purchase = db.session.get(PurchaseOrder, flow.purchase_order_id)
        line = db.session.scalar(
            db.select(PurchaseOrderItem).filter_by(purchase_order_id=purchase.id)
        )
        selection = db.session.scalar(
            db.select(StoneSelection).filter_by(arrival_id=flow.arrival_id)
        )
        total = (selection.quantity_used * line.unit_price).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        if amount(data.get("amount")) != total:
            raise APIError(
                f"發票須按實際用量開立，核對金額應為 {total} {purchase.currency}"
            )
        invoice_date = required_date(data, "invoice_date")
        returns = rows(StoneReturn, arrival_id=flow.arrival_id)
        receipt = text(data, "supplier_return_confirmation", 1000, bool(returns))
        invoice = SupplierInvoice(
            supplier_id=purchase.supplier_id,
            purchase_order_id=purchase.id,
            number=text(data, "number", 100, True),
            invoice_date=invoice_date,
            amount=total,
            currency=purchase.currency,
            invoice_attachment_id=evidence(
                data, "invoice_attachment_id", request.id, "INVOICE"
            ),
        )
        db.session.add(invoice)
        db.session.flush()
        flow.invoice_id, flow.stage = invoice.id, "ARCHIVE"
        details = {
            "invoice_id": invoice.id,
            "amount": str(total),
            "supplier_return_confirmation": receipt,
        }
    elif action == "prepare_archive":
        invoice = db.session.get(SupplierInvoice, flow.invoice_id)
        warehouse = evidence(
            data, "warehouse_receipt_attachment_id", request.id, "WAREHOUSE"
        )
        details = {
            "final_order_attachment_id": evidence(
                data, "final_order_attachment_id", request.id, "FINAL_ORDER"
            ),
            "hk_prepared_by": text(data, "hk_prepared_by", 120, True),
            "remarks": text(data, "remarks", 4000),
        }
        final_approvals = [
            a
            for a in rows(ApprovalRecord, item_id=item.id)
            if a.stage == "HK_APPROVAL" and a.status == "APPROVED"
        ]
        if (
            not final_approvals
            or details["final_order_attachment_id"]
            != final_approvals[-1].evidence_attachment_id
        ):
            raise APIError("請歸檔此石料最終審批時收回的同一份簽署訂購單")
        package = db.session.scalar(
            db.select(FinancePackage).filter_by(item_id=item.id)
        )
        if package:
            before["finance_package"] = public_row(package)
        else:
            package = FinancePackage(item_id=item.id)
            db.session.add(package)
        package.prepared_by_id, package.prepared_at = user.id, now
        package.warehouse_receipt_attachment_id = warehouse
        package.final_order_attachment_id = details["final_order_attachment_id"]
        package.hk_prepared_by, package.remarks = (
            details["hk_prepared_by"],
            details["remarks"],
        )
        invoice.warehouse_receipt_attachment_id = warehouse
    elif action == "archive":
        package = db.session.scalar(
            db.select(FinancePackage).filter_by(item_id=item.id)
        )
        if not package:
            raise APIError("請先由香港資料整理人員準備入倉單與簽署訂購單交接資料")
        invoice = db.session.get(SupplierInvoice, flow.invoice_id)
        details = {
            "finance_reference": text(data, "finance_reference", 200, True),
            "finance_package_id": package.id,
            "remarks": text(data, "remarks", 4000),
        }
        invoice.archive_status, invoice.archived_at = "ARCHIVED", now
        db.session.get(PurchaseOrder, flow.purchase_order_id).status = "CLOSED"
        flow.stage = "COMPLETED"
    # Also increment for same-stage writes (inventory/quotation) to prevent stale clients.
    flow.version = (flow.version or 0) + 1
    request.version += 1
    try:
        db.session.flush()
        stages = list(
            db.session.scalars(
                db.select(ItemWorkflow.stage)
                .select_from(ProcurementItem)
                .outerjoin(ItemWorkflow)
                .where(ProcurementItem.request_id == request.id)
            )
        )
        approved_stages = {
            "PURCHASE",
            "ARRIVAL",
            "SELECTION",
            "INVOICE",
            "ARCHIVE",
            "COMPLETED",
        }
        request.status = (
            "CLOSED"
            if stages and all(s == "COMPLETED" for s in stages)
            else "APPROVED"
            if stages and all(s in approved_stages for s in stages)
            else "SUBMITTED"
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
    except StaleDataError:
        db.session.rollback()
        raise APIError("資料已更新，請重新載入後操作", 409, "STALE_WORKFLOW") from None
    return snapshot(request.id)
