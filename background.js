const DEFAULTS = {
  enabled: true, shortcutEnabled: false, folder: "",
  numbering: "none", digits: 5, baseName: "", nextNumber: 0
};
const getConfig = () => browser.storage.local.get(DEFAULTS);

// Context menu and red icon, depending on whether it's enabled
async function updateMenu(enabled) {
  await browser.menus.removeAll();
  if (enabled) {
    browser.menus.create({ id: "download", title: "Download image", contexts: ["all"] });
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

function fileName(url, type) {
  let name = "";
  try {
    if (!/^(data|blob):/.test(url)) {
      name = sanitize(decodeURIComponent(new URL(url).pathname.split("/").pop()));
    }
  } catch {}
  if (!name) name = "image-" + Date.now();
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) {
    const ext = (type || "image/jpeg").split("/")[1]
      .replace("jpeg", "jpg").replace("svg+xml", "svg");
    name += "." + ext;
  }
  return name;
}

// Applies the chosen numbering format, keeping the extension
function numberedName(original, { numbering, digits, baseName, nextNumber }) {
  if (numbering === "none") return original;
  const dot = original.lastIndexOf(".");
  const stem = original.slice(0, dot), ext = original.slice(dot);
  const n = String(nextNumber);
  if (numbering === "padded") return n.padStart(digits, "0") + ext;
  if (numbering === "plain") return n + ext;
  return (sanitize(baseName.replace(/\//g, "_")) || stem) + "_" + n + ext;
}

let queue = Promise.resolve();

async function download(url, incognito) {
  // Fetch it here first to get the real type and a proper extension
  let blob = null;
  try {
    const r = await fetch(url, { credentials: "include" });
    if (r.ok) blob = await r.blob();
  } catch {}

  // Save one at a time, so two quick downloads never get the same number
  const task = queue.then(() => save(url, blob, incognito));
  queue = task.catch(() => {});
  return task;
}

async function save(url, blob, incognito) {
  const config = await getConfig();
  const sub = folderPath(config.folder);
  const name = numberedName(fileName(url, blob?.type), config);
  const options = {
    saveAs: false, conflictAction: "uniquify", incognito,
    filename: (sub ? sub + "/" : "") + name
  };

  const temp = blob && URL.createObjectURL(blob);
  try {
    await browser.downloads.download({ ...options, url: temp || url });
  } catch (e) {
    if (!temp) throw e;
    // Plan B: direct download
    await browser.downloads.download({ ...options, url });
  }
  if (temp) setTimeout(() => URL.revokeObjectURL(temp), 60000);

  if (config.numbering !== "none") {
    await browser.storage.local.set({ nextNumber: config.nextNumber + 1 });
  }
}

const startDownload = (url, incognito) =>
  download(url, incognito).catch(e => console.error("Download failed:", e));

// Right-click menu
browser.menus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "download") return;
  const fallback = info.mediaType === "image" ? info.srcUrl : null;

  let url = null;
  try {
    url = await browser.tabs.sendMessage(tab.id, { type: "context-menu", fallback }, { frameId: info.frameId ?? 0 });
  } catch {}
  // If the page didn't answer (e.g. a tab opened before installing)
  if (!url && fallback && !fallback.startsWith("blob:")) url = fallback;

  if (url) startDownload(url, tab.incognito);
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
  if (msg.type === "download") startDownload(msg.url, sender.tab.incognito);
});
