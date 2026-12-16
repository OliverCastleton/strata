import importlib.util
import shutil
import sys
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("strata_dev", ROOT / "scripts" / "strata_dev.py")
sd = importlib.util.module_from_spec(spec)
sys.modules["strata_dev"] = sd  # dataclasses look the module up
spec.loader.exec_module(sd)

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="needs git")


def write(p: Path, text: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8", newline="\n")


def make_strata(tmp: Path, patches: dict[str, str]) -> Path:
    strata = tmp / "strata"
    write(strata / "patches" / "series", "# test series\n" + "".join(e + "\n" for e in patches))
    for entry, text in patches.items():
        write(strata / "patches" / entry, text)
    return strata


A = "one\ntwo\nthree\n"
P1 = """--- a/x/a.txt
+++ b/x/a.txt
@@ -1,3 +1,3 @@
 one
-two
+TWO
 three
"""
P2 = """--- /dev/null
+++ b/x/new.txt
@@ -0,0 +1 @@
+made by p2
--- a/x/a.txt
+++ b/x/a.txt
@@ -1,3 +1,4 @@
 one
 TWO
 three
+four
"""


def test_patch_touches():
    t = sd.patch_touches(P2)
    assert [(x.path, x.created, x.deleted) for x in t] == [("x/new.txt", True, False), ("x/a.txt", False, False)]


def test_init_on_patched_tree_then_edit_commit_export(tmp_path):
    strata = make_strata(tmp_path, {"s/p1.patch": P1, "s/p2.patch": P2})
    src = tmp_path / "build" / "src"
    write(src / "x" / "a.txt", "one\nTWO\nthree\nfour\n")
    write(src / "x" / "new.txt", "made by p2\n")
    write(src / "untouched.txt", "chromium\n")
    q = sd.Queue(src, strata)
    q.init(applied=True)
    assert [e for _, e in q.commits()] == ["s/p1.patch", "s/p2.patch"]
    assert (src / "x" / "a.txt").read_text() == "one\nTWO\nthree\nfour\n"
    assert q.git("show", "base:x/a.txt") == A
    assert "untouched.txt" not in q.git("ls-files")

    # Change what p1 does: a later patch (p2) must be replayed on top.
    write(src / "x" / "a.txt", "ONE\nTWO\nthree\nfour\n")
    assert "later patches replayed" in q.commit_into("s/p1.patch", [])
    assert (src / "x" / "a.txt").read_text() == "ONE\nTWO\nthree\nfour\n"
    notes = q.export()
    assert "wrote patches/s/p1.patch" in notes
    p1 = (strata / "patches" / "s" / "p1.patch").read_text()
    assert "-one\n-two\n+ONE\n+TWO\n" in p1 and p1.startswith("--- a/x/a.txt\n+++ b/x/a.txt\n")
    assert "diff --git" not in p1 and "index " not in p1
    p2 = (strata / "patches" / "s" / "p2.patch").read_text()  # its context changed, its effect did not
    assert "+++ b/x/new.txt" in p2 and " ONE\n TWO\n three\n+four\n" in p2
    assert q.export() == ["patches/ already matches the queue"]


def test_new_patch_is_appended_to_series(tmp_path):
    strata = make_strata(tmp_path, {"s/p1.patch": P1})
    src = tmp_path / "src"
    write(src / "x" / "a.txt", A)
    q = sd.Queue(src, strata, tmp_path / "q.git")
    q.init(applied=False)
    write(src / "y" / "host.cc", "// new\n")
    assert q.commit_into("s/host.patch", ["y/host.cc"]).startswith("new patch")
    q.export()
    assert sd.read_series(strata) == ["s/p1.patch", "s/host.patch"]
    assert (strata / "patches" / "series").read_text().startswith("# test series\n")
    assert "+++ b/y/host.cc" in (strata / "patches" / "s" / "host.patch").read_text()


def test_sync_moves_tree_to_new_series(tmp_path):
    strata = make_strata(tmp_path, {"s/p1.patch": P1, "s/p2.patch": P2})
    src = tmp_path / "src"
    write(src / "x" / "a.txt", A)
    write(src / "z.txt", "zed\n")
    q = sd.Queue(src, strata)
    q.init(applied=False)
    # The Strata repo moves on: p2 dropped, p3 touches a file nothing tracked before.
    (strata / "patches" / "s" / "p2.patch").unlink()
    write(strata / "patches" / "s" / "p3.patch", "--- a/z.txt\n+++ b/z.txt\n@@ -1 +1 @@\n-zed\n+ZED\n")
    write(strata / "patches" / "series", "s/p1.patch\ns/p3.patch\n")
    assert q.sync() == ["s/p1.patch", "s/p3.patch"]
    assert (src / "x" / "a.txt").read_text() == "one\nTWO\nthree\n"
    assert not (src / "x" / "new.txt").exists()
    assert (src / "z.txt").read_text() == "ZED\n"
    assert "work-prev" in q.git("branch")


def test_sync_refuses_uncommitted_changes(tmp_path):
    strata = make_strata(tmp_path, {"s/p1.patch": P1})
    src = tmp_path / "src"
    write(src / "x" / "a.txt", A)
    q = sd.Queue(src, strata)
    q.init(applied=False)
    write(src / "x" / "a.txt", "edited\n")
    with pytest.raises(sd.DevError, match="uncommitted"):
        q.sync()


def test_init_restores_tree_when_patches_not_applied(tmp_path):
    strata = make_strata(tmp_path, {"s/p1.patch": P1, "s/p2.patch": P2})
    src = tmp_path / "src"
    write(src / "x" / "a.txt", "one\nTWO\nthree\nfour\n")  # p2's new file missing: p2 is not applied
    q = sd.Queue(src, strata)
    with pytest.raises(sd.DevError, match="as it was"):
        q.init(applied=True)
    assert (src / "x" / "a.txt").read_text() == "one\nTWO\nthree\nfour\n"


def test_real_series_round_trips_on_fixtures(tmp_path):
    """Every Strata patch applies in order to the pristine fixtures, and export reproduces it."""
    src = tmp_path / "src"
    shutil.copytree(ROOT / "tests" / "fixtures" / "src", src)
    strata = tmp_path / "strata"
    shutil.copytree(ROOT / "patches", strata / "patches")
    q = sd.Queue(src, strata)
    q.init(applied=False)
    series = sd.read_series(strata)
    assert [e for _, e in q.commits()] == series
    # Nothing was edited, so nothing may be rewritten (git lays some hunks out differently).
    assert q.export() == ["patches/ already matches the queue"]
    for entry in series:
        # Re-exported patches may differ in hunk layout, but must still apply to base the same way.
        exported = (strata / "patches" / entry).read_text()
        assert exported.strip(), entry
    q2 = sd.Queue(tmp_path / "src2", strata, tmp_path / "q2.git")
    shutil.copytree(ROOT / "tests" / "fixtures" / "src", tmp_path / "src2")
    q2.init(applied=False)
    out = subprocess.run(["diff", "-r", "-x", ".git", str(src), str(tmp_path / "src2")], capture_output=True, text=True)
    assert out.returncode == 0, out.stdout


def test_track_then_edit_exports_a_change_not_a_new_file(tmp_path):
    strata = make_strata(tmp_path, {"s/p1.patch": P1})
    src = tmp_path / "src"
    write(src / "x" / "a.txt", A)
    write(src / "ui" / "view.cc", "int a;\nint b;\n")
    q = sd.Queue(src, strata)
    q.init(applied=False)
    assert q.track(["ui/view.cc"]) == ["ui/view.cc"]
    assert q.track(["ui/view.cc"]) == []
    assert [e for _, e in q.commits()] == ["s/p1.patch"]  # patch commits survive the new base
    assert (src / "x" / "a.txt").read_text() == "one\nTWO\nthree\n"
    write(src / "ui" / "view.cc", "int a;\nint B;\n")
    assert "changed since last commit" in q.status()
    q.commit_into("s/host.patch", [])
    q.export()
    host = (strata / "patches" / "s" / "host.patch").read_text()
    assert host.startswith("--- a/ui/view.cc\n+++ b/ui/view.cc\n") and "-int b;\n+int B;\n" in host
    with pytest.raises(sd.DevError, match="not a file"):
        q.track(["ui/missing.cc"])
