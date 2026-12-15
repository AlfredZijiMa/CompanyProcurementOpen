"""Shared name suggestions require explicit submission and admin approval."""

from sqlalchemy.exc import IntegrityError
from ..extensions import db
from ..models import SupplierDirectory, User
from ..models.prd_v1 import WorkNotification, utcnow
from .prd_v1 import account_set, admin
from .audit import record


def names(user, status="APPROVED"):
    return list(
        db.session.scalars(
            db.select(SupplierDirectory.name)
            .where(
                SupplierDirectory.scope == account_set(user),
                SupplierDirectory.status == status,
            )
            .order_by(SupplierDirectory.name)
        )
    )


def propose(order, user, values):
    for name in dict.fromkeys(v.strip() for v in values):
        if not name:
            continue
        key = name.casefold()
        row = db.session.scalar(
            db.select(SupplierDirectory)
            .where(
                SupplierDirectory.scope == account_set(user),
                SupplierDirectory.name_key == key,
            )
            .with_for_update()
        )
        if row and row.status != "DELETED":
            continue
        if not row:
            try:
                with db.session.begin_nested():
                    row = SupplierDirectory(
                        scope=account_set(user),
                        name=name,
                        name_key=key,
                        status="PENDING",
                        submitted_by=user.id,
                    )
                    db.session.add(row)
                    db.session.flush()
            except IntegrityError:
                continue
        else:
            row.name = name
            row.status = "PENDING"
            row.submitted_by = user.id
            row.created_at = utcnow()
            row.approved_at = None
            row.approved_by = None
        record(
            user.id,
            "SUBMIT",
            "supplier_directory",
            row.id,
            new={"name": name, "scope": row.scope, "order_id": order.id},
        )
        for recipient in db.session.scalars(
            db.select(User).where(User.is_active.is_(True))
        ):
            if admin(recipient):
                db.session.add(
                    WorkNotification(
                        user_id=recipient.id,
                        order_id=order.id,
                        title="供應商名錄待審核",
                        message=f"{row.scope} · {name}",
                    )
                )


def public(row):
    submitter = db.session.get(User, row.submitted_by)
    approver = db.session.get(User, row.approved_by) if row.approved_by else None
    return {
        "id": row.id,
        "name": row.name,
        "scope": row.scope,
        "status": row.status,
        "submitted_by": submitter.display_name if submitter else "",
        "approved_by": approver.display_name if approver else "",
        "created_at": row.created_at.isoformat(),
        "approved_at": row.approved_at.isoformat() if row.approved_at else None,
    }
