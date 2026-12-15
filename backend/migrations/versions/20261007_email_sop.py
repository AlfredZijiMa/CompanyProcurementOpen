"""Original SOP: stone-room signatures, factory cart orders and HK handoff."""
from alembic import op
import sqlalchemy as sa

revision = "20261007_email_sop"
down_revision = "20261007_foundation"
branch_labels = None
depends_on = None


def timestamps():
    return [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False)]


def upgrade():
    op.add_column("purchase_orders", sa.Column("procurement_origin", sa.String(40), nullable=False, server_default="UNSPECIFIED"))
    op.create_table("stone_room_signatures",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("item_id", sa.Integer, sa.ForeignKey("procurement_items.id"), nullable=False),
        sa.Column("location_id", sa.Integer, sa.ForeignKey("inventory_locations.id"), nullable=False),
        sa.Column("signer_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("signed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("evidence_attachment_id", sa.Integer, sa.ForeignKey("attachments.id"), nullable=False),
        sa.Column("remarks", sa.Text), *timestamps(), sa.UniqueConstraint("item_id", "location_id"))
    op.create_table("factory_cart_orders",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("item_id", sa.Integer, sa.ForeignKey("procurement_items.id"), nullable=False, unique=True),
        sa.Column("reference", sa.String(200), nullable=False),
        sa.Column("requested_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("status", sa.String(40), nullable=False),
        sa.Column("fulfilled_quantity", sa.Numeric(14, 4)),
        sa.Column("processed_by_id", sa.Integer, sa.ForeignKey("users.id")),
        sa.Column("processed_at", sa.DateTime(timezone=True)),
        sa.Column("evidence_attachment_id", sa.Integer, sa.ForeignKey("attachments.id")),
        sa.Column("remarks", sa.Text), *timestamps())

    # Existing unapproved quotations retain their data and now collect SOP signatures.
    op.execute("UPDATE item_workflows SET stage='SIGNOFF', version=version+1 WHERE stage='QUOTATION' AND route='EXTERNAL'")
    op.create_table("finance_packages",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("item_id", sa.Integer, sa.ForeignKey("procurement_items.id"), nullable=False, unique=True),
        sa.Column("prepared_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("prepared_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("warehouse_receipt_attachment_id", sa.Integer, sa.ForeignKey("attachments.id"), nullable=False),
        sa.Column("final_order_attachment_id", sa.Integer, sa.ForeignKey("attachments.id"), nullable=False),
        sa.Column("hk_prepared_by", sa.String(120), nullable=False),
        sa.Column("remarks", sa.Text), *timestamps())


def downgrade():
    op.execute("UPDATE item_workflows SET stage='QUOTATION', version=version+1 WHERE stage IN ('SIGNOFF','HANDOFF')")
    op.drop_table("finance_packages")
    op.drop_table("factory_cart_orders")
    op.drop_table("stone_room_signatures")
    op.drop_column("purchase_orders", "procurement_origin")
