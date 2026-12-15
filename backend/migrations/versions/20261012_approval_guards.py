"""Versioned approval evidence; preserve legacy decisions without inventing snapshots."""
from alembic import op
import sqlalchemy as sa

revision = "20261012_approval_guards"
down_revision = "20261008_form_controls"
branch_labels = None
depends_on = None


def upgrade():
    for table, columns in (
        ("item_workflows", [("approval_version", sa.Integer()), ("approval_snapshot", sa.JSON()), ("approval_hash", sa.String(64))]),
        ("approval_records", [("document_version", sa.Integer()), ("snapshot", sa.JSON()), ("snapshot_hash", sa.String(64))]),
    ):
        for name, kind in columns:
            op.add_column(table, sa.Column(name, kind, nullable=True))


def downgrade():
    for table, names in (
        ("approval_records", ["snapshot_hash", "snapshot", "document_version"]),
        ("item_workflows", ["approval_hash", "approval_snapshot", "approval_version"]),
    ):
        for name in names:
            op.drop_column(table, name)
