from flask import g, request
from . import api, ok, pagination
from ..auth import require_permission
from ..models import (
    StoneProcurementRequest,
    ItemWorkflow,
    ProcurementItem,
    ProductionOrder,
)
from ..extensions import db
from ..repositories.catalog import get_or_404
from ..schemas.serializers import procurement_json
from ..schemas.validation import APIError, object_body
from ..services.procurement import (
    create_request,
    update_request,
    edit_policy,
    require_version,
    rfq_data,
)
from ..services.audit import record
from ..schemas.validation import text
from ..services.data_scope import (
    require_request,
    request_query,
    project_request,
    sites,
    item_ids,
)


@api.get("/procurement-requests")
@require_permission("procurement.read")
def list_requests():
    page, per_page = pagination()
    query = request_query(db.select(StoneProcurementRequest), g.user)
    search = request.args.get("search", "").strip()[:200]
    if search:
        allowed = item_ids(g.user)
        matching_items = db.select(ProcurementItem.request_id).where(
            ProcurementItem.description.contains(search, autoescape=True)
        )
        if allowed is not None:
            matching_items = matching_items.where(ProcurementItem.id.in_(allowed))
        query = query.where(
            db.or_(
                StoneProcurementRequest.title.contains(search, autoescape=True),
                StoneProcurementRequest.number.contains(search, autoescape=True),
                StoneProcurementRequest.id.in_(matching_items),
                StoneProcurementRequest.production_order_id.in_(
                    db.select(ProductionOrder.id).where(
                        ProductionOrder.reference.contains(search, autoescape=True)
                    )
                ),
            )
        )
    stage_groups = {
        "inventory": [
            "INVENTORY",
            "INTERNAL_REVIEW",
            "INTERNAL_SETTLEMENT",
            "STOCK_HOLD",
            "SETTLEMENT_HOLD",
            "SIGNOFF",
            "HANDOFF",
        ],
        "quotations": ["QUOTATION"],
        "approvals": [
            "BOSS_APPROVAL",
            "FINAL_DOCUMENT",
            "HK_APPROVAL",
            "APPROVAL_BLOCKED",
        ],
        "purchases": ["PURCHASE"],
        "arrivals": ["ARRIVAL", "RECEIVING"],
        "selection": ["SELECTION", "RECEIVING", "FACTORY_SELECTION"],
        "returns": ["RECEIVING", "INVOICE", "HK_REVIEW", "ARCHIVE", "COMPLETED"],
        "invoices": ["INVOICE"],
        "archive": ["HK_REVIEW", "ARCHIVE", "COMPLETED"],
    }
    group = request.args.get("stage_group")
    if group:
        if group not in stage_groups:
            raise APIError("流程分類不正確")
        query = query.where(
            StoneProcurementRequest.status != "CANCELLED",
            StoneProcurementRequest.id.in_(
                db.select(ProcurementItem.request_id)
                .join(ItemWorkflow)
                .where(ItemWorkflow.stage.in_(stage_groups[group]))
            ),
        )
    total = db.session.scalar(db.select(db.func.count()).select_from(query.subquery()))
    rows = db.session.scalars(
        query.order_by(StoneProcurementRequest.id.desc())
        .offset((page - 1) * per_page)
        .limit(per_page)
    ).all()
    return ok(
        {
            "items": [project_request(procurement_json(r), g.user) for r in rows],
            "total": total,
            "page": page,
            "per_page": per_page,
        }
    )


@api.post("/procurement-requests")
@require_permission("procurement.write")
def add_request():
    return ok(
        procurement_json(
            create_request(object_body(request.get_json(silent=True)), g.user.id)
        ),
        201,
    )


@api.get("/procurement-requests/<int:request_id>")
@require_permission("procurement.read")
def request_detail(request_id: int):
    require_request(request_id)
    return ok(
        project_request(
            procurement_json(get_or_404(StoneProcurementRequest, request_id))
        )
    )


@api.put("/procurement-requests/<int:request_id>")
@require_permission("procurement.write")
def edit_request(request_id):
    return ok(
        procurement_json(
            update_request(
                request_id, object_body(request.get_json(silent=True)), g.user.id
            )
        )
    )


@api.post("/procurement-requests/<int:request_id>/cancel")
@require_permission("procurement.write")
def cancel_request(request_id):
    row = get_or_404(StoneProcurementRequest, request_id)
    body = object_body(request.get_json(silent=True))
    require_version(row, body.get("version"))
    if not edit_policy(row)["header"]:
        raise APIError(
            "已審批、內部料車或結案的申請不可直接取消", 409, "REQUEST_LOCKED"
        )
    reason = text(body, "reason", 1000, True)
    before = row.status
    row.status = "CANCELLED"
    record(
        g.user.id,
        "CANCEL_REQUEST",
        "workflow",
        row.id,
        previous={"status": before},
        new={"status": row.status, "remarks": reason},
    )
    db.session.commit()
    return ok(procurement_json(row))


@api.get("/procurement-requests/<int:request_id>/rfq")
@require_permission("rfq.read")
def rfq(request_id: int):
    require_request(request_id)
    if sites(g.user) is not None:
        raise APIError("石房帳號無供應商文件存取權限", 403, "ROOM_SCOPE")
    supplier_id = request.args.get("supplier_id", type=int)
    if not supplier_id or supplier_id <= 0:
        raise APIError("請選擇供應商")
    return ok(rfq_data(request_id, supplier_id))
