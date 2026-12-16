"""Checks the product-name rewrite that patches/strata/branding/rebrand-strings.patch adds to grit."""

import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PATCH = ROOT / "patches" / "strata" / "branding" / "rebrand-strings.patch"


def load_module() -> types.ModuleType:
    lines = PATCH.read_text(encoding="utf-8").splitlines()
    start = lines.index("+++ b/tools/grit/grit/strata_branding.py")
    body = []
    for line in lines[start + 2:]:  # skip the @@ header
        if not line.startswith("+"):
            break
        body.append(line[1:])
    mod = types.ModuleType("strata_branding")
    exec("\n".join(body), mod.__dict__)
    return mod


sb = load_module()


def test_branded_sources():
    assert sb.IsBrandedSource("../../chrome/app/chromium_strings.grd")
    assert sb.IsBrandedSource("chrome/app/settings_chromium_strings.grdp")
    assert sb.IsBrandedSource(r"C:\src\components\components_chromium_strings.grd")
    assert not sb.IsBrandedSource("chrome/app/generated_resources.grd")
    assert not sb.IsBrandedSource(None)


def test_product_name_becomes_strata():
    assert sb.Rebrand("Chromium") == "Strata"
    assert sb.Rebrand("About Chromium") == "About Strata"
    assert sb.Rebrand("Informazioni su Chromium") == "Informazioni su Strata"
    assert sb.Rebrand("may be dangerous$1Chromium can check") == "may be dangerous$1Strata can check"
    assert sb.Rebrand("Chromium (mDNS-In)") == "Strata (mDNS-In)"


def test_upstream_project_keeps_its_name():
    assert sb.Rebrand("The Chromium Authors") == "The Chromium Authors"
    assert sb.Rebrand("made possible by the Chromium open source project") == (
        "made possible by the Chromium open source project")
    assert sb.Rebrand("progetto open source Chromium") == "progetto open source Chromium"
    assert sb.Rebrand("Chromium OS and ChromiumOS") == "Chromium OS and ChromiumOS"
    assert sb.Rebrand("ungoogled-chromium, chromium.org") == "ungoogled-chromium, chromium.org"
    assert sb.Rebrand("no name here") == "no name here"


def test_renamed_settings_labels():
    assert sb.Rename("IDS_SETTINGS_PEOPLE", "You and Google") == "Profile"
    assert sb.Rename("IDS_SETTINGS_PEOPLE", "Sie und Google") == "Profile"
    assert sb.Rename("IDS_SETTINGS_GOOGLE_SERVICES_PAGE_TITLE", "Google services") == "Services"
    assert sb.Rename("IDS_SETTINGS_CHROME_COLORS", "Chrome Colors") == "Colors"
    assert sb.Rename("IDS_SETTINGS_SIDE_PANEL_ALIGNMENT_CHROME_PANELS", "Chrome Panels") == "Side panels"
    assert sb.Rename("IDS_SETTINGS_SIDE_PANEL_POSITION", "Side panel position") == "Side panel position"
    assert sb.Rename(None, "text") == "text"


def test_upstream_credit_inside_a_link_stays_chromium():
    # IDS_VERSION_UI_LICENSE as grit hands it over, placeholders expanded (seen wrong in r9's About page).
    text = ('Chromium is made possible by the <a target="_blank" href="$1" aria-description="$3">Chromium</a> '
            'open source project and other <a target="_blank" href="$2" aria-description="$3">open source software</a>.')
    assert sb.Rebrand(text) == text.replace("Chromium is made", "Strata is made", 1)
