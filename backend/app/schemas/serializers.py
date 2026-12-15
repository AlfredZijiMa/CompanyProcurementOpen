from ..models import (
    User,
    Supplier,
    StoneProcurementRequest,
    ProductionOrder,
    ItemWorkflow,
    ProcurementItem,
)
from ..extensions import db


def user_json(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name,
        "is_active": user.is_active,
        "must_change_password": user.must_change_password,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
        "roles": [r.code for r in user.roles],
        "permissions": user.permission_codes,
    }


def supplier_json(supplier: Supplier) -> dict:
    keys = (
        "id",
        "name",
        "english_name",
        "contact_person",
        "english_contact_person",
        "email",
        "phone",
        "remarks",
        "is_active",
    )
    return {k: getattr(supplier, k) for k in keys}


def procurement_json(row: StoneProcurementRequest) -> dict:
    from ..services.procurement import edit_policy

    return {
        "id": row.id,
        "number": row.number,
        "title": row.title,
        "status": row.status,
        "version": row.version,
        "workflow_mode": row.workflow_mode,
        "editable": edit_policy(row),
        "required_delivery_date": (
            row.required_delivery_date.isoformat()
            if row.required_delivery_date
            else None
        ),
        "created_at": row.created_at.isoformat(),
        "remarks": row.remarks,
        "source_form_reference": row.source_form_reference,
        "applicant_contact": row.applicant_contact,
        "production_order_id": row.production_order_id,
        "production_order_reference": (
            db.session.get(ProductionOrder, row.production_order_id).reference
            if row.production_order_id
            else None
        ),
        "workflow_stages": list(
            db.session.scalars(
                db.select(ItemWorkflow.stage)
                .join(ProcurementItem)
                .where(ProcurementItem.request_id == row.id)
            )
        ),
        "items": [
            {
                "id": i.id,
                "category": i.category,
                "description": i.description,
                "supplier_description": i.supplier_description,
                "specification": i.specification,
                "supplier_specification": i.supplier_specification,
                "quantity": str(i.quantity),
                "unit": i.unit,
                "supplier_unit": i.supplier_unit,
                "source_line": i.source_line,
                "shape": i.shape,
                "size": i.size,
                "grade": i.grade,
                "source_notes": i.source_notes,
                "factory_price": str(i.factory_price)
                if i.factory_price is not None
                else None,
                "factory_currency": i.factory_currency,
                "auxiliary_quantity": str(i.auxiliary_quantity)
                if i.auxiliary_quantity is not None
                else None,
                "auxiliary_unit": i.auxiliary_unit,
                "demand_references": i.demand_references or [],
            }
            for i in row.items
        ],
    }
