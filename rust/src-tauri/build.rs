//! Copies the planner UI (web/ of the repository, or of a MeetSpace3D folder next to this one) into ..\ui and adds
//! tauri-host.js, which gives app.js the same `pywebview.api` it gets from the Python app. One UI, three hosts:
//! Python (pywebview), browser (MeetSpace3D-Web) and this Rust app.
use std::{
    fs,
    path::{Path, PathBuf},
};

const HOOK: &str = r#"<script src="app.js"></script>"#;

fn copy_dir(src: &Path, dst: &Path) {
    fs::create_dir_all(dst).expect("create ui dir");
    for entry in fs::read_dir(src).expect("read web dir") {
        let entry = entry.expect("dir entry");
        let path = entry.path();
        let name = entry.file_name();
        if name == "__pycache__" {
            continue;
        }
        if path.is_dir() {
            copy_dir(&path, &dst.join(&name));
        } else {
            fs::copy(&path, dst.join(&name)).expect("copy ui file");
        }
    }
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    // in the GitHub repository this is rust/ next to web/; in the working folders it sits next to MeetSpace3D/
    let web = ["../../MeetSpace3D/web", "../../web"].iter().map(|p| manifest.join(p))
        .find(|p| p.join("index.html").exists()).unwrap_or_else(|| manifest.join("../../web"));
    let host = manifest.join("../ui-host/tauri-host.js");
    let ui = manifest.join("../ui");
    println!("cargo:rerun-if-changed={}", web.display());
    println!("cargo:rerun-if-changed={}", host.display());

    if !web.join("index.html").exists() {
        panic!("MeetSpace 3D UI not found at {} (expected web/ in the repository root)", web.display());
    }
    if ui.exists() {
        fs::remove_dir_all(&ui).expect("clear ui dir");
    }
    copy_dir(&web, &ui);
    fs::copy(&host, ui.join("tauri-host.js")).expect("copy tauri-host.js");

    let index = ui.join("index.html");
    let html = fs::read_to_string(&index).expect("read index.html");
    assert_eq!(html.matches(HOOK).count(), 1, "expected one app.js script tag in web/index.html");
    fs::write(&index, html.replace(HOOK, &format!("<script src=\"tauri-host.js\"></script>\n{HOOK}"))).expect("write index.html");

    tauri_build::build();
}
