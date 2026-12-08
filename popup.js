const $ = id => document.getElementById(id);
const save = (key, value) => browser.storage.local.set({ [key]: value });
const digits = () => Math.min(10, Math.max(1, parseInt($("digits").value, 10) || 5));
const nextNumber = () => Math.max(0, parseInt($("nextNumber").value, 10) || 0);

// Same cleanup as background.js, so the preview matches the real name
const sanitize = s => s.replace(/[\\:*?"<>|]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");

const SWITCHES = ["enabled", "shortcutEnabled", "forceRightClick"];
let config;

// Main switch, banner, logo and greyed-out options
function renderSwitches() {
  for (const id of SWITCHES) $(id).checked = config[id];
  $("shortcutEnabled").disabled = $("forceRightClick").disabled = !config.enabled;
  document.body.classList.toggle("off", !config.enabled);
  $("logo").src = config.enabled ? "icon.svg" : "icon-off.svg";
  $("status").textContent = config.enabled ? "On" : "Off";
}

function previewName(format) {
  const n = String(nextNumber());
  if (format === "padded") return n.padStart(digits(), "0");
  if (format === "plain") return n;
  const base = sanitize($("baseName").value.replace(/\//g, "_")) || "original-name";
  return base + "_" + n;
}

// Show only the fields that apply, and update the previews
function refreshForm() {
  const format = $("numbering").value;
  $("digitsRow").hidden = format !== "padded";
  $("nameRow").hidden = format !== "name";
  $("numberRow").hidden = $("previewRow").hidden = format === "none";
  const zeros = "0".repeat(digits() - 1);
  $("paddedOption").textContent = [0, 1, 2].map(n => zeros + n).join(", ");
  $("preview").textContent = previewName(format);
}

browser.storage.local.get({
  enabled: true, shortcutEnabled: false, forceRightClick: false, folder: "",
  numbering: "none", digits: 5, baseName: "", nextNumber: 0
}).then(c => {
  config = c;
  for (const id of ["folder", "numbering", "digits", "baseName", "nextNumber"]) $(id).value = c[id];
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
    // Turning it on with both options off: turn the shortcut on
    if (id === "enabled" && e.target.checked && !config.shortcutEnabled && !config.forceRightClick) {
      changes.shortcutEnabled = true;
    }
    Object.assign(config, changes);
    browser.storage.local.set(changes);
    renderSwitches();
  });
}

$("folder").addEventListener("input", e => save("folder", e.target.value));
$("baseName").addEventListener("input", e => { save("baseName", e.target.value); refreshForm(); });
$("numbering").addEventListener("change", e => { save("numbering", e.target.value); refreshForm(); });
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
