"""Step 4: personal price confirmation, quotations and return to the requester.

No vendor communication, A/B approval or purchase authority is manufactured here.
All writes use the existing optimistic aggregate transaction/idempotency wrapper.
"""

from .stone_units import same_unit, normalize_unit

from copy import deepcopy
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from ..extensions import db
from ..models import User
from ..models.prd_v1 import (
    OrderPacket,
    WorkResource,
    WorkTask,
    WorkGrant,
    utcnow,
)
from .prd_v1 import (
    admin,
    bindings,
    case_account_matches,
    rows,
    live,
    number,
    text,
    fail,
    serialize,
    digest,
    BUYERS,
)

STAGES = {"QUOTATION_READY", "QUOTING", "QUOTATION_REVIEW", "PRE_APPROVAL_READY"}
BUYER_ROLES = set(BUYERS.values())
FIELDS = {
    "sales": {
        "price",
        "currency",
        "unit",
        "sales_provider",
        "sales_date",
        "reference",
        "remarks",
    },
    "quote": {
        "supplier_name",
        "contact",
        "price",
        "currency",
        "unit",
        "quotation_date",
        "channel",
        "reference",
        "valid_until",
        "delivery_terms",
        "remarks",
        "supersedes_id",
    },
    "selection": {
        "quote_id",
        "quality_suitable",
        "quality_assessment",
        "selection_reason",
        "comparison_basis",
        "few_quote_reason",
        "factory_price",
        "factory_price_reason",
    },
}


def packets(order):
    from .external_applications import application

    app = application(order)
    return [
        p
        for p in rows(OrderPacket, order_id=order.id)
        if app and p.data.get("application_id") == app.id
    ]


def items(order, packet):
    from .inquiries import lines

    return [line for line in lines(order) if line.id in packet.data["quantities"]]


def records(order, packet, kind, line_id=None):
    result = [
        r
        for r in rows(WorkResource, order_id=order.id, packet_id=packet.id, kind=kind)
        if line_id is None or r.line_id == line_id
    ]
    return (
        sorted(result, key=lambda r: (r.line_id or "", r.data.get("position", 999)))
        if kind == "QUOTE"
        else result
    )


def assigned(order, user, packet):
    from .internal_sourcing import ROLE_STONES

    required = {
        "BUYER_CRYSTAL"
        if line.stone_type.upper() in ROLE_STONES
        else BUYERS.get(line.category)
        for line in items(order, packet)
    }
    permitted = {
        g.role
        for g in rows(WorkGrant, order_id=order.id, user_id=user.id)
        if live(g)
        and any(b.role == g.role and b.room == g.room for b in bindings(user))
    }
    return bool(
        not admin(user)
        and user.is_active
        and case_account_matches(order, user)
        and packet.buyer_id == user.id
        and required
        and required <= permitted
    )


def commercial_reader(order, user):
    from .inquiry_approvals import reader

    return (
        admin(user)
        or order.creator_id == user.id
        or any(assigned(order, user, p) for p in packets(order))
        or reader(order, user)
    )


def upstream(order):
    from . import (
        external_applications as ext,
        internal_sourcing as internal,
        inquiries as iq,
    )
    from .inquiry_approvals import STAGES as approval_stages

    app = ext.application(order)
    if (
        order.status not in STAGES | approval_stages
        or not app
        or app.status != "SUBMITTED"
    ):
        fail("須完成具名核查、必要石房簽回並正式提交外購申請，才可詢價", 409)
    cases = internal.cases(order)
    reused = app.data.get("reuse_room_checks") is True
    if reused and (
        iq.completed_rooms(order) != set(order.data["query_rooms"])
        or app.data["room_checks"] != [serialize(r) for r in iq.replies(order)]
    ):
        fail("石房核查記錄已變更，請重新確認外購", 409)
    if not reused and (
        not cases
        or any(
            c.status not in {"RECEIVED", "PURCHASE_PENDING", "PURCHASE_REQUESTED"}
            or {r.line_id for r in internal.checks(order, c)} != set(c.data["line_ids"])
            for c in cases
        )
    ):
        fail("仍有具名核查或交收尚未完成", 409)
    signs = ext.signatures(order, app)
    expected = {
        (i["id"], room)
        for i in app.data["items"]
        for room in app.data["matrix"].get(i["id"], [])
    }
    actual = [(s.line_id, s.data["room"]) for s in signs]
    if not reused and (
        not expected
        or len(actual) != len(expected)
        or set(actual) != expected
        or any(s.status != "CONFIRMED" for s in signs)
    ):
        fail("必要石房尚未全部簽回確認，或本輪逐項簽回記錄不完整", 409)
    current = {s["line_id"]: s["gap"] for s in iq.coverage(order)}
    if any(number(i["gap"]) != number(current.get(i["id"])) for i in app.data["items"]):
        fail("需求缺口已改變，不可沿用舊申購詢價", 409)
    return app


def packet_for(order, user, data, working=True):
    from .diamond_case import mandate

    m = mandate(order)
    if m and m.status in {"PENDING", "APPROVED"}:
        fail("本單已交老闆指定採購，不再填寫詢價資料", 409)
    upstream(order)
    packet = next((p for p in packets(order) if p.id == data.get("packet_id")), None)
    if not packet:
        fail("找不到本次外購的詢價子單", 404)
    if not assigned(order, user, packet):
        fail(
            "僅本子單指定且角色有效的經辦人可確認價格；Admin不可代簽",
            403,
            "ASSIGNMENT_SCOPE",
        )
    if working and (
        packet.status != "QUOTATION" or not packet.data.get("quotation_started_at")
    ):
        fail("請先開始本人詢價；已回交資料須先由本人撤回後才能修改", 409)
    return packet


def line_for(order, packet, data):
    line = next(
        (
            order_line
            for order_line in items(order, packet)
            if order_line.id == data.get("line_id")
        ),
        None,
    )
    if not line:
        fail("石料不屬於本人的詢價子單", 403)
    return line


def clean(data, kind, extra=()):
    if (
        set(data)
        - FIELDS[kind]
        - {"expected_version", "packet_id", "line_id"}
        - set(extra)
    ):
        fail("包含本次價格操作不接受的欄位")


def iso(data, key, optional=False):
    value = text(data, key, not optional, 10)
    if not value:
        return ""
    try:
        if date.fromisoformat(value).isoformat() != value:
            raise ValueError
    except ValueError:
        fail("請填寫有效日期：" + key)
    return value


def money(data, line, flexible=False):
    value = number(data.get("price"))
    currency = text(data, "currency").upper()
    if currency not in {"HKD", "CNY", "USD", "EUR", "JPY", "GBP"}:
        fail("不支援此報價幣種")
    unit = (
        text(data, "unit", limit=30)
        if flexible
        else "CT"
        if line.category == "DIAMOND"
        else line.unit
    )
    if not same_unit(text(data, "unit"), unit):
        fail("钻石按CT计价；其他石料按需求单位计价，不自动换算")
    return {"price": str(value), "currency": currency, "unit": normalize_unit(unit)}


def log(order, user, action, data):
    from .inquiries import log as record

    order.version += 1
    record(order, user, action, deepcopy(data))


def finish_task(order, packet):
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if t.action == "external_quote" and t.target_id == packet.id:
            t.status = "DONE"
            t.completed_at = utcnow()


def start(order, user, data):
    if set(data) - {"packet_id", "expected_version"}:
        fail("開始詢價不接受其他欄位")
    packet = packet_for(order, user, data, working=False)
    if packet.status != "QUOTATION" or packet.data.get("quotation_started_at"):
        fail("本次詢價已開始或已回交", 409)
    packet.data = {
        **packet.data,
        "quotation_started_at": utcnow().isoformat(),
        "quotation_started_by": user.id,
    }
    order.status = "QUOTING"
    log(
        order,
        user,
        "QUOTATION_START",
        {"packet_id": packet.id, "remarks": "本人開始銷售賣價確認及供應商詢價"},
    )


def sales(order, packet, line):
    return next(
        (
            r
            for r in reversed(records(order, packet, "SALES_PRICE", line.id))
            if r.status == "CONFIRMED"
        ),
        None,
    )


def reset_choice(packet, line_id):
    choices = deepcopy(packet.data.get("choices", {}))
    choices.pop(line_id, None)
    packet.data = {**packet.data, "choices": choices}


def clear_draft(packet, line_id, section):
    drafts = deepcopy(packet.data.get("quotation_drafts", {}))
    drafts.pop(line_id + ":" + section, None)
    packet.data = {**packet.data, "quotation_drafts": drafts}


def save_sales(order, user, data):
    clean(data, "sales")
    packet = packet_for(order, user, data)
    line = line_for(order, packet, data)
    values = {
        **money(data, line),
        "sales_provider": text(data, "sales_provider", limit=120),
        "sales_date": iso(data, "sales_date"),
        "reference": text(data, "reference", limit=500),
        "remarks": text(data, "remarks", False),
        "confirmed_at": utcnow().isoformat(),
        "confirmed_by": user.id,
        "confirmed_name": user.display_name,
        "order_version": order.version + 1,
    }
    previous = sales(order, packet, line)
    if previous:
        previous.status = "SUPERSEDED"
    db.session.add(
        WorkResource(
            order_id=order.id,
            packet_id=packet.id,
            line_id=line.id,
            kind="SALES_PRICE",
            status="CONFIRMED",
            actor_id=user.id,
            data=values,
        )
    )
    reset_choice(packet, line.id)
    clear_draft(packet, line.id, "sales")
    log(
        order,
        user,
        "QUOTATION_SALES",
        {"packet_id": packet.id, "item": serialize(line), **values},
    )


def save_quote(order, user, data):
    clean(data, "quote")
    packet = packet_for(order, user, data)
    line = line_for(order, packet, data)
    if not sales(order, packet, line):
        fail("請先確認此項銷售賣價，再記錄供應商報價", 409)
    values = {
        **money(data, line),
        "supplier_name": text(data, "supplier_name", limit=200),
        "contact": text(data, "contact", False, 200),
        "quotation_date": iso(data, "quotation_date"),
        "channel": text(data, "channel", limit=100),
        "reference": text(data, "reference", limit=500),
        "valid_until": iso(data, "valid_until", True),
        "delivery_terms": text(data, "delivery_terms", False, 500),
        "remarks": text(data, "remarks", False),
        "recorded_at": utcnow().isoformat(),
        "recorded_name": user.display_name,
        "order_version": order.version + 1,
    }
    supersedes = text(data, "supersedes_id", False, 32)
    if supersedes:
        old = next(
            (
                r
                for r in records(order, packet, "QUOTE", line.id)
                if r.id == supersedes and r.status == "RECORDED"
            ),
            None,
        )
        if not old:
            fail("只能更正本項目前有效的供應商報價", 409)
        old.status = "SUPERSEDED"
        values["supersedes_id"] = old.id
    row = WorkResource(
        order_id=order.id,
        packet_id=packet.id,
        line_id=line.id,
        kind="QUOTE",
        status="RECORDED",
        unit=values["unit"],
        actor_id=user.id,
        data=values,
    )
    db.session.add(row)
    reset_choice(packet, line.id)
    clear_draft(packet, line.id, "quote")
    log(
        order,
        user,
        "QUOTATION_QUOTE",
        {"packet_id": packet.id, "item": serialize(line), **values},
    )
    return row


def save_quotes(order, user, data):
    """Replace one line's active list atomically; retain prior records as history."""
    if set(data) - {"packet_id", "line_id", "quotes", "expected_version"}:
        fail("報價列表包含不接受的欄位")
    packet = packet_for(order, user, data)
    line = line_for(order, packet, data)
    if not sales(order, packet, line):
        fail("請先確認此項銷售賣價", 409)
    values = data.get("quotes")
    if not isinstance(values, list) or len(values) > 100:
        fail("報價列表最多100行")
    if not values:
        fail("請至少填寫一筆供應商報價")
    active = {
        r.id: r
        for r in records(order, packet, "QUOTE", line.id)
        if r.status == "RECORDED"
    }
    seen = set()
    kept = []
    changed = False
    fields = FIELDS["quote"] - {"supersedes_id"}
    for row in values:
        if not isinstance(row, dict) or set(row) - fields - {"id"}:
            fail("報價行格式不正確")
        rid = row.get("id") or None
        if rid and (rid not in active or rid in seen):
            fail("報價ID重複、已失效或不屬於本項", 409)
        if rid:
            seen.add(rid)
        payload = {k: row.get(k, "") for k in fields}
        # Normalize numeric precision before comparing existing records.
        payload.update(money(payload, line))
        old = active.get(rid)
        unchanged = (
            old
            and all(
                str(payload[k] or "").strip() == str(old.data.get(k) or "").strip()
                for k in fields
                if k != "price"
            )
            and number(payload["price"]) == number(old.data["price"])
        )
        if unchanged:
            kept.append(old)
        else:
            newest = save_quote(
                order,
                user,
                {
                    **payload,
                    "packet_id": packet.id,
                    "line_id": line.id,
                    **({"supersedes_id": rid} if rid else {}),
                },
            )
            db.session.flush()
            kept.append(newest)
            changed = True
    removed = [r for rid, r in active.items() if rid not in seen]
    for r in removed:
        r.status = "SUPERSEDED"
        r.data = {**r.data, "removed_by": user.id, "removed_at": utcnow().isoformat()}
    if removed:
        changed = True
    if changed:
        reset_choice(packet, line.id)
    for position, r in enumerate(kept):
        r.data = {**r.data, "position": position}
    clear_draft(packet, line.id, "quote-list")
    clear_draft(packet, line.id, "quote")
    log(
        order,
        user,
        "QUOTATION_LIST",
        {
            "packet_id": packet.id,
            "line_id": line.id,
            "quote_ids": [r.id for r in kept],
            "removed_ids": [r.id for r in removed],
            "requires_reselection": changed,
        },
    )


def factory_calculation(order, quote):
    return calculate_factory_price(order, quote.data)


def calculate_factory_price(order, data):
    coefficient = Decimal("0.85")
    precision = int(
        order.policy.get("currency_precisions", {}).get(
            data["currency"], order.policy.get("currency_precision", 2)
        )
    )
    value = (number(data["price"]) / coefficient).quantize(
        Decimal(1).scaleb(-precision), rounding=ROUND_HALF_UP
    )
    return {
        "price": str(value),
        "coefficient": str(coefficient),
        "coefficient_version": order.policy.get("version", 0),
        "precision": precision,
    }


def formula_choice(order, choice):
    quote = choice["quote_snapshot"]["data"]
    calculation = calculate_factory_price(order, quote)
    return {
        **choice,
        "factory_price": calculation["price"],
        "calculated_factory_price": calculation["price"],
        "factory_currency": quote["currency"],
        "calculated_factory_currency": quote["currency"],
        "factory_unit": quote["unit"],
        "calculated_factory_unit": quote["unit"],
        "coefficient": calculation["coefficient"],
        "currency_precision": calculation["precision"],
        "factory_price_source": "CALCULATED",
        "factory_price_adjusted": False,
        "factory_price_reason": "",
    }


def public_quote(order, packet, quote):
    value = serialize(quote)
    # Older submissions froze the buy price and order policy, but only stored
    # the factory price for the selected supplier. Preserve signed snapshots.
    if packet.data.get("simple_quotation"):
        value["data"] = {
            **value["data"],
            "calculated_factory_price": factory_calculation(order, quote)["price"],
        }
    return value


def select(order, user, data):
    clean(data, "selection")
    packet = packet_for(order, user, data)
    line = line_for(order, packet, data)
    sale = sales(order, packet, line)
    quotes = [
        q for q in records(order, packet, "QUOTE", line.id) if q.status == "RECORDED"
    ]
    quote = next((q for q in quotes if q.id == data.get("quote_id")), None)
    if not sale or not quote:
        fail("請先確認賣價及選擇本項有效報價", 409)
    if data.get("quality_suitable") is not True:
        fail("必須確認所選石料符合訂單品質")
    comparable = [
        q
        for q in quotes
        if q.data["currency"] == quote.data["currency"]
        and same_unit(q.unit, quote.unit)
    ]
    non_lowest = number(quote.data["price"]) > min(
        number(q.data["price"]) for q in comparable
    )
    mixed = any(q.data["currency"] != quote.data["currency"] for q in quotes)
    count = len({q.data["supplier_name"].strip().casefold() for q in quotes})
    for key, needed, message in [
        (
            "selection_reason",
            non_lowest or mixed,
            "非最低價或不同幣種選商，請填寫選商理由",
        ),
        ("comparison_basis", mixed, "不同幣種報價須填寫人工比較依據，系統不自動換匯"),
        ("few_quote_reason", count < 3, "少於三間供應商時，請填寫原因"),
    ]:
        if needed and not str(data.get(key) or "").strip():
            fail(message)
    calculation = factory_calculation(order, quote)
    coefficient = calculation["coefficient"]
    precision = calculation["precision"]
    calculated = Decimal(calculation["price"])
    if (
        "factory_price" in data
        and number(data["factory_price"], True, precision) != calculated
    ):
        fail("廠價由系統按買價 ÷ 0.85 計算")
    choice = {
        "quote_id": quote.id,
        "sales_id": sale.id,
        "sales_snapshot": serialize(sale),
        "quote_snapshot": serialize(quote),
        "quality_assessment": text(data, "quality_assessment"),
        "quality_suitable": True,
        "selection_reason": text(data, "selection_reason", non_lowest or mixed),
        "comparison_basis": text(data, "comparison_basis", mixed),
        "few_quote_reason": text(data, "few_quote_reason", count < 3),
        "quote_count": count,
        "non_lowest": non_lowest,
        "mixed_currency": mixed,
        "factory_price": str(calculated),
        "calculated_factory_price": str(calculated),
        "factory_price_adjusted": False,
        "factory_price_reason": "",
        "factory_currency": quote.data["currency"],
        "factory_unit": quote.data["unit"],
        "coefficient": str(coefficient),
        "coefficient_version": order.policy.get("version", 0),
        "currency_precision": precision,
        "confirmed_by": user.id,
        "confirmed_name": user.display_name,
        "confirmed_at": utcnow().isoformat(),
        "order_version": order.version + 1,
    }
    choices = deepcopy(packet.data.get("choices", {}))
    choices[line.id] = choice
    packet.data = {**packet.data, "choices": choices}
    clear_draft(packet, line.id, "selection")
    log(
        order,
        user,
        "QUOTATION_SELECT",
        {"packet_id": packet.id, "item": serialize(line), **choice},
    )


def save_draft(order, user, data):
    if set(data) - {"packet_id", "line_id", "section", "values", "expected_version"}:
        fail("包含草稿不接受的欄位")
    packet = packet_for(order, user, data)
    line = line_for(order, packet, data)
    section = data.get("section")
    values = data.get("values")
    if section == "quote-list":
        if (
            not isinstance(values, dict)
            or set(values) != {"quotes"}
            or not isinstance(values["quotes"], list)
            or len(values["quotes"]) > 100
        ):
            fail("報價列表草稿格式不正確")
        for row in values["quotes"]:
            if not isinstance(row, dict) or set(row) - (
                FIELDS["quote"] - {"supersedes_id"}
            ) - {"id"}:
                fail("報價草稿行格式不正確")
            if any(
                not isinstance(v, (str, int, float, type(None))) or len(str(v)) > 4000
                for v in row.values()
            ):
                fail("報價草稿內容過長或格式不正確")
    else:
        if (
            section not in FIELDS
            or not isinstance(values, dict)
            or set(values) - FIELDS[section]
        ):
            fail("詢價草稿格式不正確")
        if any(
            not isinstance(v, (str, bool, int, float, type(None))) or len(str(v)) > 4000
            for v in values.values()
        ):
            fail("草稿內容過長或格式不正確")
    drafts = deepcopy(packet.data.get("quotation_drafts", {}))
    drafts[line.id + ":" + section] = deepcopy(values)
    packet.data = {**packet.data, "quotation_drafts": drafts}
    log(
        order,
        user,
        "QUOTATION_DRAFT",
        {
            "packet_id": packet.id,
            "item": serialize(line),
            "remarks": "暫存詢價草稿，尚未確認，不算簽認",
        },
    )


def return_to_owner(order, user, data):
    if set(data) - {"packet_id", "remarks", "expected_version"}:
        fail("包含回交不接受的欄位")
    packet = packet_for(order, user, data)
    remarks = text(data, "remarks")
    choices = packet.data.get("choices", {})
    if set(choices) != set(packet.data["quantities"]):
        fail("本子單每項石料均須確認售價、報價及選商，不能漏項回交", 409)
    snapshot = {
        "packet_id": packet.id,
        "revision": packet.revision,
        "buyer_id": user.id,
        "origin": packet.data["origin"],
        "source_reference": order.source_reference,
        "policy_version": order.policy.get("version", 0),
        "lines": [
            {
                "item": serialize(line),
                "quantity": packet.data["quantities"][line.id],
                "choice": deepcopy(choices[line.id]),
                "quotes": [
                    serialize(q) for q in records(order, packet, "QUOTE", line.id)
                ],
            }
            for line in items(order, packet)
        ],
    }
    packet.snapshot = snapshot
    packet.snapshot_hash = digest(snapshot)
    packet.status = "PRICED"
    packet.data = {
        **packet.data,
        "returned_at": utcnow().isoformat(),
        "returned_by": user.id,
        "returned_name": user.display_name,
        "return_remarks": remarks,
        "quotation_drafts": {},
    }
    finish_task(order, packet)
    db.session.flush()
    complete = all(p.status == "PRICED" for p in packets(order))
    order.status = "QUOTATION_REVIEW" if complete else "QUOTING"
    if complete:
        db.session.add(
            WorkTask(
                order_id=order.id,
                user_id=order.creator_id,
                action="quotation_review",
                target_id=order.id,
                room="",
                token=f"quotation-review:{order.id}:{order.version + 1}",
                label="詢價全部回交：核對完整資料並打印送審",
                status="OPEN",
            )
        )
    from .inquiries import notify

    notify(
        order,
        [order.creator_id],
        f"詢價資料已回交 {order.number}",
        user.display_name
        + " 已完成本人報價及選商。"
        + (
            "全部經辦已回交，可核對及打印送審資料。"
            if complete
            else "仍須等待其他經辦回交。"
        ),
    )
    log(
        order,
        user,
        "QUOTATION_RETURN",
        {
            "packet_id": packet.id,
            "remarks": remarks,
            "snapshot": snapshot,
            "snapshot_hash": packet.snapshot_hash,
        },
    )


def confirm(order, user, data):
    from .inquiries import owner

    owner(order, user)
    upstream(order)
    if set(data) - {"remarks", "expected_version"}:
        fail("包含核對不接受的欄位")
    if (
        order.status != "QUOTATION_REVIEW"
        or not packets(order)
        or any(
            p.status != "PRICED"
            or not p.snapshot
            or digest(p.snapshot) != p.snapshot_hash
            for p in packets(order)
        )
    ):
        fail("全部經辦須回交有效同版詢價資料後，才可確認打印送審", 409)
    remarks = text(data, "remarks")
    for t in rows(WorkTask, order_id=order.id, status="OPEN"):
        if t.action == "quotation_review":
            t.status = "DONE"
            t.completed_at = utcnow()
    order.data = {
        **order.data,
        "quotation_confirmed_at": utcnow().isoformat(),
        "quotation_confirmed_by": user.id,
        "quotation_confirmed_name": user.display_name,
        "quotation_remarks": remarks,
    }
    order.status = "PRE_APPROVAL_READY"
    from .inquiry_approvals import prepare_tasks

    prepare_tasks(order)
    log(
        order,
        user,
        "QUOTATION_CONFIRM",
        {
            "remarks": remarks,
            "packet_hashes": {p.id: p.snapshot_hash for p in packets(order)},
        },
    )


def can_recall_return(order, user, packet):
    from .inquiry_approvals import current

    return (
        assigned(order, user, packet)
        and packet.status == "PRICED"
        and packet.data.get("returned_by") == user.id
        and (
            order.status in {"QUOTING", "QUOTATION_REVIEW"}
            or packet.data.get("simple_quotation")
            and order.status == "PRE_APPROVAL_READY"
        )
        and not order.data.get("quotation_confirmed_at")
        and not current(order, packet, "A")
    )


def recall_return(order, user, data):
    packet = packet_for(order, user, data, working=False)
    if set(data) - {"packet_id", "remarks", "expected_version"}:
        fail("包含撤回不接受的欄位")
    if not can_recall_return(order, user, packet):
        fail("僅本人已回交且申請人尚未確認的詢價資料可撤回", 409)
    reason = text(data, "remarks")
    history = deepcopy(packet.data.get("history", [])) + [
        {
            "revision": packet.revision,
            "snapshot": packet.snapshot,
            "snapshot_hash": packet.snapshot_hash,
            "reason": reason,
            "recalled_by": user.id,
            "recalled_at": utcnow().isoformat(),
        }
    ]
    packet.revision += 1
    packet.snapshot = None
    packet.snapshot_hash = None
    packet.status = "QUOTATION"
    packet.data = {
        **packet.data,
        "history": history,
        "returned_at": None,
        "returned_by": None,
        "returned_name": None,
    }
    for task in rows(WorkTask, order_id=order.id, status="OPEN"):
        if (
            task.action == "quotation_review"
            or task.target_id == packet.id
            and task.action.startswith("approval_submit")
        ):
            task.status = "CANCELLED"
            task.completed_at = utcnow()
    db.session.add(
        WorkTask(
            order_id=order.id,
            user_id=user.id,
            action="external_quote",
            target_id=packet.id,
            room="",
            token=f"quotation-recall:{packet.id}:{packet.revision}",
            label="本人已撤回回交：核對詢價資料後重新回交",
            status="OPEN",
        )
    )
    order.status = "QUOTING"
    from .inquiries import notify

    notify(
        order,
        [order.creator_id],
        f"買手已撤回詢價回交 {order.number}",
        user.display_name + "：" + reason,
    )
    from .submission_reviews import remember

    remember(
        order,
        user,
        "quotation-return",
        {"packet_id": packet.id, "remarks": packet.data.get("return_remarks", "")},
    )
    log(
        order,
        user,
        "QUOTATION_RECALL_RETURN",
        {"packet_id": packet.id, "remarks": reason, "revision": packet.revision},
    )


def reopen(order, user, data):
    from .inquiries import owner

    owner(order, user)
    fail("已取消申請人退回詢價；請由原詢價人撤回本人回交後修改", 409)


def remind(order, user, data):
    from .inquiries import owner

    owner(order, user)
    upstream(order)
    if set(data) - {"packet_id", "expected_version"}:
        fail("包含催單不接受的欄位")
    packet = next((p for p in packets(order) if p.id == data.get("packet_id")), None)
    if not packet or packet.status != "QUOTATION":
        fail("此子單沒有待回交的詢價", 409)
    from .task_notifications import send_reminder

    send_reminder(
        order,
        user,
        [packet.buyer_id],
        f"詢價催單 {order.number}",
        "請確認銷售賣價、完成報價比較並回交原申請人。",
        action="external_quote",
        target=packet.id,
        expected_version=data.get("expected_version"),
    )
    log(
        order,
        user,
        "QUOTATION_REMIND",
        {"packet_id": packet.id, "remarks": "提醒指定經辦完成詢價，原待辦保留"},
    )


def supplier_names(user):
    from .supplier_directory import names

    return names(user)


def public(order, user):
    from .quotation_table import editable as table_editable

    allowed = commercial_reader(order, user)
    result = []
    for packet in packets(order):
        mine = assigned(order, user, packet)
        editable = mine and order.status in STAGES and packet.status == "QUOTATION"
        value = serialize(packet)
        value["data"] = {
            k: v for k, v in value["data"].items() if k != "quotation_drafts" or mine
        }
        if (
            allowed
            and packet.status == "QUOTATION"
            and packet.data.get("simple_quotation")
        ):
            value["data"] = {
                **value["data"],
                "choices": {
                    lid: formula_choice(order, c)
                    for lid, c in packet.data.get("choices", {}).items()
                },
            }
        if not allowed:
            value = {
                "id": packet.id,
                "status": packet.status,
                "revision": packet.revision,
                "data": {
                    "quantities": packet.data["quantities"],
                    "quotation_started_at": packet.data.get("quotation_started_at"),
                    "returned_at": packet.data.get("returned_at"),
                },
                "buyer_id": packet.buyer_id,
            }
        result.append(
            {
                **value,
                "pricing": {
                    "coefficient": "0.85",
                    "precision": order.policy.get("currency_precision", 2),
                    "precisions": order.policy.get("currency_precisions", {}),
                }
                if allowed
                else None,
                "can_edit_table": table_editable(order, user, packet),
                "assignee": db.session.get(User, packet.buyer_id).display_name,
                "can_start": editable and not packet.data.get("quotation_started_at"),
                "can_edit": editable and bool(packet.data.get("quotation_started_at")),
                "can_recall_return": can_recall_return(order, user, packet),
                "can_reopen": False,
                "can_remind": order.creator_id == user.id
                and not admin(user)
                and packet.status == "QUOTATION"
                and order.status in STAGES,
                "sales": [serialize(r) for r in records(order, packet, "SALES_PRICE")]
                if allowed
                else [],
                "quotes": [
                    public_quote(order, packet, r)
                    for r in records(order, packet, "QUOTE")
                ]
                if allowed
                else [],
                "factory_prices": {
                    r.id: factory_calculation(order, r)
                    for r in records(order, packet, "QUOTE")
                    if r.status == "RECORDED"
                }
                if allowed and not packet.data.get("simple_quotation")
                else {},
            }
        )
    from .supplier_directory import names

    return {
        "supplier_pending_names": names(user, "PENDING")
        if any(p["can_edit_table"] for p in result)
        else [],
        "supplier_names": supplier_names(user)
        if any(p["can_edit_table"] for p in result)
        else [],
        "packets": result,
        "can_view_prices": allowed,
        "can_confirm": order.creator_id == user.id
        and not admin(user)
        and order.status == "QUOTATION_REVIEW",
    }


def validate_bundle(order, user, data):
    packet = packet_for(order, user, data)
    line = line_for(order, packet, data)
    sale = data.get("sales")
    if not isinstance(sale, dict):
        fail("請完整填寫銷售確認資料")
    clean(sale, "sales")
    money(sale, line)
    text(sale, "sales_provider", limit=120)
    iso(sale, "sales_date")
    text(sale, "reference", limit=500)
    rows = data.get("quotes")
    if not isinstance(rows, list) or not rows or len(rows) > 100:
        fail("請填寫1至100家供應商報價")
    for row in rows:
        if not isinstance(row, dict):
            fail("報價行格式不正確")
        clean(row, "quote", ("id",))
        money(row, line)
        for key, limit in [
            ("supplier_name", 200),
            ("channel", 100),
            ("reference", 500),
        ]:
            text(row, key, limit=limit)
        iso(row, "quotation_date")
        iso(row, "valid_until", True)


def save_bundle(order, user, data):
    """Both confirmations share the command transaction and rollback."""
    if set(data) - {"packet_id", "line_id", "expected_version", "sales", "quotes"}:
        fail("包含不接受的欄位")
    validate_bundle(order, user, data)
    scope = {k: data[k] for k in ("packet_id", "line_id")}
    save_sales(order, user, {**scope, **data["sales"]})
    db.session.flush()
    save_quotes(order, user, {**scope, "quotes": data["quotes"]})
