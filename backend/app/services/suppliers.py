from ..extensions import db
from ..models import Supplier
from ..schemas.validation import supplier_values
from ..schemas.serializers import supplier_json
from .audit import record


def save_supplier(
    data: dict, user_id: int, supplier: Supplier | None = None
) -> Supplier:
    values = supplier_values(data)
    previous = supplier_json(supplier) if supplier else None
    row = supplier or Supplier()
    for key, value in values.items():
        setattr(row, key, value)
    db.session.add(row)
    db.session.flush()
    record(
        user_id,
        "UPDATE" if previous else "CREATE",
        "supplier",
        row.id,
        previous,
        supplier_json(row),
    )
    db.session.commit()
    return row


def deactivate_supplier(supplier: Supplier, user_id: int) -> None:
    previous = supplier_json(supplier)
    supplier.is_active = False
    record(
        user_id,
        "DEACTIVATE",
        "supplier",
        supplier.id,
        previous,
        supplier_json(supplier),
    )
    db.session.commit()
