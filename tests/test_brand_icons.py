"""scripts/brand_icons.py: Strata's logo over Chromium's brand images."""

import importlib.util
import struct
import zlib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("brand_icons", ROOT / "scripts" / "brand_icons.py")
bi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bi)


def png(w: int, h: int) -> bytes:
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\0" + b"\0\0\0\0" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def chromium_tree(tmp_path: Path) -> Path:
    """A source tree holding Chromium's brand images, at their sizes in 159."""
    src = tmp_path / "src"
    theme = src / bi.THEME
    for rel in bi.files():
        (theme / rel).parent.mkdir(parents=True, exist_ok=True)
        (theme / rel).write_bytes(png(*bi.PNGS[rel][1:]) if rel in bi.PNGS else b"chromium")
    return src


def test_every_file_is_drawn_and_has_its_size():
    for rel in bi.files():
        assert (bi.OUT / rel).is_file(), f"{rel}: run scripts/brand_icons.py generate"
        if rel in bi.PNGS:
            assert bi.png_size(bi.OUT / rel) == bi.PNGS[rel][1:], rel
    assert (bi.OUT / "chromium/win/chromium.ico").read_bytes()[:4] == b"\0\0\1\0"
    assert "static char *product_logo_32[]" in (bi.OUT / "chromium/linux/product_logo_32.xpm").read_text()


def test_install_replaces_chromiums_images(tmp_path):
    src = chromium_tree(tmp_path)
    assert len(bi.install(src)) == len(bi.files())
    for rel in bi.files():
        assert (src / bi.THEME / rel).read_bytes() == (bi.OUT / rel).read_bytes()
    # Again: nothing to change, so no time stamp moves and ninja rebuilds nothing.
    stamps = {rel: (src / bi.THEME / rel).stat().st_mtime_ns for rel in bi.files()}
    assert bi.install(src) == []
    assert stamps == {rel: (src / bi.THEME / rel).stat().st_mtime_ns for rel in bi.files()}


def test_install_stops_when_chromium_moved_a_file(tmp_path):
    src = chromium_tree(tmp_path)
    (src / bi.THEME / "chromium/win/tiles/Logo.png").unlink()
    with pytest.raises(SystemExit, match="no chrome/app/theme/chromium/win/tiles/Logo.png"):
        bi.install(src)
    # Nothing was copied.
    assert (src / bi.THEME / "chromium/product_logo_16.png").read_bytes() == png(16, 16)


def test_install_stops_when_chromium_resized_a_file(tmp_path):
    src = chromium_tree(tmp_path)
    (src / bi.THEME / "chromium/product_logo_48.png").write_bytes(png(40, 40))
    with pytest.raises(SystemExit, match="check what it is used for"):
        bi.install(src)


def test_install_needs_a_source_tree(tmp_path):
    with pytest.raises(FileNotFoundError):
        bi.install(tmp_path)
