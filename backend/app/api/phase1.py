from flask import g
from . import api, ok
from ..auth import require_permission
from ..extensions import db
from ..models import (
    ProcurementItem,
    ItemWorkflow,
    StoneProcurementRequest,
    InventoryCheck,
    InventoryLocation,
    StoneRoomSignature,
)
from ..services.data_scope import item_ids, sites


@api.get("/tasks")
@require_permission("procurement.read")
def tasks():
    stage_permissions = {
        "INVENTORY": {"inventory.check", "inventory.write"},
        "SIGNOFF": {"inventory.check"},
        "HANDOFF": {"procurement.write"},
        "QUOTATION": {"procurement.write", "sales.write"},
        "BOSS_APPROVAL": {"approvals.boss"},
        "FINAL_DOCUMENT": {"procurement.write"},
        "HK_APPROVAL": {"approvals.hk"},
        "PURCHASE": {"procurement.write"},
        "ARRIVAL": {"inventory.write"},
        "RECEIVING": {"inventory.write", "usage.adjust"},
        "INVOICE": {"invoices.upload", "invoices.verify", "finance.write"},
        "HK_REVIEW": {"hk.confirm"},
        "INTERNAL_REVIEW": {"inventory.check"},
        "FACTORY_SELECTION": {"inventory.write"},
        "ARCHIVE": {"documents.prepare", "finance.write"},
    }
    query = (
        db.select(ProcurementItem, ItemWorkflow, StoneProcurementRequest)
        .join(ItemWorkflow, ItemWorkflow.item_id == ProcurementItem.id)
        .join(
            StoneProcurementRequest,
            StoneProcurementRequest.id == ProcurementItem.request_id,
        )
        .where(StoneProcurementRequest.status.notin_({"CLOSED", "CANCELLED"}))
        .order_by(StoneProcurementRequest.id.desc())
    )
    allowed = item_ids(g.user)
    if allowed is not None:
        query = query.where(ProcurementItem.id.in_(allowed))
    output = []
    rooms = sites(g.user)
    for item, flow, request in db.session.execute(query):
        required = stage_permissions.get(flow.stage, set())
        if request.workflow_mode == "PHASE1" and flow.stage == "INVOICE":
            required = {"invoices.upload", "invoices.verify"}
        if not required.intersection(g.user.permission_codes):
            continue
        if rooms is not None:
            room_ids = db.session.scalars(
                db.select(InventoryLocation.id).where(InventoryLocation.code.in_(rooms))
            ).all()
            if flow.stage == "INVENTORY" and db.session.scalar(
                db.select(InventoryCheck.id).where(
                    InventoryCheck.item_id == item.id,
                    InventoryCheck.location_id.in_(room_ids),
                )
            ):
                continue
            from ..services.workflow import signature_sites

            if flow.stage == "SIGNOFF" and (
                not rooms.intersection(signature_sites(item.category, item.id))
                or db.session.scalar(
                    db.select(StoneRoomSignature.id).where(
                        StoneRoomSignature.item_id == item.id,
                        StoneRoomSignature.location_id.in_(room_ids),
                    )
                )
            ):
                continue
            if flow.stage == "INTERNAL_REVIEW" and "GEM_FACTORY" not in rooms:
                continue
        output.append(
            {
                "request_id": request.id,
                "number": request.number,
                "title": request.title,
                "item_id": item.id,
                "description": item.description,
                "quantity": str(item.quantity),
                "unit": item.unit,
                "stage": flow.stage,
                "workflow_mode": request.workflow_mode,
            }
        )
    return ok({"items": output})
