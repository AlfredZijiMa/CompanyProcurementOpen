from pathlib import Path
import re
from flask import Flask, jsonify, request, send_from_directory, g
from werkzeug.exceptions import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError
from sqlalchemy.exc import OperationalError
from uuid import uuid4
from dotenv import load_dotenv
from .config import PROJECT_ROOT, configuration
from .extensions import db, migrate
from .auth import authenticated_user, protect_csrf, enforce_password_change
from .auth.throttle import LoginThrottle
from .schemas.validation import APIError


def create_app(test_config: dict | None = None) -> Flask:
    testing = bool(test_config and test_config.get("TESTING"))
    if not testing:
        load_dotenv(PROJECT_ROOT / ".env")
    app = Flask(
        __name__, instance_path=str(PROJECT_ROOT / "instance"), static_folder=None
    )
    # All launchers (including Flask CLI / WSGI) must get the same diagnostics.
    # Isolated test fixtures can explicitly opt out without changing production.
    if not test_config or test_config.get("RUNTIME_LOGGING", True):
        from backend.logging_setup import attach_request_logging, configure_logging

        attach_request_logging(app, configure_logging())
    app.config.update(configuration(testing=testing))
    storage = {"SQLALCHEMY_DATABASE_URI", "SQLALCHEMY_BINDS", "ATTACHMENT_DIR"}
    if not testing and test_config and not storage.isdisjoint(test_config):
        raise RuntimeError(
            "Alternate storage is only available to isolated test fixtures."
        )
    if test_config:
        app.config.update(test_config)
    if not app.testing:
        from .config import verify_database

        verify_database()
    from .i18n import register_i18n

    register_i18n(app)
    Path(app.instance_path).mkdir(parents=True, exist_ok=True)
    db.init_app(app)
    from . import models  # noqa: F401

    migrate.init_app(
        app,
        db,
        directory=str(PROJECT_ROOT / "backend" / "migrations"),
        render_as_batch=True,
    )
    from .api import api

    app.register_blueprint(api)
    from .cli import register_cli

    register_cli(app)
    app.extensions["login_throttle"] = LoginThrottle()

    @app.before_request
    def request_identity():
        g.request_id = uuid4().hex

    app.before_request(protect_csrf)
    app.before_request(enforce_password_change)

    @app.before_request
    def freeze_historical_workflows():
        # Reject before reading multipart bodies or creating storage directories.
        if (
            request.method == "POST"
            and re.fullmatch(
                r"/api/v1/(work-orders/[^/]+/files|procurement-requests/[^/]+/attachments)",
                request.path,
            )
            and not (
                app.testing and app.config.get("HISTORICAL_ATTACHMENT_REPLAY", False)
            )
        ):
            raise APIError(
                "本階段不接收或儲存附件；Excel請使用需求匯入功能。",
                409,
                "ATTACHMENT_UPLOAD_DISABLED",
            )
        if (
            not app.config.get("ALLOW_LEGACY_WRITES", False)
            and request.method in {"POST", "PUT", "PATCH", "DELETE"}
            and (
                request.path.startswith("/api/v1/procurement-requests")
                or (
                    request.path.startswith("/api/v1/attachments/")
                    and request.method == "DELETE"
                )
            )
        ):
            raise APIError(
                "舊版工單現為歷史唯讀；請從正式 PRD v1.0 工單中心建立新需求。舊批准不會自動沿用。",
                409,
                "LEGACY_READ_ONLY",
            )

    @app.errorhandler(APIError)
    def api_error(error: APIError):
        db.session.rollback()
        if not getattr(g, "v1_rejection_recorded", False) and getattr(g, "user", None):
            match = re.match(r"^/api/v1/work-orders/([a-f0-9]{32})(/|$)", request.path)
            if match:
                from .models.prd_v1 import WorkOrder
                from .services.prd_v1 import event

                order = db.session.get(WorkOrder, match.group(1))
                if order:
                    event(
                        order,
                        g.user,
                        "REJECTED",
                        {
                            "path": request.path,
                            "code": error.code,
                            "reason": error.message,
                        },
                    )
                    db.session.commit()
        return (
            jsonify(error={"code": error.code, "message": error.message}),
            error.status,
            {"Retry-After": str(error.retry_after)}
            if hasattr(error, "retry_after")
            else {},
        )

    @app.errorhandler(IntegrityError)
    def integrity_error(_error):
        db.session.rollback()
        return (
            jsonify(error={"code": "CONFLICT", "message": "資料衝突，請檢查後重試"}),
            409,
        )

    @app.errorhandler(StaleDataError)
    def stale_data_error(_error):
        db.session.rollback()
        return jsonify(
            error={"code": "STALE_REQUEST", "message": "資料已更新，請重新載入後操作"}
        ), 409

    @app.errorhandler(OperationalError)
    def sqlite_contention(error):
        if "locked" in str(error).lower() or "busy" in str(error).lower():
            db.session.rollback()
            return jsonify(
                error={
                    "code": "CONCURRENT_RETRY",
                    "message": "另一位同事正在更新，請重新載入後重試；本次操作未生效",
                    "request_id": getattr(g, "request_id", ""),
                }
            ), 409
        return unexpected_error(error)

    @app.errorhandler(HTTPException)
    def http_error(error: HTTPException):
        return (
            jsonify(error={"code": "HTTP_ERROR", "message": "無法處理此請求"}),
            error.code,
        )

    @app.errorhandler(Exception)
    def unexpected_error(error: Exception):
        db.session.rollback()
        app.logger.exception(
            "Unhandled request error request_id=%s", getattr(g, "request_id", "")
        )
        return (
            jsonify(
                error={
                    "code": "INTERNAL_ERROR",
                    "message": "系統暫時無法處理，請稍後再試",
                    "request_id": getattr(g, "request_id", ""),
                }
            ),
            500,
        )

    @app.after_request
    def security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["X-Request-ID"] = getattr(g, "request_id", "")
        if request.path.startswith("/api/") or response.mimetype == "text/html":
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/v1/health")
    def health():
        return jsonify(data={"status": "ok"})

    @app.get("/", defaults={"path": ""})
    @app.get("/<path:path>")
    def frontend(path: str):
        if path == "api" or path.startswith("api/"):
            raise APIError("找不到服務", 404, "NOT_FOUND")
        # Compiled assets and login must load without a session. Other HTML routes are protected by Flask.
        dist = PROJECT_ROOT / "frontend" / "dist"
        if path.startswith("assets/"):
            return send_from_directory(dist, path)
        known_paths = {
            "",
            "login",
            "account",
            "approvals",
            "po-associations",
            "supplier-directory",
            "procurement",
            "procurement/new",
            "work-orders",
            "work-orders/new",
            "work-configuration",
            "work-monitor",
            "work-file-review",
            "suppliers",
            "modules/inventory",
            "modules/quotations",
            "modules/approvals",
            "modules/purchases",
            "modules/arrivals",
            "modules/selection",
            "modules/returns",
            "modules/invoices",
            "modules/archive",
            "modules/materials",
            "modules/users",
            "modules/roles",
            "modules/settings",
            "modules/audit",
        }
        if path not in known_paths and not re.fullmatch(
            r"(procurement/\d+(/rfq|/edit|/order)?|work-orders/[a-f0-9]{32}(/form)?|workspaces/[a-z][a-z-]*)",
            path,
        ):
            raise APIError("找不到頁面", 404, "NOT_FOUND")
        if path != "login":
            try:
                user = authenticated_user()
            except APIError:
                from flask import redirect

                return redirect("/login")
            if user.must_change_password and path != "account":
                from flask import redirect

                return redirect("/account")
            if path.startswith("procurement") and not app.config.get(
                "ALLOW_LEGACY_WRITES", False
            ):
                from flask import redirect

                if "procurement.read" not in user.permission_codes:
                    raise APIError("沒有這項操作權限", 403, "FORBIDDEN")
                return redirect("/work-orders")
            permission = None if path == "account" else "dashboard.read"
            if (
                path in {"approvals", "po-associations"}
                or path.startswith("work-orders")
                or path.startswith("workspaces")
            ):
                permission = "procurement.read"
            elif path == "supplier-directory":
                permission = "admin.users"
            elif path.startswith("procurement"):
                permission = (
                    "rfq.read"
                    if path.endswith("/rfq")
                    else (
                        "procurement.write"
                        if path == "procurement/new" or path.endswith("/edit")
                        else "procurement.read"
                    )
                )
            elif path.startswith("suppliers"):
                permission = "suppliers.read"
            elif path.startswith("modules/"):
                if path in {
                    "modules/users",
                    "modules/roles",
                    "modules/settings",
                    "modules/audit",
                } and not any(role.code == "ADMIN" for role in user.roles):
                    raise APIError("沒有操作權限", 403, "FORBIDDEN")
            if permission and permission not in user.permission_codes:
                raise APIError("沒有操作權限", 403, "FORBIDDEN")
        if not (dist / "index.html").exists():
            raise APIError("尚未建立介面，請先完成前端建置", 503, "FRONTEND_NOT_BUILT")
        return send_from_directory(dist, "index.html")

    return app
