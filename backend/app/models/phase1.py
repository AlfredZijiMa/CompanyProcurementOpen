"""Additive Phase 1 resources; legacy rows retain their original interpretation."""
from ..extensions import db
from .base import TimestampMixin


class InventoryTask(TimestampMixin, db.Model):
    __tablename__ = "inventory_tasks"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), nullable=False, index=True)
    location_id = db.Column(db.ForeignKey("inventory_locations.id"), nullable=False)
    __table_args__ = (db.UniqueConstraint("item_id", "location_id"),)


class UsageSettlement(TimestampMixin, db.Model):
    __tablename__ = "usage_settlements"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), nullable=False, unique=True)
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    confirmed_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    confirmed_at = db.Column(db.DateTime(timezone=True), nullable=False)
    notification = db.Column(db.Text, nullable=False)


class UsageAdjustment(TimestampMixin, db.Model):
    __tablename__ = "usage_adjustments"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), nullable=False)
    __table_args__ = (db.Index("ix_usage_adjustments_item_id", "item_id"),)
    quantity_delta = db.Column(db.Numeric(14, 4), nullable=False)
    actor_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    reason = db.Column(db.Text, nullable=False)
    evidence_attachment_id = db.Column(db.ForeignKey("attachments.id"), nullable=False)


class InvoiceFile(TimestampMixin, db.Model):
    __tablename__ = "invoice_files"
    id = db.Column(db.Integer, primary_key=True)
    invoice_id = db.Column(db.ForeignKey("supplier_invoices.id"), nullable=False, index=True)
    attachment_id = db.Column(db.ForeignKey("attachments.id"), nullable=False)
    __table_args__ = (db.UniqueConstraint("invoice_id", "attachment_id"),)


class InvoiceReview(TimestampMixin, db.Model):
    __tablename__ = "invoice_reviews"
    id = db.Column(db.Integer, primary_key=True)
    invoice_id = db.Column(db.ForeignKey("supplier_invoices.id"), nullable=False, unique=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), nullable=False)
    __table_args__ = (db.Index("ix_invoice_reviews_item_id", "item_id"),)
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    uploaded_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    verified_by_id = db.Column(db.ForeignKey("users.id"))
    verified_at = db.Column(db.DateTime(timezone=True))
    remarks = db.Column(db.Text)


class HkConfirmation(TimestampMixin, db.Model):
    __tablename__ = "hk_confirmations"
    id = db.Column(db.Integer, primary_key=True)
    item_id = db.Column(db.ForeignKey("procurement_items.id"), nullable=False, unique=True)
    actor_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    confirmed_at = db.Column(db.DateTime(timezone=True), nullable=False)
    seen_version = db.Column(db.Integer, nullable=False)
    snapshot_hash = db.Column(db.String(64), nullable=False)
    result = db.Column(db.String(20), nullable=False)
    remarks = db.Column(db.Text, nullable=False)
