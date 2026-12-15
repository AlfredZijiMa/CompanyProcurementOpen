"""Integration checks for schema, isolation and role-specific work orders."""

import sqlite3
from uuid import uuid4

import pytest
from sqlalchemy import func, inspect

from backend.app import create_app
from backend.app.config import DATABASE, DEMO_DIR, configuration, verify_database
from backend.app.extensions import db
from backend.app.models import Supplier, SupplierDirectory, User, UserSession, WorkOrder
from backend.app.services.inquiries import KIND
from backend.run import browser_urls, main
from demo import build_demo


def test_demo_is_local(monkeypatch, tmp_path):
    external = tmp_path / "unrelated.db"
    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + external.as_posix())
    monkeypatch.setenv("FLASK_ENV", "production")
    monkeypatch.setenv("SECRET_KEY", "unrelated")
    settings = configuration()
    assert settings["SQLALCHEMY_DATABASE_URI"] == "sqlite:///" + DATABASE.as_posix()
    assert settings["SECRET_KEY"] != "unrelated"
    assert settings["SESSION_COOKIE_NAME"] == "facet_session"
    assert settings["ATTACHMENT_DIR"] == str(DEMO_DIR / "attachments")
    assert not external.exists()


def test_refuse_unrecognized_files(tmp_path):
    path = tmp_path / DATABASE.name
    with pytest.raises(RuntimeError, match="missing"):
        verify_database(tmp_path)
    connection = sqlite3.connect(path)
    try:
        connection.execute("CREATE TABLE unrelated (value TEXT)")
    finally:
        connection.close()
    before = path.read_bytes()
    with pytest.raises(RuntimeError, match="Unrecognized"):
        verify_database(tmp_path)
    assert path.read_bytes() == before


def test_lan_and_loopback(monkeypatch):
    monkeypatch.setattr(
        "socket.getaddrinfo",
        lambda *args: [
            (None, None, None, None, (address, 5432))
            for address in [
                "192.168.1.8",
                "192.168.1.8",
                "169.254.1.1",
                "127.0.0.1",
                "198.18.0.1",
                "203.0.113.10",
            ]
        ],
    )
    assert browser_urls("0.0.0.0", 5432) == [
        "http://127.0.0.1:5432",
        "http://192.168.1.8:5432",
    ]
    assert browser_urls("127.0.0.1", 5000) == ["http://127.0.0.1:5000"]


def test_generated_database(app, generated):
    verify_database(generated)
    with app.app_context():
        assert set(inspect(db.engine).get_table_names()) == {
            *db.metadata.tables,
            "alembic_version",
        }
        assert (
            db.session.connection().exec_driver_sql("PRAGMA foreign_key_check").all()
            == []
        )
        for model, expected in [
            (User, 18),
            (Supplier, 3),
            (SupplierDirectory, 3),
            (WorkOrder, 11),
            (UserSession, 0),
        ]:
            assert (
                db.session.scalar(db.select(func.count()).select_from(model))
                == expected
            )
        assert all(
            u.username.startswith("demo_") for u in db.session.scalars(db.select(User))
        )
        assert all(
            s.name.startswith("Demo ")
            for s in db.session.scalars(db.select(SupplierDirectory))
        )
        for order in db.session.scalars(db.select(WorkOrder)):
            assert order.source_reference.startswith("DEMO-")
            assert order.data["flow_kind"] == KIND
        assert (generated / "admin-password.txt").read_bytes() != (
            generated / "demo-password.txt"
        ).read_bytes()


def test_anonymous_session_and_protected_routes(app):
    client = app.test_client()
    assert client.get("/api/v1/auth/me?optional=1").json["data"] is None
    assert client.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/work-orders").status_code == 401
    assert client.get("/api/v1/health").status_code == 200
    assert client.get("/instance/facet/demo-password.txt").status_code == 404
    assert client.get("/instance/facet/procurement.db").status_code == 404


def test_workspaces_and_access(api):
    client, _ = api.session("requester")
    tasks = client.get("/api/v1/work-tasks").json["data"]["items"]
    assert {"DEMO-002", "DEMO-003", "DEMO-004"} <= {
        row["source_reference"] for row in tasks
    }
    assert client.get("/api/v1/work-configuration").status_code == 403
    assert client.get("/api/v1/supplier-directory").status_code == 403
    assert (
        client.post("/api/v1/work-inquiries", json={}).json["error"]["code"]
        == "CSRF_FAILED"
    )
    admin, token = api.session("admin")
    assert admin.get("/api/v1/supplier-directory").json["data"]["total"] == 3
    assert admin.get("/api/v1/work-configuration").status_code == 200
    response = admin.post(
        "/api/v1/work-inquiries",
        json={"expected_version": 0},
        headers={
            "X-CSRF-Token": token,
            "Idempotency-Key": uuid4().hex,
        },
    )
    assert response.status_code == 403


def test_mine_report_and_completed_order(app, api):
    client, _ = api.session("requester")
    with app.app_context():
        order = db.session.scalar(
            db.select(WorkOrder).filter_by(source_reference="DEMO-011")
        )
        assert order.status == "CLOSED_PURCHASE"
        oid = order.id
    data = api.read("requester", oid)
    assert data["archived"] and data["inquiry"]["billing"]["can_acknowledge"]
    summary = client.get(
        f"/api/v1/work-inquiries/{oid}/procurement-summary.html?paper=1"
    )
    assert summary.status_code == 200
    printed = summary.get_data(as_text=True)
    assert "FACET FINE JEWELLERY" in printed
    assert "TEL:" not in printed and "FAX:" not in printed
    for text in ["DEMO-011", "INV-DEMO-011", "D9801"]:
        assert text in summary.get_data(as_text=True)
    report = client.get("/api/v1/work-report.csv?scope=mine&archived=true")
    assert report.status_code == 200 and b"DEMO-011" in report.data


def test_replayed_submit_and_stale_revision(app, api):
    with app.app_context():
        order = db.session.scalar(
            db.select(WorkOrder).filter_by(source_reference="DEMO-001")
        )
        path = f"/api/v1/work-inquiries/{order.id}/submit"
        original = {"expected_version": order.version}
    client, token = api.session("requester")
    headers = {"X-CSRF-Token": token, "Idempotency-Key": uuid4().hex}
    sent = client.post(path, json=original, headers=headers)
    assert sent.status_code == 200
    assert sent.json["data"]["status"] == "INQUIRY"
    assert client.post(path, json=original, headers=headers).json == sent.json
    headers["Idempotency-Key"] = uuid4().hex
    stale = client.post(path, json=original, headers=headers)
    assert (
        stale.status_code == 409 and stale.json["error"]["code"] == "STALE_WORK_ORDER"
    )


def test_generation_never_overwrites_existing_files(tmp_path):
    original = tmp_path / DATABASE.name
    original.write_bytes(b"sentinel")
    with pytest.raises(FileExistsError, match="empty"):
        build_demo(tmp_path)
    assert original.read_bytes() == b"sentinel"


@pytest.mark.parametrize("port", [None, "5000", True, -1, 0, 65536])
def test_invalid_port_fails_before_startup(port):
    with pytest.raises(SystemExit, match="PORT in app.py"):
        main("127.0.0.1", port)


def test_hard_link_is_refused(tmp_path):
    target = tmp_path / "another-file"
    target.write_bytes(b"sentinel")
    link = tmp_path / DATABASE.name
    try:
        link.hardlink_to(target)
    except OSError:
        pytest.skip("Filesystem does not support hard links.")
    with pytest.raises(RuntimeError, match="linked storage"):
        verify_database(tmp_path)
    assert target.read_bytes() == b"sentinel"


def test_alternate_database_requires_test_mode(tmp_path):
    database = tmp_path / "external.db"
    with pytest.raises(RuntimeError, match="Alternate storage"):
        create_app(
            {
                "RUNTIME_LOGGING": False,
                "SQLALCHEMY_DATABASE_URI": "sqlite:///" + database.as_posix(),
            }
        )
    assert not database.exists()


def test_implicit_test_database_is_in_memory(monkeypatch):
    monkeypatch.setenv("FACET_SECRET_KEY", "unused")
    settings = configuration(testing=True)
    assert settings["SQLALCHEMY_DATABASE_URI"] == "sqlite:///:memory:"
    assert settings["SECRET_KEY"] != "unused"


def test_logout_revokes_the_demo_session(app, api):
    client, csrf = api.session("requester")
    key = app.config["SESSION_COOKIE_NAME"]
    assert key == "facet_session" and client.get_cookie("session") is None
    second_tab = app.test_client()
    second_tab.set_cookie(key, client.get_cookie(key).value)
    assert second_tab.get("/api/v1/auth/me").status_code == 200
    assert (
        client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf}).status_code
        == 200
    )
    assert second_tab.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/auth/me?optional=1").json["data"] is None
