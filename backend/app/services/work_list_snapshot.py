"""Request-local bulk reads for the read-only work-order list."""

from contextvars import ContextVar
from functools import wraps
from sqlalchemy import event
from ..extensions import db

_snapshot = ContextVar("work_order_list_snapshot", default=None)


def list_snapshot(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        from ..models import User

        state = {"ids": set(), "models": {}, "users": {}, "bindings": {}}

        # Retain users across repeated lookups: the ORM identity map is weak.
        def retain_user(session, instance):
            if isinstance(instance, User):
                state["users"][instance.id] = instance

        session = db.session()
        event.listen(session, "loaded_as_persistent", retain_user)
        token = _snapshot.set(state)
        try:
            return fn(*args, **kwargs)
        finally:
            _snapshot.reset(token)
            event.remove(session, "loaded_as_persistent", retain_user)

    return wrapped


def set_orders(orders, selective_resources=False):
    state = _snapshot.get()
    if state is not None:
        state["ids"] = {o.id for o in orders}
        state["selective_resources"] = selective_resources


def cached_bindings(user_id):
    from ..models.prd_v1 import WorkBinding

    state = _snapshot.get()
    if state is None:
        return None
    if user_id not in state["bindings"]:
        state["bindings"][user_id] = list(
            db.session.scalars(
                db.select(WorkBinding).filter_by(user_id=user_id, active=True)
            )
        )
    return state["bindings"][user_id]


def cached_rows(model, where):
    state = _snapshot.get()
    if (
        state is None
        or model.__name__ == "WorkEvent"
        or where.get("order_id") not in state["ids"]
    ):
        return None
    kind = (
        where.get("kind")
        if state.get("selective_resources") and model.__name__ == "WorkResource"
        else None
    )
    key = (model, kind)
    if key not in state["models"]:
        grouped = {oid: [] for oid in state["ids"]}
        ids = list(grouped)
        for offset in range(0, len(ids), 400):
            query = db.select(model).where(
                model.order_id.in_(ids[offset : offset + 400])
            )
            if kind is not None:
                query = query.where(model.kind == kind)
            query = (
                query.order_by(model.created_at, model.id)
                if hasattr(model, "created_at")
                else query.order_by(model.id)
            )
            for row in db.session.scalars(query):
                grouped[row.order_id].append(row)
        state["models"][key] = grouped
    return [
        row
        for row in state["models"][key][where["order_id"]]
        if all(getattr(row, key) == value for key, value in where.items())
    ]


def closed_time(order_id):
    from ..models.prd_v1 import WorkEvent

    state = _snapshot.get()
    ids = state["ids"] if state else {order_id}
    if state is None or "closed_times" not in state:
        query = (
            db.select(WorkEvent.order_id, db.func.max(WorkEvent.at))
            .where(
                WorkEvent.order_id.in_(ids),
                WorkEvent.action.in_(
                    ["close_supply", "hk_review", "INQUIRY_CLOSE", "BILLING_CLOSE"]
                ),
            )
            .group_by(WorkEvent.order_id)
        )
        values = dict(db.session.execute(query).all())
        if state is not None:
            state["closed_times"] = values
    else:
        values = state["closed_times"]
    value = values.get(order_id)
    return value.isoformat() if value else None
