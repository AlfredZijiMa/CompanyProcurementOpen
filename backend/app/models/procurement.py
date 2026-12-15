from ..extensions import db
from .base import TimestampMixin

STONE_CATEGORIES = ("CRYSTAL", "DIAMOND", "GEMSTONE", "OTHER")


class ProductionOrder(TimestampMixin, db.Model):
    __tablename__ = "production_orders"
    id = db.Column(db.Integer, primary_key=True)
    reference = db.Column(db.String(80), unique=True, nullable=False)
    description = db.Column(db.Text)


class StoneProcurementRequest(TimestampMixin, db.Model):
    __tablename__ = "procurement_requests"
    id = db.Column(db.Integer, primary_key=True)
    number = db.Column(db.String(40), unique=True, nullable=False)
    title = db.Column(db.String(200), nullable=False)
    production_order_id = db.Column(db.ForeignKey("production_orders.id"))
    requested_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    required_delivery_date = db.Column(db.Date)
    status = db.Column(
        db.Enum(
            "DRAFT",
            "SUBMITTED",
            "APPROVED",
            "REJECTED",
            "CANCELLED",
            "CLOSED",
            name="request_status",
            native_enum=False,
            create_constraint=True,
        ),
        default="DRAFT",
        nullable=False,
    )
    remarks = db.Column(db.Text)
    source_form_reference = db.Column(db.String(100))
    applicant_contact = db.Column(db.String(120))
    version = db.Column(db.Integer, default=1, nullable=False)
    workflow_mode = db.Column(db.String(20), nullable=False, default="LEGACY", server_default="LEGACY")
    __mapper_args__ = {"version_id_col": version}
    items = db.relationship(
        "ProcurementItem",
        back_populates="request",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class ProcurementItem(TimestampMixin, db.Model):
    __tablename__ = "procurement_items"
    __table_args__ = (db.CheckConstraint("quantity > 0", name="quantity_positive"),)
    id = db.Column(db.Integer, primary_key=True)
    request_id = db.Column(db.ForeignKey("procurement_requests.id"), nullable=False)
    category = db.Column(
        db.Enum(
            *STONE_CATEGORIES,
            name="stone_category",
            native_enum=False,
            create_constraint=True
        ),
        nullable=False,
    )
    description = db.Column(db.String(300), nullable=False)
    # Explicit supplier English fields prevent accidental disclosure/translation of internal notes.
    supplier_description = db.Column(db.String(300), nullable=False)
    specification = db.Column(db.String(300))
    supplier_specification = db.Column(db.String(300))
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    unit = db.Column(db.String(30), nullable=False)
    supplier_unit = db.Column(db.String(30), nullable=False)
    source_line = db.Column(db.String(40))
    shape = db.Column(db.String(100))
    size = db.Column(db.String(100))
    grade = db.Column(db.String(100))
    source_notes = db.Column(db.Text)
    factory_price = db.Column(db.Numeric(14, 4))
    factory_currency = db.Column(db.String(3))
    auxiliary_quantity = db.Column(db.Numeric(14, 4))
    auxiliary_unit = db.Column(db.String(30))
    demand_references = db.Column(db.JSON)
    request = db.relationship("StoneProcurementRequest", back_populates="items")


class InventoryLocation(TimestampMixin, db.Model):
    __tablename__ = "inventory_locations"
    id = db.Column(db.Integer, primary_key=True)
    code = db.Column(db.String(40), unique=True, nullable=False)
    name = db.Column(db.String(80), nullable=False)
    is_active = db.Column(db.Boolean, default=True, nullable=False)


class InventoryCheck(TimestampMixin, db.Model):
    __tablename__ = "inventory_checks"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), nullable=False)
    location_id = db.Column(db.ForeignKey("inventory_locations.id"), nullable=False)
    checker_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    checked_at = db.Column(db.DateTime(timezone=True), nullable=False)
    stock_exists = db.Column(db.Boolean, nullable=False)
    alternative_usable = db.Column(db.Boolean)
    remarks = db.Column(db.Text)
