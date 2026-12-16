#!/usr/bin/env python3
"""Strata's logo in place of Chromium's, in a Chromium source tree.

Patches cannot carry images, so the build copies ready-made files over Chromium's own brand
images after the patches are applied (scripts/overlay.py arranges that in both platform builds).

  brand_icons.py install <src>   copy design/icons/chromium/** into <src>/chrome/app/theme/. Every
                                 target must already exist there and a PNG must keep its size, so a
                                 file Chromium moved or resized stops the build instead of being
                                 ignored. Needs only Python.
  brand_icons.py generate        (re)draw design/icons/chromium/ from the SVGs in design/icons/.
                                 Needs rsvg-convert and ImageMagick; run it when the logo changes and
                                 commit the result.
  brand_icons.py list            print the files install writes.
"""

import argparse
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

ICONS = Path(__file__).resolve().parent.parent / "design" / "icons"
OUT = ICONS / "chromium"  # mirrors chrome/app/theme/
THEME = Path("chrome") / "app" / "theme"

# Chromium's brand images (159) and what each is drawn from. "app": the app icon (dark tile),
# "mono": the mark in one dark colour, "tile": the mark small on a clear square (Windows Start
# tiles), "name": mark and name for light backgrounds, "name_white": for dark ones.
PNGS = {
    "chromium/product_logo_16.png": ("app", 16, 16),
    "chromium/product_logo_24.png": ("app", 24, 24),
    "chromium/product_logo_48.png": ("app", 48, 48),
    "chromium/product_logo_64.png": ("app", 64, 64),
    "chromium/product_logo_128.png": ("app", 128, 128),
    "chromium/product_logo_256.png": ("app", 256, 256),
    "chromium/product_logo_22_mono.png": ("mono", 22, 22),
    "chromium/linux/product_logo_24.png": ("app", 24, 24),
    "chromium/linux/product_logo_48.png": ("app", 48, 48),
    "chromium/linux/product_logo_64.png": ("app", 64, 64),
    "chromium/linux/product_logo_128.png": ("app", 128, 128),
    "chromium/linux/product_logo_256.png": ("app", 256, 256),
    "chromium/win/tiles/Logo.png": ("tile", 600, 600),
    "chromium/win/tiles/SmallLogo.png": ("tile", 176, 176),
    "default_100_percent/chromium/product_logo_16.png": ("app", 16, 16),
    "default_100_percent/chromium/product_logo_32.png": ("app", 32, 32),
    "default_200_percent/chromium/product_logo_16.png": ("app", 32, 32),
    "default_200_percent/chromium/product_logo_32.png": ("app", 64, 64),
    "default_100_percent/chromium/product_logo_name_22.png": ("name", 97, 22),
    "default_100_percent/chromium/product_logo_name_22_white.png": ("name_white", 97, 22),
    "default_200_percent/chromium/product_logo_name_22.png": ("name", 194, 44),
    "default_200_percent/chromium/product_logo_name_22_white.png": ("name_white", 194, 44),
}
OTHERS = [
    "chromium/product_logo.svg",
    "chromium/linux/product_logo_32.xpm",
    "chromium/win/chromium.ico",
    "chromium/win/app_list.ico",
]
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]


def files() -> list[str]:
    return sorted([*PNGS, *OTHERS])


def png_size(path: Path) -> tuple[int, int]:
    head = path.read_bytes()[:24]
    if head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        raise ValueError(f"{path} is not a PNG")
    return struct.unpack(">II", head[16:24])


def install(src: Path) -> list[str]:
    theme = src / THEME
    if not theme.is_dir():
        raise FileNotFoundError(f"{theme} not found; is {src} a Chromium source tree?")
    problems = []
    for rel in files():
        have, target = OUT / rel, theme / rel
        if not have.is_file():
            problems.append(f"missing {have} (run brand_icons.py generate)")
        elif not target.is_file():
            problems.append(f"Chromium has no {THEME / rel} any more")
        elif rel in PNGS and png_size(have) != PNGS[rel][1:]:
            problems.append(f"{rel}: ours is {png_size(have)}, expected {PNGS[rel][1:]}")
        elif rel in PNGS and png_size(target) != PNGS[rel][1:]:
            problems.append(f"{THEME / rel} is {png_size(target)} now, not {PNGS[rel][1:]}: check what it is used for")
    if problems:
        raise SystemExit("brand_icons: nothing copied:\n  " + "\n  ".join(problems))
    # Only files that differ: an unchanged image keeps its time stamp, so ninja rebuilds nothing.
    changed = [rel for rel in files() if (theme / rel).read_bytes() != (OUT / rel).read_bytes()]
    for rel in changed:
        shutil.copyfile(OUT / rel, theme / rel)
    return changed


# ---------------------------------------------------------------- generate (development only)

def run(*cmd: str) -> None:
    subprocess.run(cmd, check=True)


def svg(path: Path, out: Path, w: int, h: int) -> None:
    run("rsvg-convert", "-w", str(w), "-h", str(h), "-o", str(out), str(path))


def generate() -> None:
    for tool in ("rsvg-convert", "magick"):
        if not shutil.which(tool):
            raise SystemExit(f"generate needs {tool}")
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        mono = t / "mono.svg"
        mono.write_text((ICONS / "mark-mono.svg").read_text().replace("currentColor", "#262627"))

        def app(size: int, out: Path) -> None:
            # The small sizes have their own drawings, tuned for few pixels.
            own = ICONS / f"strata-{size}.svg"
            svg(own if own.is_file() else ICONS / "strata-512.svg", out, size, size)

        def boxed(source: Path, out: Path, w: int, h: int, inner_h: int, inner_w: int | None = None) -> None:
            # Draw the source at inner size, centred on a clear w x h canvas.
            drawn = t / "drawn.png"
            if inner_w is None:
                run("rsvg-convert", "-h", str(inner_h), "-o", str(drawn), str(source))
            else:
                svg(source, drawn, inner_w, inner_h)
            run("magick", str(drawn), "-background", "none", "-gravity", "center", "-extent", f"{w}x{h}", str(out))

        for rel, (kind, w, h) in PNGS.items():
            out = OUT / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            if kind == "app":
                app(w, out)
            elif kind == "mono":
                boxed(mono, out, w, h, 18, 21)
            elif kind == "tile":
                # Chromium's tile logo fills about 36% of the square.
                side = round(w * 0.36)
                boxed(ICONS / "mark.svg", out, w, h, round(side * 312 / 368), side)
            else:
                source = ICONS / ("logo-light-bg.svg" if kind == "name" else "logo-dark-bg.svg")
                drawn = t / "name.png"
                run("rsvg-convert", "-h", str(h), "-o", str(drawn), str(source))
                run("magick", str(drawn), "-background", "none", "-gravity", "west", "-extent", f"{w}x{h}", str(out))
            run("magick", "mogrify", "-strip", str(out))

        logo = (ICONS / "strata-512.svg").read_text()
        (OUT / "chromium/product_logo.svg").write_text(
            logo.replace('width="512" height="512"', 'width="256" height="256"'))
        app(32, t / "32.png")
        run("magick", str(t / "32.png"), str(OUT / "chromium/linux/product_logo_32.xpm"))
        xpm = OUT / "chromium/linux/product_logo_32.xpm"
        xpm.write_text(xpm.read_text().replace(f"static char *{t.name}", "static char *product_logo_32"))
        frames = []
        for size in ICO_SIZES:
            app(size, t / f"ico{size}.png")
            frames.append(str(t / f"ico{size}.png"))
        for name in ("chromium.ico", "app_list.ico"):
            run("magick", *frames, str(OUT / "chromium/win" / name))


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("install").add_argument("src", type=Path)
    sub.add_parser("generate")
    sub.add_parser("list")
    args = parser.parse_args(argv)
    if args.cmd == "install":
        n = len(install(args.src))
        print(f"brand_icons: Strata's logo in place under {args.src / THEME} ({n} files changed)")
    elif args.cmd == "generate":
        generate()
        print(f"brand_icons: drew {len(files())} files in {OUT}")
    else:
        print("\n".join(files()))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
