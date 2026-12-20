const $ = id => document.getElementById(id);
const minSize = () => Math.max(0, parseInt($("minSize").value, 10) || 0);
const digits = () => Math.min(10, Math.max(1, parseInt($("digits").value, 10) || 3));
// Starts at 1; whoever wants 0 types it. Empty goes back to 1
const firstNumber = () => {
  const n = parseInt($("nextNumber").value, 10);
  return Number.isNaN(n) ? 1 : Math.max(0, n);
};

let images = [];
let running = false;
const cards = new Map(); // image URL -> its checkbox
const names = new Map(); // image URL -> the element showing its file name

const port = browser.runtime.connect({ name: "bulk" });
port.onMessage.addListener(msg => {
  if (msg.images) show(msg);
  if (msg.total) progress(msg);
});

// ---- Saving options for this download only ----

// They start as the extension's own options (except the name, always empty,
// and the first number, always 1), but are never saved back
const DEFAULTS = { folder: "", format: "original", numbering: "none", digits: 3 };
browser.storage.local.get(DEFAULTS).then(c => {
  for (const key in DEFAULTS) $(key).value = c[key];
  refreshForm();
});


const options = () => ({
  folder: $("folder").value, format: $("format").value, numbering: $("numbering").value,
  digits: digits(), baseName: $("baseName").value, nextNumber: firstNumber()
});

// Show only the fields that apply, as in the popup
function refreshForm() {
  const numbering = $("numbering").value;
  $("digitsRow").hidden = numbering !== "padded";
  $("nameRow").hidden = $("numberRow").hidden = numbering === "none";
  $("formatHint").hidden = $("format").value === "original";
  const zeros = "0".repeat(digits() - 1);
  $("paddedOption").textContent = zeros + "0, " + zeros + "1, …";
  renderNames();
}

for (const id of ["folder", "baseName", "digits", "nextNumber"]) $(id).addEventListener("input", refreshForm);
for (const id of ["format", "numbering"]) $(id).addEventListener("change", refreshForm);

// Number fields accept digits only: no "-", "+", "e" or "."
for (const field of [$("digits"), $("nextNumber"), $("minSize")]) {
  field.addEventListener("keydown", e => {
    if (e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
  });
  for (const type of ["paste", "drop"]) {
    field.addEventListener(type, e => {
      if (/\D/.test((e.clipboardData || e.dataTransfer).getData("text"))) e.preventDefault();
    });
  }
}
// When leaving the field, show the value actually used (e.g. empty becomes 0)
$("digits").addEventListener("change", e => e.target.value = digits());
$("nextNumber").addEventListener("change", e => e.target.value = firstNumber());

// ---- File names under each image (same rules as background.js) ----

const sanitize = s => s.replace(/[\\:*?"<>|]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");
const SAME_TYPE = { jpg: [".jpg", ".jpeg"], png: [".png"], webp: [".webp"] };

// ext is "" when only the download will tell (no extension in the address)
function fileNameOf(url, number, o) {
  let stem = "", ext = "";
  try {
    if (!/^(data|blob):/.test(url)) stem = sanitize(decodeURIComponent(new URL(url).pathname.split("/").pop()));
  } catch {}
  if (!stem) stem = "image-…";
  const parts = stem.match(/^(.+)(\.[a-z0-9]{2,5})$/i);
  if (parts) [, stem, ext] = parts;
  // Converted, unless it's a GIF or already in that format
  if (o.format !== "original" && !/^\.gif$/i.test(ext) && !SAME_TYPE[o.format].includes(ext.toLowerCase())) {
    ext = "." + o.format;
  }
  if (o.numbering !== "none") {
    const n = o.numbering === "padded" ? String(number).padStart(o.digits, "0") : String(number);
    const name = sanitize(o.baseName.replace(/\//g, "_"));
    stem = name ? name + "_" + n : n;
  }
  return { stem, ext };
}

// Selected images are numbered in page order, from the first number
function renderNames() {
  const o = options();
  const order = new Map(chosen().map((image, i) => [image.url, o.nextNumber + i]));
  for (const image of images) {
    const el = names.get(image.url);
    const picked = order.has(image.url);
    el.classList.toggle("off", !picked);
    if (o.numbering !== "none" && !picked) {
      el.replaceChildren("not selected");
      el.title = "";
      continue;
    }
    const { stem, ext } = fileNameOf(image.url, order.get(image.url), o);
    const stemEl = document.createElement("span");
    stemEl.className = "stem";
    stemEl.textContent = stem;
    const extEl = document.createElement("span");
    extEl.className = "ext";
    extEl.textContent = ext || ".ext";
    el.replaceChildren(stemEl, extEl);
    el.title = stem + (ext || " (extension known once downloaded)");
  }
}

// ---- Image grid ----

function show({ images: list, title, url }) {
  images = list;
  $("source").textContent = title ? `${title} — ${url}` : url || "";
  if (title) document.title = `Download images — ${title}`;
  $("empty").hidden = images.length > 0;

  for (const image of images) {
    const card = document.createElement("label");
    card.className = "card";
    const box = document.createElement("input");
    box.type = "checkbox";
    const thumb = document.createElement("div");
    thumb.className = "thumb";
    const img = document.createElement("img");
    img.loading = "lazy";
    img.alt = "";
    img.src = image.url;
    img.onerror = () => {
      const note = document.createElement("span");
      note.className = "noPreview";
      note.textContent = "No preview";
      img.replaceWith(note);
    };
    const size = document.createElement("span");
    size.className = "size";
    size.textContent = `${image.width} × ${image.height}`;
    const name = document.createElement("span");
    name.className = "name";
    thumb.append(img);
    card.append(box, thumb, size, name);
    $("grid").append(card);
    cards.set(image.url, box);
    names.set(image.url, name);
    box.addEventListener("change", update);
  }
  // Starts with every image that passes the size filter
  for (const image of images) cards.get(image.url).checked = fits(image);
  update();
}

const fits = image => image.width >= minSize() && image.height >= minSize();
const chosen = () => images.filter(image => fits(image) && cards.get(image.url).checked);

// Hides the images under the minimum size and updates the counters
function update() {
  let shown = 0;
  for (const image of images) {
    const card = cards.get(image.url).parentElement;
    card.hidden = !fits(image);
    if (fits(image)) shown++;
  }
  // There are images, but the minimum size hides them all
  $("tooSmall").hidden = !images.length || shown > 0;
  if (shown === 0 && images.length) {
    const all = images.length === 1 ? "The only image" : `All ${images.length} images`;
    $("tooSmallText").textContent = `${all} on this page ${images.length === 1 ? "is" : "are"} smaller than ${minSize()} px (icons, buttons…).`;
  }
  const n = chosen().length;
  $("count").textContent = `${n} of ${shown} selected`;
  $("download").textContent = n === 1 ? "Download 1 image" : `Download ${n} images`;
  $("download").disabled = running || n === 0;
  renderNames();
}

function progress({ done, total, failed = [], nextNumber }) {
  $("progress").hidden = false;
  $("bar").style.width = `${(100 * done) / total}%`;
  if (done < total) {
    $("status").textContent = `${done} / ${total}` + (failed.length ? ` (${failed.length} failed)` : "");
    return;
  }
  // Saved ones get unticked; failed ones stay ticked and marked, ready to try again
  for (const [url, box] of cards) {
    if (!box.checked) continue;
    const bad = failed.includes(url);
    box.parentElement.classList.toggle("failed", bad);
    box.checked = bad;
  }
  // Another download from here goes on with the numbering
  if (nextNumber !== undefined) $("nextNumber").value = nextNumber;
  $("status").textContent = failed.length
    ? `${total - failed.length} saved, ${failed.length} failed (marked in red): press Download to try again`
    : `Done: ${total} saved`;
  running = false;
  update();
}

$("minSize").addEventListener("input", () => {
  for (const image of images) if (!fits(image)) cards.get(image.url).checked = false;
  update();
});
// Minimum size 0: every image is shown, and selected
$("showSmall").addEventListener("click", () => {
  $("minSize").value = 0;
  for (const image of images) cards.get(image.url).checked = true;
  update();
});
$("all").addEventListener("click", () => {
  for (const image of images) if (fits(image)) cards.get(image.url).checked = true;
  update();
});
$("none").addEventListener("click", () => {
  for (const box of cards.values()) box.checked = false;
  update();
});
$("download").addEventListener("click", () => {
  running = true;
  update();
  port.postMessage({ download: chosen().map(image => image.url), options: options() });
});
