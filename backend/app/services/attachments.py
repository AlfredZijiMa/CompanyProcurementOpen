"""Remove mistaken uploads without losing evidence referenced by records/history."""

from datetime import datetime, timezone
from ..extensions import db
from ..models import Attachment, AuditLog, StoneProcurementRequest
from ..repositories.catalog import get_or_404
from ..schemas.validation import APIError
from .audit import record
from .procurement import require_version


def history_uses(value, attachment_id):
    if isinstance(value, dict):
        return any(
            (key.endswith("attachment_id") and val == attachment_id)
            or history_uses(val, attachment_id)
            for key, val in value.items()
        )
    return isinstance(value, list) and any(
        history_uses(v, attachment_id) for v in value
    )


def attachment_used(row):
    for table in db.metadata.tables.values():
        for column in table.columns:
            if any(f.target_fullname == "attachments.id" for f in column.foreign_keys):
                if (
                    db.session.scalar(
                        db.select(column).where(column == row.id).limit(1)
                    )
                    is not None
                ):
                    return True
    logs = db.session.scalars(
        db.select(AuditLog).filter_by(entity_type="workflow", entity_id=row.request_id)
    )
    return any(
        log.action not in {"UPLOAD", "DELETE_ATTACHMENT"}
        and (
            history_uses(log.previous_value, row.id)
            or history_uses(log.new_value, row.id)
        )
        for log in logs
    )


def delete_attachment(request_id, attachment_id, version, user):
    from .data_scope import require_request

    require_request(request_id, user)
    request = get_or_404(StoneProcurementRequest, request_id)
    require_version(request, version)
    row = get_or_404(Attachment, attachment_id)
    if row.request_id != request_id or row.deleted_at:
        raise APIError("找不到此申請的支持文件", 404, "NOT_FOUND")
    if row.uploaded_by_id != user.id and not any(r.code == "ADMIN" for r in user.roles):
        raise APIError("只可移除自己上傳的未使用文件，或請管理員處理", 403, "FORBIDDEN")
    if request.status in {"CLOSED", "CANCELLED"}:
        raise APIError("已結束申請的支持文件不可刪除", 409, "REQUEST_LOCKED")
    if attachment_used(row):
        raise APIError(
            "此文件已用於流程或歷史記錄，不可刪除；請上傳更正文件並保留原證據",
            409,
            "ATTACHMENT_IN_USE",
        )
    row.deleted_at, row.deleted_by_id = datetime.now(timezone.utc), user.id
    request.version += 1
    record(
        user.id,
        "DELETE_ATTACHMENT",
        "workflow",
        request_id,
        previous={
            "attachment_id": row.id,
            "purpose": row.purpose,
            "filename": row.original_name,
        },
        new={
            "removed_attachment": row.id,
            "filename": row.original_name,
            "recoverable": True,
        },
    )
    db.session.commit()
    # Deliberately retain the stored bytes and row for recovery/audit; ordinary
    # download and action endpoints treat this file as deleted.
