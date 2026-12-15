"""Pool reading never grants command authority or crosses the formal/UAT boundary."""

from flask import g, has_request_context, request
from ..models.prd_v1 import WorkGrant, WorkTask
from .prd_v1 import rows, bindings, admin, case_account_matches


def related(order, user):
    return (
        order.creator_id == user.id
        or bool(rows(WorkTask, order_id=order.id, user_id=user.id))
        or bool(rows(WorkGrant, order_id=order.id, user_id=user.id))
    )


def may_browse(order, user):
    return (
        user.is_active
        and (
            admin(user) or (bool(bindings(user)) and case_account_matches(order, user))
        )
        and order.status != "DELETED"
    )


def read_only_browse(order, user):
    return (
        has_request_context()
        and request.method == "GET"
        and getattr(g, "browse_order_pool", False)
        and may_browse(order, user)
    )
