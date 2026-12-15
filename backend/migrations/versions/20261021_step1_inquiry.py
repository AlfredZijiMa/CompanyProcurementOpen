"""Step 1 inquiry notifications. Existing work-order history is preserved."""
from alembic import op
import sqlalchemy as sa

revision = '20261021_step1_inquiry'
down_revision = '20261015_prd_v1'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('v1_work_notifications',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('order_id', sa.String(32), sa.ForeignKey('v1_work_orders.id'), nullable=False),
        sa.Column('title', sa.String(250), nullable=False),
        sa.Column('message', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('read_at', sa.DateTime(timezone=True)),
        sa.Column('active', sa.Boolean(), nullable=False))
    op.create_index('ix_v1_work_notifications_user_id', 'v1_work_notifications', ['user_id'])
    op.create_index('ix_v1_work_notifications_order_id', 'v1_work_notifications', ['order_id'])


def downgrade():
    op.drop_table('v1_work_notifications')
