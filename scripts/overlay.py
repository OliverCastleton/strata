#!/usr/bin/env python3
"""Overlay Strata's patches and GN flags onto an ungoogled-chromium platform repo.

Both platform repos (ungoogled-chromium-windows and
ungoogled-chromium-portablelinux) apply every patch listed in their own
patches/series after the core ungoogled-chromium patches. This script copies
Strata's patches into <platform>/patches/strata/, appends Strata's series
entries to <platform>/patches/series, and appends flags.strata.gn to the
platform's flags file. Running it twice is a no-op.

Usage: scripts/overlay.py {windows,linux} <platform-repo-dir>
"""

import argparse
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MARKER = "# --- strata overlay ---"
FLAGS_FILES = {"windows": "flags.windows.gn", "linux": "flags.linux.gn"}

# Strata's logo (scripts/brand_icons.py) is copied over Chromium's right after the patches are
# applied: the platform's own build gets one more step, inserted after the line it patches with.
# A file Strata ships into the platform repo, under strata/.
ICON_FILES = ["scripts/brand_icons.py", "design/icons/chromium"]
ICON_HOOKS = {
    "windows": (
        "build.py",
        "        # Substitute domains\n",
        "        # Strata: its logo in place of Chromium's\n"
        "        subprocess.run([sys.executable, str(_ROOT_DIR / 'strata' / 'scripts' / 'brand_icons.py'),\n"
        "                        'install', str(source_tree)], check=True)\n\n",
    ),
    "linux": (
        "scripts/shared.sh",
        '\t\t"${_main_repo}/utils/patches.py" apply "${_src_dir}" "${_main_repo}/patches" "${_root}/patches"\n',
        '\t\tpython3 "${_root}/strata/scripts/brand_icons.py" install "${_src_dir}"\n',
    ),
}


def read_series(path: Path) -> list[str]:
    """Return the non-comment, non-empty lines of a series file."""
    lines = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if line and not line.startswith("#"):
            lines.append(line)
    return lines


def append_once(path: Path, body: str) -> bool:
    """Append MARKER + body to path unless MARKER is already there."""
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    if MARKER in text:
        return False
    if text and not text.endswith("\n"):
        text += "\n"
    path.write_text(text + MARKER + "\n" + body.rstrip("\n") + "\n", encoding="utf-8")
    return True


def overlay(platform: str, target: Path, strata_root: Path = ROOT) -> None:
    if platform not in FLAGS_FILES:
        raise ValueError(f"unknown platform {platform!r}")
    target_patches = target / "patches"
    if not (target_patches / "series").is_file():
        raise FileNotFoundError(f"{target_patches / 'series'} not found; is this a platform repo?")

    series = read_series(strata_root / "patches" / "series")
    for entry in series:
        src = strata_root / "patches" / entry
        if not src.is_file():
            raise FileNotFoundError(f"series entry {entry} has no patch file")
        dst = target_patches / entry
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)

    append_once(target_patches / "series", "\n".join(series))

    flags_src = strata_root / "flags.strata.gn"
    flags = "\n".join(
        l for l in flags_src.read_text(encoding="utf-8").splitlines()
        if l.strip() and not l.lstrip().startswith("#")
    )
    append_once(target / FLAGS_FILES[platform], flags)
    add_icon_step(platform, target, strata_root)


def add_icon_step(platform: str, target: Path, strata_root: Path = ROOT) -> None:
    """Ship brand_icons.py and its files into the platform repo and run it after the patches."""
    for rel in ICON_FILES:
        src, dst = strata_root / rel, target / "strata" / rel
        if src.is_dir():
            shutil.copytree(src, dst, dirs_exist_ok=True)
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
    name, anchor, step = ICON_HOOKS[platform]
    script = target / name
    text = script.read_text(encoding="utf-8")
    if step in text:
        return
    if text.count(anchor) != 1:
        raise RuntimeError(f"{script}: cannot find where the patches are applied ({anchor.strip()!r}); "
                           "update ICON_HOOKS in scripts/overlay.py for this upstream")
    # Windows: before the anchor (the next step); Linux: after it (the patch line itself).
    text = text.replace(anchor, step + anchor) if platform == "windows" else text.replace(anchor, anchor + step)
    script.write_text(text, encoding="utf-8")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("platform", choices=sorted(FLAGS_FILES))
    parser.add_argument("target", type=Path)
    args = parser.parse_args(argv)
    overlay(args.platform, args.target)
    print(f"Strata overlay applied to {args.target} ({args.platform})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
