const settings = { enabled: true, forceRightClick: false, dblclickEnabled: false };
let x = null, y = null;

browser.storage.local.get(settings).then(c => Object.assign(settings, c));
browser.storage.onChanged.addListener(c => {
  for (const key in c) if (key in settings) settings[key] = c[key].newValue;
});

// Track the cursor position for the keyboard shortcut
window.addEventListener("mousemove", e => { x = e.clientX; y = e.clientY; }, true);

for (const type of ["contextmenu", "mousedown", "mouseup", "pointerdown", "pointerup"]) {
  window.addEventListener(type, e => {
    if (type !== "contextmenu" && e.button !== 2) return;
    // Where the right-click happened, to find the image
    if (type === "contextmenu") { x = e.clientX; y = e.clientY; }
    // "Enable default right-click": stops the page from blocking or replacing it
    if (settings.enabled && settings.forceRightClick) e.stopImmediatePropagation();
  }, true);
}

// Double-click download: only on images, never while selecting text or typing
window.addEventListener("dblclick", e => {
  if (!settings.enabled || !settings.dblclickEnabled || e.button !== 0) return;
  if (e.target.isContentEditable || e.target.closest?.("input, textarea, select")) return;
  if (String(getSelection()).trim()) return;
  x = e.clientX; y = e.clientY;
  getImage(null, true).then(url => {
    if (url) browser.runtime.sendMessage({ type: "download", url, policy: policyFor(url) });
  });
}, true);

// Makes everything respond to the mouse for an instant, to see the real layer order
function withEverythingClickable(fn) {
  const changed = [];
  for (const el of document.querySelectorAll("*")) {
    if (getComputedStyle(el).pointerEvents === "none") {
      changed.push([el, el.style.getPropertyValue("pointer-events"), el.style.getPropertyPriority("pointer-events")]);
      el.style.setProperty("pointer-events", "auto", "important");
    }
  }
  try {
    return fn();
  } finally {
    for (const [el, value, priority] of changed) {
      if (value) el.style.setProperty("pointer-events", value, priority);
      else el.style.removeProperty("pointer-events");
    }
  }
}

// Skips invisible layers (near-zero opacity on the element or its parents)
function isVisible(el) {
  for (let e = el; e; e = e.parentElement) {
    if (parseFloat(getComputedStyle(e).opacity) < 0.05) return false;
  }
  return true;
}

function urlOf(el, skipPageBackground) {
  if (el.tagName === "IMG") {
    const src = el.currentSrc || el.src;
    // Transparent placeholder images put on top to block downloads
    if (!src || (el.complete && el.naturalWidth <= 3 && el.naturalHeight <= 3)) return null;
    return src;
  }
  // The page's own background isn't "an image" when double-clicking
  if (skipPageBackground && (el === document.documentElement || el === document.body)) return null;
  const background = getComputedStyle(el).backgroundImage.match(/url\("(.+?)"\)/);
  return background ? background[1] : null;
}

// Walks the layers from top to bottom and keeps the first visible image
function findImage(skipPageBackground) {
  const layers = withEverythingClickable(() => document.elementsFromPoint(x, y));
  for (const el of layers) {
    const url = urlOf(el, skipPageBackground);
    if (url && isVisible(el)) return url;
  }
  return null;
}

// quiet: no warning when nothing is found, and the page background doesn't count
function getImage(fallback, quiet) {
  const url = findImage(quiet) || fallback;
  if (!url) {
    if (!quiet) alert("No image found here.");
    return Promise.resolve(null);
  }
  if (!url.startsWith("blob:")) return Promise.resolve(url);
  return readBlob(url).catch(() => null);
}

// Temporary (blob:) images can only be read from the page itself
function readBlob(url) {
  return fetch(url)
    .then(r => r.blob())
    .then(blob => new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    }));
}

// Bulk download: every loaded image of this frame, in page order, without repeats
// (called by background.js through tabs.executeScript)
async function collectImages() {
  const seen = new Set(), found = [];
  const pagePolicy = document.querySelector('meta[name="referrer"]')?.content || "";
  for (const img of document.images) {
    const url = img.currentSrc || img.src;
    if (!url || seen.has(url) || !img.naturalWidth) continue;
    seen.add(url);
    found.push({ url, width: img.naturalWidth, height: img.naturalHeight, page: location.href,
      policy: img.referrerPolicy || pagePolicy });
  }
  for (const item of found) {
    if (item.url.startsWith("blob:")) item.url = await readBlob(item.url).catch(() => null);
  }
  return found.filter(item => item.url);
}

// How the page asks for this image: some sites (e.g. comix.li) send no Referer
// ("no-referrer") and their image servers block any request that has one
function policyFor(url) {
  const img = [...document.images].find(i => (i.currentSrc || i.src) === url);
  return img?.referrerPolicy || document.querySelector('meta[name="referrer"]')?.content || "";
}

browser.runtime.onMessage.addListener(msg => {
  if (msg.type === "context-menu") return getImage(msg.fallback).then(url => url && { url, policy: policyFor(url) });

  if (msg.type === "shortcut") {
    const hovered = [...document.querySelectorAll(":hover")].pop();
    // Ignore frames without the cursor; if it's over an iframe, that iframe handles it
    if (!hovered || x === null || /^(IFRAME|FRAME)$/.test(hovered.tagName)) return;
    getImage().then(url => {
      if (url) browser.runtime.sendMessage({ type: "download", url, policy: policyFor(url) });
    });
  }
});
