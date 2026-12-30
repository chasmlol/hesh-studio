#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod updates;
use updates::{check_update, install_update, PendingUpdate};

use std::{
    collections::VecDeque,
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{ipc, Manager, State, WebviewWindow};

const MAX_PROJECT: u64 = 512 * 1024 * 1024;

// Only the OS launch arguments can supply a path. The webview can drain this
// queue, but it cannot ask the host to read an arbitrary file on the machine.
#[derive(Default)]
struct Projects(Mutex<VecDeque<PathBuf>>);

impl Projects {
    fn enqueue(&self, path: PathBuf) {
        if has_extension(&path, "hesh") && path.is_absolute() {
            self.0.lock().unwrap().push_back(path);
        }
    }
}

fn has_extension(path: &Path, ext: &str) -> bool {
    path.extension()
        .is_some_and(|v| v.eq_ignore_ascii_case(ext))
}

fn read_project(path: PathBuf) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let info = file.metadata().map_err(|e| e.to_string())?;
    if !info.is_file() || info.len() > MAX_PROJECT {
        return Err("Choose a .hesh project up to 512 MB to open from Explorer.".into());
    }
    let mut data = Vec::new();
    file.take(MAX_PROJECT + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if !data.starts_with(b"HESHST01") || data.len() as u64 > MAX_PROJECT {
        return Err("This file is not a Hesh Studio project.".into());
    }
    Ok(data)
}

#[tauri::command]
async fn take_project(queue: State<'_, Projects>) -> Result<ipc::Response, String> {
    let path = queue.0.lock().unwrap().pop_front();
    let data = if let Some(path) = path {
        tauri::async_runtime::spawn_blocking(move || read_project(path))
            .await
            .map_err(|e| e.to_string())??
    } else {
        Vec::new()
    };
    Ok(ipc::Response::new(data))
}

#[tauri::command]
async fn save_export(window: WebviewWindow, request: ipc::Request<'_>) -> Result<bool, String> {
    let ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Missing file data.".into());
    };
    let (ext, label) = if bytes.starts_with(b"HESHST01") {
        ("hesh", "Hesh Studio project")
    } else if bytes.starts_with(b"PK\x03\x04") {
        ("zip", "Hesh map pack")
    } else {
        return Err("Unknown export format.".into());
    };
    let title: String = request
        .headers()
        .get("x-studio-name")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("My map")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || " _-().".contains(*c))
        .take(100)
        .collect();
    let title = title.trim_matches([' ', '.']);
    let title = if title.is_empty() { "My map" } else { title };
    let dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Save a copy")
        .add_filter(label, &[ext])
        .set_file_name(format!("{title}.{ext}"));
    let Some(dest) = dialog.save_file().await else {
        return Ok(false);
    };
    let path = dest.path();
    if !has_extension(path, ext) {
        return Err(format!("Choose a file ending in .{ext}."));
    }
    let mut out = File::create(path).map_err(|e| e.to_string())?;
    out.write_all(bytes)
        .and_then(|_| out.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(true)
}

fn main() {
    let projects = Projects::default();
    for arg in std::env::args_os().skip(1) {
        projects.enqueue(PathBuf::from(arg));
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            for arg in args.into_iter().skip(1) {
                app.state::<Projects>().enqueue(PathBuf::from(arg));
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
                let _ = window.eval("window.dispatchEvent(new Event('hesh-open'))");
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PendingUpdate::default())
        .manage(projects)
        .invoke_handler(tauri::generate_handler![
            take_project,
            save_export,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("could not start Hesh Studio");
}
