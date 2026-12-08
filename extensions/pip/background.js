// Strata Picture-in-Picture: the toolbar button (or Alt+P) toggles Chromium's
// built-in picture-in-picture for the main video on the current page.

/** Runs in the page (injected by chrome.scripting), so it must be self-contained. */
async function togglePip() {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return "exited";
  }
  // Only videos that have loaded something; sites that set disablePictureInPicture are overridden below.
  const videos = [...document.querySelectorAll("video")].filter((v) => v.readyState > 0);
  if (!videos.length) return "none";
  // Prefer a playing video, then the biggest one on screen.
  const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
  videos.sort((a, b) => Number(!b.paused) - Number(!a.paused) || area(b) - area(a));
  const video = videos[0];
  video.removeAttribute("disablepictureinpicture");
  video.disablePictureInPicture = false;
  await video.requestPictureInPicture();
  return "entered";
}

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: togglePip });
    const done = results.some((r) => r.result === "entered" || r.result === "exited");
    await chrome.action.setBadgeText({ tabId: tab.id, text: done ? "" : "–" });
    if (!done) await chrome.action.setTitle({ tabId: tab.id, title: "No video on this page" });
  } catch {
    // Pages extensions can't touch (chrome://, the Web Store).
    await chrome.action.setTitle({ tabId: tab.id, title: "Picture-in-picture doesn't work on this page" });
  }
});
