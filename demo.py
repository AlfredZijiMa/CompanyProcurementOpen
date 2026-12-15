"""Generate an isolated local demonstration through the application API."""

import os
import sqlite3
import secrets
from pathlib import Path
from tempfile import TemporaryDirectory

from flask_migrate import upgrade
from backend.app import create_app
from backend.app.cli import init_reference_data
from backend.app.extensions import db
from backend.app.models import User, Role, Supplier, UserSession
from backend.app.config import (
    APPLICATION_ID,
    DATABASE,
    DEMO_DIR,
    PROJECT_ROOT,
    check_local_path,
    verify_database,
)
from backend.showcase import DemoSessions, SUPPLIERS, create_examples


ROLE_LABELS = {
    "py": "Puyun",
    "gf": "Gem Factory",
    "hkroom": "HK Room",
    "buyer": "Gem Buyer",
    "diamond": "Diamond Buyer",
    "crystal": "Crystal Buyer",
    "final": "Reviewer",
    "boss": "Director",
    "outsider": "Unassigned",
}


def populate(app, password, admin_password):
    assignments = {
        "requester": [("ROOM", "LF"), ("REQUESTER", "LF")],
        "gf": [("ROOM", "GEM_FACTORY"), ("INTERNAL_TRANSFER", "GEM_FACTORY")],
        "py": [("ROOM", "PY")],
        "hkroom": [("ROOM", "HK")],
        "buyer": [("BUYER_GEMS", "")],
        "crystal": [("BUYER_CRYSTAL", "")],
        "diamond": [("BUYER_DIAMOND", "")],
        "boss": [("BOSS_APPROVER", "")],
        "final": [("FINAL_APPROVER", "")],
        "warehouse": [("WAREHOUSE_CLERK", "LF")],
        "returner": [("RETURN_LF", "LF")],
        "receiver": [("INVOICE_RECEIVER", "")],
        "transfer": [("INVOICE_TRANSFER", "")],
        "uploader": [("INVOICE_UPLOADER", "")],
        "verifier": [("INVOICE_VERIFIER", "")],
        "closer": [("HK_CLOSER", "")],
        "outsider": [],
    }
    ids = {}
    with app.app_context():
        init_reference_data()
        for name in ["admin", *assignments]:
            code = "ADMIN" if name == "admin" else "WORK_USER"
            role = db.session.scalar(db.select(Role).filter_by(code=code))
            user = User(
                username="demo_" + name,
                display_name="Demo " + ROLE_LABELS.get(name, name.title()),
                roles=[role],
            )
            user.set_password(admin_password if name == "admin" else password)
            db.session.add(user)
            db.session.flush()
            ids[name] = user.id
        for name in SUPPLIERS:
            db.session.add(
                Supplier(
                    name=name,
                    english_name=name,
                    english_contact_person="Example Contact",
                    remarks="Synthetic data",
                )
            )
        db.session.commit()

    policy = {
        "coefficient": "0.85",
        "currency_precision": 2,
        "reminder_days": 7,
        "max_file_mb": 8,
        "buyer_routes": {
            "BUYER_GEMS": ids["buyer"],
            "BUYER_CRYSTAL": ids["crystal"],
            "BUYER_DIAMOND": ids["diamond"],
        },
        "boss_id": ids["boss"],
        "final_id": ids["final"],
        "hk_closer_id": ids["closer"],
    }
    binds = [
        {"user_id": ids[name], "role": role, "room": room}
        for name, rs in assignments.items()
        for role, room in rs
    ]
    api = DemoSessions(app, password, admin_password)
    api.post(
        "admin", "work-configuration", expected_version=0, policy=policy, bindings=binds
    )
    create_examples(api)
    with app.app_context():
        # Keep the synthetic audit trail but invalidate all generator sessions.
        db.session.execute(db.delete(UserSession))
        db.session.commit()


def _write_secret(path, value):
    with path.open("x", encoding="ascii") as file:
        os.chmod(path, 0o600)
        file.write(value)


def build_demo(directory: Path):
    """Only called on a newly created temporary directory."""
    check_local_path(directory)
    if any(directory.iterdir()):
        raise FileExistsError("Demo generation requires an empty directory.")
    path = directory / DATABASE.name
    password = secrets.token_urlsafe(18)
    admin_password = secrets.token_urlsafe(18)
    key = secrets.token_hex(32)
    app = create_app(
        {
            "TESTING": True,
            "RUNTIME_LOGGING": False,
            "SECRET_KEY": key,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///" + path.as_posix(),
            "ATTACHMENT_DIR": str(directory / "attachments"),
        }
    )
    with app.app_context():
        try:
            upgrade(directory=str(PROJECT_ROOT / "backend" / "migrations"))
            populate(app, password, admin_password)
        finally:
            db.session.remove()
            db.engine.dispose()
    connection = sqlite3.connect(path)
    try:
        connection.execute(f"PRAGMA application_id = {APPLICATION_ID}")
        if connection.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("Invalid references in the generated demo.")
        if connection.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise RuntimeError("Database integrity check failed.")
    finally:
        connection.close()
    verify_database(directory)
    _write_secret(directory / "demo-password.txt", password)
    _write_secret(directory / "admin-password.txt", admin_password)
    _write_secret(directory / "session.key", key)


def ensure_demo():
    """Publish one complete instance or leave the workspace untouched."""
    check_local_path(DEMO_DIR)
    if DEMO_DIR.exists():
        verify_database()
        return
    from dotenv import load_dotenv

    load_dotenv(PROJECT_ROOT / ".env")
    if os.getenv("FACET_ENV") == "production":
        raise RuntimeError("Automatic demo setup is disabled in production.")
    print("Creating fictional work orders and accounts...", flush=True)
    DEMO_DIR.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=DEMO_DIR.parent) as temp:
        staging = Path(temp) / "facet"
        staging.mkdir(mode=0o700)
        build_demo(staging)
        staging.rename(DEMO_DIR)
    print(
        "Demo ready. Sign in as demo_requester with instance/facet/demo-password.txt.",
        flush=True,
    )


if __name__ == "__main__":
    ensure_demo()
