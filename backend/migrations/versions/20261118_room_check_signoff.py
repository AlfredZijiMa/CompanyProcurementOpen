"""Carry original room checks into still-pending first-issue purchase sign-offs."""
from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa

revision = '20261118_room_check_signoff'
down_revision = '20261118_named_check_transport'
branch_labels = None
depends_on = None


def reconcile(db, order_number=None):
    meta = sa.MetaData()
    orders, resources, tasks = [sa.Table('v1_work_' + name, meta, autoload_with=db)
                                for name in ('orders', 'resources', 'tasks')]
    query = sa.select(orders).where(orders.c.status == 'EXTERNAL_SIGNING')
    if order_number:
        query = query.where(orders.c.number == order_number)
    for order in db.execute(query).mappings().all():
        records = db.execute(sa.select(resources).where(resources.c.order_id == order.id)).mappings().all()
        current = [r for r in records if r.data.get('round') == order.data.get('round')]
        app = next((r for r in current if r.kind == 'EXTERNAL_APPLICATION' and r.status == 'SIGNING'), None)
        if not app or app.data.get('application_revision', 1) != 1:
            continue
        checks = {(r.line_id, r.data['room']): r for r in current
                  if r.kind == 'INQUIRY_REPLY' and r.status == 'CONFIRMED'}
        signs = [r for r in current if r.kind == 'EXTERNAL_SIGNOFF' and r.data.get('application_id') == app.id]
        pending = [r for r in signs if r.status == 'PENDING']
        now = datetime.now(timezone.utc)
        reused = 0
        for row in pending:
            check = checks.get((row.line_id, row.data['room']))
            if not check or row.data.get('draft') or not check.data.get('replied_at'):
                continue
            db.execute(resources.update().where(resources.c.id == row.id).values(
                status='CONFIRMED', actor_id=check.actor_id, data={**row.data, 'source_reply_id': check.id,
                'signed_by': check.actor_id, 'signed_at': check.data['replied_at'], 'verified': True,
                'remarks': check.data.get('comment', '')}))
            db.execute(tasks.update().where(tasks.c.order_id == order.id, tasks.c.target_id == row.id,
                tasks.c.action == 'external_signoff', tasks.c.status == 'OPEN').values(status='DONE', completed_at=now))
            reused += 1
        if not reused:
            continue
        status = order.status
        if reused == len(pending) and all(r.status in ('CONFIRMED', 'PENDING') for r in signs):
            status = 'EXTERNAL_READY'
            db.execute(resources.update().where(resources.c.id == app.id).values(status='READY'))
            token = f'external:{app.id}:external_submit:{order.creator_id}'
            existing = db.scalar(sa.select(tasks.c.id).where(tasks.c.order_id == order.id, tasks.c.token == token))
            if existing:
                db.execute(tasks.update().where(tasks.c.id == existing).values(status='OPEN', completed_at=None))
            else:
                db.execute(tasks.insert().values(order_id=order.id, user_id=order.creator_id, token=token,
                    action='external_submit', target_id=app.id, room='', label='必要簽回已完成：提交外購申請',
                    status='OPEN', started_at=now, created_at=now, updated_at=now))
        db.execute(orders.update().where(orders.c.id == order.id).values(status=status, version=orders.c.version + 1))


def upgrade():
    reconcile(op.get_bind())


def downgrade():
    # The requester may already have handed these items to the buyer.
    pass
