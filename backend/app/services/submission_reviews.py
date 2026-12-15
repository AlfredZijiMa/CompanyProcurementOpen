"""Saved submission reviews. Validation uses DB-only commands in a rolled-back savepoint.

No task, grant, notification, business status or submission history survives
validation. Keep this allowlist restricted to commands with transactional effects.
"""

from copy import deepcopy
from ..extensions import db
from ..models.prd_v1 import WorkResource, utcnow
from .prd_v1 import rows, fail, digest, serialize

FIELDS = {
    "internal-start": {"remarks"},
    "internal-ship": {
        "shipped_confirmed",
        "case_id",
        "delivery_number",
        "tracking_number",
        "transport_reference",
        "process_number",
        "remarks",
    },
    "external-start": {"remarks", "origin"},
    "external-submit": {"origin", "remarks"},
    "quotation-return": {"packet_id", "remarks"},
    "approval-submit": {"packet_id", "stage", "reference", "remarks"},
    "fulfil-dispatch": {
        "resource_id",
        "batch_register",
        "purchase_confirmed",
        "purchase_date",
        "delivery_number",
        "dispatched_date",
        "tracking_number",
        "room",
        "route",
        "route_reason",
        "items",
        "remarks",
    },
}
CONTEXT = {"case_id", "packet_id", "stage", "resource_id"}


def key(action, values):
    return ":".join([action, *[str(values.get(k, "")) for k in sorted(CONTEXT)]])


def scope(order, values, action):
    from . import inquiry_quotations as q

    packet = next(
        (p for p in q.packets(order) if p.id == values.get("packet_id")), None
    )
    from . import inquiries as iq, internal_sourcing as internal

    result = {
        "round": order.data.get("round"),
        "revision": packet.revision if packet else None,
        "lines": digest([serialize(line) for line in iq.lines(order)]),
        "policy": digest(order.policy),
    }
    if action in {"internal-start", "external-start"}:
        result["coverage"] = digest(iq.coverage(order))
    if action == "external-start":
        result["internal_results"] = digest(
            [
                {
                    "case": serialize(c),
                    "checks": [serialize(r) for r in internal.checks(order, c)],
                }
                for c in internal.cases(order)
            ]
        )
    if action == "quotation-return" and packet:
        result["quotation"] = digest(
            {
                "choices": packet.data.get("choices", {}),
                "quantities": packet.data["quantities"],
                "sales": [
                    serialize(r) for r in q.records(order, packet, "SALES_PRICE")
                ],
                "quotes": [serialize(r) for r in q.records(order, packet, "QUOTE")],
            }
        )
    if action == "internal-ship":
        case = next(
            (c for c in internal.cases(order) if c.id == values.get("case_id")), None
        )
        result["checks"] = (
            digest([serialize(r) for r in internal.checks(order, case)])
            if case
            else None
        )
    if packet:
        result["snapshot_hash"] = packet.snapshot_hash
    return result


def remember(order, user, action, values, details=None):
    values = {k: deepcopy(v) for k, v in values.items() if k in FIELDS[action]}
    review_key = key(action, values)
    row = next(
        (
            r
            for r in rows(
                WorkResource,
                order_id=order.id,
                kind="SUBMISSION_REVIEW",
                actor_id=user.id,
            )
            if r.data.get("key") == review_key
        ),
        None,
    )
    if row is None:
        row = WorkResource(
            order_id=order.id,
            kind="SUBMISSION_REVIEW",
            actor_id=user.id,
            status="REVIEW",
        )
        db.session.add(row)
    row.status = "REVIEW"
    row.data = {
        "key": review_key,
        "action": action,
        "values": values,
        "scope": scope(order, values, action),
        "saved_at": utcnow().isoformat(),
        "details": details or [],
    }
    return row


def save(order, user, data):
    action, values = data.get("operation"), data.get("values")
    if (
        not isinstance(action, str)
        or action not in FIELDS
        or not isinstance(values, dict)
        or len(str(values)) > 50000
    ):
        fail("覆核資料格式不正確")
    unexpected = (
        set(data) - {"operation", "values", "expected_version", "claim_token"}
    ) | (set(values) - FIELDS[action])
    if unexpected:
        fail("覆核資料包含不接受的欄位：" + ", ".join(sorted(unexpected)))
    from . import (
        internal_sourcing as internal,
        external_applications as external,
        inquiry_approvals as approval,
    )
    from . import inquiry_fulfilment as fulfil, inquiry_quotations as quotation

    payload = {**deepcopy(values), "expected_version": order.version}
    # Reuse the complete domain validation without dispatching anything.
    details = []
    checkpoint = db.session.begin_nested()
    try:
        if action == "fulfil-dispatch":
            fulfil.command(
                order,
                user,
                {**payload, "claim_token": data.get("claim_token")},
                "dispatch",
            )
        elif action == "external-start":
            # Validate legacy saved previews inside the rollback-only transaction.
            external.start(order, user, {**payload, "confirmed": True})
        else:
            {
                "internal-start": internal.start,
                "internal-ship": internal.ship,
                "external-submit": external.submit,
                "quotation-return": quotation.return_to_owner,
                "approval-submit": approval.submit,
            }[action](order, user, payload)
        db.session.flush()
        if action == "internal-start":
            from ..models import User

            details = [
                {
                    "assignee": db.session.get(
                        User, c.data["assignee_id"]
                    ).display_name,
                    "line_ids": c.data["line_ids"],
                    "gaps": c.data["gaps"],
                }
                for c in internal.cases(order)
            ]
    finally:
        checkpoint.rollback()
    remember(order, user, action, values, details)
    order.version += 1


def public(order, user):
    return {
        r.data["key"]: {
            "values": r.data["values"],
            "saved_at": r.data["saved_at"],
            "details": r.data.get("details", []),
        }
        for r in rows(
            WorkResource, order_id=order.id, kind="SUBMISSION_REVIEW", actor_id=user.id
        )
        if r.status == "REVIEW"
        and r.data.get("scope") == scope(order, r.data["values"], r.data["action"])
    }


def after_command(order, user, action, data):
    if action == "fulfil-draft":
        for r in rows(
            WorkResource, order_id=order.id, kind="SUBMISSION_REVIEW", actor_id=user.id
        ):
            if r.data.get("key") == key("fulfil-dispatch", data):
                r.status = "EDITING"
    # Successful submission consumes only its own review; history stays intact.
    if action in FIELDS:
        for r in rows(
            WorkResource, order_id=order.id, kind="SUBMISSION_REVIEW", actor_id=user.id
        ):
            if r.data.get("key") == key(action, data):
                r.status = "SUBMITTED"
    if action == "internal-cancel":
        from . import internal_sourcing as internal
        from ..models import User

        cases = [
            c
            for c in rows(WorkResource, order_id=order.id, kind="INTERNAL_CASE")
            if c.data.get("round") == order.data.get("round")
            and c.data.get("run") == order.data.get("internal_run")
        ]
        details = [
            {
                "assignee": db.session.get(User, c.data["assignee_id"]).display_name,
                "line_ids": c.data["line_ids"],
                "gaps": c.data["gaps"],
            }
            for c in cases
        ]
        remember(
            order,
            user,
            "internal-start",
            internal.public(order, user).get("start_draft", {}),
            details,
        )
    elif action == "internal-recall-ship":
        from . import internal_sourcing as internal

        case = internal.case_for(order, user, data)
        remember(
            order,
            user,
            "internal-ship",
            {
                "case_id": case.id,
                "shipped_confirmed": case.data.get("shipped_confirmed", False),
                **{
                    k: case.data.get(k, "")
                    for k in [
                        "delivery_number",
                        "tracking_number",
                        "transport_reference",
                        "process_number",
                    ]
                },
                "remarks": case.data.get("shipment_remarks", ""),
            },
        )
    elif action == "external-recall":
        from . import external_applications as external

        remember(
            order,
            user,
            "external-start",
            external.public(order, user).get("request_draft", {}),
        )
    elif action == "approval-recall":
        from . import inquiry_approvals as approval

        packet = approval.checked_packet(order, data)
        doc = next(
            d
            for d in reversed(approval.documents(order, packet))
            if d.status == "WITHDRAWN"
            and d.data["stage"] == data["stage"]
            and d.data["revision"] == packet.revision
        )
        remember(
            order,
            user,
            "approval-submit",
            {
                "packet_id": packet.id,
                "stage": data["stage"],
                "remarks": doc.data.get("remarks", ""),
                "reference": doc.data.get("reference", ""),
            },
        )
    elif action == "fulfil-recall":
        from . import inquiry_fulfilment as fulfil

        r, _ = fulfil.resource(order, data)
        remember(
            order,
            user,
            "fulfil-dispatch",
            {"resource_id": r.id, **fulfil.recalled_dispatch_draft(r)},
        )
