"""Phase 1 MVP collections, scoped tasks and independent invoice/HK confirmation."""
from alembic import op
import sqlalchemy as sa

revision = "20261013_phase1_mvp"
down_revision = "20261012_approval_guards"
branch_labels = None
depends_on = None


def stamps():
    return [sa.Column("id", sa.Integer(), primary_key=True), sa.Column("created_at", sa.DateTime(timezone=True), nullable=False), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False)]


def fk(name, target, nullable=False, unique=False):
    return sa.Column(name, sa.Integer(), sa.ForeignKey(target), nullable=nullable, unique=unique)


def upgrade():
    op.add_column("procurement_requests", sa.Column("workflow_mode", sa.String(20), nullable=False, server_default="LEGACY"))
    op.add_column("attachments", sa.Column("sha256", sa.String(64)))
    op.add_column("item_workflows", sa.Column("routing_profile", sa.JSON()))
    op.create_table("inventory_tasks", *stamps(), fk("item_id", "procurement_items.id"), fk("location_id", "inventory_locations.id"), sa.UniqueConstraint("item_id", "location_id"))
    op.create_index("ix_item_id", "inventory_tasks", ["item_id"])
    op.execute("INSERT INTO inventory_tasks (item_id,location_id,created_at,updated_at) SELECT i.id,l.id,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM procurement_items i CROSS JOIN inventory_locations l WHERE l.code IN ('GEM_FACTORY','LF','PY','HK') AND l.is_active=1")
    op.create_table("usage_settlements", *stamps(), fk("item_id", "procurement_items.id", unique=True), sa.Column("quantity", sa.Numeric(14,4), nullable=False), fk("confirmed_by_id", "users.id"), sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=False), sa.Column("notification", sa.Text(), nullable=False))
    op.create_table("usage_adjustments", *stamps(), fk("item_id", "procurement_items.id"), sa.Column("quantity_delta", sa.Numeric(14,4), nullable=False), fk("actor_id", "users.id"), sa.Column("reason", sa.Text(), nullable=False), fk("evidence_attachment_id", "attachments.id"))
    op.create_index("ix_usage_adjustments_item_id", "usage_adjustments", ["item_id"])
    op.create_table("invoice_files", *stamps(), fk("invoice_id", "supplier_invoices.id"), fk("attachment_id", "attachments.id"), sa.UniqueConstraint("invoice_id", "attachment_id"))
    op.create_index("ix_invoice_id", "invoice_files", ["invoice_id"])
    op.create_table("invoice_reviews", *stamps(), fk("invoice_id", "supplier_invoices.id", unique=True), fk("item_id", "procurement_items.id"), sa.Column("quantity", sa.Numeric(14,4), nullable=False), fk("uploaded_by_id", "users.id"), fk("verified_by_id", "users.id", nullable=True), sa.Column("verified_at", sa.DateTime(timezone=True)), sa.Column("remarks", sa.Text()))
    op.create_index("ix_invoice_reviews_item_id", "invoice_reviews", ["item_id"])
    op.create_table("hk_confirmations", *stamps(), fk("item_id", "procurement_items.id", unique=True), fk("actor_id", "users.id"), sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=False), sa.Column("seen_version", sa.Integer(), nullable=False), sa.Column("snapshot_hash", sa.String(64), nullable=False), sa.Column("result", sa.String(20), nullable=False), sa.Column("remarks", sa.Text(), nullable=False))


def downgrade():
    for table in ("hk_confirmations", "invoice_reviews", "invoice_files", "usage_adjustments", "usage_settlements", "inventory_tasks"):
        op.drop_table(table)
    op.drop_column("attachments", "sha256")
    op.drop_column("item_workflows", "routing_profile")
    op.drop_column("procurement_requests", "workflow_mode")
