"""Viewer-only projection. Never change signed snapshots or procurement inputs."""

from flask import g, has_request_context
from types import SimpleNamespace
from decimal import Decimal, InvalidOperation
from ..extensions import db
from ..models.prd_v1 import WorkResource

LABEL = "老闆已指定供應商"
PRICE_KEYS = {
    "price",
    "unit_price",
    "factory_price",
    "factory_currency",
    "factory_unit",
    "calculated_factory_price",
    "calculated_factory_currency",
    "calculated_factory_unit",
    "amount",
    "calculated_invoice_amount",
    "total_amount",
    "purchase_amount",
    "cost",
    "currency",
}


def redact(value, user=None):
    user = user or (getattr(g, "user", None) if has_request_context() else None)
    if not user:
        return value
    cache = (
        getattr(g, "_private_supplier_quotes", None) if has_request_context() else None
    )
    if cache is None:
        cache = list(
            db.session.scalars(
                db.select(WorkResource).where(
                    WorkResource.kind.in_(["QUOTE", "SUPPLEMENT_QUOTE"]),
                    WorkResource.data["boss_added"].as_boolean().is_(True),
                )
            )
        )
        if has_request_context():
            g._private_supplier_quotes = cache
    hidden = {r.id for r in cache if r.actor_id != user.id}
    if not hidden:
        return value

    def signature(data):
        try:
            price = Decimal(str(data.get("price")))
        except (InvalidOperation, ValueError):
            price = None
        return (
            str(data.get("supplier_name", "")).strip(),
            price,
            data.get("currency"),
            data.get("unit"),
        )

    hidden_values = {signature(r.data) for r in cache if r.id in hidden}
    hidden_names = {v[0] for v in hidden_values}
    # Draft forms submit opaque supplier/batch keys, not the private display name.
    # Resolve those keys too, otherwise saved draft prices escape general-view masking.
    batch_cache = (
        getattr(g, "_pool_private_batches", {}) if has_request_context() else {}
    )
    cache_key = frozenset(hidden_names)
    hidden_batches = batch_cache.get(cache_key)
    if hidden_batches is None:
        hidden_batches = set(
            db.session.scalars(
                db.select(WorkResource.id).where(
                    WorkResource.kind.in_(["INQUIRY_BATCH", "INQUIRY_BATCH_ARCHIVE"]),
                    WorkResource.data["supplier"].as_string().in_(hidden_names),
                )
            )
        )
        if has_request_context() and getattr(g, "browse_order_pool", False):
            batch_cache[cache_key] = hidden_batches
            g._pool_private_batches = batch_cache
    hidden_supplier_keys = {"batch:" + bid for bid in hidden_batches}

    def private(node):
        if not isinstance(node, dict):
            return False
        return (
            isinstance(node.get("id"), str)
            and node.get("id") in hidden
            or isinstance(node.get("quote_id"), str)
            and node.get("quote_id") in hidden
            or isinstance(node.get("supplier"), str)
            and node.get("supplier") in hidden_names
            or isinstance(node.get("supplier"), str)
            and node["supplier"] in hidden_supplier_keys
            or isinstance(node.get("batch_id"), str)
            and node["batch_id"] in hidden_batches
            or isinstance(node.get("source_key"), str)
            and node["source_key"].split(":", 1)[0] in hidden_batches
            or any(qid in hidden for qid in node.get("private_quote_ids", []))
            or node.get("boss_added") is True
            and signature(node) in hidden_values
        )

    def clean(node, inherited=False):
        if isinstance(node, WorkResource):
            from .prd_v1 import serialize

            return SimpleNamespace(**clean(serialize(node), inherited))
        if isinstance(node, (list, tuple)):
            return [clean(v, inherited) for v in node]
        if not isinstance(node, dict):
            return node
        secret = inherited or private(node) or private(node.get("choice"))
        result = {}
        for key, val in node.items():
            # Only the dedicated, claimed-task endpoint may supply its scoped billing projection.
            if (
                has_request_context()
                and getattr(g, "invoice_task_projection", False)
                and key == "billing"
            ):
                result[key] = val
            elif secret and (key in PRICE_KEYS or key == "supplier_code"):
                result[key] = ""
            elif secret and key in {"supplier", "supplier_name", "invoice_supplier"}:
                result[key] = LABEL
            elif key == "new_supplier_quotes" and isinstance(val, list):
                result[key] = [clean({**v, "boss_added": True}) for v in val]
            else:
                # Propagate through the data of a private quote, not through
                # sibling quotes or the buyer's original recommendation.
                result[key] = clean(
                    val, key in hidden or secret and key in {"data", "items"}
                )
        if secret:
            result["supplier_private"] = True
        return result

    return clean(value)
