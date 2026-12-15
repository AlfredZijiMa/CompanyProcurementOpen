"""Reviewed supplier names for work-order quotations."""
from alembic import op
import sqlalchemy as sa
revision = '20261116_supplier_directory'
down_revision = '20261113_audit_read_index'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('supplier_directory',
        sa.Column('id',sa.Integer(),primary_key=True),
        sa.Column('scope',sa.String(20),nullable=False),
        sa.Column('name',sa.String(200),nullable=False),
        sa.Column('name_key',sa.String(200),nullable=False),
        sa.Column('status',sa.String(20),nullable=False),
        sa.Column('submitted_by',sa.Integer(),sa.ForeignKey('users.id'),nullable=False),
        sa.Column('approved_by',sa.Integer(),sa.ForeignKey('users.id')),
        sa.Column('approved_at',sa.DateTime(timezone=True)),
        sa.Column('created_at',sa.DateTime(timezone=True),nullable=False),
        sa.Column('updated_at',sa.DateTime(timezone=True),nullable=False),
        sa.UniqueConstraint('scope','name_key',name='uq_supplier_directory_scope_name'))
    op.create_index('ix_supplier_directory_status','supplier_directory',['status'])
    op.create_index('ix_supplier_directory_approved_at','supplier_directory',['approved_at'])


def downgrade():
    op.drop_table('supplier_directory')
