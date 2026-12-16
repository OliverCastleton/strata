"""packaging/arch/strata-omarchy-host: the native messaging host behind the Omarchy skin.

Runs the real script the way Chromium does (a length-prefixed JSON request on stdin, a length-prefixed JSON
answer on stdout) against a fake home folder.
"""

import json
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
HOST = ROOT / "packaging" / "arch" / "strata-omarchy-host"

pytestmark = pytest.mark.skipif(shutil.which("bash") is None, reason="needs bash")

TOKYO_NIGHT = """\
accent = "#7aa2f7"
cursor = "#c0caf5"
foreground = "#a9b1d6"
background = "#1a1b26"
selection_foreground = "#c0caf5"
selection_background = "#7aa2f7"
color0 = "#32344a"
color1 = "#f7768e"
# a comment = "#000000"
not_a_colour = "blue"
short = "#fff"
"""


def ask(home: Path, request: bytes = b'{"get":"theme"}') -> dict:
    framed = struct.pack("=I", len(request)) + request
    r = subprocess.run(["bash", str(HOST)], input=framed, capture_output=True, env={"HOME": str(home), "PATH": "/usr/bin:/bin"},
                       timeout=10)
    assert r.returncode == 0, r.stderr
    (n,) = struct.unpack("=I", r.stdout[:4])
    body = r.stdout[4:]
    assert n == len(body), "length prefix must match the JSON that follows"
    return json.loads(body.decode("utf-8"))


def theme(home: Path, colors: str, name: str = "tokyo-night", light: bool = False, chromium: str | None = None) -> None:
    d = home / ".config" / "omarchy" / "current" / "theme"
    d.mkdir(parents=True)
    (d / "colors.toml").write_text(colors)
    (home / ".config" / "omarchy" / "current" / "theme.name").write_text(name)
    if light:
        (d / "light.mode").write_text("")
    if chromium is not None:
        (d / "chromium.theme").write_text(chromium)


def test_no_omarchy(tmp_path):
    assert ask(tmp_path) == {"omarchy": False}


def test_dark_theme(tmp_path):
    theme(tmp_path, TOKYO_NIGHT, chromium="26,27,38\n")
    got = ask(tmp_path)
    assert got["omarchy"] is True and got["name"] == "tokyo-night" and got["light"] is False
    assert got["chromium"] == "#1a1b26"
    assert got["colors"] == {
        "accent": "#7aa2f7", "cursor": "#c0caf5", "foreground": "#a9b1d6", "background": "#1a1b26",
        "selection_foreground": "#c0caf5", "selection_background": "#7aa2f7", "color0": "#32344a", "color1": "#f7768e",
    }


def test_light_theme_without_chromium_colour(tmp_path):
    theme(tmp_path, 'background = "#faf4ed"\n', name="rose-pine", light=True)
    got = ask(tmp_path)
    assert got["light"] is True and got["chromium"] == "" and got["colors"] == {"background": "#faf4ed"}


def test_hostile_inputs_stay_valid_json(tmp_path):
    # Quotes, backslashes and control characters in the name; a chromium.theme that is not three numbers.
    theme(tmp_path, TOKYO_NIGHT, name='evil"\\name\x01\x1f', chromium="26,27,x; rm -rf /\n")
    got = ask(tmp_path)
    assert got["name"] == 'evil"\\name'
    assert got["chromium"] == ""


def test_empty_request_and_empty_colours(tmp_path):
    theme(tmp_path, "")
    got = ask(tmp_path, request=b"")
    assert got["omarchy"] is True and got["colors"] == {}
