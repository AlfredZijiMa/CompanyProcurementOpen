from ..extensions import db
from .base import TimestampMixin


class SupplierInvoice(TimestampMixin, db.Model):
    __tablename__ = "supplier_invoices"
    id = db.Column(db.Integer, primary_key=True)
    supplier_id = db.Column(db.ForeignKey("suppliers.id"), nullable=False)
    purchase_order_id = db.Column(db.ForeignKey("purchase_orders.id"), nullable=False)
    number = db.Column(db.String(100), nullable=False)
    invoice_date = db.Column(db.Date, nullable=False)
    amount = db.Column(db.Numeric(14, 2), nullable=False)
    currency = db.Column(db.String(3), nullable=False)
    archive_status = db.Column(
        db.Enum(
            "PENDING",
            "ARCHIVED",
            name="archive_status",
            native_enum=False,
            create_constraint=True,
        ),
        default="PENDING",
        nullable=False,
    )
    invoice_attachment_id = db.Column(db.ForeignKey("attachments.id"))
    warehouse_receipt_attachment_id = db.Column(db.ForeignKey("attachments.id"))
    archived_at = db.Column(db.DateTime(timezone=True))
    __table_args__ = (
        db.UniqueConstraint("supplier_id", "number"),
        db.CheckConstraint("amount >= 0", name="amount_nonnegative"),
    )
