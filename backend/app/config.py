"""Project-local storage. Never inherit another application's connection string."""

import os
import secrets
from datetime import timedelta
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
INSTANCE = PROJECT_ROOT / "instance"
DEMO_DIR = INSTANCE / "facet"
DATABASE = DEMO_DIR / "procurement.db"
# A SQLite file header marker, independent of the business schema.
APPLICATION_ID = 0x46435431  # FCT1


def check_local_path(path: Path) -> None:
    if path.resolve() != path or (path.is_file() and path.stat().st_nlink > 1):
        raise RuntimeError(f"Refusing linked storage at {path}")


def verify_database(directory: Path = DEMO_DIR) -> None:
    database = directory / DATABASE.name
    check_local_path(database)
    if not database.is_file():
        raise RuntimeError("Demo database missing. Run python demo.py first.")
    with database.open("rb") as stream:
        header = stream.read(72)
    if (
        header[:16] != b"SQLite format 3\0"
        or int.from_bytes(header[68:72], "big") != APPLICATION_ID
    ):
        raise RuntimeError(
            "Unrecognized database. FACET only opens its generated demo."
        )


def configuration(*, testing: bool = False) -> dict:
    for path in (
        INSTANCE,
        DEMO_DIR,
        DATABASE,
        DEMO_DIR / "attachments",
        DEMO_DIR / "session.key",
    ):
        check_local_path(path)
    key_file = DEMO_DIR / "session.key"
    production = os.getenv("FACET_ENV") == "production"
    if testing:
        secret = secrets.token_hex(32)
    else:
        secret = os.getenv("FACET_SECRET_KEY")
        if not secret:
            secret = (
                key_file.read_text("ascii").strip()
                if key_file.is_file()
                else secrets.token_hex(32)
            )
    if len(secret) < 32:
        raise RuntimeError("FACET requires a session secret of at least 32 characters.")
    return {
        "SECRET_KEY": secret,
        "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:"
        if testing
        else f"sqlite:///{DATABASE.as_posix()}",
        "SQLALCHEMY_TRACK_MODIFICATIONS": False,
        "ATTACHMENT_DIR": str(DEMO_DIR / "attachments"),
        "SESSION_COOKIE_NAME": "facet_session",
        "SESSION_COOKIE_HTTPONLY": True,
        "SESSION_COOKIE_SAMESITE": "Lax",
        "SESSION_COOKIE_SECURE": os.getenv("FACET_COOKIE_SECURE", "false").lower()
        == "true",
        "PERMANENT_SESSION_LIFETIME": timedelta(hours=8),
        "MAX_CONTENT_LENGTH": 34 * 1024 * 1024,
        "ALLOW_LEGACY_WRITES": False,
        "SIMPLIFIED_BILLING": True,
        "BUYER_SETTLEMENT": True,
        "PRODUCTION": production,
    }
