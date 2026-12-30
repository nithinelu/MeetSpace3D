/* MeetSpace 3D - Rust (Tauri) host.
   app.js talks to `window.pywebview.api` (the Python app's bridge). This maps the same method names onto the Rust
   commands in src-tauri/src/main.rs, so the UI runs unchanged. The vendor product check is not ported yet, so
   start_catalog_check is left out and the check badge stays hidden. */
(function () {
  "use strict";
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args || {});
  const api = {
    load_state: () => invoke("load_state"),
    save_state: state => invoke("save_state", { state }),
    open_url: url => invoke("open_url", { url }),
    save_project: (state, filename) => invoke("save_project", { state, filename }),
    open_project: () => invoke("open_project"),
    save_png: (dataUrl, filename) => invoke("save_png", { dataUrl, filename }),
    save_pdf: (dataUrl, filename) => invoke("save_pdf", { dataUrl, filename }),
    open_vrc: () => invoke("open_vrc"),
    save_vrc: (text, filename) => invoke("save_vrc", { text, filename }),
    save_files: files => invoke("save_files", { files }),
    export_boq: payload => invoke("export_boq", { payload }),
  };
  window.MEETSPACE_HOST = "tauri";
  // announce the bridge the way pywebview does: after every page script has loaded (app.js needs audio.js etc.)
  function ready() {
    window.pywebview = { api };
    window.dispatchEvent(new Event("pywebviewready"));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true });
  else ready();
})();
