"""Prevent accidental inclusion of local data when making source bundles."""

import pytest

from scripts.source_release import check_file


@pytest.mark.parametrize(
    "filename",
    [
        "instance/facet/procurement.db",
        "backend/.env.production",
        "config/session.key",
        "docs/receipt.xlsx",
        "local/demo-password.txt",
        "tmp/debug.txt",
        "uploads/photo.jpg",
        "Logs/application.txt",
        "backup/records.sqlite3-wal",
        ".env.local/settings",
        r"Instance\Facet\notes.txt",
        "../private.txt",
        "/local.txt",
        "docs/images/disguised.png",
        "docs/images/disguised.jpg",
    ],
)
def test_private_files_are_rejected(filename):
    assert check_file(filename, b"sample")


def test_database_with_a_misleading_extension_is_rejected():
    assert check_file("notes.txt", b"SQLite format 3\0") == "SQLite database"


@pytest.mark.parametrize("label", ["Tel", "FAX", "電話", "手机"])
def test_contacts_cannot_be_published_in_templates(label):
    digits = "0000" + "-" + "0000"
    html = f"<small>{label}：{digits}</small>".encode()
    assert check_file("form.html", html) == "phone or fax contact"


def test_documentation_can_reference_a_password_path():
    assert check_file("README.md", b"Use instance/facet/demo-password.txt") is None
