let enabled = true, forceRightClick = false, x = null, y = null;

browser.storage.local.get({ enabled: true, forceRightClick: false })
  .then(c => ({ enabled, forceRightClick } = c));
browser.storage.onChanged.addListener(c => {
  if (c.enabled) enabled = c.enabled.newValue;
  if (c.forceRightClick) forceRightClick = c.forceRightClick.newValue;
});

// Track the cursor position for the keyboard shortcut
window.addEventListener("mousemove", e => { x = e.clientX; y = e.clientY; }, true);

for (const type of ["contextmenu", "mousedown", "mouseup", "pointerdown", "pointerup"]) {
  window.addEventListener(type, e => {
    if (type !== "contextmenu" && e.button !== 2) return;
    // Where the right-click happened, to find the image
    if (type === "contextmenu") { x = e.clientX; y = e.clientY; }
    // "Enable default right-click": stops the page from blocking or replacing it
    if (enabled && forceRightClick) e.stopImmediatePropagation();
  }, true);
}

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

function urlOf(el) {
  if (el.tagName === "IMG") {
    const src = el.currentSrc || el.src;
    // Transparent placeholder images put on top to block downloads
    if (!src || (el.complete && el.naturalWidth <= 3 && el.naturalHeight <= 3)) return null;
    return src;
  }
  const background = getComputedStyle(el).backgroundImage.match(/url\("(.+?)"\)/);
  return background ? background[1] : null;
}

// Walks the layers from top to bottom and keeps the first visible image
function findImage() {
  const layers = withEverythingClickable(() => document.elementsFromPoint(x, y));
  for (const el of layers) {
    const url = urlOf(el);
    if (url && isVisible(el)) return url;
  }
  return null;
}

function getImage(fallback) {
  const url = findImage() || fallback;
  if (!url) {
    alert("No image found here.");
    return Promise.resolve(null);
  }
  if (!url.startsWith("blob:")) return Promise.resolve(url);

  // Temporary (blob:) images can only be read from the page itself
  return fetch(url)
    .then(r => r.blob())
    .then(blob => new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    }))
    .catch(() => null);
}

browser.runtime.onMessage.addListener(msg => {
  if (msg.type === "context-menu") return getImage(msg.fallback);

  if (msg.type === "shortcut") {
    const hovered = [...document.querySelectorAll(":hover")].pop();
    // Ignore frames without the cursor; if it's over an iframe, that iframe handles it
    if (!hovered || x === null || /^(IFRAME|FRAME)$/.test(hovered.tagName)) return;
    getImage().then(url => {
      if (url) browser.runtime.sendMessage({ type: "download", url });
    });
  }
});
