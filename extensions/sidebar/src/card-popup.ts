// The save card in the popup under the toolbar (design/spec/03 "with a patch"). Strata's patch sends Ctrl D
// and the address bar star here; the background opens this popup, and the card itself is the same as the
// sidebar's (card.ts). Closing the card closes the popup.

import { initCard } from "./card";
import { applyKit } from "../../shared/ui";

const flashEl = () => document.getElementById("flash")!;

async function main(): Promise<void> {
  // The toolbar button opens the sidebar again from now on; the popup was only set for this one save.
  void chrome.action.setPopup({ popup: "" });
  await applyKit();
  const win = await chrome.windows.getCurrent();
  initCard({
    place: "popup",
    windowId: () => win.id ?? -1,
    flash: (text) => {
      const el = flashEl();
      el.textContent = text;
      el.classList.add("is-shown");
      setTimeout(() => window.close(), 2000);
    },
    closed: () => window.close(),
  });
}

void main();
