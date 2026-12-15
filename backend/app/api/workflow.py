from pathlib import Path
from uuid import uuid4
from flask import current_app, g, request, send_file
from . import api, ok
from ..auth import require_permission
from ..extensions import db
from ..models import Attachment, StoneProcurementRequest
from ..repositories.catalog import get_or_404
from ..schemas.validation import APIError, object_body, text
from ..services.workflow import execute, snapshot
from ..services.audit import record
from ..services.procurement import update_request
from ..schemas.serializers import procurement_json
from ..services.attachments import delete_attachment
from ..services.data_scope import require_request, require_attachment, sites

PURPOSES = {
    "SUPPORT",
    "SIGNATURE",
    "WECHAT",
    "APPROVAL",
    "FINAL_ORDER",
    "INVOICE",
    "WAREHOUSE",
    "TRANSPORT",
    "RETURN",
}


@api.get("/procurement-requests/<int:request_id>/workflow")
@require_permission("procurement.read")
def get_workflow(request_id):
    require_request(request_id)
    return ok(snapshot(request_id))


@api.post("/procurement-requests/<int:request_id>/items/<int:item_id>/actions")
@require_permission("procurement.read")
def workflow_action(request_id, item_id):
    return ok(
        execute(request_id, item_id, object_body(request.get_json(silent=True)), g.user)
    )


@api.put("/procurement-requests/<int:request_id>/production-order")
@require_permission("procurement.write")
def production_reference(request_id):
    row = get_or_404(StoneProcurementRequest, request_id)
    body = object_body(request.get_json(silent=True))
    data = procurement_json(row)
    data.pop("items")
    data.update(body, production_order_reference=text(body, "reference", 80, True))
    # Explicit version is required for corrections, including existing links.
    data["version"] = body.get("version")
    updated = update_request(request_id, data, g.user.id)
    return ok({"reference": procurement_json(updated)["production_order_reference"]})


@api.post("/procurement-requests/<int:request_id>/attachments")
@require_permission("attachments.write")
def upload_attachment(request_id):
    require_request(request_id)
    row = get_or_404(StoneProcurementRequest, request_id)
    if row.status in {"CANCELLED", "CLOSED"}:
        raise APIError("已結束的申請不可新增附件", 409)
    upload = request.files.get("file")
    purpose = request.form.get("purpose")
    if not upload or purpose not in PURPOSES:
        raise APIError("請選擇支持文件及文件種類")
    if sites(g.user) is not None and purpose not in {"SUPPORT", "SIGNATURE"}:
        raise APIError("石房只可上傳本石房確認支持資料", 403, "ROOM_SCOPE")
    name = (upload.filename or "").replace("\\", "/").split("/")[-1]
    if (
        not name
        or len(name) > 255
        or Path(name).suffix.lower() not in {".pdf", ".png", ".jpg", ".jpeg", ".txt"}
    ):
        raise APIError("支持文件限 PDF、PNG、JPG 或 TXT")
    content = upload.read(8 * 1024 * 1024 + 1)
    if not content or len(content) > 8 * 1024 * 1024:
        raise APIError("文件須為 1 byte 至 8 MB")
    suffix = Path(name).suffix.lower()
    mime = {
        ".pdf": "application/pdf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".txt": "text/plain",
    }[suffix]
    valid = (
        content.startswith(b"%PDF-")
        if suffix == ".pdf"
        else content.startswith(b"\x89PNG\r\n\x1a\n")
        if suffix == ".png"
        else content.startswith(b"\xff\xd8\xff")
        if suffix in {".jpg", ".jpeg"}
        else b"\x00" not in content
    )
    if not valid:
        raise APIError("文件內容與副檔名不符")
    directory = Path(
        current_app.config.get(
            "ATTACHMENT_DIR", Path(current_app.instance_path) / "attachments"
        )
    )
    directory.mkdir(parents=True, exist_ok=True)
    key = uuid4().hex + suffix
    target = directory / key
    attachment = Attachment(
        request_id=request_id,
        uploaded_by_id=g.user.id,
        original_name=name,
        storage_key=key,
        content_type=mime,
        size_bytes=len(content),
        purpose=purpose,
    )
    from hashlib import sha256

    attachment.sha256 = sha256(content).hexdigest()
    try:
        with target.open("xb") as stream:
            stream.write(content)
        db.session.add(attachment)
        db.session.flush()
        row.version += 1
        record(
            g.user.id,
            "UPLOAD",
            "workflow",
            request_id,
            new={"attachment_id": attachment.id, "purpose": purpose, "filename": name},
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        target.unlink(missing_ok=True)
        raise
    return ok({"id": attachment.id, "original_name": name, "purpose": purpose}, 201)


@api.get("/attachments/<int:attachment_id>/download")
@require_permission("procurement.read")
def download_attachment(attachment_id):
    row = get_or_404(Attachment, attachment_id)
    require_attachment(row)
    if row.deleted_at:
        raise APIError("支持文件已移除", 404, "NOT_FOUND")
    directory = Path(
        current_app.config.get(
            "ATTACHMENT_DIR", Path(current_app.instance_path) / "attachments"
        )
    )
    target = directory / row.storage_key
    if not target.is_file():
        raise APIError("支持文件遺失，請聯絡管理員", 404)
    response = send_file(
        target,
        as_attachment=True,
        download_name=row.original_name,
        mimetype=row.content_type,
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@api.delete("/procurement-requests/<int:request_id>/attachments/<int:attachment_id>")
@require_permission("attachments.write")
def remove_attachment(request_id, attachment_id):
    body = object_body(request.get_json(silent=True))
    delete_attachment(request_id, attachment_id, body.get("version"), g.user)
    return ok(snapshot(request_id))
