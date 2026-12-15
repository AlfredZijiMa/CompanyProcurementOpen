"""Retire the transport decision in named stone checks."""
from alembic import op
import sqlalchemy as sa
from datetime import datetime, timezone

revision = '20261118_named_check_transport'
down_revision = '20261116_supplier_directory'
branch_labels = None
depends_on = None


def upgrade():
    db = op.get_bind()
    metadata = sa.MetaData()
    resources, orders, tasks = [
        sa.Table('v1_work_' + name, metadata, autoload_with=db)
        for name in ('resources', 'orders', 'tasks')
    ]
    db.execute(tasks.update().where(
        tasks.c.action == 'internal_check', tasks.c.status == 'OPEN',
        tasks.c.label == 'Step 2：本人檢查可用／可改造及運輸'
    ).values(label='Step 2：本人檢查可用／可改造'))
    waiting = db.execute(sa.select(resources).where(
        resources.c.kind == 'INTERNAL_CASE', resources.c.status == 'WAITING_TRANSPORT'
    )).mappings().all()
    resumed = set()
    for case in waiting:
        order = db.execute(sa.select(orders).where(orders.c.id == case['order_id'])).mappings().one()
        data = case['data']
        applications = db.scalars(sa.select(resources.c.data).where(
            resources.c.order_id == order['id'], resources.c.kind == 'EXTERNAL_APPLICATION',
            resources.c.status != 'SUPERSEDED'
        ))
        active = (order['status'] in {'INTERNAL_REVIEW', 'INQUIRY_TO_PURCHASE'}
                  and order['data'].get('internal_started')
                  and order['data'].get('internal_run') == data.get('run')
                  and order['data'].get('round') == data.get('round')
                  and not any(a.get('round') == data.get('round') for a in applications))
        # Only cases with confirmed offers could enter WAITING_TRANSPORT.
        db.execute(resources.update().where(resources.c.id == case['id']).values(
            status='READY_TO_SHIP' if active else 'PURCHASE_PENDING'))
        if active:
            resumed.add(order['id'])
            db.execute(tasks.update().where(
                tasks.c.order_id == order['id'], tasks.c.target_id == case['id'],
                tasks.c.action == 'internal_check', tasks.c.user_id == data['assignee_id']
            ).values(status='OPEN', completed_at=None, started_at=datetime.now(timezone.utc),
                     label='內部供料：待發料'))
    if resumed:
        db.execute(orders.update().where(orders.c.id.in_(resumed)).values(
            status='INTERNAL_REVIEW', version=orders.c.version + 1))


def downgrade():
    # Subsequent dispatches and purchasing decisions must retain their actual state.
    pass
