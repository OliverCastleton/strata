// Background play, in YouTube's own page world (registered by background.ts
// when "Keep playing in the background" is on). YouTube pauses or nags when it
// thinks nobody is watching; this keeps the tab looking visible and active.

const visible = { configurable: true, get: () => false };
Object.defineProperty(Document.prototype, "hidden", visible);
Object.defineProperty(Document.prototype, "webkitHidden", visible);
Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => "visible" });
Object.defineProperty(Document.prototype, "webkitVisibilityState", { configurable: true, get: () => "visible" });
for (const type of ["visibilitychange", "webkitvisibilitychange"]) {
  window.addEventListener(type, (e) => e.stopImmediatePropagation(), true);
  document.addEventListener(type, (e) => e.stopImmediatePropagation(), true);
}

// "Video paused. Continue watching?": YouTube asks after a long stretch with no
// input. Keep its last-activity clock fresh, and answer the dialog if it shows.
const w = window as unknown as { _lact?: number };
setInterval(() => {
  w._lact = Date.now();
  const dialog = document.querySelector<HTMLElement>("ytd-popup-container yt-confirm-dialog-renderer, ytmusic-you-there-renderer");
  if (dialog && dialog.offsetParent !== null) {
    dialog.querySelector<HTMLElement>("#confirm-button button, #confirm-button, .yt-spec-button-shape-next--call-to-action")?.click();
    document.querySelector<HTMLVideoElement>("#movie_player video")?.play().catch(() => {});
  }
}, 5000);
