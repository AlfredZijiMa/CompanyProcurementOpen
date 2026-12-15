"""All tests run against generated, disposable SQLite files."""

from shutil import copyfile

import pytest

from backend.app import create_app
from backend.app.config import DATABASE
from backend.app.extensions import db
from backend.showcase import DemoSessions
from demo import build_demo


@pytest.fixture(scope="session")
def generated(tmp_path_factory):
    directory = tmp_path_factory.mktemp("generated")
    build_demo(directory)
    return directory


@pytest.fixture()
def app(tmp_path, generated):
    path = copyfile(generated / DATABASE.name, tmp_path / "cases.db")
    app = create_app(
        {
            "TESTING": True,
            "RUNTIME_LOGGING": False,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///" + path.as_posix(),
            "ATTACHMENT_DIR": str(tmp_path / "attachments"),
        }
    )
    yield app
    with app.app_context():
        db.session.remove()
        db.engine.dispose()


@pytest.fixture()
def api(app, generated):
    return DemoSessions(
        app,
        (generated / "demo-password.txt").read_text(),
        (generated / "admin-password.txt").read_text(),
    )
