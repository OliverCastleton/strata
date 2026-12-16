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
    # The lines of the platforms' build scripts that Strata's logo step is placed by.
    (repo / "build.py").write_text("        )\n\n        # Substitute domains\n        x = 1\n")
    (repo / "scripts").mkdir()
    (repo / "scripts" / "shared.sh").write_text(
        'apply_patches() {\n\t\t"${_main_repo}/utils/patches.py" apply "${_src_dir}" "${_main_repo}/patches" "${_root}/patches"\n\t\ttouch x\n}\n')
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


def ungoogled_patches() -> Path | None:
    """ungoogled-chromium's patch folder: $STRATA_UGC, or the one in the pinned upstream/linux."""
    import os
    for candidate in (os.environ.get("STRATA_UGC"), ROOT / "upstream" / "linux" / "ungoogled-chromium"):
        if candidate and (Path(candidate) / "patches" / "series").is_file():
            return Path(candidate) / "patches"
    return None


def test_patches_apply_after_ungoogled_chromiums(tmp_path):
    """As in the real build: ungoogled-chromium's patches first (the parts that touch files Strata patches,
    which tests/fixtures holds), then Strata's series, with GNU patch's default fuzz but no fuzz used."""
    import re
    ugc = ungoogled_patches()
    fixtures = ROOT / "tests" / "fixtures" / "src"
    if ugc is None or not fixtures.exists():
        pytest.skip("needs ungoogled-chromium's patches (upstream/linux checked out, or STRATA_UGC=<its dir>)")
    src = tmp_path / "src"
    shutil.copytree(fixtures, src)
    have = {p.relative_to(src).as_posix() for p in src.rglob("*") if p.is_file()}
    for entry in overlay.read_series(ugc / "series"):
        parts = re.split(r"(?m)^(?=--- )", (ugc / entry).read_text(encoding="utf-8", errors="replace"))
        keep = [p for p in parts[1:] if (m := re.search(r"(?m)^\+\+\+ b/(\S+)", p)) and m.group(1) in have]
        if keep:
            r = subprocess.run(["patch", "-p1", "--forward", "--ignore-whitespace"], input="".join(keep),
                               cwd=src, capture_output=True, text=True)
            assert r.returncode == 0, f"ungoogled {entry}: {r.stdout}{r.stderr}"
    for entry in overlay.read_series(ROOT / "patches" / "series"):
        r = subprocess.run(["patch", "-p1", "--forward", "--ignore-whitespace", "-i", str(ROOT / "patches" / entry)],
                           cwd=src, capture_output=True, text=True)
        assert r.returncode == 0, f"{entry} after ungoogled-chromium's patches: {r.stdout}{r.stderr}"
        assert "fuzz" not in r.stdout, f"{entry} applies only with fuzz after ungoogled-chromium's: {r.stdout}"

@pytest.mark.parametrize("platform,flags,script", [("windows", "flags.windows.gn", "build.py"), ("linux", "flags.linux.gn", "scripts/shared.sh")])
def test_overlay_adds_the_logo_step_once(tmp_path, platform, flags, script):
    repo = make_platform(tmp_path, flags)
    overlay.overlay(platform, repo)
    overlay.overlay(platform, repo)
    text = (repo / script).read_text()
    assert text.count("brand_icons.py") == 1
    lines = text.splitlines()
    step = next(i for i, l in enumerate(lines) if "brand_icons.py" in l)
    if platform == "windows":
        assert lines.index("        # Substitute domains") > step
    else:
        assert "utils/patches.py" in lines[step - 1] and lines[step + 1] == "\t\ttouch x"
    assert (repo / "strata" / "scripts" / "brand_icons.py").is_file()
    assert (repo / "strata" / "design" / "icons" / "chromium" / "chromium" / "win" / "chromium.ico").is_file()


def test_overlay_stops_when_the_build_script_changed(tmp_path):
    repo = make_platform(tmp_path, "flags.linux.gn")
    (repo / "scripts" / "shared.sh").write_text("apply_patches() { something else; }\n")
    with pytest.raises(RuntimeError, match="ICON_HOOKS"):
        overlay.overlay("linux", repo)


def test_logo_step_matches_the_pinned_upstreams():
    """The anchors exist in the checked-out platform repos (skipped where upstream/ is not checked out)."""
    for platform, (name, anchor, _) in overlay.ICON_HOOKS.items():
        path = ROOT / "upstream" / platform / name
        if not path.is_file():
            pytest.skip("upstream submodules are not checked out here")
        assert path.read_text(encoding="utf-8").count(anchor) == 1, path
