"""PRD 2026-10-14 aggregates. Historical MVP tables are deliberately untouched."""
from uuid import uuid4
from ..extensions import db
from .base import TimestampMixin, utcnow


def uid():
    return uuid4().hex


class WorkPolicy(TimestampMixin, db.Model):
    __tablename__ = 'v1_work_policies'
    id = db.Column(db.Integer, primary_key=True)
    version = db.Column(db.Integer, nullable=False, unique=True)
    effective_from = db.Column(db.Date, nullable=False)
    actor_id = db.Column(db.ForeignKey('users.id'), nullable=False)
    data = db.Column(db.JSON, nullable=False)


class WorkOrder(TimestampMixin, db.Model):
    __tablename__ = 'v1_work_orders'
    id = db.Column(db.String(32), primary_key=True, default=uid)
    number = db.Column(db.String(50), nullable=False, unique=True)
    title = db.Column(db.String(200), nullable=False)
    source_reference = db.Column(db.String(100))
    creator_id = db.Column(db.ForeignKey('users.id'), nullable=False)
    status = db.Column(db.String(40), nullable=False, default='DRAFT')
    version = db.Column(db.Integer, nullable=False, default=1)
    policy = db.Column(db.JSON, nullable=False)
    data = db.Column(db.JSON, nullable=False, default=dict)
    __mapper_args__ = {'version_id_col': version}


class WorkLine(TimestampMixin, db.Model):
    __tablename__ = 'v1_work_lines'
    id = db.Column(db.String(32), primary_key=True, default=uid)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    category = db.Column(db.String(30), nullable=False)
    stone_type = db.Column(db.String(100), nullable=False)
    description = db.Column(db.String(500), nullable=False)
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    unit = db.Column(db.String(30), nullable=False)
    demand_room = db.Column(db.String(30), nullable=False)
    buyer_id = db.Column(db.ForeignKey('users.id'))
    revision = db.Column(db.Integer, nullable=False, default=1)
    data = db.Column(db.JSON, nullable=False, default=dict)
    __table_args__ = (db.CheckConstraint('quantity > 0', name='v1_line_quantity_positive'),)


class OrderPacket(TimestampMixin, db.Model):
    __tablename__ = 'v1_order_packets'
    id = db.Column(db.String(32), primary_key=True, default=uid)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    buyer_id = db.Column(db.ForeignKey('users.id'), nullable=False)
    status = db.Column(db.String(40), nullable=False, default='QUOTATION')
    revision = db.Column(db.Integer, nullable=False, default=1)
    snapshot_hash = db.Column(db.String(64))
    snapshot = db.Column(db.JSON)
    data = db.Column(db.JSON, nullable=False, default=dict)


class WorkResource(TimestampMixin, db.Model):
    """Append-only business evidence; transitions retain versions in events/data.history.

    Structured payloads are validated by command handlers, never arbitrary client CRUD.
    References to aggregate/line/packet are relational; cross-resource references are
    checked inside the same optimistic aggregate transaction.
    """
    __tablename__ = 'v1_work_resources'
    id = db.Column(db.String(32), primary_key=True, default=uid)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    packet_id = db.Column(db.ForeignKey('v1_order_packets.id'), index=True)
    line_id = db.Column(db.ForeignKey('v1_work_lines.id'), index=True)
    kind = db.Column(db.String(40), nullable=False, index=True)
    status = db.Column(db.String(40), nullable=False)
    quantity = db.Column(db.Numeric(14, 4))
    unit = db.Column(db.String(30))
    actor_id = db.Column(db.ForeignKey('users.id'), nullable=False)
    data = db.Column(db.JSON, nullable=False, default=dict)


class WorkInvoiceLine(TimestampMixin, db.Model):
    __tablename__ = 'v1_invoice_lines'
    id = db.Column(db.String(32), primary_key=True, default=uid)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    invoice_id = db.Column(db.ForeignKey('v1_work_resources.id'), nullable=False, index=True)
    line_number = db.Column(db.String(40), nullable=False)
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    unit = db.Column(db.String(30), nullable=False)
    unit_price = db.Column(db.Numeric(14, 4), nullable=False)
    currency = db.Column(db.String(3), nullable=False)
    __table_args__ = (db.UniqueConstraint('invoice_id','line_number'),db.CheckConstraint('quantity > 0', name='v1_invoice_line_quantity_positive'))


class InvoiceAllocation(TimestampMixin, db.Model):
    __tablename__ = 'v1_invoice_allocations'
    id = db.Column(db.String(32), primary_key=True, default=uid)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    invoice_id = db.Column(db.ForeignKey('v1_work_resources.id'), nullable=False, index=True)
    invoice_line_id = db.Column(db.ForeignKey('v1_invoice_lines.id'), nullable=False, index=True)
    receipt_id = db.Column(db.ForeignKey('v1_work_resources.id'), nullable=False, index=True)
    quantity = db.Column(db.Numeric(14, 4), nullable=False)
    status = db.Column(db.String(20), nullable=False, default='ACTIVE')
    __table_args__ = (db.CheckConstraint('quantity > 0', name='v1_allocation_quantity_positive'),)


class WorkGrant(TimestampMixin, db.Model):
    __tablename__ = 'v1_work_grants'
    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    user_id = db.Column(db.ForeignKey('users.id'), nullable=False, index=True)
    role = db.Column(db.String(40), nullable=False)
    room = db.Column(db.String(30), nullable=False, default='')
    expires_at = db.Column(db.DateTime(timezone=True))
    __table_args__ = (db.UniqueConstraint('order_id', 'user_id', 'role', 'room'),)


class WorkBinding(TimestampMixin, db.Model):
    """Explicit personal role and room binding; ADMIN's old permissions do not apply."""
    __tablename__ = 'v1_work_bindings'
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.ForeignKey('users.id'), nullable=False, index=True)
    role = db.Column(db.String(40), nullable=False)
    room = db.Column(db.String(30), nullable=False, default='')
    active = db.Column(db.Boolean, nullable=False, default=True)
    expires_at = db.Column(db.DateTime(timezone=True))
    __table_args__ = (db.UniqueConstraint('user_id', 'role', 'room'),)


class WorkFile(TimestampMixin, db.Model):
    __tablename__ = 'v1_work_files'
    id = db.Column(db.String(32), primary_key=True, default=uid)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    uploader_id = db.Column(db.ForeignKey('users.id'), nullable=False)
    purpose = db.Column(db.String(40), nullable=False)
    original_name = db.Column(db.String(255), nullable=False)
    storage_key = db.Column(db.String(100), nullable=False, unique=True)
    sha256 = db.Column(db.String(64), nullable=False)
    size = db.Column(db.Integer, nullable=False)
    status = db.Column(db.String(30), nullable=False, default='QUARANTINED')
    reviewed_by_id = db.Column(db.ForeignKey('users.id'))
    review_note = db.Column(db.Text)
    supersedes_id = db.Column(db.ForeignKey('v1_work_files.id'))


class WorkEvent(db.Model):
    __tablename__ = 'v1_work_events'
    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    actor_id = db.Column(db.ForeignKey('users.id'), nullable=False)
    action = db.Column(db.String(60), nullable=False)
    version = db.Column(db.Integer, nullable=False)
    at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    data = db.Column(db.JSON, nullable=False)


class WorkCommand(db.Model):
    __tablename__ = 'v1_work_commands'
    id = db.Column(db.Integer, primary_key=True)
    actor_id = db.Column(db.ForeignKey('users.id'), nullable=False)
    key = db.Column(db.String(150), nullable=False)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False)
    intent_hash = db.Column(db.String(64), nullable=False)
    result = db.Column(db.JSON, nullable=False)
    at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    __table_args__ = (db.UniqueConstraint('actor_id', 'key'),)


class WorkTask(TimestampMixin, db.Model):
    __tablename__ = 'v1_work_tasks'
    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    user_id = db.Column(db.ForeignKey('users.id'), nullable=False, index=True)
    token = db.Column(db.String(200), nullable=False)
    action = db.Column(db.String(50), nullable=False)
    target_id = db.Column(db.String(32), nullable=False)
    label = db.Column(db.String(200), nullable=False)
    room = db.Column(db.String(30), nullable=False, default='')
    status = db.Column(db.String(20), nullable=False, default='OPEN')
    started_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    completed_at = db.Column(db.DateTime(timezone=True))
    __table_args__ = (db.UniqueConstraint('order_id', 'token'),)


class WorkNotification(db.Model):
    __tablename__ = 'v1_work_notifications'
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.ForeignKey('users.id'), nullable=False, index=True)
    order_id = db.Column(db.ForeignKey('v1_work_orders.id'), nullable=False, index=True)
    title = db.Column(db.String(250), nullable=False)
    message = db.Column(db.Text, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utcnow)
    read_at = db.Column(db.DateTime(timezone=True))
    active = db.Column(db.Boolean, nullable=False, default=True)
