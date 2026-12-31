"""Code quality tests ported from cookiecutter-pypackage conventions."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
APP_DIR = REPO_ROOT / "backend" / "app"


def _run_tool(cmd: list[str]) -> None:
    proc = subprocess.run(cmd, cwd=str(REPO_ROOT), capture_output=True, text=True)
    if proc.returncode != 0:
        raise AssertionError(f"Command failed: {' '.join(cmd)}\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")


@pytest.mark.quality
def test_flake8() -> None:
    """Ensure backend/app passes flake8 with setup.cfg rules."""
    _run_tool([sys.executable, "-m", "flake8", "--config=setup.cfg", str(APP_DIR)])


@pytest.mark.quality
def test_ruff() -> None:
    """Ensure backend passes ruff lint checks."""
    _run_tool([sys.executable, "-m", "ruff", "check", "backend"])
