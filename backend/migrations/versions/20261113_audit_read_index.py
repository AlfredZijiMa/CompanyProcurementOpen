"""Index the audit inbox's stable chronological ordering."""
from alembic import op

revision = '20261113_audit_read_index'
down_revision = '20261021_step1_inquiry'
branch_labels = None
depends_on = None


def upgrade():
    op.create_index('ix_audit_logs_timestamp_id', 'audit_logs', ['timestamp', 'id'])


def downgrade():
    op.drop_index('ix_audit_logs_timestamp_id', table_name='audit_logs')
