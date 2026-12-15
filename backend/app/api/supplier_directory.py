from datetime import datetime, timedelta, timezone
from flask import g, request
from . import api, ok, pagination
from ..auth import require_permission
from ..extensions import db
from ..models import SupplierDirectory
from ..models.prd_v1 import utcnow
from ..services.prd_v1 import admin, fail, text, account_set
from ..services.supplier_directory import public
from ..services.audit import record


def guard():
    if not admin(g.user):
        fail("僅Admin可管理供應商名錄", 403)


@api.get("/supplier-directory")
@require_permission("procurement.read")
def supplier_directory_list():
    guard()
    page, size = pagination()
    query = db.select(SupplierDirectory).where(SupplierDirectory.status != "DELETED")
    name = request.args.get("name", "").strip()
    if name:
        query = query.where(
            SupplierDirectory.name.ilike(
                "%"
                + name.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                + "%",
                escape="\\",
            )
        )
    for field, allowed in [
        ("scope", {"UAT", "PRODUCTION"}),
        ("status", {"PENDING", "APPROVED"}),
    ]:
        value = request.args.get(field)
        if value:
            if value not in allowed:
                fail("篩選條件不正確")
            query = query.where(getattr(SupplierDirectory, field) == value)
    for field in ["created_at", "approved_at"]:
        for suffix in ["from", "to"]:
            raw = request.args.get(field + "_" + suffix)
            if raw:
                try:
                    day = datetime.strptime(raw, "%Y-%m-%d").replace(
                        tzinfo=timezone.utc
                    ) - timedelta(hours=8)
                except ValueError:
                    fail("日期格式不正確")
                column = getattr(SupplierDirectory, field)
                query = query.where(
                    column >= day
                    if suffix == "from"
                    else column < day + timedelta(days=1)
                )
    total = db.session.scalar(db.select(db.func.count()).select_from(query.subquery()))
    sort = request.args.get("sort", "created_at")
    if sort not in {"created_at", "approved_at", "name"}:
        fail("排序欄位不正確")
    column = getattr(SupplierDirectory, sort)
    query = query.order_by(
        column.asc() if request.args.get("direction") == "asc" else column.desc(),
        SupplierDirectory.id.desc(),
    )
    return ok(
        {
            "items": [
                public(r)
                for r in db.session.scalars(query.offset((page - 1) * size).limit(size))
            ],
            "total": total,
        }
    )


@api.post("/supplier-directory")
@require_permission("procurement.read")
def supplier_directory_create():
    guard()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        fail("請提供JSON物件")
    name = text(data, "name", limit=200)
    scope = data.get("scope", account_set(g.user))
    if scope not in {"UAT", "PRODUCTION"}:
        fail("套組不正確")
    row = db.session.scalar(
        db.select(SupplierDirectory)
        .where(
            SupplierDirectory.scope == scope,
            SupplierDirectory.name_key == name.casefold(),
        )
        .with_for_update()
    )
    if row and row.status != "DELETED":
        fail("供應商名稱已存在", 409)
    if not row:
        row = SupplierDirectory(
            scope=scope, name_key=name.casefold(), submitted_by=g.user.id
        )
        db.session.add(row)
    row.name = name
    row.status = "APPROVED"
    row.submitted_by = g.user.id
    row.created_at = utcnow()
    row.approved_by = g.user.id
    row.approved_at = utcnow()
    db.session.flush()
    record(g.user.id, "CREATE", "supplier_directory", row.id, new=public(row))
    db.session.commit()
    return ok(public(row), 201)


@api.post("/supplier-directory/batch")
@require_permission("procurement.read")
def supplier_directory_batch():
    guard()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        fail("請提供JSON物件")
    ids = data.get("ids")
    action = data.get("action")
    if (
        action not in {"approve", "delete"}
        or not isinstance(ids, list)
        or not ids
        or len(ids) > 100
        or any(type(i) is not int for i in ids)
        or len(set(ids)) != len(ids)
    ):
        fail("請選擇有效供應商及操作")
    rows = list(
        db.session.scalars(
            db.select(SupplierDirectory)
            .where(SupplierDirectory.id.in_(ids))
            .with_for_update()
        )
    )
    if len(rows) != len(ids) or any(
        r.status == "DELETED" or action == "approve" and r.status != "PENDING"
        for r in rows
    ):
        fail("供應商狀態已更新，請重新整理", 409)
    for row in rows:
        before = public(row)
        row.status = "APPROVED" if action == "approve" else "DELETED"
        if action == "approve":
            row.approved_at = utcnow()
            row.approved_by = g.user.id
        record(
            g.user.id,
            action.upper(),
            "supplier_directory",
            row.id,
            previous=before,
            new=public(row),
        )
    db.session.commit()
    return ok({"count": len(rows)})
