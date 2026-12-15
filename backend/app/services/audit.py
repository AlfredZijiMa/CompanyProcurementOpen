from ..extensions import db
from ..models import AuditLog


def record(
    user_id: int | None,
    action: str,
    entity_type: str,
    entity_id: int | None,
    previous: dict | None = None,
    new: dict | None = None,
) -> None:
    db.session.add(
        AuditLog(
            user_id=user_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            previous_value=previous,
            new_value=new,
        )
    )
