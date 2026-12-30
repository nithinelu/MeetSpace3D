# MeetSpace 3D – Rust edition

The MeetSpace 3D planner as a single Windows `.exe` built with Rust and [Tauri 2](https://tauri.app). No Python is
needed on the PC that runs it. Like the Python app, it uses Windows' built-in WebView2 to show the planner.

## How it fits with the other versions
| Folder | What |
|---|---|
| Repository root | Python app (pywebview). **The UI lives here**, in `web\`. |
| `rust` (this) | Rust app. `build.rs` copies `web\` into `ui\` at build time. |

It also builds as a separate folder next to one named `MeetSpace3D` that holds the Python app.

So you edit the planner once in `web\` and rebuild here to pick it up.

## What's in Rust
`src-tauri/src/main.rs` replaces `planner_app.py`, and `src-tauri/src/boq.rs` replaces `boq_export.py`:
- Save / Open project (`.room.json`), Save image (PNG), VRC import/export, with native file dialogs.
- Floor plan import: the room files are written by `save_files` into a folder you pick (the PDF is read in the UI);
  the marked plan is written by `save_pdf`.
- Excel BOQ export (`rust_xlsxwriter`): BOQ, Install and Summary sheets, same layout as the Python export; opens in Excel.
- Last session in `%APPDATA%\MeetSpace 3D\state.json`, **shared with the Python app**.
- `ui-host/tauri-host.js` maps the UI's `pywebview.api` calls onto the Rust commands, so `web\` runs unchanged.

Not ported yet: the startup **vendor product check** (`catalog_check.py`). The check badge stays hidden.

## Build
Needs the Rust toolchain (rustup, stable MSVC) and Visual Studio 2022 Build Tools with the C++ workload.
```
cd src-tauri
cargo build --release
```
The app is `src-tauri\target\release\MeetSpace3D.exe` (one file; copy it anywhere).
The first build downloads the crates and takes several minutes; later builds are quick.

Shortcuts: `powershell -ExecutionPolicy Bypass -File install_shortcuts.ps1` adds "MeetSpace 3D (Rust)" to the
Desktop and Start Menu (pointing at the release exe; the Python app's "MeetSpace 3D" shortcuts stay as they are).

Installer (optional): `cargo install tauri-cli --version "^2"` once, then `cargo tauri build` makes an NSIS
installer in `src-tauri\target\release\bundle\nsis\`.

Note: the `.exe` is unsigned. Antivirus may quarantine new unsigned programs; if that happens,
ask IT for an exclusion or sign the exe.

© 2026 Nithin Eluvathingal · GPL-3.0 (see LICENSE). Bundled three.js (MIT) and pdf.js (Apache 2.0) keep their own licenses.
