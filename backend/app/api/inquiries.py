"""Step 1 drafts, dispatch, replies, recall and personal notifications."""

from flask import (
    g,
    request,
    render_template as flask_render_template,
    make_response,
    send_file,
)
from io import BytesIO
from hashlib import sha256
from . import api, ok, pagination
from ..services.summary_signoffs import signoffs
from .prd_v1 import (
    body,
    load,
    command_key,
    intent,
    previous,
    save_command,
    guard_version,
)
from ..auth import require_permission
from ..extensions import db
from ..models.prd_v1 import WorkNotification, WorkOrder, utcnow
from ..services import inquiries as service
from ..services.prd_v1 import Workflow, fail, admin


def render_template(name, **context):
    from ..services.private_supplier_quotes import redact
    from ..services.stone_units import display_units

    return flask_render_template(name, **display_units(redact(context)))


@api.get("/po-associations")
@require_permission("procurement.read")
def po_associations():
    from ..services import po_associations as associations

    return ok(associations.listing(g.user))


@api.get("/work-inquiries/<oid>/invoice-task/<rid>")
@require_permission("procurement.read")
def invoice_task(oid, rid):
    from decimal import Decimal
    from ..services import inquiry_billing as billing
    from ..services.private_supplier_quotes import redact
    from ..services.prd_v1 import bindings

    order = load(oid).order
    record = next((r for r in billing.records(order) if r.id == rid), None)
    if (
        not record
        or not billing.eligible(order, g.user, record)
        or (
            record.kind != "BUYER_SETTLEMENT"
            and not any(
                b.role in {"INVOICE_RECEIVER", "INVOICE_TRANSFER"}
                for b in bindings(g.user)
            )
        )
    ):
        fail("只有本次發票處理人可查閱核票資料", 403)
    if not billing.f.active(record) or record.data["claim"]["user_id"] != g.user.id:
        fail("請先認領本次發票待辦", 403)
    raw = billing.public(order, g.user)
    scoped = redact(raw, g.user)
    scoped["records"] = [
        r if r["id"] == rid else masked
        for r, masked in zip(raw["records"], scoped["records"])
    ]
    keys = {(i["batch_id"], i["line_id"]) for i in record.data.get("items", [])}
    scoped["balances"] = [
        item
        if (
            record.kind == "INQUIRY_BILLING"
            and Decimal(item["remaining"]) > 0
            or (item["batch_id"], item["line_id"]) in keys
            or record.kind == "INQUIRY_INVOICE"
            and record.status in {"REGISTER", "RETURNED", "RECEIPT_EDIT"}
            and item["supplier"] == record.data.get("supplier")
        )
        else masked
        for item, masked in zip(raw["balances"], scoped["balances"])
    ]
    if record.kind == "BUYER_SETTLEMENT":
        own = {b.id for b in billing.f.batches(order, record.packet_id)}
        scoped["balances"] = [
            item for item in raw["balances"] if item["batch_id"] in own
        ]
    # Pricing candidates and unrelated invoices remain masked, including in this response.
    g.invoice_task_projection = True
    return ok({"billing": scoped})


@api.get("/work-inquiries/<oid>/my-verified-invoices")
@require_permission("procurement.read")
def my_verified_invoices(oid):
    from ..services import inquiry_billing as billing

    order = load(oid).order
    packets = {
        p.id
        for p in billing.invoice_buyers(order)
        if billing.q.assigned(order, g.user, p)
    }
    snapshots = {}
    for inv in billing.invoices(order):
        if (
            inv.status != "VERIFIED"
            or inv.packet_id not in packets
            or inv.actor_id != g.user.id
            or not inv.data.get("verified")
        ):
            continue
        snapshots[inv.id] = {
            key: inv.data[key]
            for key in (
                "supplier",
                "invoice_supplier",
                "currency",
                "amount",
                "calculated_invoice_amount",
            )
            if key in inv.data
        }
        snapshots[inv.id]["items"] = [
            {
                k: v
                for k, v in item.items()
                if k
                in {
                    "batch_id",
                    "line_id",
                    "delivery_number",
                    "stone_type",
                    "description",
                    "stone_number",
                    "warehouse_number",
                    "remaining",
                    "quantity",
                    "unit",
                    "unit_price",
                    "currency",
                }
            }
            for item in inv.data.get("items", [])
        ]
    g.invoice_task_projection = True
    return ok({"billing": snapshots})


@api.get("/work-inquiries/<oid>/settlement-candidates")
@require_permission("procurement.read")
def settlement_candidates(oid):
    return ok({"items": []})


@api.get("/work-inquiries/<oid>/diamond-summary.html")
@require_permission("procurement.read")
def diamond_summary(oid):
    from ..services import diamond_case, inquiry_billing
    from ..services.inquiry_archive import hk
    from decimal import Decimal

    flow = load(oid)
    order = flow.order
    state = diamond_case.public(order, g.user)
    if not state or not state["can_print"]:
        fail("沒有本工單彙總打印權限", 403)
    sheets = [r.data for r in diamond_case.sheets(order)]
    totals = {
        k: sum((Decimal(s[k]) for s in sheets), Decimal(0))
        for k in ["received", "returned", "retained"]
    }
    invoices = inquiry_billing.invoices(order)
    root = inquiry_billing.root(order)
    amounts = {}
    for r in invoices:
        if r.status == "VERIFIED":
            amounts[r.data["currency"]] = amounts.get(
                r.data["currency"], Decimal(0)
            ) + Decimal(r.data["amount"])
    from ..models import User

    room_checks = []
    for room in order.data.get("query_rooms", []):
        replies = [r for r in service.replies(order) if r.data.get("room") == room]
        signers = {r.actor_id for r in replies}
        names = [u.display_name for uid in signers if (u := db.session.get(User, uid))]
        proxy = next((r for r in replies if r.data.get("proxy")), None)
        room_checks.append(
            {
                "room": room,
                "names": "、".join(names),
                "confirmed": bool(replies),
                "proxy_reason": proxy.data.get("proxy_reason", "") if proxy else "",
            }
        )
    from urllib.parse import quote
    import re

    details = request.args.get("details") == "1"
    settlement = root.data if root else {}
    combined_invoice = None
    if not root:
        from ..services import combined_settlement

        combined = combined_settlement.record(order)
        if (
            combined
            and combined.status == "CLOSED"
            and not combined.data.get("link_only")
        ):
            combined_invoice = combined.data.get("invoice")
            close = next(
                (
                    e
                    for e in reversed(combined.data.get("history", []))
                    if e["action"] == "close"
                ),
                {},
            )
            settlement = {
                "settlement_number": (combined_invoice or {}).get(
                    "settlement_number", ""
                ),
                "closed_by": close.get("name", ""),
                "closed_at": close.get("at", ""),
            }
    reference = (
        "_".join(
            str(v)
            for v in [order.source_reference, settlement.get("settlement_number")]
            if v
        )
        or order.number
    )
    reference = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "-", reference)
    document_name = reference + ("_LF收退货及分石表" if details else "_工单汇总")
    response = make_response(
        render_template(
            "diamond_summary.html",
            order=order,
            lines=service.lines(order),
            room_checks=room_checks,
            signoffs=signoffs([order.id]),
            replies=service.replies(order),
            mandate=diamond_case.mandate(order),
            sheets=sheets,
            totals=totals,
            invoices=invoices,
            settlement=settlement,
            amounts=amounts,
            combined_invoice=combined_invoice,
            details=details,
            document_name=document_name,
            hk=hk,
        )
    )
    response.headers["Content-Disposition"] = (
        'inline; filename="'
        + ("lf-sheets.html" if details else "order-summary.html")
        + "\"; filename*=UTF-8''"
        + quote(document_name + ".html", safe="")
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@api.get("/work-inquiries/<oid>/procurement-summary.html")
@require_permission("procurement.read")
def procurement_summary(oid):
    """Print the paper settlement together with its work order and physical receipts."""
    from ..services import inquiry_billing as billing
    from ..services.inquiry_archive import hk
    from decimal import Decimal, ROUND_HALF_UP
    from urllib.parse import quote
    import re

    order = load(oid).order
    service.readable(order, g.user)
    root = billing.root(order)
    invoices = [i for i in billing.invoices(order) if i.status == "VERIFIED"]
    if root and (
        root.data.get("workflow") == "BUYER_OFFLINE" or request.args.get("paper") == "1"
    ):
        final = order.status == "CLOSED_PURCHASE" and root.status == "CLOSED"
        if not final and not (
            root.status in billing.FINAL_BUYER_STATES
            and (
                billing.eligible(order, g.user, root) or billing.f.owner(order, g.user)
            )
        ):
            fail("發票尚未齊備，不能輸出結算單", 409)
        from ..models import User

        batches = {}
        from ..services.diamond_case import sheets

        sheet_data = {s.id: s.data for s in sheets(order)}
        for batch in billing.f.batches(order):
            person = (
                db.session.get(User, billing.f.room_handler(batch))
                if billing.f.room_handler(batch)
                else None
            )
            receipt = next(
                (
                    h
                    for h in reversed(batch.data.get("history", []))
                    if h.get("action") == "receive"
                ),
                {},
            )
            sheet = sheet_data.get(batch.data.get("lf_sheet_id"), {})
            batches[batch.id] = {
                **batch.data,
                "tracking": sheet.get("tracking"),
                "recipient": receipt.get("name")
                or sheet.get("confirmed_name")
                or (person.display_name if person else ""),
            }
        pages = []
        covered = set()
        for inv in invoices:
            items = []
            for item in inv.data["items"]:
                covered.add((item["batch_id"], item["line_id"]))
                items.append(
                    {
                        **item,
                        "amount": str(
                            Decimal(item["quantity"]) * Decimal(item["unit_price"])
                        ),
                    }
                )
            pages.append(
                {
                    **inv.data,
                    "items": items,
                    "settlement_number": inv.data.get("settlement_number")
                    or root.data.get("settlement_number")
                    or order.number + "-" + inv.data["number"],
                }
            )
        other = [
            s
            for s in billing.sources(order)
            if (s["batch_id"], s["line_id"]) not in covered
        ]
        if other or not pages:
            pages.append(
                {
                    "items": other,
                    "settlement_number": order.number,
                    "receipt_only": True,
                }
            )
        for page in pages:
            totals = {}
            for item in page["items"]:
                unit = item.get("receipt_unit", item["unit"])
                item["total_returned"] = str(
                    Decimal(item["unused"]) + Decimal(item.get("rejected", "0"))
                )
                group = totals.setdefault(
                    unit,
                    {
                        "sent": Decimal(0),
                        "retained": Decimal(0),
                        "returned": Decimal(0),
                    },
                )
                group["sent"] += Decimal(item["sent"])
                group["retained"] += Decimal(
                    item.get("receipt_retained", item["retained"])
                )
                group["returned"] += Decimal(item["total_returned"])
            page["batch_totals"] = totals
        response = make_response(
            render_template(
                "buyer_settlement.html",
                pages=pages,
                batches=batches,
                final=final,
                oid=order.id,
                number=order.number,
                po=order.source_reference,
                room=order.data.get("demand_room"),
                closed=root.data,
                lines={
                    line.id: {
                        **line.data,
                        "quantity": str(line.quantity),
                        "unit": line.unit,
                    }
                    for line in service.lines(order)
                },
                hk=hk,
            )
        )
        response.headers["Cache-Control"] = "no-store"
        return response
    if (
        not root
        or order.status != "CLOSED_PURCHASE"
        or root.status != "CLOSED"
        or len(invoices) != 1
    ):
        fail("單工單結算匯總須已結單並只有一張已核對發票", 409)
    inv = dict(invoices[0].data)
    ss = [
        {
            **s,
            "po": order.source_reference,
            "original_line_amount": str(
                (Decimal(s["quantity"]) * Decimal(s["unit_price"])).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                )
            ),
        }
        for s in inv["items"]
    ]
    inv.update(
        settlement_number=root.data.get("settlement_number") or order.number,
        calculated_amount=inv["amount"],
        calculated_due_date=inv["due_date"],
        issues=inv.get("issues", []),
        items=ss,
        remarks=inv.get("registration_remarks", ""),
    )
    state = {
        "record": {
            "status": "CLOSED",
            "data": {
                "history": root.data.get("history", []),
                "difference_confirmation": inv.get("difference_confirmation"),
            },
        },
        "members": [
            {
                "po": order.source_reference,
                "number": order.number,
                "room": order.data["demand_room"],
                "accepted": True,
            }
        ],
        "sources": ss,
    }
    unit_totals = {}
    for s in ss:
        group = unit_totals.setdefault(
            s.get("receipt_unit", s["unit"]),
            {k: Decimal(0) for k in ("received", "unused", "retained")},
        )
        group["received"] += Decimal(s["received"])
        group["unused"] += Decimal(s["unused"]) + Decimal(s.get("rejected", "0"))
        group["retained"] += Decimal(s.get("receipt_retained", s["retained"]))
        s["unused"] = str(Decimal(s["unused"]) + Decimal(s.get("rejected", "0")))
    name = (
        re.sub(r'[\\/:*?"<>|\x00-\x1f]', "-", str(inv["settlement_number"]))
        + "_結算匯總"
    )
    response = make_response(
        render_template(
            "combined_summary.html",
            summary_title="採購結算 / Procurement settlement",
            state=state,
            invoice=inv,
            unit_totals=unit_totals,
            document_name=name,
            hk=hk,
            signoffs=signoffs([order.id]),
            source_identifiers={line.id: line.data for line in service.lines(order)},
        )
    )
    response.headers["Content-Disposition"] = (
        "inline; filename=procurement-summary.html; filename*=UTF-8''"
        + quote(name + ".html", safe="")
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@api.get("/work-inquiries/<oid>/combined-summary.html")
@require_permission("procurement.read")
def combined_summary(oid):
    from ..services import combined_settlement
    from ..services.inquiry_archive import hk
    from decimal import Decimal
    from urllib.parse import quote
    import re

    order = load(oid).order
    service.readable(order, g.user)
    selected = None
    if request.args.get("record_id"):
        from ..models.prd_v1 import WorkResource

        selected = db.session.get(WorkResource, request.args["record_id"])
        if (
            not selected
            or selected.kind != "COMBINED_SETTLEMENT"
            or order.id not in selected.data.get("order_ids", [])
        ):
            fail("没有本结算记录访问权限", 403)
    if request.args.get("settlement_id"):
        from ..models.prd_v1 import WorkResource

        rid = request.args["settlement_id"]
        if rid not in order.data.get("partial_settlement_ids", []):
            fail("没有本结算记录访问权限", 403)
        selected = db.session.get(WorkResource, rid)
    state = combined_settlement.public(order, g.user, selected)
    if not state or not state.get("record"):
        fail("没有本合并结算打印权限", 403)
    inv = state["record"]["data"].get("invoice", {})
    ss = state["sources"]
    # Receipt snapshots predate metadata corrections. Print the current source
    # line identifiers while leaving commercial settlement evidence unchanged.
    from ..models.prd_v1 import WorkLine

    line_ids = {s["line_id"] for s in ss}
    source_identifiers = {
        line.id: line.data
        for line in db.session.scalars(
            db.select(WorkLine).where(WorkLine.id.in_(line_ids))
        )
    }
    totals = {
        k: sum((Decimal(s[k]) for s in ss), Decimal(0))
        for k in ["received", "unused", "retained"]
    }
    totals["retained"] = sum(
        (Decimal(s.get("receipt_retained", s["retained"])) for s in ss), Decimal(0)
    )
    unit_totals = {}
    for s in ss:
        unit = s.get("receipt_unit", s["unit"])
        group = unit_totals.setdefault(
            unit, {k: Decimal(0) for k in ("received", "unused", "retained")}
        )
        for key in group:
            group[key] += Decimal(
                s.get("receipt_retained", s["retained"])
                if key == "retained"
                else s[key]
            )
    name = (
        re.sub(
            r'[\\/:*?"<>|\x00-\x1f]',
            "-",
            str(inv.get("settlement_number") or order.number),
        )
        + "_合并结算汇总"
    )
    response = make_response(
        render_template(
            "combined_summary.html",
            state=state,
            invoice=inv,
            totals=totals,
            unit_totals=unit_totals,
            document_name=name,
            hk=hk,
            source_identifiers=source_identifiers,
            signoffs=signoffs(
                [m["id"] for m in state["members"]],
                next(
                    (
                        e["at"]
                        for e in reversed(state["record"]["data"].get("history", []))
                        if e["action"] == "close"
                    ),
                    None,
                ),
            ),
        )
    )
    response.headers["Content-Disposition"] = (
        "inline; filename=combined-summary.html; filename*=UTF-8''"
        + quote(name + ".html", safe="")
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@api.post("/work-inquiries/<oid>/stage-excel/<operation>")
@require_permission("procurement.read")
def stage_excel(oid, operation):
    fail("Excel辅助核查暂已停用，请直接在工单系统内填写并提交", 410)


@api.get("/work-inquiries/excel/templates/<kind>.<extension>")
@require_permission("procurement.read")
def inquiry_excel_template(kind, extension):
    from ..services.inquiry_excel import template, build_template

    if kind == "UNIFIED" and extension == "xlsx":
        return send_file(
            BytesIO(build_template("UNIFIED")),
            as_attachment=True,
            download_name="石料需求 Excel 範本.xlsx",
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            max_age=0,
        )
    if extension == "xls" and kind != "UNIFIED":
        from ..services.demo_sheet import factory_xls

        return send_file(
            BytesIO(factory_xls(kind)),
            as_attachment=True,
            download_name=f"{kind}.xls",
            mimetype="application/vnd.ms-excel",
            max_age=0,
        )
    if extension != "xlsx":
        fail("只提供原始.xls或.xlsx採購表", 404)
    return send_file(
        BytesIO(template(kind, g.user)),
        as_attachment=True,
        download_name=f"{kind}.xlsx",
        max_age=0,
    )


@api.post("/work-inquiries/excel/preview")
@require_permission("procurement.read")
def inquiry_excel_preview():
    from ..services.work_navigation import can_create
    from ..services import inquiry_excel as excel

    if not can_create(g.user):
        fail("只有具備發起工單權限的人員可匯入需求", 403)
    # Raw body avoids Werkzeug's multipart SpooledTemporaryFile disk fallback.
    if request.mimetype not in {
        "application/octet-stream",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }:
        fail("請重新整理頁面，使用新版Excel記憶體上傳功能", 415)
    request.max_content_length = excel.LIMIT
    if request.content_length and request.content_length > excel.LIMIT:
        fail("Excel不可超過5MB")
    oid = request.args.get("order_id") or None
    if oid:
        flow = load(oid)
        service.owner(flow.order, g.user)
        if (
            not service.is_inquiry(flow.order)
            or flow.order.status not in excel.IMPORTABLE
        ):
            fail("Excel只能帶入草稿或需求修訂草稿；已撤回及已派發不可匯入", 409)
        try:
            version = int(request.args.get("expected_version", ""))
        except ValueError:
            fail("請重新讀取草稿版次", 409)
        guard_version(flow, {"expected_version": version})
    name = (
        request.args.get("filename", "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    )
    if (
        len(name) > 255
        or any(ord(c) < 32 for c in name)
        or not name.lower().endswith((".xls", ".xlsx"))
    ):
        fail("只接受有效檔名的原始採購表.xls或.xlsx，不接受巨集檔案")
    content = request.get_data(cache=False)
    if name.lower().endswith(".xls") != content.startswith(
        b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    ):
        fail("副檔名與實際Excel格式不符，請勿只更改副檔名")
    result = excel.parse(content, g.user)
    result.update(
        {
            "filename": name,
            "sha256": sha256(content).hexdigest(),
            "storage": "memory_only",
        }
    )
    response, status = ok(result)
    response.headers["Cache-Control"] = "no-store"
    return response, status


@api.post("/work-inquiries/excel/cancel-preview")
@require_permission("procurement.read")
def cancel_inquiry_excel_preview():
    # Compatibility for old clients: no server preview cache exists anymore.
    return ok({"cancelled": True, "storage": "none"})


@api.get("/work-inquiries/<oid>/excel-sources/<rid>")
@require_permission("procurement.read")
def inquiry_excel_source(oid, rid):
    flow = load(oid)
    if not admin(g.user) and flow.order.creator_id != g.user.id:
        fail("僅發起人及管理員可下載原始匯入檔", 403)
    fail("Excel僅用於填寫工單，不再提供原檔下載；請以工單內容為準", 410)


@api.post("/work-inquiries")
@require_permission("procurement.read")
def create_inquiry():
    data = body()
    key = command_key()
    fingerprint = intent(data, None)
    cached = previous(key, fingerprint)
    if cached:
        return ok(cached)
    if type(data.get("expected_version")) is not int or data["expected_version"] != 0:
        fail("新工單版次須為0", 409)
    order = service.create(g.user, data)
    flow = Workflow(order, g.user)
    return ok(save_command(flow, key, fingerprint, service.public(order, g.user)), 201)


@api.route("/work-inquiries/<oid>", methods=["PATCH", "DELETE"])
@api.post("/work-inquiries/<oid>/<action>")
@require_permission("procurement.read")
def change_inquiry(oid, action=None):
    reminder = action in {
        "remind",
        "external-remind",
        "internal-remind",
        "quotation-remind",
        "approval-remind",
        "fulfil-remind",
        "fulfil-notify-buyer",
        "billing-remind",
    }
    if reminder:
        # Serialize the cooldown check and insert across workers, including SQLite.
        db.session.execute(
            db.update(WorkOrder)
            .where(WorkOrder.id == oid)
            .values(updated_at=WorkOrder.updated_at)
        )
    flow = load(oid)
    if not service.is_inquiry(flow.order):
        fail("不是石房查詢工單", 409)
    data = body()
    key = command_key()
    fingerprint = intent({"method": request.method, "operation": action, **data}, oid)
    cached = previous(key, fingerprint)
    if cached:
        return ok(cached)
    guard_version(flow, data, check_version=not reminder)
    if action == "quotation-bundle":
        fail("Excel辅助核查暂已停用，请直接在工单系统内填写并提交", 410)
    if action and action.startswith("association-"):
        from ..services import po_associations as associations

        result = associations.command(flow.order, g.user, data, action[12:])
        return ok(save_command(flow, key, fingerprint, result))
    from ..services import submission_reviews

    def review_result():
        submission_reviews.after_command(flow.order, g.user, action, data)
        db.session.flush()
        return service.public(flow.order, g.user)

    if action == "review-save":
        submission_reviews.save(flow.order, g.user, data)
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action and action.startswith("settlement-"):
        fail("多PO关联请使用独立页面；旧合并结算仅供查阅", 409)
    if action and action.startswith("diamond-"):
        from ..services import diamond_case

        diamond_case.command(flow.order, g.user, data, action[8:])
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action and action.startswith("billing-"):
        from ..services import inquiry_billing as billing

        billing.command(flow.order, g.user, data, action[8:])
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action and action.startswith("fulfil-"):
        from ..services import inquiry_fulfilment as fulfilment

        fulfilment.command(flow.order, g.user, data, action[7:])
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action and action.startswith("approval-"):
        from ..services import inquiry_approvals as approval

        handlers = {
            "approval-submit": approval.submit,
            "approval-start": approval.start,
            "approval-decision": approval.decision,
            "approval-quick-decision": approval.quick_decision,
            "approval-revise": approval.revise,
            "approval-remind": approval.remind,
            "approval-recall": approval.recall,
        }
        if action not in handlers:
            fail("不支援的審批操作", 404)
        handlers[action](flow.order, g.user, data)
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action and action.startswith("quotation-"):
        from ..services import inquiry_quotations as quotation
        from ..services import quotation_table

        handlers = {
            "quotation-table": quotation_table.save,
            "quotation-bundle": quotation.save_bundle,
            "quotation-start": quotation.start,
            "quotation-sales": quotation.save_sales,
            "quotation-quote": quotation.save_quote,
            "quotation-quotes": quotation.save_quotes,
            "quotation-select": quotation.select,
            "quotation-draft": quotation.save_draft,
            "quotation-return": quotation.return_to_owner,
            "quotation-confirm": quotation.confirm,
            "quotation-recall-return": quotation.recall_return,
            "quotation-reopen": quotation.reopen,
            "quotation-remind": quotation.remind,
        }
        if action not in handlers:
            fail("不支援的詢價操作", 404)
        handlers[action](flow.order, g.user, data)
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action in {
        "external-revision-begin",
        "external-revision-save",
        "external-revision-cancel",
        "external-revision-resubmit",
    }:
        from ..services import external_revisions as amendments

        allowed = {
            "external-revision-begin": {"line_ids", "remarks"},
            "external-revision-save": {"items"},
            "external-revision-cancel": set(),
            "external-revision-resubmit": set(),
        }
        if set(data) - allowed[action] - {"expected_version"}:
            fail("包含此操作不接受的欄位")
        handlers = {
            "external-revision-begin": amendments.begin,
            "external-revision-save": amendments.save,
            "external-revision-cancel": amendments.cancel,
            "external-revision-resubmit": amendments.resubmit,
        }
        handlers[action](flow.order, g.user, data)
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action in {
        "external-recall-submission",
        "external-recall-sign",
        "external-start",
        "external-sign",
        "external-remind",
        "external-submit",
        "external-recall",
        "revise-demand",
        "discard-demand",
    }:
        from ..services import (
            external_applications as external,
            inquiry_revisions as revisions,
        )

        handlers = {
            "external-recall-submission": external.recall_submission,
            "external-recall-sign": external.recall_sign,
            "external-start": external.start,
            "external-sign": external.sign,
            "external-remind": external.remind,
            "external-submit": external.submit,
            "external-recall": external.recall,
            "revise-demand": revisions.revise,
            "discard-demand": revisions.discard,
        }
        allowed = {
            "external-recall-submission": set(),
            "external-recall-sign": {"signoff_id"},
            "external-start": {"remarks", "origin", "confirmed", "reviewed_rooms"},
            "external-sign": {
                "signoff_id",
                "decision",
                "remarks",
                "reference",
                "verified",
            },
            "external-remind": {"room"},
            "external-submit": {"origin", "remarks"},
            "external-recall": {"remarks"},
            "revise-demand": {"remarks"},
            "discard-demand": {"remarks"},
        }
        if set(data) - allowed[action] - {"expected_version"}:
            fail("包含此操作不接受的欄位")
        handlers[action](flow.order, g.user, data)
        db.session.flush()
        result = (
            {"id": oid, "status": "DELETED", "version": flow.order.version}
            if flow.order.status == "DELETED"
            else review_result()
        )
        return ok(save_command(flow, key, fingerprint, result))
    if action in {"claim-start", "claim-save", "claim-release", "claim-admin-release"}:
        from ..services import inquiry_claims as claims

        if action == "claim-start":
            claims.claim(flow.order, g.user, data)
        elif action == "claim-admin-release":
            claims.force_release(flow.order, g.user, data)
        else:
            claims.save(flow.order, g.user, data, release=action == "claim-release")
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action in {
        "internal-check-start",
        "internal-receive-start",
        "internal-recall-ship",
    }:
        from ..services import internal_sourcing as internal

        if action == "internal-recall-ship":
            internal.recall_shipment(flow.order, g.user, data)
        else:
            internal.begin_processing(
                flow.order, g.user, data, receipt=action == "internal-receive-start"
            )
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if action in {
        "internal-remind",
        "internal-start",
        "internal-check",
        "internal-check-draft",
        "internal-return-check",
        "internal-ship",
        "internal-tracking",
        "internal-complete",
        "internal-receive",
        "internal-purchase-request",
        "internal-cancel",
    }:
        from ..services import internal_sourcing as internal

        handlers = {
            "internal-remind": internal.remind,
            "internal-start": internal.start,
            "internal-check": internal.check,
            "internal-check-draft": internal.save_check_draft,
            "internal-return-check": internal.return_check,
            "internal-ship": internal.ship,
            "internal-tracking": internal.save_tracking,
            "internal-complete": internal.complete_handoff,
            "internal-receive": internal.receive,
            "internal-purchase-request": internal.request_purchase,
            "internal-cancel": internal.cancel,
        }
        handlers[action](flow.order, g.user, data)
        db.session.flush()
        return ok(save_command(flow, key, fingerprint, review_result()))
    if request.method == "DELETE":
        service.delete(flow.order, g.user)
    elif request.method == "PATCH":
        service.save(flow.order, g.user, data)
    elif action == "submit":
        service.submit(flow.order, g.user)
    elif action == "recall":
        service.withdraw(flow.order, g.user)
    elif action == "recall-reply":
        service.recall_reply(flow.order, g.user, data)
    elif action in {"reply", "supplement-reply"}:
        if set(data) - {"expected_version", "room", "items", "comment", "claim_token"}:
            fail("接收方不可修改工單內容")
        service.reply(flow.order, g.user, data, supplement=action == "supplement-reply")
    elif action == "adopt-start":
        service.begin_adoption(flow.order, g.user)
    elif action == "adopt":
        service.adopt(flow.order, g.user, data)
    elif action == "close":
        service.close(flow.order, g.user, data)
    elif action == "remind":
        service.remind(flow.order, g.user, data)
    else:
        fail("不支援的查詢操作", 404)
    db.session.flush()
    result = (
        {"id": oid, "status": flow.order.status, "version": flow.order.version}
        if flow.order.status == "DELETED"
        else review_result()
    )
    return ok(save_command(flow, key, fingerprint, result))


@api.get("/work-inquiries/<oid>/archive.html")
@require_permission("procurement.read")
def inquiry_archive(oid):
    g.browse_order_pool = True
    flow = load(oid)
    order = flow.order
    if not service.is_inquiry(order):
        fail("不是石房查詢工單", 404)
    service.log(order, g.user, "INQUIRY_EXPORT", {"format": "standalone_html"})
    db.session.flush()
    from ..services.inquiry_archive import presentation, hk
    from ..services.inquiry_document import document

    context = document(order)
    from ..services.private_supplier_quotes import redact

    content = render_template(
        "inquiry_archive.html",
        order=redact(context),
        coverage={s["line_id"]: s for s in service.coverage(order)},
        offers=service.offers(order),
        adoptions=[
            r.data | {"quantity": str(r.quantity)} for r in service.allocations(order)
        ],
        hk=hk,
        **presentation(order),
    )
    db.session.commit()
    response = make_response(content)
    disposition = "inline" if request.args.get("print") == "1" else "attachment"
    response.headers["Content-Disposition"] = (
        f'{disposition}; filename="{order.number}-archive.html"'
    )
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Work-Order-Version"] = str(order.version)
    response.set_etag(sha256(content.encode("utf-8")).hexdigest())
    return response


def trim_read_notifications(uid):
    from ..services.notification_groups import groups

    read_groups = [
        members
        for members in groups(uid, limit_read=False)
        if all(n.read_at is not None for n in members)
    ]
    old = [n.id for members in read_groups[10:] for n in members]
    if old:
        db.session.execute(
            db.delete(WorkNotification).where(
                WorkNotification.user_id == uid, WorkNotification.id.in_(old)
            )
        )


@api.get("/notifications")
@require_permission("procurement.read")
def notifications():
    page, size = pagination()
    from ..services.notification_groups import groups

    grouped = groups(g.user.id)
    unread = sum(any(n.read_at is None for n in members) for members in grouped)
    page_groups = grouped[(page - 1) * size : page * size]
    from ..services.task_notifications import payload
    from urllib.parse import urlencode

    return ok(
        {
            "items": [
                {
                    "id": members[0].id,
                    "title": members[0].title,
                    "message": payload(members[0])["label"]
                    if payload(members[0])
                    else members[0].message,
                    "read": all(n.read_at is not None for n in members),
                    "created_at": members[0].created_at.isoformat(),
                    "order_id": members[0].order_id,
                    "url": "/supplier-directory?status=PENDING"
                    if not payload(members[0])
                    else "/work-orders/"
                    + members[0].order_id
                    + "?"
                    + urlencode(
                        {
                            "action": payload(members[0])["action"],
                            "target": payload(members[0])["target"],
                            "room": payload(members[0])["room"],
                        }
                    ),
                }
                for members in page_groups
            ],
            "total": len(grouped),
            "unread": unread,
            "page": page,
            "per_page": size,
        }
    )


@api.post("/notifications/<int:nid>/read")
@require_permission("procurement.read")
def read_notification(nid):
    n = db.session.get(WorkNotification, nid)
    if not n or n.user_id != g.user.id or not n.active:
        fail("找不到通知", 404)
    from ..services.notification_groups import group_key, groups

    wanted = group_key(n)
    now = utcnow()
    for members in groups(g.user.id):
        if group_key(members[0]) == wanted:
            for notice in members:
                if notice.read_at is None:
                    notice.read_at = now
            break
    trim_read_notifications(g.user.id)
    db.session.commit()
    return ok()


@api.post("/notifications/read-all")
@require_permission("procurement.read")
def read_all_notifications():
    db.session.execute(
        db.update(WorkNotification)
        .where(
            WorkNotification.user_id == g.user.id,
            WorkNotification.active.is_(True),
            WorkNotification.read_at.is_(None),
        )
        .values(read_at=utcnow())
    )
    trim_read_notifications(g.user.id)
    db.session.commit()
    return ok()


@api.delete("/notifications")
@require_permission("procurement.read")
def clear_all_notifications():
    """Clear only the signed-in user's inbox; tasks and orders are independent."""
    from ..services.audit import record

    result = db.session.execute(
        db.delete(WorkNotification).where(WorkNotification.user_id == g.user.id)
    )
    record(
        g.user.id,
        "CLEAR_NOTIFICATIONS",
        "user",
        g.user.id,
        new={"cleared": result.rowcount},
    )
    db.session.commit()
    return ok({"cleared": result.rowcount})
