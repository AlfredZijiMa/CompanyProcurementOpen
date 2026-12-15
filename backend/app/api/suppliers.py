from flask import g, request
from . import api, ok, pagination
from ..auth import require_permission
from ..models import Supplier
from ..repositories.catalog import get_or_404, page_of
from ..schemas.serializers import supplier_json
from ..schemas.validation import object_body
from ..services.suppliers import save_supplier, deactivate_supplier
from ..services.data_scope import sites
from ..schemas.validation import APIError


@api.get("/suppliers")
@require_permission("suppliers.read")
def list_suppliers():
    page, per_page = pagination()
    if sites(g.user) is not None:
        return ok({"items": [], "total": 0, "page": page, "per_page": per_page})
    rows, total = page_of(Supplier, page, per_page)
    return ok(
        {
            "items": [supplier_json(r) for r in rows],
            "total": total,
            "page": page,
            "per_page": per_page,
        }
    )


@api.get("/suppliers/<int:supplier_id>")
@require_permission("suppliers.read")
def supplier_detail(supplier_id: int):
    if sites(g.user) is not None:
        raise APIError("石房無供應商資料存取權限", 403, "ROOM_SCOPE")
    return ok(supplier_json(get_or_404(Supplier, supplier_id)))


@api.post("/suppliers")
@require_permission("suppliers.write")
def add_supplier():
    return ok(
        supplier_json(
            save_supplier(object_body(request.get_json(silent=True)), g.user.id)
        ),
        201,
    )


@api.put("/suppliers/<int:supplier_id>")
@require_permission("suppliers.write")
def update_supplier(supplier_id: int):
    return ok(
        supplier_json(
            save_supplier(
                object_body(request.get_json(silent=True)),
                g.user.id,
                get_or_404(Supplier, supplier_id),
            )
        )
    )


@api.delete("/suppliers/<int:supplier_id>")
@require_permission("suppliers.write")
def remove_supplier(supplier_id: int):
    deactivate_supplier(get_or_404(Supplier, supplier_id), g.user.id)
    return ok()
