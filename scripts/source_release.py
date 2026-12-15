"""Check a Git working tree for demo-only artifacts and optionally package its source."""

import argparse
import re
import subprocess
import sys
import unicodedata
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "outputs" / "facet-source.zip"
PRIVATE_DIRS = {
    ".git",
    ".idea",
    ".venv",
    "node_modules",
    "dist",
    "instance",
    "uploads",
    "attachments",
    "backups",
    "logs",
    "outputs",
    "reports",
    "tmp",
    "__pycache__",
}
PRIVATE_SUFFIXES = {
    ".db",
    ".db-journal",
    ".db-shm",
    ".db-wal",
    ".sqlite",
    ".sqlite3",
    ".sqlite-journal",
    ".sqlite-shm",
    ".sqlite-wal",
    ".sqlite3-journal",
    ".sqlite3-shm",
    ".sqlite3-wal",
    ".sql",
    ".dump",
    ".csv",
    ".xls",
    ".xlsx",
    ".xlsm",
    ".pdf",
    ".docx",
    ".zip",
    ".log",
    ".pem",
    ".key",
    ".p12",
    ".pfx",
    ".bak",
    ".pyc",
}
PATTERNS = {
    "phone or fax contact": re.compile(
        r"(?i)(?:\b(?:tel(?:ephone)?|fax|phone|mobile|whatsapp)\b|電話|电话|傳真|传真|手机|手機)"
        r"\s*[:=]?\s*\+?\(?\d(?:[ .()/\-]*\d){6,}"
    ),
    "international phone number": re.compile(
        r"(?<![\w.])(?:\+|00)?(?:852|853|86|886)[ .()\-]+\d(?:[ .()\-]*\d){6,}"
    ),
    "email address": re.compile(
        r"(?i)\b[\w.+-]+@(?!example\.(?:com|org|net)\b|[\w.-]+\.invalid\b)[\w.-]+\.[a-z]{2,}\b"
    ),
    "private key": re.compile(r"-----BEGIN (?:\w+ )?PRIVATE KEY-----"),
    "credential literal": re.compile(
        r"""(?i)\b(?:password|secret_key|api_key|access_token)['"]?\s*[:=]\s*['"][^'"\r\n]{8,}['"]"""
    ),
    "local account path": re.compile(
        r"(?i)(?:[a-z]:[\\/]+users[\\/]+|/(?:Users|home)/)[\w.-]+"
    ),
    "database credentials": re.compile(
        r"(?i)\b(?:postgres(?:ql)?|mysql|mssql)://[^/\s]+:[^/\s]+@"
    ),
    "access token": re.compile(
        r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[A-Z0-9]{16})\b"
    ),
}


def check_file(name: str, data: bytes) -> str | None:
    path = PurePosixPath(name.replace("\\", "/").casefold())
    if path.is_absolute() or ".." in path.parts or ":" in str(path):
        return "invalid source path"
    if set(path.parts) & PRIVATE_DIRS or any(
        part.startswith(".env") for part in path.parts
    ):
        return "runtime or local configuration"
    if path.suffix in PRIVATE_SUFFIXES or path.name.endswith("-password.txt"):
        return "private file type"
    if data.startswith(b"SQLite format 3\0"):
        return "SQLite database"
    if path.parent == PurePosixPath("docs/images") and path.suffix in {".jpg", ".png"}:
        # Check the container before allowing an otherwise opaque screenshot.
        # The contents still need a visual review before publication.
        header, trailer = {
            ".png": (b"\x89PNG\r\n\x1a\n", b"IEND\xaeB\x60\x82"),
            ".jpg": (b"\xff\xd8\xff", b"\xff\xd9"),
        }[path.suffix]
        if data.startswith(header) and data.endswith(trailer):
            return None
        return "invalid screenshot"
    try:
        source = unicodedata.normalize("NFKC", data.decode("utf-8"))
    except UnicodeDecodeError:
        return "unexpected binary file"
    if "\0" in source:
        return "unexpected binary file"
    return next(
        (reason for reason, regex in PATTERNS.items() if regex.search(source)), None
    )


def collect() -> dict[str, bytes]:
    names = (
        subprocess.check_output(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
            cwd=ROOT,
        )
        .decode("utf-8")
        .split("\0")
    )
    files = {}
    errors = []
    for name in sorted(set(names) - {""}):
        path = ROOT / name
        if path.resolve() != path or not path.is_file() or path.stat().st_nlink != 1:
            errors.append(f"{name} is missing or linked")
            continue
        data = path.read_bytes()
        reason = check_file(name, data)
        if reason:
            errors.append(f"{name} contains {reason}")
        else:
            files[name] = data
    if errors:
        sys.exit("\n".join(errors))
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--zip", action="store_true", help="write outputs/facet-source.zip"
    )
    args = parser.parse_args()
    files = collect()
    print(f"Checked {len(files)} files in the Git working tree.")
    if args.zip:
        ARCHIVE.parent.mkdir(exist_ok=True)
        if ARCHIVE.resolve() != ARCHIVE:
            sys.exit("Refusing to write to a linked output path.")
        # Never truncate a previous release while writing a new one.
        with TemporaryDirectory(dir=ARCHIVE.parent) as directory:
            draft = Path(directory) / ARCHIVE.name
            with ZipFile(draft, "w") as archive:
                for name, data in files.items():
                    entry = ZipInfo("facet/" + name)
                    entry.create_system = 3
                    entry.external_attr = 0o100644 << 16
                    archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
            draft.replace(ARCHIVE)
        print(f"Created {ARCHIVE.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
