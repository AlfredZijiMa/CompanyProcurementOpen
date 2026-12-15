"""Select from the frozen quotations while preserving the buyer's recommendation."""

from copy import deepcopy
from ..extensions import db
from ..models.prd_v1 import WorkResource, utcnow
from .prd_v1 import fail, digest, text, serialize
from . import inquiry_quotations as q


def required(document):
    return (
        document.data.get("approval_order") == "REVIEWER_THEN_BOSS"
        and document.data.get("stage") in {"A", "B"}
        and document.data.get("snapshot", {}).get("simple_quotation") is True
    )


def select(
    order, packet, document, user, selections, new_quotes=None, removed_quotes=None
):
    if removed_quotes and (not required(document) or document.data.get("stage") != "B"):
        fail("僅老闆最終審批可刪除供應商報價", 403)
    if new_quotes and (not required(document) or document.data.get("stage") != "B"):
        fail("僅老闆最終審批可新增供應商報價", 403)
    if not required(document):
        if selections:
            fail("此階段不可變更供應商選擇", 409)
        return
    snapshot = deepcopy(document.data["snapshot"])
    selections = prepare_choices(
        order,
        packet,
        document.data["stage"],
        snapshot,
        user,
        selections,
        new_quotes,
        removed_quotes,
    )
    lines = snapshot["lines"]
    choices = deepcopy(packet.data["choices"])
    for line in lines:
        lid = line["item"]["id"]
        qid = selections[lid]
        quote = next(r for r in line["quotes"] if r["id"] == qid)
        resource = db.session.get(WorkResource, qid)
        if (
            not resource
            or resource.order_id != order.id
            or resource.packet_id != packet.id
            or resource.line_id != lid
            or resource.status != "RECORDED"
        ):
            fail("報價已失效，請重新載入", 409)
        original = deepcopy(line["choice"])
        chosen = {
            **original,
            "quote_id": qid,
            "quote_snapshot": deepcopy(quote),
            "recommendation_only": False,
            "buyer_recommended_quote_id": original.get(
                "buyer_recommended_quote_id", original["quote_id"]
            ),
            "supplier_selected_by": user.id,
            "supplier_selected_name": user.display_name,
            "supplier_selected_at": utcnow().isoformat(),
        }
        chosen = q.formula_choice(order, chosen)
        if document.data["stage"] == "B":
            line["review_lead_selection"] = original
        else:
            line["buyer_recommendation"] = original
        line["choice"] = chosen
        choices[lid] = chosen
    original_snapshot = deepcopy(document.data["snapshot"])
    original_hash = document.data["snapshot_hash"]
    packet.snapshot = snapshot
    packet.snapshot_hash = digest(snapshot)
    packet.data = {**packet.data, "choices": choices}
    document.data = {
        **document.data,
        "submitted_snapshot": original_snapshot,
        "submitted_snapshot_hash": original_hash,
        "supplier_selections": deepcopy(selections),
        "removed_supplier_quotes": removed_quotes or [],
        "snapshot": deepcopy(snapshot),
        "snapshot_hash": packet.snapshot_hash,
    }


def prepare_choices(
    order,
    packet,
    stage,
    snapshot,
    user,
    selections,
    new_quotes,
    removed_quotes,
    kind="QUOTE",
):
    """Apply the approver's changes only to the candidates in this review."""
    if stage != "B" and (new_quotes or removed_quotes):
        fail("僅老闆最終審批可新增供應商報價", 403)
    lines = snapshot["lines"]
    if removed_quotes is None:
        removed_quotes = []
    if not isinstance(removed_quotes, list) or any(
        not isinstance(qid, str) for qid in removed_quotes
    ):
        fail("刪除報價格式不正確")
    available = {
        r["id"]
        for line in lines
        for r in line.get("quotes", [])
        if r.get("status", "RECORDED") == "RECORDED"
    }
    if (
        len(set(removed_quotes)) != len(removed_quotes)
        or not set(removed_quotes) <= available
    ):
        fail("刪除報價不屬於本版石料", 409)
    # Only remove candidates from this final approval; original signed snapshots
    # and quote resources remain available for audit.
    for line in lines:
        line["quotes"] = [
            r for r in line.get("quotes", []) if r["id"] not in removed_quotes
        ]
    if not isinstance(selections, dict) or set(selections) != {
        line["item"]["id"] for line in lines
    }:
        fail("請為每項石料選定一家供應商後再批准")
    if new_quotes is None:
        new_quotes = []
    if not isinstance(new_quotes, list) or len(new_quotes) > 50:
        fail("新增報價格式不正確")
    actual_lines = {
        order_line.id: order_line
        for order_line in q.items(order, packet)
        if order_line.id in selections
    }
    replacement = {}
    for entry in new_quotes:
        if not isinstance(entry, dict) or set(entry) - {
            "id",
            "line_id",
            "supplier_name",
            "price",
            "currency",
            "unit",
        }:
            fail("新增報價格式不正確")
        key = entry.get("id")
        lid = entry.get("line_id")
        if (
            not isinstance(key, str)
            or not key.startswith("new:")
            or len(key) > 80
            or key in replacement
            or not isinstance(lid, str)
            or lid not in actual_lines
        ):
            fail("新增報價不屬於本版石料")
        value = {
            **q.money(entry, actual_lines[lid], flexible=True),
            "supplier_name": text(entry, "supplier_name", limit=200),
            "recorded_name": user.display_name,
            "recorded_at": utcnow().isoformat(),
            "boss_added": True,
        }
        resource = WorkResource(
            order_id=order.id,
            packet_id=packet.id,
            line_id=lid,
            kind=kind,
            status="RECORDED",
            actor_id=user.id,
            unit=value["unit"],
            data=value,
        )
        resource.data = {
            **value,
            "calculated_factory_price": q.factory_calculation(order, resource)["price"],
        }
        db.session.add(resource)
        db.session.flush()
        next(
            order_line for order_line in lines if order_line["item"]["id"] == lid
        ).setdefault("quotes", []).append(serialize(resource))
        replacement[key] = resource.id
    selections = {
        lid: replacement.get(qid, qid) if isinstance(qid, str) else qid
        for lid, qid in selections.items()
    }
    for line in lines:
        lid = line["item"]["id"]
        qid = selections[lid]
        quote = next((r for r in line.get("quotes", []) if r["id"] == qid), None)
        if not quote:
            fail("供應商選擇不屬於本版石料報價", 409)
    return selections
