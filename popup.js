const $ = id => document.getElementById(id);
const save = (key, value) => browser.storage.local.set({ [key]: value });
const digits = () => Math.min(10, Math.max(1, parseInt($("digits").value, 10) || 3));
const nextNumber = () => Math.max(0, parseInt($("nextNumber").value, 10) || 0);

// Same cleanup as background.js, so the preview matches the real name
const sanitize = s => s.replace(/[\\:*?"<>|]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");

const OPTIONS = ["shortcutEnabled", "dblclickEnabled", "forceRightClick"];
const SWITCHES = ["enabled", ...OPTIONS];
let config;

// Main switch, banner, logo and greyed-out options
function renderSwitches() {
  for (const id of SWITCHES) $(id).checked = config[id];
  for (const id of OPTIONS) $(id).disabled = !config.enabled;
  $("bulkButton").disabled = !config.enabled;
  document.body.classList.toggle("off", !config.enabled);
  $("logo").src = config.enabled ? "icon.svg" : "icon-off.svg";
  $("status").textContent = config.enabled ? "On" : "Off";
}

// Same naming as background.js: name_00012, or just 00012 without a name
function previewName(numbering) {
  if (numbering === "none") return "original-name";
  const n = numbering === "padded" ? String(nextNumber()).padStart(digits(), "0") : String(nextNumber());
  const name = sanitize($("baseName").value.replace(/\//g, "_"));
  return name ? name + "_" + n : n;
}

// Show only the fields that apply, and update the previews
function refreshForm() {
  const numbering = $("numbering").value, format = $("format").value;
  $("digitsRow").hidden = numbering !== "padded";
  $("nameRow").hidden = $("numberRow").hidden = numbering === "none";
  $("previewRow").hidden = numbering === "none" && format === "original";
  const zeros = "0".repeat(digits() - 1);
  $("paddedOption").textContent = zeros + "0, " + zeros + "1, …";
  $("preview").textContent = previewName(numbering);
  $("previewExt").textContent = format === "original" ? ".ext" : "." + format;
}

browser.storage.local.get({
  enabled: true, shortcutEnabled: false, dblclickEnabled: false, forceRightClick: false,
  folder: "", format: "original", numbering: "none", digits: 3, baseName: "", nextNumber: 0
}).then(c => {
  // Before 1.1, "name_1" was its own numbering format (background.js updates it too)
  if (c.numbering === "name") c.numbering = "plain";
  config = c;
  for (const id of ["folder", "format", "numbering", "digits", "baseName", "nextNumber"]) $(id).value = c[id];
  renderSwitches();
  refreshForm();
  // Animations back on once the saved state is shown
  document.body.offsetWidth;
  document.body.classList.remove("loading");
});

// Show the current shortcut, in case it was changed in Firefox
browser.commands.getAll().then(([cmd]) => $("keys").textContent = cmd.shortcut || "not set");

for (const id of SWITCHES) {
  $(id).addEventListener("change", e => {
    const changes = { [id]: e.target.checked };
    // Turning it on with every option off: turn the shortcut on
    if (id === "enabled" && e.target.checked && !OPTIONS.some(o => config[o])) {
      changes.shortcutEnabled = true;
    }
    Object.assign(config, changes);
    browser.storage.local.set(changes);
    renderSwitches();
  });
}

$("bulkButton").addEventListener("click", () => {
  browser.runtime.sendMessage({ type: "bulk" });
  window.close();
});

$("folder").addEventListener("input", e => save("folder", e.target.value));
$("baseName").addEventListener("input", e => { save("baseName", e.target.value); refreshForm(); });
for (const id of ["format", "numbering"]) {
  $(id).addEventListener("change", e => { save(id, e.target.value); refreshForm(); });
}
$("digits").addEventListener("input", () => { save("digits", digits()); refreshForm(); });
$("nextNumber").addEventListener("input", () => { save("nextNumber", nextNumber()); refreshForm(); });

// Number fields accept digits only: no "-", "+", "e" or "."
for (const field of [$("digits"), $("nextNumber")]) {
  field.addEventListener("keydown", e => {
    if (e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
  });
  for (const type of ["paste", "drop"]) {
    field.addEventListener(type, e => {
      if (/\D/.test((e.clipboardData || e.dataTransfer).getData("text"))) e.preventDefault();
    });
  }
}
// When leaving the field, show the value actually saved (e.g. empty becomes 0)
$("digits").addEventListener("change", e => e.target.value = digits());
$("nextNumber").addEventListener("change", e => e.target.value = nextNumber());
