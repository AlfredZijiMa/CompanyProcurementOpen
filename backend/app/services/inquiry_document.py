"""Common read-only document projection after the caller's access check."""

from copy import deepcopy
from ..extensions import db
from ..models import User


def document(order):
    from .inquiries import public

    # Caller authorization is checked separately; document contents never depend
    # on the viewer's role. This projection must never drive mutation controls.
    creator = db.session.get(User, order.creator_id)
    value = deepcopy(public(order, creator))

    def clean(node):
        if isinstance(node, list):
            return [clean(v) for v in node]
        if not isinstance(node, dict):
            return node
        result = {}
        for k, v in node.items():
            if k in {
                "draft",
                "draft_saved_at",
                "quotation_drafts",
                "claim",
                "claims",
                "claim_token",
                "token",
                "tasks",
                "actions",
                "events",
            }:
                continue
            result[k] = (
                False
                if (k.startswith("can_") and k != "can_view_prices") or k == "is_owner"
                else clean(v)
            )
        return result

    from .supplier_supplements import operation_log

    result = clean(value)
    result["inquiry"]["fulfilment"]["supplement_operations"] = operation_log(order)
    return result
