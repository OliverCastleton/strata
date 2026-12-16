#!/usr/bin/env python3
"""Fast C++ patch work on a built Chromium tree: a small patch queue kept in git.

A full Strata build (scripts/laptop/build.ps1, or upstream's build.py) leaves a
source tree with every patch applied and an out/Default directory. Rebuilding
after changing one patch should take minutes, not a day: only the files Strata
touches change, and ninja recompiles only what depends on them.

This tool keeps a separate git repository (outside the source tree) that tracks
only the files Strata's patches touch:

  base   the files as ungoogled-chromium left them, before any Strata patch
  work   one commit per Strata patch, in series order, message = series entry

Commands (run from anywhere; --src defaults to $STRATA_SRC):

  init     start tracking a tree that has the Strata patches applied
           (--unpatched if it has none of them applied yet)
  status   list the patch commits and the files changed since the last commit
  sync     after pulling the Strata repo: put the tree on the new patch series,
           rewriting only files that differ
  track P  start tracking Chromium files no patch touches yet: run it BEFORE
           editing them, so base holds their unpatched contents
  commit E fold the current changes into the commit for series entry E
           (E may be new: it is then added at the end of the series);
           --new F... adds files the patch creates
  export   write every patch commit back to <strata>/patches and its series

Typical loop: `track` any file no patch touched yet, edit files in the source tree, `ninja -C out/Default chrome`,
try it, `strata_dev.py commit strata/x/y.patch`, `strata_dev.py export`,
then commit the changed .patch files in the Strata repo.

Paths inside the patches use the a/ and b/ prefixes (patch -p1), like the rest
of patches/. ungoogled-chromium replaces Google domains in the tree after the
patches are applied; export warns if a patch picks up a replaced domain.
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SUBSTITUTED = re.compile(r"9oo91e|qjz9zk|9oo91eapis|chromium\.qjz9zk")
HUNK_CONTEXT = re.compile(r"^(@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@).*$")
DROP_HEADER = re.compile(r"^(diff --git |index |new file mode |deleted file mode |old mode |new mode |similarity index )")


def normalize_patch(text: str) -> list[str]:
    """A patch as comparable data: one block per file, sorted by path, hunk headers without context."""
    blocks: dict[str, list[str]] = {}
    current: list[str] | None = None
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if line.startswith("--- ") and i + 1 < len(lines) and lines[i + 1].startswith("+++ "):
            current = blocks.setdefault(line + "\n" + lines[i + 1], [])
            continue
        if current is None or line.startswith("+++ ") and current == []:
            continue
        m = HUNK_CONTEXT.match(line)
        current.append(m.group(1) if m else line)
    return [k + "\n" + "\n".join(v) for k, v in sorted(blocks.items())]


class DevError(Exception):
    pass


@dataclass
class Touch:
    path: str
    created: bool
    deleted: bool


def patch_touches(text: str) -> list[Touch]:
    """Files a unified diff changes, in order, with whether it creates or deletes them."""
    out: list[Touch] = []
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if not line.startswith("--- ") or i + 1 >= len(lines) or not lines[i + 1].startswith("+++ "):
            continue
        old = line[4:].split("\t")[0].strip()
        new = lines[i + 1][4:].split("\t")[0].strip()
        created = old == "/dev/null"
        deleted = new == "/dev/null"
        path = (old if deleted else new)
        path = path[2:] if path.startswith(("a/", "b/")) else path
        out.append(Touch(path, created, deleted))
    return out


def read_series(strata: Path) -> list[str]:
    series = strata / "patches" / "series"
    return [l.strip() for l in series.read_text(encoding="utf-8").splitlines()
            if l.strip() and not l.strip().startswith("#")]


class Queue:
    def __init__(self, src: Path, strata: Path, git_dir: Path | None = None):
        self.src = src.resolve()
        self.strata = strata.resolve()
        self.git_dir = (git_dir or self.src.parent / "strata-dev.git").resolve()

    # --- git plumbing -------------------------------------------------------
    def git(self, *args: str, check: bool = True, env: dict | None = None, input: str | None = None) -> str:
        cmd = ["git", f"--git-dir={self.git_dir}", f"--work-tree={self.src}",
               "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "-c", "core.longpaths=true",
               "-c", "user.name=strata-dev", "-c", "user.email=strata-dev@localhost",
               "-c", "commit.gpgsign=false", *args]
        full_env = dict(os.environ)
        for k in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
            full_env.pop(k, None)
        if env:
            full_env.update(env)
        r = subprocess.run(cmd, cwd=self.src, capture_output=True, text=True, encoding="utf-8",
                           errors="surrogateescape", env=full_env, input=input)
        if check and r.returncode != 0:
            raise DevError(f"git {' '.join(args)} failed:\n{r.stdout}{r.stderr}")
        return r.stdout

    def patch_text(self, entry: str) -> str:
        p = self.strata / "patches" / entry
        if not p.is_file():
            raise DevError(f"series entry {entry} has no patch file")
        return p.read_text(encoding="utf-8")

    def apply(self, entry: str, reverse: bool = False) -> None:
        # Applies to the work tree only (no --index); paths are relative to the tree's root.
        r = subprocess.run(
            ["git", f"--git-dir={self.git_dir}", f"--work-tree={self.src}", "-c", "core.autocrlf=false",
             "apply", "--whitespace=nowarn", *(["-R"] if reverse else []), "-"],
            cwd=self.src, input=self.patch_text(entry), capture_output=True, text=True, encoding="utf-8")
        if r.returncode != 0:
            how = "reverse-apply" if reverse else "apply"
            raise DevError(f"could not {how} {entry}:\n{r.stderr.strip()}")

    def add_paths(self, paths: list[str]) -> None:
        tracked = set(self.git("ls-files", "-z").split("\0"))
        keep = [p for p in dict.fromkeys(paths) if (self.src / p).exists() or p in tracked]
        if keep:
            self.git("add", "-A", "--", *keep)

    def commit(self, message: str, allow_empty: bool = True) -> None:
        self.git("commit", "-q", "--no-verify", *(["--allow-empty"] if allow_empty else []), "-m", message)

    def commits(self) -> list[tuple[str, str]]:
        """(sha, series entry) for each patch commit on work, oldest first."""
        out = self.git("log", "--reverse", "--format=%H %s", "base..work")
        return [tuple(l.split(" ", 1)) for l in out.splitlines() if l]  # type: ignore[misc]

    def dirty(self) -> list[str]:
        return [l for l in self.git("status", "--porcelain", "-uno").splitlines() if l]

    def require_init(self) -> None:
        if not (self.git_dir / "HEAD").exists():
            raise DevError(f"{self.git_dir} not found: run `init` first")

    def touched_for(self, series: list[str]) -> tuple[list[str], set[str]]:
        """All files the series touches, and those that some patch creates."""
        paths: list[str] = []
        created: set[str] = set()
        for entry in series:
            for t in patch_touches(self.patch_text(entry)):
                paths.append(t.path)
                if t.created:
                    created.add(t.path)
        return list(dict.fromkeys(paths)), created

    # --- commands -----------------------------------------------------------
    def init(self, applied: bool = True) -> None:
        if (self.git_dir / "HEAD").exists():
            raise DevError(f"{self.git_dir} already exists")
        if not self.src.is_dir():
            raise DevError(f"{self.src} is not a directory")
        series = read_series(self.strata)
        paths, created = self.touched_for(series)
        self.git_dir.mkdir(parents=True)
        self.git("init", "-q", "-b", "base")
        undone: list[str] = []
        if applied:
            try:
                for entry in reversed(series):
                    self.apply(entry, reverse=True)
                    undone.append(entry)
            except DevError as e:
                for entry in reversed(undone):
                    self.apply(entry)
                raise DevError(f"{e}\nThe tree is as it was. Is every Strata patch applied to it?") from None
        self.add_paths([p for p in paths if p not in created])
        self.commit("base")
        self.git("checkout", "-q", "-b", "work")
        self._apply_series(series)

    def _apply_series(self, series: list[str]) -> None:
        for entry in series:
            self.apply(entry)
            self.add_paths([t.path for t in patch_touches(self.patch_text(entry))])
            self.commit(entry)

    def status(self) -> str:
        self.require_init()
        lines = [f"{sha[:10]} {entry}" for sha, entry in self.commits()]
        d = self.dirty()
        lines.append("changed since last commit:" if d else "no changes since last commit")
        lines += ["  " + l for l in d]
        return "\n".join(lines)

    def sync(self) -> list[str]:
        """Put the tree on the Strata repo's current series. Returns the series applied."""
        self.require_init()
        if self.dirty():
            raise DevError("the tree has uncommitted changes: `commit` (and `export`) or revert them first")
        series = read_series(self.strata)
        paths, created = self.touched_for(series)
        self.git("branch", "-f", "work-prev", "work")
        self.git("checkout", "-q", "-f", "base")
        tracked = set(self.git("ls-files", "-z").split("\0"))
        new_base = [p for p in paths if p not in tracked and p not in created and (self.src / p).exists()]
        if new_base:
            self.add_paths(new_base)
            self.commit("base: " + ", ".join(new_base), allow_empty=False)
        self.git("checkout", "-q", "-B", "work", "base")
        try:
            self._apply_series(series)
        except DevError as e:
            raise DevError(f"{e}\nThe previous patch set is kept on branch work-prev.") from None
        return series

    def track(self, paths: list[str]) -> list[str]:
        """Add unedited Chromium files to base (and so to every later commit) without touching the tree."""
        self.require_init()
        tracked = set(self.git("ls-files", "-z").split("\0"))
        fresh = []
        for p in paths:
            p = Path(p).as_posix()
            if p in tracked:
                continue
            if not (self.src / p).is_file():
                raise DevError(f"{p} is not a file in the source tree")
            fresh.append(p)
        if not fresh:
            return []
        old_base = self.git("rev-parse", "base").strip()
        index = str(self.git_dir / "track-index")
        env = {"GIT_INDEX_FILE": index}
        try:
            self.git("read-tree", "base", env=env)
            self.git("update-index", "--add", "--", *fresh, env=env)
            tree = self.git("write-tree", env=env).strip()
            new_base = self.git("commit-tree", tree, "-p", old_base, "-m", "base: " + ", ".join(fresh)).strip()
            # Replay each patch commit with the new files added, using plumbing only: no checkout,
            # so the files in the tree (and ninja's timestamps) stay as they are.
            entries = [l for l in self.git("ls-tree", new_base, "--", *fresh).splitlines() if l]
            cacheinfo = []
            for l in entries:
                meta, path = l.split("\t", 1)
                mode, _, sha = meta.split()
                cacheinfo += ["--cacheinfo", f"{mode},{sha},{path}"]
            parent = new_base
            for sha, entry in self.commits():
                self.git("read-tree", sha, env=env)
                self.git("update-index", "--add", *cacheinfo, env=env)
                t = self.git("write-tree", env=env).strip()
                parent = self.git("commit-tree", t, "-p", parent, "-m", entry).strip()
        finally:
            Path(index).unlink(missing_ok=True)
        self.git("update-ref", "refs/heads/base", new_base, old_base)
        self.git("update-ref", "refs/heads/work", parent)
        self.git("read-tree", "work")  # the real index follows; the work tree is not touched
        return fresh

    def commit_into(self, entry: str, add: list[str]) -> str:
        self.require_init()
        if add:
            self.add_paths(add)
        if not self.dirty() and not add:
            raise DevError("nothing changed since the last commit")
        self.git("add", "-u")
        commits = self.commits()
        match = [sha for sha, e in commits if e == entry]
        if not match:
            self.commit(entry, allow_empty=False)
            return f"new patch {entry} added at the end"
        sha = match[-1]
        if sha == commits[-1][0]:
            self.git("commit", "-q", "--no-verify", "--amend", "--no-edit")
            return f"updated {entry}"
        self.git("commit", "-q", "--no-verify", f"--fixup={sha}")
        r = subprocess.run(
            ["git", f"--git-dir={self.git_dir}", f"--work-tree={self.src}", "-c", "user.name=strata-dev",
             "-c", "user.email=strata-dev@localhost", "-c", "core.autocrlf=false",
             "rebase", "-q", "-i", "--autosquash", "base"],
            cwd=self.src, capture_output=True, text=True,
            env=dict(os.environ, GIT_SEQUENCE_EDITOR="true", GIT_EDITOR="true"))
        if r.returncode != 0:
            self.git("rebase", "--abort", check=False)
            self.git("reset", "-q", "--soft", "HEAD~1")
            raise DevError(f"{entry} conflicts with a later patch; your changes are still in the tree, "
                           f"uncommitted.\n{r.stdout}{r.stderr}")
        return f"updated {entry} (later patches replayed on top)"

    def diff_of(self, sha: str) -> str:
        raw = self.git("diff", "--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/",
                       "--dst-prefix=b/", f"{sha}^", sha)
        out = []
        for l in raw.splitlines():
            if DROP_HEADER.match(l):
                continue
            m = HUNK_CONTEXT.match(l)
            out.append((m.group(1) if m else l) + "\n")
        return "".join(out)

    def makes(self, sha: str, patch: str) -> bool:
        """Whether applying `patch` to the parent of commit `sha` gives exactly that commit's files."""
        index = str(self.git_dir / "export-index")
        env = {"GIT_INDEX_FILE": index}
        try:
            self.git("read-tree", f"{sha}^", env=env)
            r = subprocess.run(
                ["git", f"--git-dir={self.git_dir}", f"--work-tree={self.src}", "-c", "core.autocrlf=false",
                 "apply", "--cached", "--whitespace=nowarn", "-"],
                cwd=self.src, input=patch, capture_output=True, text=True, encoding="utf-8",
                env=dict(os.environ, GIT_INDEX_FILE=index))
            if r.returncode != 0:
                return False
            return self.git("write-tree", env=env).strip() == self.git("rev-parse", f"{sha}^{{tree}}").strip()
        finally:
            Path(index).unlink(missing_ok=True)

    def export(self) -> list[str]:
        self.require_init()
        notes: list[str] = []
        commits = self.commits()
        exported = []
        for sha, entry in commits:
            text = self.diff_of(sha)
            if not text.strip():
                notes.append(f"skipped {entry}: it changes nothing")
                continue
            if SUBSTITUTED.search("\n".join(l for l in text.splitlines() if l[:1] in "+-")):
                notes.append(f"WARNING {entry}: changed lines contain a domain ungoogled-chromium replaced; "
                             "write the original domain in the patch")
            dest = self.strata / "patches" / entry
            dest.parent.mkdir(parents=True, exist_ok=True)
            old = dest.read_text(encoding="utf-8") if dest.exists() else None
            # The patch file on disk still makes exactly this commit: keep it as it is (git may
            # lay the hunks out differently, which would only add noise to the diff).
            if old is not None and (normalize_patch(old) == normalize_patch(text) or self.makes(sha, old)):
                exported.append(entry)
                continue
            if old != text:
                dest.write_text(text, encoding="utf-8", newline="\n")
                notes.append(f"wrote patches/{entry}")
            exported.append(entry)
        series_path = self.strata / "patches" / "series"
        current = read_series(self.strata)
        if [e for e in current if e in exported] != [e for e in exported if e in current] or \
                any(e not in current for e in exported):
            lines = series_path.read_text(encoding="utf-8").splitlines()
            head = [l for l in lines if l.strip().startswith("#") or not l.strip()]
            while head and not head[-1].strip():
                head.pop()
            rest = [e for e in current if e not in exported]
            series_path.write_text("\n".join(head + exported + rest) + "\n", encoding="utf-8", newline="\n")
            notes.append("rewrote patches/series to the queue's order")
        if not notes:
            notes.append("patches/ already matches the queue")
        return notes


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--src", default=os.environ.get("STRATA_SRC"),
                    help="Chromium source tree (build/src), default $STRATA_SRC")
    ap.add_argument("--strata", default=str(ROOT), help="Strata repo, default the one holding this script")
    ap.add_argument("--git-dir", help="queue repository, default <src>/../strata-dev.git")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("init")
    p.add_argument("--unpatched", action="store_true", help="the tree has no Strata patch applied yet")
    sub.add_parser("status")
    sub.add_parser("sync")
    p = sub.add_parser("commit")
    p.add_argument("entry", help="series entry, e.g. strata/sidebar/host.patch")
    p.add_argument("--new", nargs="*", default=[], help="files this patch creates (paths in the source tree)")
    p = sub.add_parser("track")
    p.add_argument("paths", nargs="+", help="Chromium files to track, relative to the source tree")
    sub.add_parser("export")
    a = ap.parse_args(argv)
    if not a.src:
        ap.error("--src or $STRATA_SRC is required")
    q = Queue(Path(a.src), Path(a.strata), Path(a.git_dir) if a.git_dir else None)
    try:
        if a.cmd == "init":
            q.init(applied=not a.unpatched)
            print(f"tracking {len(q.commits())} patches in {q.git_dir}")
        elif a.cmd == "status":
            print(q.status())
        elif a.cmd == "sync":
            print(f"tree now has {len(q.sync())} patches; rebuild with ninja")
        elif a.cmd == "commit":
            print(q.commit_into(a.entry, a.new))
        elif a.cmd == "track":
            done = q.track(a.paths)
            print("now tracking " + ", ".join(done) if done else "already tracked")
        elif a.cmd == "export":
            print("\n".join(q.export()))
    except DevError as e:
        print(f"strata_dev: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
