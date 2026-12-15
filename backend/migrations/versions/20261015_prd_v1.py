"""Final PRD aggregates, personal grants, allocations and immutable evidence.

Additive migration: no old account, permission, request or approval is rewritten.
"""
from alembic import op
import sqlalchemy as sa

revision='20261015_prd_v1'
down_revision='20261013_phase1_mvp'
branch_labels=None
depends_on=None


def stamps(string_id=True):
    return [sa.Column('id',sa.String(32) if string_id else sa.Integer(),primary_key=True),
            sa.Column('created_at',sa.DateTime(timezone=True),nullable=False),
            sa.Column('updated_at',sa.DateTime(timezone=True),nullable=False)]


def ref(name,target,nullable=False,integer=False):
    return sa.Column(name,sa.Integer() if integer else sa.String(32),sa.ForeignKey(target),nullable=nullable)


def col(name,kind,nullable=False,**kwargs):return sa.Column(name,kind,nullable=nullable,**kwargs)


def index(table,*columns):
    for c in columns:op.create_index('ix_'+table+'_'+c,table,[c])


def upgrade():
    op.create_table('v1_work_policies',*stamps(False),col('version',sa.Integer(),unique=True),col('effective_from',sa.Date()),ref('actor_id','users.id',integer=True),col('data',sa.JSON()))
    op.create_table('v1_work_orders',*stamps(),col('number',sa.String(50),unique=True),col('title',sa.String(200)),col('source_reference',sa.String(100),True),ref('creator_id','users.id',integer=True),col('status',sa.String(40)),col('version',sa.Integer()),col('policy',sa.JSON()),col('data',sa.JSON()))
    op.create_table('v1_work_lines',*stamps(),ref('order_id','v1_work_orders.id'),col('category',sa.String(30)),col('stone_type',sa.String(100)),col('description',sa.String(500)),col('quantity',sa.Numeric(14,4)),col('unit',sa.String(30)),col('demand_room',sa.String(30)),ref('buyer_id','users.id',True,True),col('revision',sa.Integer()),col('data',sa.JSON()),sa.CheckConstraint('quantity > 0',name='v1_line_quantity_positive'))
    index('v1_work_lines','order_id')
    op.create_table('v1_order_packets',*stamps(),ref('order_id','v1_work_orders.id'),ref('buyer_id','users.id',integer=True),col('status',sa.String(40)),col('revision',sa.Integer()),col('snapshot_hash',sa.String(64),True),col('snapshot',sa.JSON(),True),col('data',sa.JSON()))
    index('v1_order_packets','order_id')
    op.create_table('v1_work_resources',*stamps(),ref('order_id','v1_work_orders.id'),ref('packet_id','v1_order_packets.id',True),ref('line_id','v1_work_lines.id',True),col('kind',sa.String(40)),col('status',sa.String(40)),col('quantity',sa.Numeric(14,4),True),col('unit',sa.String(30),True),ref('actor_id','users.id',integer=True),col('data',sa.JSON()))
    index('v1_work_resources','order_id','packet_id','line_id','kind')
    op.create_table('v1_invoice_lines',*stamps(),ref('order_id','v1_work_orders.id'),ref('invoice_id','v1_work_resources.id'),col('line_number',sa.String(40)),col('quantity',sa.Numeric(14,4)),col('unit',sa.String(30)),col('unit_price',sa.Numeric(14,4)),col('currency',sa.String(3)),sa.UniqueConstraint('invoice_id','line_number'),sa.CheckConstraint('quantity > 0',name='v1_invoice_line_quantity_positive'))
    index('v1_invoice_lines','order_id','invoice_id')
    op.create_table('v1_invoice_allocations',*stamps(),ref('order_id','v1_work_orders.id'),ref('invoice_id','v1_work_resources.id'),ref('invoice_line_id','v1_invoice_lines.id'),ref('receipt_id','v1_work_resources.id'),col('quantity',sa.Numeric(14,4)),col('status',sa.String(20)),sa.CheckConstraint('quantity > 0',name='v1_allocation_quantity_positive'))
    index('v1_invoice_allocations','order_id','invoice_id','invoice_line_id','receipt_id')
    op.create_table('v1_work_grants',*stamps(False),ref('order_id','v1_work_orders.id'),ref('user_id','users.id',integer=True),col('role',sa.String(40)),col('room',sa.String(30)),col('expires_at',sa.DateTime(timezone=True),True),sa.UniqueConstraint('order_id','user_id','role','room'))
    index('v1_work_grants','order_id','user_id')
    op.create_table('v1_work_bindings',*stamps(False),ref('user_id','users.id',integer=True),col('role',sa.String(40)),col('room',sa.String(30)),col('active',sa.Boolean()),col('expires_at',sa.DateTime(timezone=True),True),sa.UniqueConstraint('user_id','role','room'))
    index('v1_work_bindings','user_id')
    op.create_table('v1_work_files',*stamps(),ref('order_id','v1_work_orders.id'),ref('uploader_id','users.id',integer=True),col('purpose',sa.String(40)),col('original_name',sa.String(255)),col('storage_key',sa.String(100),unique=True),col('sha256',sa.String(64)),col('size',sa.Integer()),col('status',sa.String(30)),ref('reviewed_by_id','users.id',True,True),col('review_note',sa.Text(),True),ref('supersedes_id','v1_work_files.id',True))
    index('v1_work_files','order_id')
    op.create_table('v1_work_events',col('id',sa.Integer(),primary_key=True),ref('order_id','v1_work_orders.id'),ref('actor_id','users.id',integer=True),col('action',sa.String(60)),col('version',sa.Integer()),col('at',sa.DateTime(timezone=True)),col('data',sa.JSON()))
    index('v1_work_events','order_id')
    op.create_table('v1_work_commands',col('id',sa.Integer(),primary_key=True),ref('actor_id','users.id',integer=True),col('key',sa.String(150)),ref('order_id','v1_work_orders.id'),col('intent_hash',sa.String(64)),col('result',sa.JSON()),col('at',sa.DateTime(timezone=True)),sa.UniqueConstraint('actor_id','key'))
    op.create_table('v1_work_tasks',*stamps(False),ref('order_id','v1_work_orders.id'),ref('user_id','users.id',integer=True),col('token',sa.String(200)),col('action',sa.String(50)),col('target_id',sa.String(32)),col('label',sa.String(200)),col('room',sa.String(30)),col('status',sa.String(20)),col('started_at',sa.DateTime(timezone=True)),col('completed_at',sa.DateTime(timezone=True),True),sa.UniqueConstraint('order_id','token'))
    index('v1_work_tasks','order_id','user_id')


def downgrade():
    for table in ['v1_work_tasks','v1_work_commands','v1_work_events','v1_work_files','v1_work_bindings','v1_work_grants','v1_invoice_allocations','v1_invoice_lines','v1_work_resources','v1_order_packets','v1_work_lines','v1_work_orders','v1_work_policies']:
        op.drop_table(table)
