const DEFAULTS = {
  enabled: true, shortcutEnabled: false, folder: "", format: "original",
  numbering: "none", digits: 3, baseName: "", nextNumber: 0
};
const getConfig = () => browser.storage.local.get(DEFAULTS);

// Before 1.1, "name_1" was its own numbering format: now any format takes a name
browser.storage.local.get("numbering").then(c => {
  if (c.numbering === "name") browser.storage.local.set({ numbering: "plain" });
});

// Context menu and red icon, depending on whether it's enabled
async function updateMenu(enabled) {
  await browser.menus.removeAll();
  if (enabled) {
    browser.menus.create({ id: "download", title: "Download image", contexts: ["all"] });
    browser.menus.create({ id: "download-all", title: "Download all images on this page", contexts: ["all"] });
  }
  browser.browserAction.setIcon({ path: enabled ? "icon.svg" : "icon-off.svg" });
}

getConfig().then(c => updateMenu(c.enabled));
browser.storage.onChanged.addListener(c => {
  if (c.enabled) updateMenu(c.enabled.newValue);
});

// Valid file and folder names
const sanitize = s => s.replace(/[\\:*?"<>|]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");

function folderPath(folder) {
  return folder.split(/[\\/]+/).map(sanitize).filter(p => p && p !== "..").join("/");
}

const extOf = type => "." + (type || "image/jpeg").split("/")[1]
  .replace("jpeg", "jpg").replace("svg+xml", "svg");

// Original name, split into stem and extension
function fileName(url, type) {
  let name = "";
  try {
    if (!/^(data|blob):/.test(url)) {
      name = sanitize(decodeURIComponent(new URL(url).pathname.split("/").pop()));
    }
  } catch {}
  if (!name) name = "image-" + Date.now();
  const parts = name.match(/^(.+)(\.[a-z0-9]{2,5})$/i);
  return parts ? { stem: parts[1], ext: parts[2] } : { stem: name, ext: extOf(type) };
}

// Applies the chosen numbering format, with the optional name in front: name_00012
function numberedStem(stem, { numbering, digits, baseName, nextNumber }) {
  if (numbering === "none") return stem;
  const n = numbering === "padded" ? String(nextNumber).padStart(digits, "0") : String(nextNumber);
  const name = sanitize(baseName.replace(/\//g, "_"));
  return name ? name + "_" + n : n;
}

const FORMATS = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

// Converts the image to the chosen format; null keeps the original
async function convert(blob, format) {
  const type = FORMATS[format];
  // Already in that format, or a GIF (converting would lose the animation)
  if (!type || blob.type === type || blob.type === "image/gif") return null;
  const src = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    // JPG has no transparency: transparent parts become white
    if (format === "jpg") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0);
    return await new Promise(resolve => canvas.toBlob(resolve, type, 0.92));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(src);
  }
}

// Some sites (e.g. Pixiv) only serve an image when the request says which site it
// comes from (Referer), as the browser does when it shows the image on the page;
// others (e.g. comix.li) block any request that has one. The extension's own
// requests (tabId -1) get the same Referer the page itself sends.
const referers = new Map(); // image URL -> "https://site/", or "" for none at all

function addReferer(details) {
  if (!referers.has(details.url)) return;
  const referer = referers.get(details.url);
  const requestHeaders = details.requestHeaders.filter(h => h.name.toLowerCase() !== "referer");
  if (referer) requestHeaders.push({ name: "Referer", value: referer });
  return { requestHeaders };
}
browser.webRequest.onBeforeSendHeaders.addListener(addReferer,
  { urls: ["<all_urls>"], tabId: -1 }, ["blocking", "requestHeaders"]);

// Keeps it if the image redirects somewhere else
browser.webRequest.onBeforeRedirect.addListener(details => {
  if (referers.has(details.url)) referers.set(details.redirectUrl, referers.get(details.url));
}, { urls: ["<all_urls>"], tabId: -1 });

// Only the origin, like browsers send to other sites: never the full page address.
// policy: the page's referrer policy for the image ("no-referrer": none at all)
function refererFor(page, url, policy) {
  try {
    const { protocol, origin } = new URL(page);
    if (protocol !== "http:" && protocol !== "https:") return null;
    if (policy === "no-referrer") return null;
    if (policy === "same-origin" && new URL(url).origin !== origin) return null;
    return origin + "/";
  } catch {}
  return null;
}

let queue = Promise.resolve();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Fetches the image, trying again after a pause if the site fails or says "too many requests"
async function fetchImage(url, tries) {
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(1000 * 2 ** i); // 2 s, then 4 s
    try {
      const r = await fetch(url, { credentials: "include" });
      if (r.ok) return await r.blob();
      // 403, 404…: asking again won't change the answer
      if (r.status !== 429 && r.status < 500) return null;
    } catch {}
  }
  return null;
}

// Resolves true once the file is completely saved, false if it failed
function waitForDownload(id) {
  return new Promise(resolve => {
    const finish = state => {
      browser.downloads.onChanged.removeListener(listener);
      resolve(state === "complete");
    };
    const listener = change => {
      if (change.id === id && change.state && change.state.current !== "in_progress") finish(change.state.current);
    };
    browser.downloads.onChanged.addListener(listener);
    browser.downloads.search({ id }).then(([item]) => {
      if (!item) finish("interrupted");
      else if (item.state !== "in_progress") finish(item.state);
    });
  });
}

// Resolves true when the file is saved. tries: attempts to fetch the image.
// options: saving options for this download only (bulk picker); null = the extension's own
async function download(url, incognito, page, tries = 1, policy = "", options = null) {
  const web = /^https?:/.test(url);
  const setReferer = value => web && referers.set(url, value || "");
  const referer = web && refererFor(page, url, policy);
  setReferer(referer);

  // Fetch it here first to get the real type and a proper extension
  let blob = await fetchImage(url, tries);
  // The page's choice can't always be seen (e.g. background images):
  // if the site said no, try once the other way (with / without Referer)
  const other = web && !referer ? refererFor(page) : null;
  if (!blob && (referer || other)) {
    setReferer(other);
    blob = await fetchImage(url, 1);
    if (!blob) setReferer(referer);
  }

  // Save one at a time, so two quick downloads never get the same number
  const task = queue.then(() => save(url, blob, incognito, options));
  queue = task.catch(() => {});
  // The Referer stays until the file is saved: the direct download needs it too
  return task.then(async ({ id, number }) => {
    const ok = await waitForDownload(id);
    // A failed file gives its number back, unless another download already took the next one
    if (!ok && number !== null) {
      queue = queue.then(async () => {
        if (options) {
          if (options.nextNumber === number + 1) options.nextNumber = number;
          return;
        }
        const { nextNumber } = await getConfig();
        if (nextNumber === number + 1) await browser.storage.local.set({ nextNumber: number });
      });
      await queue;
    }
    return ok;
  }).finally(() => referers.delete(url));
}

async function save(url, blob, incognito, saving) {
  const config = saving ? { ...saving } : await getConfig();
  const sub = folderPath(config.folder);
  let { stem, ext } = fileName(url, blob?.type);

  // If it can't be read or converted, it's saved in its original format
  const converted = blob && await convert(blob, config.format);
  if (converted) {
    blob = converted;
    ext = extOf(converted.type);
  }

  const options = {
    saveAs: false, conflictAction: "uniquify", incognito,
    filename: (sub ? sub + "/" : "") + numberedStem(stem, config) + ext
  };

  const temp = blob && URL.createObjectURL(blob);
  let id;
  try {
    id = await browser.downloads.download({ ...options, url: temp || url });
  } catch (e) {
    if (!temp) throw e;
    // Plan B: direct download
    id = await browser.downloads.download({ ...options, url });
  }
  if (temp) setTimeout(() => URL.revokeObjectURL(temp), 60000);

  if (config.numbering !== "none") {
    if (saving) saving.nextNumber = config.nextNumber + 1;
    else await browser.storage.local.set({ nextNumber: config.nextNumber + 1 });
  }
  return { id, number: config.numbering !== "none" ? config.nextNumber : null };
}

const startDownload = (url, incognito, page, policy) =>
  download(url, incognito, page, 1, policy).catch(e => console.error("Download failed:", e));

// ---- Bulk download ----

// Every image of the tab, from all its frames, in page order and without repeats
async function collectImages(tabId) {
  const perFrame = await browser.tabs.executeScript(tabId, { allFrames: true, code: "collectImages()" });
  const seen = new Set();
  return perFrame.flat().filter(image => image && !seen.has(image.url) && seen.add(image.url));
}

// Number of images left, on the toolbar icon
function showProgress(done, total) {
  browser.browserAction.setBadgeBackgroundColor({ color: "#2563eb" });
  browser.browserAction.setBadgeText({ text: done < total ? String(total - done) : "" });
}

// Strictly one at a time: each file is fully saved before the next one starts, so
// sites don't get flooded and the numbering follows the page order.
// onProgress(done, total, failedUrls)
async function downloadAll(images, incognito, onProgress, options) {
  const failed = [];
  let done = 0;
  onProgress(0, images.length, failed);
  for (const { url, page, policy } of images) {
    // Up to 3 fetches per attempt; a second attempt if the saving itself fails
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      ok = await download(url, incognito, page, 3, policy, options).catch(e => {
        console.error("Download failed:", e);
        return false;
      });
    }
    if (!ok) failed.push(url);
    onProgress(++done, images.length, failed);
    await sleep(250); // A short pause between images, kinder to the site
  }
}

// Right-click menu
browser.menus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "download-all") return bulk(tab);
  if (info.menuItemId !== "download") return;
  const fallback = info.mediaType === "image" ? info.srcUrl : null;

  let found = null;
  try {
    found = await browser.tabs.sendMessage(tab.id, { type: "context-menu", fallback }, { frameId: info.frameId ?? 0 });
  } catch {}
  // If the page didn't answer (e.g. a tab opened before installing)
  if (!found && fallback && !fallback.startsWith("blob:")) found = { url: fallback };

  if (found) startDownload(found.url, tab.incognito, info.frameUrl || info.pageUrl, found.policy);
});

// Keyboard shortcut
browser.commands.onCommand.addListener(async command => {
  if (command !== "download-hovered-image") return;
  const { enabled, shortcutEnabled } = await getConfig();
  if (!enabled || !shortcutEnabled) return;

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  // Sent to every frame; only the one under the cursor acts
  browser.tabs.sendMessage(tab.id, { type: "shortcut" }).catch(() => {});
});

browser.runtime.onMessage.addListener((msg, sender) => {
  // sender.url: the page (or frame) where the image was found
  if (msg.type === "download") startDownload(msg.url, sender.tab.incognito, sender.url, msg.policy);
  // Button in the popup: the tab the user is looking at
  if (msg.type === "bulk") {
    browser.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab && bulk(tab));
  }
});

// Opens a tab with every image of the page, to choose which ones to download and how to name them
const bulkTabs = new Map(); // id of the picker tab -> { images, incognito, title, url, listener }

async function bulk(tab) {
  let images;
  try {
    images = await collectImages(tab.id);
  } catch {
    return; // Pages extensions can't touch (about:, the add-ons store…)
  }
  // Nothing to choose from: say so on the page itself, like "No image found here."
  if (!images.length) {
    browser.tabs.executeScript(tab.id, { code: 'alert("No images found on this page.")' }).catch(() => {});
    return;
  }
  // Previews get the same Referer as the page (Pixiv needs one, comix.li blocks it),
  // only for the picker tab
  for (const image of images) {
    if (/^https?:/.test(image.url)) referers.set(image.url, refererFor(image.page, image.url, image.policy) || "");
  }
  const picker = await browser.tabs.create({ url: "bulk.html", index: tab.index + 1, openerTabId: tab.id });
  const listener = details => addReferer(details);
  browser.webRequest.onBeforeSendHeaders.addListener(listener,
    { urls: ["<all_urls>"], tabId: picker.id }, ["blocking", "requestHeaders"]);
  bulkTabs.set(picker.id, { images, incognito: tab.incognito, title: tab.title, url: tab.url, listener });
}

browser.tabs.onRemoved.addListener(tabId => {
  const job = bulkTabs.get(tabId);
  if (!job) return;
  browser.webRequest.onBeforeSendHeaders.removeListener(job.listener);
  bulkTabs.delete(tabId);
});

// The picker tab asks for the list and sends back the chosen images
browser.runtime.onConnect.addListener(port => {
  if (port.name !== "bulk") return;
  const job = bulkTabs.get(port.sender.tab.id);
  port.postMessage(job ? { images: job.images, title: job.title, url: job.url } : { images: [] });
  port.onMessage.addListener(({ download, options }) => {
    if (!job) return;
    const chosen = job.images.filter(image => download.includes(image.url));
    // The picker's own saving options: used for this download only, never saved
    const saving = {
      ...DEFAULTS, ...options,
      digits: Math.min(10, Math.max(1, parseInt(options?.digits, 10) || 3)),
      nextNumber: Math.max(0, parseInt(options?.nextNumber, 10) || 0)
    };
    downloadAll(chosen, job.incognito, (done, total, failed) => {
      showProgress(done, total);
      // nextNumber: where another download from the picker goes on
      try { port.postMessage({ done, total, failed, nextNumber: saving.nextNumber }); } catch {} // the tab may be closed
    }, saving);
  });
});
