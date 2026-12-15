"""Apply the same stone-room assignment policy to lists, details and evidence."""

from flask import g, has_request_context
from ..extensions import db
from ..models import (
    InventoryTask,
    InventoryLocation,
    ProcurementItem,
    StoneProcurementRequest,
    StoneRoomSignature,
)
from ..schemas.validation import APIError


def current_user():
    return getattr(g, "user", None) if has_request_context() else None


def sites(user):
    if not user or any(r.code == "ADMIN" for r in user.roles):
        return None
    rooms = {
        p.rsplit(".", 1)[-1]
        for p in user.permission_codes
        if p.startswith("inventory.site.")
    }
    # Explicit operational roles have document-wide authority; site-only accounts are scoped.
    broad = {
        "procurement.write",
        "inventory.write",
        "approvals.write",
        "finance.write",
        "documents.prepare",
        "invoices.verify",
        "hk.confirm",
    }
    if rooms and not broad.intersection(user.permission_codes):
        if len(rooms) > 1:
            raise APIError(
                "多石房代理規則尚未確認，請管理員指定單一石房", 403, "ROOM_SCOPE"
            )
        return rooms
    return None


def item_ids(user):
    rooms = sites(user)
    if rooms is None:
        return None
    return set(
        db.session.scalars(
            db.select(InventoryTask.item_id)
            .join(InventoryLocation)
            .where(InventoryLocation.code.in_(rooms))
        )
    )


def request_query(query, user):
    allowed = item_ids(user)
    return (
        query
        if allowed is None
        else query.where(
            StoneProcurementRequest.id.in_(
                db.select(ProcurementItem.request_id).where(
                    ProcurementItem.id.in_(allowed)
                )
            )
        )
    )


def require_request(request_id, user=None):
    user = user or current_user()
    allowed = item_ids(user)
    if allowed is not None and not db.session.scalar(
        db.select(ProcurementItem.id)
        .where(
            ProcurementItem.request_id == request_id, ProcurementItem.id.in_(allowed)
        )
        .limit(1)
    ):
        raise APIError("工單未派發至你的石房", 403, "ROOM_SCOPE")


def require_item(item, user):
    allowed = item_ids(user)
    if allowed is not None and item.id not in allowed:
        raise APIError("石料未派發至你的石房", 403, "ROOM_SCOPE")


def require_attachment(row, user=None):
    user = user or current_user()
    require_request(row.request_id, user)
    if sites(user) is not None:
        if row.uploaded_by_id == user.id:
            return
        room_ids = db.session.scalars(
            db.select(InventoryLocation.id).where(
                InventoryLocation.code.in_(sites(user))
            )
        ).all()
        if db.session.scalar(
            db.select(StoneRoomSignature.id).where(
                StoneRoomSignature.location_id.in_(room_ids),
                StoneRoomSignature.evidence_attachment_id == row.id,
            )
        ):
            return
        raise APIError("沒有此附件的石房存取權限", 403, "ROOM_SCOPE")


def project_request(data, user=None):
    user = user or current_user()
    allowed = item_ids(user)
    if allowed is None:
        return data
    data = dict(data)
    data.update(
        remarks=None,
        applicant_contact=None,
        editable={
            "header": False,
            "items": False,
            "reason": "本石房只可確認已派發任務",
        },
    )
    data["items"] = [
        {
            k: v
            for k, v in item.items()
            if k
            not in {
                "factory_price",
                "factory_currency",
                "demand_references",
                "source_notes",
            }
        }
        for item in data["items"]
        if item["id"] in allowed
    ]
    return data


def project_workflow(data, user=None):
    user = user or current_user()
    rooms = sites(user)
    if rooms is None:
        return data
    allowed = item_ids(user)
    locations = [
        location for location in data["locations"] if location["code"] in rooms
    ]
    location_ids = {location["id"] for location in locations}
    visible = []
    for item in data["items"]:
        if item["item_id"] not in allowed:
            continue
        copy = {
            **item,
            "flow": {
                k: v
                for k, v in item["flow"].items()
                if k in {"stage", "version", "route"}
            },
            "checks": [c for c in item["checks"] if c["location_id"] in location_ids],
            "signatures": [s for s in item["signatures"] if s["site"] in rooms],
        }
        for key in (
            "quotations",
            "approvals",
            "arrivals",
            "identifications",
            "selections",
            "returns",
            "invoices",
            "adjustments",
        ):
            copy[key] = []
        for key in (
            "purchase",
            "arrival",
            "invoice",
            "finance_package",
            "settlement",
            "hk_confirmation",
        ):
            copy[key] = None
        visible.append(copy)
    attachments = []
    for row in data["attachments"]:
        if row["uploaded_by_id"] == user.id or any(
            s["evidence_attachment_id"] == row["id"]
            for i in visible
            for s in i["signatures"]
        ):
            attachments.append(row)
    return {
        **data,
        "items": visible,
        "locations": locations,
        "attachments": attachments,
        "history": [],
    }
