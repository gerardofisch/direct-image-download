# Direct Image Download

A Firefox extension that saves images straight to your Downloads folder, with no "Save As" dialog. It finds the real image even when a site hides it under invisible layers or blocks right-click.

**[Install from Firefox Add-ons](https://addons.mozilla.org/firefox/addon/direct-image-download/)**

## How to use

- **Right-click** an image → **Download image**
- **Point at an image and press Alt+X** (Ctrl+X on macOS; turn it on in the popup)
- **Double-click** an image (optional, off by default)
- **Download all images on a page**: from the popup or the right-click menu. A tab opens where you choose which images to save and how to name them.

## Features

- **Finds the real image**: checks every layer under the cursor and skips transparent overlays and placeholders. Also works with CSS background images and `blob:` images.
- **Format**: keep the original, or convert to PNG, JPG or WebP. GIFs stay GIF so animations aren't lost.
- **Folder**: save into a subfolder of Downloads, e.g. `Images/Web`.
- **File names**: keep the original name, or number the files (`001` or `1`) with an optional name, e.g. `photo_001`, starting from any number.
- **Download all images**: pick which ones to save, see each file name before saving, and set the folder, format and naming for that download only.
- **Enable default right-click** (optional): for sites that block or replace the right-click menu.
- **One switch** turns everything off.
- Light and dark mode, following Firefox.

The keyboard shortcut can be changed in Firefox: Add-ons → ⚙ → Manage Extension Shortcuts.

## Permissions

| Permission | Why |
|---|---|
| Access to all websites | Find images on any page |
| `menus` | The right-click menu items |
| `downloads` | Save the images |
| `storage` | Remember your settings |
| `webRequest`, `webRequestBlocking` | Some sites only serve an image when the request says which page it came from (the Referer header), and others refuse it when it does. The extension adjusts this header on its own image requests only. |

## Privacy

No data is collected or sent anywhere. The extension only downloads the images you choose.

## Run from source

1. Download or clone this repository.
2. In Firefox, open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `manifest.json`.

The add-on stays loaded until Firefox is closed. Requires Firefox 142 or later.

## License

[MIT](LICENSE)
