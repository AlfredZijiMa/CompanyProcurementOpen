"""Optional one-command setup using only Python's standard library."""

import os
from pathlib import Path
import shutil
import subprocess
import venv

ROOT = Path(__file__).resolve().parents[1]


def setup() -> None:
    """Install the demo locally and run the normal launcher in its environment."""
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("Install Node.js with npm, then retry python app.py --setup.")

    environment = ROOT / ".venv"
    python = environment / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.is_file():
        print("Creating a virtual environment in .venv", flush=True)
        venv.create(environment, with_pip=True)

    commands = [
        ([str(python), "-m", "pip", "install", "-r", "backend/requirements.txt"], ROOT),
        ([npm, "ci", "--no-fund", "--no-audit"], ROOT / "frontend"),
        ([npm, "run", "build"], ROOT / "frontend"),
    ]
    for args, directory in commands:
        try:
            subprocess.run(args, cwd=directory, check=True)
        except subprocess.CalledProcessError as error:
            raise SystemExit(error.returncode) from None

    # Start with the same app.py settings. Normal restarts do not install anything.
    os.execv(str(python), [str(python), str(ROOT / "app.py")])
