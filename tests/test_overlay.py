import importlib.util
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("overlay", ROOT / "scripts" / "overlay.py")
overlay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(overlay)


def make_platform(tmp_path: Path, flags_name: str) -> Path:
    repo = tmp_path / "platform"
    (repo / "patches").mkdir(parents=True)
    (repo / "patches" / "series").write_text("ungoogled-chromium/windows/foo.patch\n")
    (repo / flags_name).write_text("is_official_build=true\n")
    return repo


@pytest.mark.parametrize("platform,flags", [("windows", "flags.windows.gn"), ("linux", "flags.linux.gn")])
def test_overlay_copies_patches_and_appends_series(tmp_path, platform, flags):
    repo = make_platform(tmp_path, flags)
    overlay.overlay(platform, repo)
    series = (repo / "patches" / "series").read_text().splitlines()
    assert series[0] == "ungoogled-chromium/windows/foo.patch"
    for entry in overlay.read_series(ROOT / "patches" / "series"):
        assert entry in series
        assert (repo / "patches" / entry).read_bytes() == (ROOT / "patches" / entry).read_bytes()
    assert overlay.MARKER in (repo / flags).read_text()


def test_overlay_is_idempotent(tmp_path):
    repo = make_platform(tmp_path, "flags.linux.gn")
    overlay.overlay("linux", repo)
    first = (repo / "patches" / "series").read_text()
    overlay.overlay("linux", repo)
    assert (repo / "patches" / "series").read_text() == first
    assert (repo / "flags.linux.gn").read_text().count(overlay.MARKER) == 1


def test_overlay_rejects_non_platform_dir(tmp_path):
    with pytest.raises(FileNotFoundError):
        overlay.overlay("linux", tmp_path)


def test_patches_apply_to_pristine_files(tmp_path):
    """The Strata series must apply in order with patch -p1 to the files in tests/fixtures (a later patch may
    change files an earlier one created)."""
    fixtures = ROOT / "tests" / "fixtures" / "src"
    if not fixtures.exists():
        pytest.skip("no fixtures")
    src = tmp_path / "src"
    shutil.copytree(fixtures, src)
    for entry in overlay.read_series(ROOT / "patches" / "series"):
        r = subprocess.run(["patch", "-p1", "--forward", "-i", str(ROOT / "patches" / entry)],
                           cwd=src, capture_output=True, text=True)
        assert r.returncode == 0, f"{entry}: {r.stdout}{r.stderr}"


def test_check_patches_passes():
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "check_patches.py")], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout
