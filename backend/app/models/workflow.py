from ..extensions import db
from .base import TimestampMixin


class ItemWorkflow(TimestampMixin, db.Model):
    """One independently controlled fulfillment path per requested stone item."""
    __tablename__ = "item_workflows"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), unique=True, nullable=False)
    stage = db.Column(db.String(40), default="INVENTORY", nullable=False)
    route = db.Column(db.String(40))
    selling_price = db.Column(db.Numeric(14, 4))
    selling_currency = db.Column(db.String(3))
    sales_contact = db.Column(db.String(120))
    quotation_id = db.Column(db.ForeignKey("supplier_quotations.id"))
    purchase_order_id = db.Column(db.ForeignKey("purchase_orders.id"))
    arrival_id = db.Column(db.ForeignKey("stone_arrivals.id"))
    invoice_id = db.Column(db.ForeignKey("supplier_invoices.id"))
    approval_version = db.Column(db.Integer)
    approval_snapshot = db.Column(db.JSON)
    approval_hash = db.Column(db.String(64))
    routing_profile = db.Column(db.JSON)
    version = db.Column(db.Integer, default=1, nullable=False)
    __mapper_args__ = {"version_id_col": version}


class StoneRoomSignature(TimestampMixin, db.Model):
    __tablename__ = "stone_room_signatures"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), nullable=False)
    location_id = db.Column(db.ForeignKey("inventory_locations.id"), nullable=False)
    signer_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    signed_at = db.Column(db.DateTime(timezone=True), nullable=False)
    evidence_attachment_id = db.Column(db.ForeignKey("attachments.id"), nullable=False)
    remarks = db.Column(db.Text)
    __table_args__ = (db.UniqueConstraint("item_id", "location_id"),)


class FactoryCartOrder(TimestampMixin, db.Model):
    __tablename__ = "factory_cart_orders"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), unique=True, nullable=False)
    reference = db.Column(db.String(200), nullable=False)
    requested_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    status = db.Column(db.String(40), nullable=False, default="REQUESTED")
    fulfilled_quantity = db.Column(db.Numeric(14, 4))
    processed_by_id = db.Column(db.ForeignKey("users.id"))
    processed_at = db.Column(db.DateTime(timezone=True))
    evidence_attachment_id = db.Column(db.ForeignKey("attachments.id"))
    remarks = db.Column(db.Text)
    quantity_used = db.Column(db.Numeric(14, 4))
    selected_by_id = db.Column(db.ForeignKey("users.id"))
    selected_at = db.Column(db.DateTime(timezone=True))
    selection_evidence_attachment_id = db.Column(db.ForeignKey("attachments.id"))
    selection_remarks = db.Column(db.Text)


class FinancePackage(TimestampMixin, db.Model):
    __tablename__ = "finance_packages"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), unique=True, nullable=False)
    prepared_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    prepared_at = db.Column(db.DateTime(timezone=True), nullable=False)
    warehouse_receipt_attachment_id = db.Column(db.ForeignKey("attachments.id"), nullable=False)
    final_order_attachment_id = db.Column(db.ForeignKey("attachments.id"), nullable=False)
    hk_prepared_by = db.Column(db.String(120), nullable=False)
    remarks = db.Column(db.Text)
