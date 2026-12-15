"""Request edit concurrency and recoverable attachment removal."""
from alembic import op
import sqlalchemy as sa

revision = "20261008_form_controls"
down_revision = "20261008_source_fields"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("procurement_requests", sa.Column("version", sa.Integer(), nullable=False, server_default="1"))
    # SQLite supports nullable column additions; REFERENCES avoids rebuilding a table
    # whose evidence rows are referenced throughout the workflow.
    op.add_column("attachments", sa.Column("deleted_at", sa.DateTime(timezone=True)))
    if op.get_bind().dialect.name == "sqlite":
        op.execute("ALTER TABLE attachments ADD COLUMN deleted_by_id INTEGER REFERENCES users(id)")
    else:
        op.add_column("attachments", sa.Column("deleted_by_id", sa.Integer(), sa.ForeignKey("users.id", name="fk_attachment_deleted_by")))


def downgrade():
    with op.batch_alter_table("attachments") as batch:
        batch.drop_column("deleted_by_id")
        batch.drop_column("deleted_at")
    op.drop_column("procurement_requests", "version")
