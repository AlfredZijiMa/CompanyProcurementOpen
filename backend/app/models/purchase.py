from ..extensions import db
from .base import TimestampMixin


class PurchaseOrder(TimestampMixin, db.Model):
    __tablename__ = "purchase_orders"
    id = db.Column(db.Integer, primary_key=True)
    number = db.Column(db.String(80), unique=True, nullable=False)
    request_id = db.Column(db.ForeignKey("procurement_requests.id"), nullable=False)
    supplier_id = db.Column(db.ForeignKey("suppliers.id"), nullable=False)
    currency = db.Column(db.String(3), nullable=False)
    procurement_origin = db.Column(db.String(40), nullable=False, default="UNSPECIFIED")
    status = db.Column(
        db.Enum(
            "DRAFT",
            "ISSUED",
            "CANCELLED",
            "CLOSED",
            name="purchase_status",
            native_enum=False,
            create_constraint=True,
        ),
        default="DRAFT",
        nullable=False,
    )
    remarks = db.Column(db.Text)


class PurchaseOrderItem(TimestampMixin, db.Model):
    __tablename__ = "purchase_order_items"
    __table_args__ = (
        db.CheckConstraint("quantity > 0 AND unit_price >= 0", name="valid_amounts"),
    )
    id = db.Column(db.Integer, primary_key=True)
    purchase_order_id = db.Column(db.ForeignKey("purchase_orders.id"), nullable=False)
    procurement_item_id = db.Column(
        db.ForeignKey("procurement_items.id"), nullable=False
    )
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    unit_price = db.Column(db.Numeric(14, 4), nullable=False)


class StoneArrival(TimestampMixin, db.Model):
    __tablename__ = "stone_arrivals"
    id = db.Column(db.Integer, primary_key=True)
    purchase_order_item_id = db.Column(
        db.ForeignKey("purchase_order_items.id"), nullable=False
    )
    arrival_date = db.Column(db.Date, nullable=False)
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    remarks = db.Column(db.Text)
    delivery_mode = db.Column(db.String(40))
    transport_reference = db.Column(db.String(200))


class StoneIdentification(TimestampMixin, db.Model):
    __tablename__ = "stone_identifications"
    id = db.Column(db.Integer, primary_key=True)
    arrival_id = db.Column(db.ForeignKey("stone_arrivals.id"), nullable=False)
    kind = db.Column(db.String(40), nullable=False)
    value = db.Column(db.String(100), nullable=False)
    __table_args__ = (db.UniqueConstraint("arrival_id", "kind", "value"),)


class StoneSelection(TimestampMixin, db.Model):
    __tablename__ = "stone_selections"
    __table_args__ = (
        db.CheckConstraint("quantity_used >= 0", name="quantity_nonnegative"),
    )
    id = db.Column(db.Integer, primary_key=True)
    arrival_id = db.Column(db.ForeignKey("stone_arrivals.id"), nullable=False)
    selected_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    selected_at = db.Column(db.DateTime(timezone=True), nullable=False)
    quantity_used = db.Column(db.Numeric(14, 4), nullable=False)
    remarks = db.Column(db.Text)


class StoneReturn(TimestampMixin, db.Model):
    __tablename__ = "stone_returns"
    __table_args__ = (db.CheckConstraint("quantity > 0", name="quantity_positive"),)
    id = db.Column(db.Integer, primary_key=True)
    arrival_id = db.Column(db.ForeignKey("stone_arrivals.id"), nullable=False)
    returned_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    return_date = db.Column(db.Date, nullable=False)
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    remarks = db.Column(db.Text)
