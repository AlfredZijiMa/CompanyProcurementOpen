from ..extensions import db
from ..schemas.validation import APIError


def get_or_404(model, entity_id: int):
    result = db.session.get(model, entity_id)
    if result is None:
        raise APIError("找不到記錄", 404, "NOT_FOUND")
    return result


def page_of(model, page: int, per_page: int) -> tuple[list, int]:
    result = db.paginate(
        db.select(model).order_by(model.id.desc()),
        page=page,
        per_page=per_page,
        error_out=False,
    )
    return result.items, result.total
