"""Read-only pool facets, computed only after work-order access checks."""

from datetime import datetime, timezone, timedelta
import json
from pathlib import Path
from types import SimpleNamespace
from sqlalchemy import case
from ..extensions import db
from ..models import User
from ..models.prd_v1 import WorkTask, WorkResource, WorkLine, OrderPacket
from .prd_v1 import rows, fail
from .work_order_archiving import COMPLETED

PERSON_FIELDS = ("creator", "handlers", "processors")
PHASES = json.loads(
    (Path(__file__).resolve().parents[1] / "workflow_phases.json").read_text(
        encoding="utf-8"
    )
)
PHASE_BY_NODE = {node: phase["id"] for phase in PHASES for node in phase["nodes"]}
PHASE_BY_STATUS = {
    status: phase["id"] for phase in PHASES for status in phase["statuses"]
}


def workflow_phase(order):
    fallback = PHASE_BY_STATUS.get(order.status)
    if order.data.get("flow_kind") != "STEP1_INQUIRY" or order.status in COMPLETED:
        return fallback
    from .external_applications import progress

    flow = progress(order)
    return PHASE_BY_NODE.get(flow["nodes"][flow["current"]], fallback)


def local_date(value):
    if not value:
        return ""
    instant = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    return instant.astimezone(timezone(timedelta(hours=8))).date().isoformat()


def validate(args):
    for prefix in ("created", "closed"):
        for suffix in ("from", "to"):
            value = args.get(prefix + "_" + suffix)
            if value:
                try:
                    datetime.strptime(value, "%Y-%m-%d")
                except ValueError:
                    fail("日期格式不正確，請使用 YYYY-MM-DD")
        if args.get(prefix + "_from", "") > args.get(prefix + "_to", "9999-12-31"):
            fail("開始日期不可晚於結束日期")
    for key, allowed in {
        "state": {"DRAFT", "ACTIVE", "COMPLETED", "CANCELLED"},
        "difference": {"yes", "no"},
        "method": {"STOCK", "INTERNAL", "EXTERNAL"},
        "supplier_scope": {"quoted", "selected"},
    }.items():
        if args.get(key) and args[key] not in allowed:
            fail("工單篩選值不正確")


def stone_category(category, origin):
    return (origin or "NATURAL") if category == "DIAMOND" else category


def pool_cells(orders):
    """Project the columns used by list summaries for the selected orders."""
    grouped = {o.id: [] for o in orders}
    closed = {}
    line_types = {o.id: [] for o in orders}
    packet_choices = {o.id: [] for o in orders}
    differences = {}
    current_lines = {
        o.id: set(o.data.get("item_ids", []))
        for o in orders
        if o.data.get("flow_kind") == "STEP1_INQUIRY"
    }
    ids = list(grouped)
    kinds = (
        "INQUIRY_REPLY",
        "INQUIRY_CLAIM",
        "INQUIRY_BATCH",
        "QUOTE",
        "INQUIRY_ALLOCATION",
        "SUPPLY",
        "INTERNAL_CASE",
        "EXTERNAL_APPLICATION",
    )
    timestamp = WorkResource.data["closed_at"].as_string()
    for offset in range(0, len(ids), 400):
        selected = WorkResource.order_id.in_(ids[offset : offset + 400])
        r = WorkResource
        # Older batches can identify the recipient only through their receipt history.
        history = case(
            (
                (r.kind == "INQUIRY_BATCH")
                & r.data["room_handler_id"].as_integer().is_(None),
                r.data["history"],
            ),
            else_=None,
        ).label("history")
        columns = [
            r.data[k].as_string().label(k)
            for k in (
                "room",
                "expires_at",
                "source",
                "supplier_name",
                "currency",
                "unit",
                "price",
            )
        ]
        columns.append(r.data["boss_added"].as_boolean().label("boss_added"))
        columns.extend(
            r.data[k].as_integer().label(k)
            for k in ("round", "holder_id", "room_handler_id")
        )
        query = db.select(
            r.order_id,
            r.id,
            r.packet_id,
            r.kind,
            r.status,
            r.actor_id,
            *columns,
            history,
        ).where(selected, r.kind.in_(kinds))
        for row in db.session.execute(query).mappings():
            fields = dict(row)
            resource = SimpleNamespace(
                **{
                    k: fields.pop(k)
                    for k in (
                        "id",
                        "order_id",
                        "packet_id",
                        "kind",
                        "status",
                        "actor_id",
                    )
                },
                data={k: v for k, v in fields.items() if v is not None},
            )
            grouped[resource.order_id].append(resource)
        closed.update(
            db.session.execute(
                db.select(WorkResource.order_id, db.func.max(timestamp))
                .where(selected, timestamp.is_not(None))
                .group_by(WorkResource.order_id)
            ).all()
        )
        differences.update(
            db.session.execute(
                db.select(r.order_id, db.func.count())
                .where(selected, r.kind == "DIFFERENCE", r.status == "OPEN")
                .group_by(r.order_id)
            ).all()
        )
        for oid, lid, category, origin in db.session.execute(
            db.select(
                WorkLine.order_id,
                WorkLine.id,
                WorkLine.category,
                WorkLine.data["diamond_origin"].as_string(),
            ).where(WorkLine.order_id.in_(ids[offset : offset + 400]))
        ):
            if oid not in current_lines or lid in current_lines[oid]:
                line_types[oid].append(stone_category(category, origin))
        for oid, status, choices in db.session.execute(
            db.select(
                OrderPacket.order_id, OrderPacket.status, OrderPacket.data["choices"]
            ).where(OrderPacket.order_id.in_(ids[offset : offset + 400]))
        ):
            packet_choices[oid].append(
                SimpleNamespace(status=status, data={"choices": choices or {}})
            )
    return grouped, closed, line_types, packet_choices, differences


def summary(
    order, flow, resources=None, resource_closed_at=None, categories=None, packets=None
):
    resources = flow.resources() if resources is None else resources
    if packets is None:
        packets = flow.packets

    def people(ids):
        return [
            {"value": str(i), "label": u.display_name}
            for i in sorted(set(ids))
            if i and (u := db.session.get(User, i))
        ]

    handlers = set()
    for r in resources:
        if r.status in {"SUPERSEDED", "CANCELLED", "WITHDRAWN"}:
            continue
        if r.kind == "INQUIRY_REPLY" and r.data.get("round") == order.data.get("round"):
            handlers.add(r.actor_id)
        if r.kind == "INQUIRY_CLAIM" and r.data.get("round") == order.data.get("round"):
            handlers.add(r.data.get("holder_id"))
        if r.kind == "INQUIRY_BATCH":
            from .inquiry_fulfilment import room_handler

            handlers.add(room_handler(r))
    from .inquiry_owner_tasks import DRAFT_STATUSES

    state = (
        "COMPLETED"
        if order.status in COMPLETED
        else "CANCELLED"
        if order.status == "CANCELLED"
        else "DRAFT"
        if order.status in DRAFT_STATUSES
        else "ACTIVE"
    )
    tasks = (
        [
            t
            for t in rows(WorkTask, order_id=order.id, status="OPEN")
            if not t.action.startswith("combined_")
        ]
        if state == "ACTIVE"
        else []
    )
    from .inquiry_claims import active as active_claim

    claims = {
        r.data["room"]: r.data["holder_id"]
        for r in resources
        if r.kind == "INQUIRY_CLAIM"
        and r.data.get("round") == order.data.get("round")
        and active_claim(order, r)
    }
    from .work_tasks import actionable_tasks

    processors = {
        claims.get(t.room, t.user_id) if t.action == "inquiry_reply" else t.user_id
        for t in actionable_tasks(tasks)
    }
    if state == "ACTIVE":
        from .inquiry_fulfilment import room_handler, eligible, role_for, STAGES

        for r in resources:
            if (
                order.status in STAGES
                and r.kind == "INQUIRY_BATCH"
                and (handler := room_handler(r))
            ):
                user = db.session.get(User, handler)
                if user and eligible(order, user, r) and role_for(r) == "ROOM":
                    processors.add(handler)
    if state == "DRAFT":
        processors.add(order.creator_id)
    if state == "ACTIVE" and order.data.get("flow_kind") == "STEP1_INQUIRY":
        from .inquiry_owner_tasks import handoffs, STATUSES
        from .inquiry_owner_tasks import participants

        if order.status in STATUSES:
            processors.update(
                u.id for u in participants(order) if any(handoffs(order, u))
            )
    from .private_supplier_quotes import redact

    # Preserve quote identity until viewer projection, before flattening names for
    # display, facets or matching (otherwise filters can reveal private names).
    visible = redact(
        {
            "quotes": [
                {"id": r.id, "data": r.data} for r in resources if r.kind == "QUOTE"
            ],
            "choices": [
                choice
                for p in packets
                if p.status != "CANCELLED"
                for choice in p.data.get("choices", {}).values()
            ],
        },
        user=flow.user,
    )
    quoted = {
        str(r["data"]["supplier_name"]).strip()
        for r in visible["quotes"]
        if r["data"].get("supplier_name")
    }
    selected = {
        name.strip()
        for choice in visible["choices"]
        if (
            name := choice.get("quote_snapshot", {})
            .get("data", {})
            .get("supplier_name")
        )
    }
    methods = set()
    for r in resources:
        if r.status in {"SUPERSEDED", "WITHDRAWN", "CANCELLED"}:
            continue
        if r.kind == "INQUIRY_ALLOCATION":
            methods.add("STOCK")
        if r.kind == "SUPPLY" and r.data.get("source") in {"STOCK", "INTERNAL"}:
            methods.add(r.data["source"])
        if r.kind == "INTERNAL_CASE":
            methods.add("INTERNAL")
        if r.kind == "EXTERNAL_APPLICATION":
            methods.add("EXTERNAL")
    if any(p.status != "CANCELLED" for p in packets):
        methods.add("EXTERNAL")
    closed = order.data.get("closed_at") if state == "COMPLETED" else None
    if state == "COMPLETED" and not closed:
        closed = resource_closed_at or max(
            (r.data.get("closed_at") for r in resources if r.data.get("closed_at")),
            default=None,
        )
    if state == "COMPLETED" and not closed:
        from .work_list_snapshot import closed_time

        closed = closed_time(order.id)
    return {
        "creator": people([order.creator_id]),
        "handlers": people(handlers - {None}),
        "processors": people(processors),
        "state": state,
        "closed_at": closed,
        "categories": sorted(
            set(categories)
            if categories is not None
            else {
                stone_category(line.category, (line.data or {}).get("diamond_origin"))
                for line in flow.lines
            }
        ),
        "methods": sorted(methods),
        "quoted_suppliers": sorted(quoted),
        "selected_suppliers": sorted(selected),
    }


def matches(item, args):
    if (
        args.get("po")
        and str(item.get("source_reference") or "").strip().casefold()
        != args["po"].strip().casefold()
    ):
        return False
    for param, field in [
        ("creator", "creator"),
        ("handler", "handlers"),
        ("processor", "processors"),
    ]:
        if args.get(param) and args[param] not in {p["value"] for p in item[field]}:
            return False
    for param, field in [("category", "categories"), ("method", "methods")]:
        if (
            param == "category"
            and args.get(param) == "DIAMOND"
            and {"NATURAL", "LAB_GROWN"}.intersection(item[field])
        ):
            continue
        if args.get(param) and args[param] not in item[field]:
            return False
    if args.get("state") and item["state"] != args["state"]:
        return False
    if args.get("supplier") and args["supplier"].strip().casefold() not in {
        name.strip().casefold()
        for name in item[args.get("supplier_scope", "quoted") + "_suppliers"]
    }:
        return False
    if args.get("difference") and bool(item["open_differences"]) != (
        args["difference"] == "yes"
    ):
        return False
    for prefix, field in [("created", "created_at"), ("closed", "closed_at")]:
        if args.get(prefix + "_from") or args.get(prefix + "_to"):
            value = local_date(item.get(field))
            if not value or not args.get(
                prefix + "_from", "0000-01-01"
            ) <= value <= args.get(prefix + "_to", "9999-12-31"):
                return False
    return True


def facets(items):
    result = {}
    result["states"] = [
        {"value": v, "label": v} for v in sorted({item["state"] for item in items})
    ]
    result["po"] = [
        {"value": v, "label": v}
        for v in sorted(
            {str(item.get("source_reference") or "").strip() for item in items} - {""}
        )
    ]
    for field in PERSON_FIELDS:
        values = {p["value"]: p for item in items for p in item[field]}
        result[field] = sorted(values.values(), key=lambda p: (p["label"], p["value"]))
    for field in ("categories", "quoted_suppliers", "selected_suppliers"):
        result[field] = [
            {"value": v, "label": v}
            for v in sorted({v for item in items for v in item[field]})
        ]
    return result
