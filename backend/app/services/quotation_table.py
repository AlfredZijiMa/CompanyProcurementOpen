"""One pricing table, retaining factory Q13 sales and buy-price / 0.85 rules."""

from copy import deepcopy
from ..extensions import db
from ..models.prd_v1 import WorkResource, WorkTask, utcnow
from . import inquiry_quotations as q
from .prd_v1 import fail, text, serialize, digest, rows


def editable(order, user, packet):
    from .inquiry_approvals import current

    return (
        q.assigned(order, user, packet)
        and order.status in q.STAGES
        and packet.status == "QUOTATION"
        and not current(order, packet, "A")
    )


def ready(order):
    ps = q.packets(order)
    return bool(
        ps
        and any(p.data.get("simple_quotation") for p in ps)
        and all(
            p.status == "PRICED"
            and p.snapshot
            and digest(p.snapshot) == p.snapshot_hash
            for p in ps
        )
    )


def save(order, user, data):
    if set(data) - {
        "packet_id",
        "expected_version",
        "rows",
        "selling_prices",
        "factory_prices",
        "submit",
        "submit_supplier_review",
    }:
        fail("报价表包含不接受的字段")
    packet = q.packet_for(order, user, data, working=False)
    if not editable(order, user, packet):
        fail("报价已送审或当前不可修改", 409)
    if not isinstance(data.get("submit"), bool):
        fail("请选择保存或提交报价表")
    if (
        not isinstance(data.get("submit_supplier_review", False), bool)
        or data.get("submit_supplier_review")
        and not data["submit"]
    ):
        fail("供應商送審僅可隨提交報價進行")
    submitted = data["submit"]
    values = data.get("rows")
    if not isinstance(values, list) or submitted and not 1 <= len(values) <= 500:
        fail("请填写1至500行报价")
    lines = {order_line.id: order_line for order_line in q.items(order, packet)}
    clean = []
    selected = {}
    for row in values:
        if not isinstance(row, dict) or set(row) - {
            "line_id",
            "supplier_name",
            "price",
            "currency",
            "unit",
            "selected",
        }:
            fail("报价行格式不正确")
        line = (
            lines.get(row.get("line_id"))
            if isinstance(row.get("line_id"), str)
            else None
        )
        if not line:
            fail("报价石料不属于本询价单", 403)
        if not submitted:
            if any(
                row.get(k) is not None and not isinstance(row[k], str)
                for k in ("supplier_name", "currency", "unit")
            ):
                fail("报价行格式不正确")
            if isinstance(row.get("price"), (dict, list)):
                fail("报价行格式不正确")
            continue
        if not isinstance(row.get("selected"), bool):
            fail("请选择建议采纳的报价")
        value = {
            **q.money(row, line, flexible=True),
            "line_id": line.id,
            "supplier_name": text(row, "supplier_name", limit=200),
            "selected": row["selected"],
        }
        if value["selected"]:
            if line.id in selected:
                fail("每项石料只能建议采纳一家报价")
            selected[line.id] = value
        clean.append(value)
    if submitted and (
        set(selected) != set(lines) or {r["line_id"] for r in clean} != set(lines)
    ):
        fail("请为每项石料填写报价并建议采纳一家供应商")
    selling = data.get("selling_prices", {})
    if not isinstance(selling, dict) or set(selling) - set(lines):
        fail("销售价石料不属于本询价单")
    sales_values = {}
    for lid, value in selling.items():
        if (
            not isinstance(value, dict)
            or set(value) - {"price", "currency", "unit"}
            or any(isinstance(v, (dict, list)) for v in value.values())
        ):
            fail("销售价格式不正确")
        if submitted:
            sales_values[lid] = q.money(value, lines[lid], flexible=True)
    if submitted and set(sales_values) != set(lines):
        fail("请填写每项石料的销售卖价")
    if not submitted:
        draft = {"rows": values, "selling_prices": selling}
        packet.data = {
            **packet.data,
            "quotation_drafts": {
                **packet.data.get("quotation_drafts", {}),
                "table": draft,
            },
            "quotation_started_at": packet.data.get("quotation_started_at")
            or utcnow().isoformat(),
            "quotation_started_by": packet.data.get("quotation_started_by") or user.id,
        }
        if order.status == "QUOTATION_READY":
            order.status = "QUOTING"
        q.log(order, user, "QUOTATION_TABLE_SAVE", {"packet_id": packet.id})
        return
    # Freeze previous submitted evidence before any edit; approvals bind the new revision.
    if packet.status == "PRICED":
        history = deepcopy(packet.data.get("history", [])) + [
            {
                "revision": packet.revision,
                "snapshot": packet.snapshot,
                "snapshot_hash": packet.snapshot_hash,
                "reason": "修改报价表",
                "changed_by": user.id,
                "changed_at": utcnow().isoformat(),
            }
        ]
        packet.revision += 1
        packet.data = {**packet.data, "history": history}
    for task in rows(WorkTask, order_id=order.id, status="OPEN"):
        if (
            task.action == "quotation_review"
            or task.target_id == packet.id
            and task.action.startswith("approval_submit")
        ):
            task.status = "CANCELLED"
            task.completed_at = utcnow()
    for old in q.records(order, packet, "QUOTE"):
        if old.status == "RECORDED":
            old.status = "SUPERSEDED"
    choices = {}
    confirmed_factory_prices = {}
    now = utcnow().isoformat()
    sales_records = {}
    for lid, value in sales_values.items():
        previous = q.sales(order, packet, lines[lid])
        if previous:
            previous.status = "SUPERSEDED"
        sale = WorkResource(
            order_id=order.id,
            packet_id=packet.id,
            line_id=lid,
            kind="SALES_PRICE",
            status="CONFIRMED",
            actor_id=user.id,
            data={
                **value,
                "simple_quotation": True,
                "confirmed_by": user.id,
                "confirmed_name": user.display_name,
                "confirmed_at": now,
                "order_version": order.version + 1,
            },
        )
        db.session.add(sale)
        db.session.flush()
        sales_records[lid] = sale
    for position, value in enumerate(clean):
        record = WorkResource(
            order_id=order.id,
            packet_id=packet.id,
            line_id=value["line_id"],
            kind="QUOTE",
            status="RECORDED",
            unit=value["unit"],
            actor_id=user.id,
            data={k: v for k, v in value.items() if k not in {"line_id", "selected"}},
        )
        record.data = {
            **record.data,
            "position": position,
            "recorded_at": now,
            "recorded_name": user.display_name,
            "simple_quotation": True,
        }
        calculation = q.factory_calculation(order, record)
        record.data = {**record.data, "calculated_factory_price": calculation["price"]}
        db.session.add(record)
        db.session.flush()
        if value["selected"]:
            actual = {
                "price": calculation["price"],
                "currency": value["currency"],
                "unit": value["unit"],
            }
            confirmed_factory_prices[value["line_id"]] = actual
            choices[value["line_id"]] = {
                "recommendation_only": True,
                "quote_id": record.id,
                "quote_snapshot": serialize(record),
                "simple_quotation": True,
                "sales_snapshot": serialize(sales_records[value["line_id"]])
                if value["line_id"] in sales_records
                else None,
                "factory_price": actual["price"],
                "calculated_factory_price": calculation["price"],
                "calculated_factory_currency": value["currency"],
                "calculated_factory_unit": value["unit"],
                "factory_price_source": "CALCULATED",
                "factory_currency": actual["currency"],
                "factory_unit": actual["unit"],
                "coefficient": calculation["coefficient"],
                "coefficient_version": calculation["coefficient_version"],
                "currency_precision": calculation["precision"],
                "confirmed_by": user.id,
                "confirmed_name": user.display_name,
                "confirmed_at": now,
                "order_version": order.version + 1,
            }
    packet.status = "QUOTATION"
    packet.snapshot = None
    packet.snapshot_hash = None
    packet.data = {
        **packet.data,
        "choices": choices,
        "simple_quotation": True,
        "quotation_started_at": packet.data.get("quotation_started_at") or now,
        "quotation_started_by": packet.data.get("quotation_started_by") or user.id,
        "quotation_drafts": {},
        "returned_at": None,
        "returned_by": None,
        "returned_name": None,
    }
    # Buyer submission must never be recorded as the requester's signature.
    order.data = {
        k: v
        for k, v in order.data.items()
        if not k.startswith("quotation_confirmed") and k != "quotation_remarks"
    }
    packet.snapshot = {
        "packet_id": packet.id,
        "revision": packet.revision,
        "buyer_id": user.id,
        "origin": packet.data["origin"],
        "source_reference": order.source_reference,
        "policy_version": order.policy.get("version", 0),
        "simple_quotation": True,
        "lines": [
            {
                "item": serialize(order_line),
                "quantity": packet.data["quantities"][order_line.id],
                "choice": deepcopy(choices[order_line.id]),
                "quotes": [
                    serialize(r)
                    for r in q.records(order, packet, "QUOTE", order_line.id)
                ],
            }
            for order_line in lines.values()
        ],
    }
    packet.snapshot_hash = digest(packet.snapshot)
    packet.status = "PRICED"
    packet.data = {
        **packet.data,
        "returned_at": now,
        "returned_by": user.id,
        "returned_name": user.display_name,
        "return_remarks": "",
    }
    q.finish_task(order, packet)
    db.session.flush()
    order.status = "PRE_APPROVAL_READY" if ready(order) else "QUOTING"
    if ready(order):
        from .inquiry_approvals import prepare_tasks

        prepare_tasks(order)
    if data.get("submit_supplier_review", False):
        from .supplier_directory import propose

        propose(order, user, [r["supplier_name"] for r in clean])
    q.log(
        order,
        user,
        "QUOTATION_TABLE_SUBMIT",
        {
            "packet_id": packet.id,
            "rows": clean,
            "selling_prices": sales_values,
            "factory_prices": confirmed_factory_prices,
            "snapshot_hash": packet.snapshot_hash,
        },
    )
