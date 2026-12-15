from ..extensions import db
from .base import TimestampMixin, utcnow


class Attachment(TimestampMixin, db.Model):
    __tablename__ = "attachments"
    id = db.Column(db.Integer, primary_key=True)
    uploaded_by_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    original_name = db.Column(db.String(255), nullable=False)
    storage_key = db.Column(db.String(255), unique=True, nullable=False)
    content_type = db.Column(db.String(120), nullable=False)
    purpose = db.Column(db.String(40), nullable=False, default="SUPPORT")
    size_bytes = db.Column(db.Integer, nullable=False)
    sha256 = db.Column(db.String(64))
    request_id = db.Column(db.ForeignKey("procurement_requests.id"))
    purchase_order_id = db.Column(db.ForeignKey("purchase_orders.id"))
    deleted_at = db.Column(db.DateTime(timezone=True))
    deleted_by_id = db.Column(db.ForeignKey("users.id"))


class AuditLog(db.Model):
    __tablename__ = "audit_logs"
    __table_args__ = (db.Index('ix_audit_logs_timestamp_id', 'timestamp', 'id'),)
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.ForeignKey("users.id"))
    action = db.Column(db.String(80), nullable=False)
    entity_type = db.Column(db.String(80), nullable=False)
    entity_id = db.Column(db.Integer)
    timestamp = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)
    previous_value = db.Column(db.JSON)
    new_value = db.Column(db.JSON)


class SystemSetting(TimestampMixin, db.Model):
    __tablename__ = "system_settings"
    id = db.Column(db.Integer, primary_key=True)
    key = db.Column(db.String(100), unique=True, nullable=False)
    value = db.Column(db.JSON, nullable=False)
    description = db.Column(db.String(300))
