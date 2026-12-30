//! MeetSpace 3D - Rust desktop app (Tauri 2).
//!
//! The planner UI is the same web/ folder the Python app uses (copied in by build.rs). These commands replace
//! planner_app.py's Api: file dialogs, saved state, PNG / VRC files and the Excel BOQ (boq.rs).
//! Settings are shared with the Python app: %APPDATA%\MeetSpace 3D\state.json.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod boq;

use std::{fs, path::PathBuf, sync::Mutex};

use base64::Engine;
use serde_json::{json, Value};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const APP_NAME: &str = "MeetSpace 3D";

type CmdResult<T> = Result<T, String>;

/// Folder the last file dialog used, so the next one opens there.
struct LastDir(Mutex<PathBuf>);

fn settings_dir() -> PathBuf {
    std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(".")).join(APP_NAME)
}

fn state_file() -> PathBuf {
    settings_dir().join("state.json")
}

fn remember_dir(last: &State<LastDir>, path: &PathBuf) {
    if let Some(parent) = path.parent() {
        *last.0.lock().unwrap() = parent.to_path_buf();
    }
}

/// Automated tests only: with MEETSPACE3D_TEST_SAVE_DIR / MEETSPACE3D_TEST_OPEN_FILE set, file dialogs are
/// skipped (saves go into that folder, opens read that file) and the exported workbook isn't opened in Excel.
fn test_env(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn save_dialog(app: &AppHandle, last: &State<LastDir>, filename: &str, label: &str, exts: &[&str]) -> Option<PathBuf> {
    if let Some(dir) = test_env("MEETSPACE3D_TEST_SAVE_DIR") {
        return Some(dir.join(filename));
    }
    let dir = last.0.lock().unwrap().clone();
    let picked = app
        .dialog()
        .file()
        .set_directory(dir)
        .set_file_name(filename)
        .add_filter(label, exts)
        .blocking_save_file()?;
    let path = picked.into_path().ok()?;
    remember_dir(last, &path);
    Some(path)
}

fn open_dialog(app: &AppHandle, last: &State<LastDir>, label: &str, exts: &[&str]) -> Option<PathBuf> {
    if let Some(file) = test_env("MEETSPACE3D_TEST_OPEN_FILE") {
        return Some(file);
    }
    let dir = last.0.lock().unwrap().clone();
    let picked = app
        .dialog()
        .file()
        .set_directory(dir)
        .add_filter(label, exts)
        .add_filter("All files", &["*"])
        .blocking_pick_file()?;
    let path = picked.into_path().ok()?;
    remember_dir(last, &path);
    Some(path)
}

/// Adds `ext` unless the name already ends with `must` (case-insensitive), like the Python app does.
fn with_ext(path: PathBuf, must: &str, ext: &str) -> PathBuf {
    let s = path.to_string_lossy().to_string();
    if s.to_lowercase().ends_with(must) {
        path
    } else {
        PathBuf::from(s + ext)
    }
}

fn file_name(path: &PathBuf) -> String {
    path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
}

fn read_text(path: &PathBuf) -> Result<String, String> {
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

pub fn decode_data_url(data_url: &str) -> Option<Vec<u8>> {
    let b64 = data_url.split_once(',')?.1;
    base64::engine::general_purpose::STANDARD.decode(b64).ok()
}

/* ---------- persisted UI state ---------- */
#[tauri::command]
async fn load_state() -> CmdResult<Option<Value>> {
    Ok(fs::read_to_string(state_file()).ok().and_then(|t| serde_json::from_str(&t).ok()))
}

#[tauri::command]
async fn save_state(state: Value) -> CmdResult<bool> {
    fs::create_dir_all(settings_dir()).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    fs::write(state_file(), text).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
async fn open_url(app: AppHandle, url: String) -> CmdResult<bool> {
    if url.starts_with("https://") || url.starts_with("http://") {
        return Ok(app.opener().open_url(url, None::<&str>).is_ok());
    }
    Ok(false)
}

/* ---------- projects ---------- */
#[tauri::command]
async fn save_project(app: AppHandle, last: State<'_, LastDir>, state: Value, filename: String) -> CmdResult<Option<String>> {
    let Some(path) = save_dialog(&app, &last, &filename, "Room project", &["json"]) else { return Ok(None) };
    let path = with_ext(path, ".json", ".room.json");
    let text = serde_json::to_string_pretty(&json!({"app": APP_NAME, "version": 1, "state": state})).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
async fn open_project(app: AppHandle, last: State<'_, LastDir>) -> CmdResult<Value> {
    let Some(path) = open_dialog(&app, &last, "Room project", &["json"]) else { return Ok(Value::Null) };
    let name = file_name(&path);
    let data: Value = match read_text(&path).and_then(|t| serde_json::from_str(&t).map_err(|e| e.to_string())) {
        Ok(d) => d,
        Err(e) => return Ok(json!({"error": format!("Could not read {name}: {e}")})),
    };
    let state = match data.get("state") {
        Some(s) => s.clone(),
        None => data,
    };
    if !state.is_object() || state.get("W").is_none() {
        return Ok(json!({"error": format!("{name} is not a room project.")}));
    }
    Ok(json!({"path": path.to_string_lossy(), "state": state}))
}

/* ---------- images, VRC ---------- */
#[tauri::command]
async fn save_png(app: AppHandle, last: State<'_, LastDir>, data_url: String, filename: String) -> CmdResult<Option<String>> {
    let Some(path) = save_dialog(&app, &last, &filename, "PNG image", &["png"]) else { return Ok(None) };
    let path = with_ext(path, ".png", ".png");
    let bytes = decode_data_url(&data_url).ok_or("image data could not be decoded")?;
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

/// Floor plan: the plan with the finished rooms marked.
#[tauri::command]
async fn save_pdf(app: AppHandle, last: State<'_, LastDir>, data_url: String, filename: String) -> CmdResult<Option<Value>> {
    let Some(path) = save_dialog(&app, &last, &filename, "PDF document", &["pdf"]) else { return Ok(None) };
    let path = with_ext(path, ".pdf", ".pdf");
    let bytes = decode_data_url(&data_url).ok_or("PDF data could not be decoded")?;
    if let Err(e) = fs::write(&path, bytes) {
        return Ok(Some(json!({"error": format!("Could not write {} (is it open in a PDF viewer?): {e}", path.display())})));
    }
    Ok(Some(json!({"path": path.to_string_lossy()})))
}

#[tauri::command]
async fn open_vrc(app: AppHandle, last: State<'_, LastDir>) -> CmdResult<Value> {
    let Some(path) = open_dialog(&app, &last, "Video Room Calculator", &["json"]) else { return Ok(Value::Null) };
    let name = file_name(&path);
    let text = match read_text(&path) {
        Ok(t) => t,
        Err(e) => return Ok(json!({"error": format!("Could not read {name}: {e}")})),
    };
    let data: Value = match serde_json::from_str(&text) {
        Ok(d) => d,
        Err(e) => return Ok(json!({"error": format!("Could not read {name}: {e}")})),
    };
    if !data.is_object() || data.get("room").is_none() || data.get("items").is_none() {
        return Ok(json!({"error": format!("{name} is not a Video Room Calculator file (no room/items).")}));
    }
    Ok(json!({"path": path.to_string_lossy(), "text": text}))
}

#[tauri::command]
async fn save_vrc(app: AppHandle, last: State<'_, LastDir>, text: String, filename: String) -> CmdResult<Option<String>> {
    let Some(path) = save_dialog(&app, &last, &filename, "Video Room Calculator", &["json"]) else { return Ok(None) };
    let path = with_ext(path, ".json", ".vrc.json");
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().to_string()))
}

/// Floor plan import: several text files (a VRC per room + the floor summary) into a folder the user picks.
#[tauri::command]
async fn save_files(app: AppHandle, last: State<'_, LastDir>, files: Vec<Value>) -> CmdResult<Option<Value>> {
    let folder = if let Some(dir) = test_env("MEETSPACE3D_TEST_SAVE_DIR") {
        dir
    } else {
        let dir = last.0.lock().unwrap().clone();
        let Some(picked) = app.dialog().file().set_directory(dir).blocking_pick_folder() else { return Ok(None) };
        let Ok(path) = picked.into_path() else { return Ok(None) };
        *last.0.lock().unwrap() = path.clone();
        path
    };
    for f in &files {
        let name: String = f.get("name").and_then(Value::as_str).unwrap_or("").chars().filter(|c| !"\\/:*?\"<>|".contains(*c)).collect();
        let name = if name.trim().is_empty() { "file.txt".to_string() } else { name.trim().to_string() };
        let text = f.get("text").and_then(Value::as_str).unwrap_or("");
        if let Err(e) = fs::write(folder.join(&name), text) {
            return Ok(Some(json!({"error": format!("Could not write to {}: {e}", folder.display())})));
        }
    }
    Ok(Some(json!({"path": folder.to_string_lossy(), "count": files.len()})))
}

/* ---------- Excel BOQ ---------- */
#[tauri::command]
async fn export_boq(app: AppHandle, last: State<'_, LastDir>, payload: Value) -> CmdResult<Option<String>> {
    let name = payload.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Room");
    let safe: String = name.chars().filter(|c| !"\\/:*?\"<>|".contains(*c)).collect();
    let safe = if safe.trim().is_empty() { "Room".to_string() } else { safe.trim().to_string() };
    let Some(path) = save_dialog(&app, &last, &format!("{safe} - Room BOQ.xlsx"), "Excel workbook", &["xlsx"]) else {
        return Ok(None);
    };
    let path = with_ext(path, ".xlsx", ".xlsx");
    boq::write_workbook(&path, &payload).map_err(|e| e.to_string())?;
    if test_env("MEETSPACE3D_TEST_SAVE_DIR").is_none() {
        let _ = app.opener().open_path(path.to_string_lossy().to_string(), None::<&str>); // open in Excel, like the Python app
    }
    Ok(Some(path.to_string_lossy().to_string()))
}

fn main() {
    let documents = std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join("Documents")).unwrap_or_default();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(LastDir(Mutex::new(documents)))
        .invoke_handler(tauri::generate_handler![
            load_state, save_state, open_url, save_project, open_project, save_png, save_pdf, open_vrc, save_vrc, save_files, export_boq
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeetSpace 3D");
}
