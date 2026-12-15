from . import api, ok
from flask import g
from ..auth import require_permission
from ..extensions import db
from ..models import StoneProcurementRequest, Supplier, ItemWorkflow, ProcurementItem
from ..services.data_scope import request_query, item_ids, sites


@api.get("/dashboard")
@require_permission("dashboard.read")
def dashboard():
    return ok(
        {
            "request_count": db.session.scalar(
                db.select(db.func.count()).select_from(
                    request_query(
                        db.select(StoneProcurementRequest.id), g.user
                    ).subquery()
                )
            ),
            "draft_count": db.session.scalar(
                db.select(db.func.count()).select_from(
                    request_query(
                        db.select(StoneProcurementRequest.id).where(
                            StoneProcurementRequest.status == "DRAFT"
                        ),
                        g.user,
                    ).subquery()
                )
            ),
            "supplier_count": 0
            if sites(g.user) is not None
            else db.session.scalar(
                db.select(db.func.count())
                .select_from(Supplier)
                .where(Supplier.is_active.is_(True))
            ),
            "stages": dict(
                db.session.execute(
                    db.select(ItemWorkflow.stage, db.func.count())
                    .join(ProcurementItem)
                    .join(StoneProcurementRequest)
                    .where(
                        StoneProcurementRequest.status.notin_({"CANCELLED", "CLOSED"}),
                        ProcurementItem.id.in_(item_ids(g.user))
                        if item_ids(g.user) is not None
                        else db.true(),
                    )
                    .group_by(ItemWorkflow.stage)
                ).all()
            ),
        }
    )
