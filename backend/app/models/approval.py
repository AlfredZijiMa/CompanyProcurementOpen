from ..extensions import db
from .base import TimestampMixin


class ApprovalRecord(TimestampMixin, db.Model):
    __tablename__ = "approval_records"
    id = db.Column(db.Integer, primary_key=True)
    request_id = db.Column(db.ForeignKey("procurement_requests.id"), nullable=False)
    item_id = db.Column(db.ForeignKey("procurement_items.id"))
    evidence_attachment_id = db.Column(db.ForeignKey("attachments.id"))
    stage = db.Column(db.String(80), nullable=False)
    approver_id = db.Column(db.ForeignKey("users.id"), nullable=False)
    status = db.Column(
        db.Enum(
            "PENDING",
            "APPROVED",
            "REJECTED",
            "RETURNED",
            name="approval_status",
            native_enum=False,
            create_constraint=True,
        ),
        default="PENDING",
        nullable=False,
    )
    approved_at = db.Column(db.DateTime(timezone=True))
    comment = db.Column(db.Text)
    document_version = db.Column(db.Integer)
    snapshot = db.Column(db.JSON)
    snapshot_hash = db.Column(db.String(64))
