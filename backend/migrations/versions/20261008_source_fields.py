"""Preserve procurement attachment fields and separate HK handoff from finance."""
from alembic import op
import sqlalchemy as sa

revision = "20261008_source_fields"
down_revision = "20261007_email_sop"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("item_workflows", sa.Column("selling_currency", sa.String(3)))
    with op.batch_alter_table("factory_cart_orders") as batch:
        batch.add_column(sa.Column("quantity_used", sa.Numeric(14, 4)))
        batch.add_column(sa.Column("selected_by_id", sa.Integer()))
        batch.add_column(sa.Column("selected_at", sa.DateTime(timezone=True)))
        batch.add_column(sa.Column("selection_evidence_attachment_id", sa.Integer()))
        batch.add_column(sa.Column("selection_remarks", sa.Text()))
        batch.create_foreign_key("fk_cart_selection_user", "users", ["selected_by_id"], ["id"])
        batch.create_foreign_key("fk_cart_selection_evidence", "attachments", ["selection_evidence_attachment_id"], ["id"])
    # Delivery alone is not the selection required by the original flowchart.
    op.execute("UPDATE item_workflows SET stage='FACTORY_SELECTION',version=version+1 WHERE route='FACTORY_CART' AND stage='COMPLETED' AND item_id IN (SELECT item_id FROM factory_cart_orders WHERE status='FULFILLED')")
    op.execute("UPDATE procurement_requests SET status='SUBMITTED' WHERE status='CLOSED' AND id IN (SELECT procurement_items.request_id FROM procurement_items JOIN item_workflows ON item_workflows.item_id=procurement_items.id WHERE item_workflows.stage='FACTORY_SELECTION')")
    op.add_column("procurement_requests", sa.Column("source_form_reference", sa.String(100)))
    op.add_column("procurement_requests", sa.Column("applicant_contact", sa.String(120)))
    for name, kind in (
        ("source_line", sa.String(40)), ("shape", sa.String(100)),
        ("size", sa.String(100)), ("grade", sa.String(100)), ("source_notes", sa.Text()),
        ("factory_price", sa.Numeric(14, 4)), ("factory_currency", sa.String(3)),
        ("auxiliary_quantity", sa.Numeric(14, 4)), ("auxiliary_unit", sa.String(30)),
        ("demand_references", sa.JSON()),
    ):
        op.add_column("procurement_items", sa.Column(name, kind))
    op.execute("DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE code='FINANCE') AND permission_id IN (SELECT id FROM permissions WHERE code='documents.prepare')")


def downgrade():
    op.execute("UPDATE item_workflows SET stage='COMPLETED',version=version+1 WHERE route='FACTORY_CART' AND stage IN ('FACTORY_SELECTION','INTERNAL_SETTLEMENT')")
    with op.batch_alter_table("factory_cart_orders") as batch:
        batch.drop_constraint("fk_cart_selection_user", type_="foreignkey")
        batch.drop_constraint("fk_cart_selection_evidence", type_="foreignkey")
        for name in ("quantity_used", "selected_by_id", "selected_at", "selection_evidence_attachment_id", "selection_remarks"):
            batch.drop_column(name)
    op.drop_column("item_workflows", "selling_currency")
    with op.batch_alter_table("procurement_items") as batch:
        for name in ("source_line", "shape", "size", "grade", "source_notes", "factory_price",
                     "factory_currency", "auxiliary_quantity", "auxiliary_unit", "demand_references"):
            batch.drop_column(name)
    with op.batch_alter_table("procurement_requests") as batch:
        batch.drop_column("source_form_reference")
        batch.drop_column("applicant_contact")
    op.execute("INSERT INTO role_permissions (role_id,permission_id) SELECT roles.id,permissions.id FROM roles,permissions WHERE roles.code='FINANCE' AND permissions.code='documents.prepare'")
