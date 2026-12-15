from ..extensions import db
from .base import TimestampMixin


class SupplierDirectory(TimestampMixin, db.Model):
    __tablename__ = 'supplier_directory'
    __table_args__ = (db.UniqueConstraint('scope','name_key',name='uq_supplier_directory_scope_name'),)
    id = db.Column(db.Integer, primary_key=True)
    scope = db.Column(db.String(20), nullable=False)
    name = db.Column(db.String(200), nullable=False)
    name_key = db.Column(db.String(200), nullable=False)
    status = db.Column(db.String(20), nullable=False, index=True)
    submitted_by = db.Column(db.ForeignKey('users.id'), nullable=False)
    approved_by = db.Column(db.ForeignKey('users.id'))
    approved_at = db.Column(db.DateTime(timezone=True), index=True)
