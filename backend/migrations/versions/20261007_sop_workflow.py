"""SOP v0.2 workflow controls; preserves existing requests and documents."""
from alembic import op
import sqlalchemy as sa

revision = "20261007_workflow"
down_revision = "26e63cf7c331"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("approval_records") as batch:
        batch.add_column(sa.Column("item_id", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("evidence_attachment_id", sa.Integer(), nullable=True))
        batch.create_foreign_key("fk_approval_item", "procurement_items", ["item_id"], ["id"])
        batch.create_foreign_key("fk_approval_evidence", "attachments", ["evidence_attachment_id"], ["id"])
    with op.batch_alter_table("attachments") as batch:
        batch.add_column(sa.Column("purpose", sa.String(40), nullable=False, server_default="SUPPORT"))
    with op.batch_alter_table("stone_arrivals") as batch:
        batch.add_column(sa.Column("delivery_mode", sa.String(40)))
        batch.add_column(sa.Column("transport_reference", sa.String(200)))
    op.create_table("item_workflows",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("item_id", sa.Integer(), sa.ForeignKey("procurement_items.id"), nullable=False, unique=True),
        sa.Column("stage", sa.String(40), nullable=False), sa.Column("route", sa.String(40)),
        sa.Column("selling_price", sa.Numeric(14, 4)), sa.Column("sales_contact", sa.String(120)),
        sa.Column("quotation_id", sa.Integer(), sa.ForeignKey("supplier_quotations.id")),
        sa.Column("purchase_order_id", sa.Integer(), sa.ForeignKey("purchase_orders.id")),
        sa.Column("arrival_id", sa.Integer(), sa.ForeignKey("stone_arrivals.id")),
        sa.Column("invoice_id", sa.Integer(), sa.ForeignKey("supplier_invoices.id")),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False))
    op.execute("INSERT INTO item_workflows (item_id, stage, version, created_at, updated_at) SELECT id, 'INVENTORY', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM procurement_items")


def downgrade():
    op.drop_table("item_workflows")
    with op.batch_alter_table("stone_arrivals") as batch:
        batch.drop_column("delivery_mode")
        batch.drop_column("transport_reference")
    with op.batch_alter_table("attachments") as batch:
        batch.drop_column("purpose")
    with op.batch_alter_table("approval_records") as batch:
        batch.drop_constraint("fk_approval_item", type_="foreignkey")
        batch.drop_constraint("fk_approval_evidence", type_="foreignkey")
        batch.drop_column("item_id")
        batch.drop_column("evidence_attachment_id")
