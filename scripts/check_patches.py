#!/usr/bin/env python3
"""Fast sanity checks for Strata's patch series (no Chromium checkout needed).

Checks that every series entry exists, every patch file is listed, and every
patch is a well-formed unified diff with a/ and b/ paths (patch -p1).
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


def check_patch(path: Path) -> list[str]:
    errors = []
    lines = path.read_text(encoding="utf-8").splitlines()
    files = 0
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("--- "):
            if not (line.startswith("--- a/") or line == "--- /dev/null"):
                errors.append(f"{path.name}:{i+1}: old path must start with a/")
            if i + 1 >= len(lines) or not (lines[i + 1].startswith("+++ b/") or lines[i + 1] == "+++ /dev/null"):
                errors.append(f"{path.name}:{i+2}: new path must start with b/")
            files += 1
            i += 2
            continue
        m = HUNK.match(line)
        if m:
            old = int(m.group(2) or 1)
            new = int(m.group(4) or 1)
            i += 1
            while (old > 0 or new > 0) and i < len(lines):
                l = lines[i]
                if l.startswith("\\"):
                    i += 1
                    continue
                tag = l[:1] if l else " "
                if tag == " ":
                    old -= 1; new -= 1
                elif tag == "-":
                    old -= 1
                elif tag == "+":
                    new -= 1
                else:
                    break
                i += 1
            if old != 0 or new != 0:
                errors.append(f"{path.name}: hunk at '{line}' has wrong line counts")
            continue
        i += 1
    if files == 0:
        errors.append(f"{path.name}: no file headers found")
    return errors


def main() -> int:
    patches = ROOT / "patches"
    series = [l.strip() for l in (patches / "series").read_text().splitlines()
              if l.strip() and not l.strip().startswith("#")]
    errors = []
    for entry in series:
        if not (patches / entry).is_file():
            errors.append(f"series entry missing: {entry}")
    listed = set(series)
    for p in sorted(patches.rglob("*.patch")):
        rel = p.relative_to(patches).as_posix()
        if rel not in listed:
            errors.append(f"patch not in series: {rel}")
        errors.extend(check_patch(p))
    for e in errors:
        print(e)
    print(f"{len(series)} patches checked, {len(errors)} problems")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
