from ..extensions import db
from .base import TimestampMixin


class Supplier(TimestampMixin, db.Model):
    __tablename__ = "suppliers"
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(200), nullable=False)
    english_name = db.Column(db.String(200), nullable=False)
    contact_person = db.Column(db.String(120))
    english_contact_person = db.Column(db.String(120))
    email = db.Column(db.String(200))
    phone = db.Column(db.String(60))
    remarks = db.Column(db.Text)
    is_active = db.Column(db.Boolean, default=True, nullable=False)


class SupplierQuotation(TimestampMixin, db.Model):
    __tablename__ = "supplier_quotations"
    id = db.Column(db.Integer, primary_key=True)
    request_id = db.Column(db.ForeignKey("procurement_requests.id"), nullable=False)
    supplier_id = db.Column(db.ForeignKey("suppliers.id"), nullable=False)
    quotation_date = db.Column(db.Date, nullable=False)
    currency = db.Column(db.String(3), nullable=False)
    notes = db.Column(db.Text)
    evidence_attachment_id = db.Column(db.ForeignKey("attachments.id"))


class SupplierQuotationItem(TimestampMixin, db.Model):
    __tablename__ = "supplier_quotation_items"
    __table_args__ = (
        db.CheckConstraint("quantity > 0 AND unit_price >= 0", name="valid_amounts"),
    )
    id = db.Column(db.Integer, primary_key=True)
    quotation_id = db.Column(db.ForeignKey("supplier_quotations.id"), nullable=False)
    procurement_item_id = db.Column(
        db.ForeignKey("procurement_items.id"), nullable=False
    )
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    unit_price = db.Column(db.Numeric(14, 4), nullable=False)
    notes = db.Column(db.Text)
