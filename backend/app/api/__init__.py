from flask import Blueprint, jsonify, request
from ..schemas.validation import APIError

api = Blueprint("api", __name__, url_prefix="/api/v1")


def ok(data=None, status: int = 200):
    from ..services.private_supplier_quotes import redact
    from ..services.stone_units import display_units

    data = display_units(redact(data))
    return jsonify(data=data), status


def pagination() -> tuple[int, int]:
    try:
        page = int(request.args.get("page", "1"))
        per_page = int(request.args.get("per_page", "20"))
        if page < 1 or not 1 <= per_page <= 100:
            raise ValueError
        return page, per_page
    except ValueError:
        raise APIError("分頁參數不正確") from None


from . import auth, procurement, suppliers, dashboard, workflow, admin, phase1  # noqa: E402,F401
from . import prd_v1  # noqa: E402,F401
from . import inquiries  # noqa: E402,F401
from . import supplier_directory  # noqa: E402,F401
