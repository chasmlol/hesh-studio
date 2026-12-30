#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod updates;
use updates::{check_update, install_update, PendingUpdate};

use std::{
    collections::VecDeque,
    fs::File,
    io::{Read, Seek, Take, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{ipc, Manager, State, WebviewWindow};

const CHUNK_BYTES: usize = 4 * 1024 * 1024;

// Only the OS launch arguments can supply a path. The webview can drain this
// queue, but it cannot ask the host to read an arbitrary file on the machine.
#[derive(Default)]
struct Projects {
    queue: Mutex<VecDeque<PathBuf>>,
    current: Mutex<Option<Take<File>>>,
}

impl Projects {
    fn enqueue(&self, path: PathBuf) {
        if has_extension(&path, "hesh") && path.is_absolute() {
            self.queue.lock().unwrap().push_back(path);
        }
    }
}

fn has_extension(path: &Path, ext: &str) -> bool {
    path.extension()
        .is_some_and(|v| v.eq_ignore_ascii_case(ext))
}

fn open_project(path: PathBuf) -> std::io::Result<Take<File>> {
    let mut file = File::open(path)?;
    let info = file.metadata()?;
    let mut magic = [0; 8];
    if !info.is_file()
        || info.len() < 12
        || file.read_exact(&mut magic).is_err()
        || &magic != b"HESHST01"
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "This file is not a Hesh Studio project.",
        ));
    }
    file.rewind()?;
    Ok(file.take(info.len()))
}

#[tauri::command]
async fn take_project(projects: State<'_, Projects>) -> Result<Option<u64>, String> {
    let path = projects.queue.lock().unwrap().pop_front();
    let Some(path) = path else { return Ok(None) };
    let file = tauri::async_runtime::spawn_blocking(move || open_project(path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let size = file.limit();
    *projects.current.lock().unwrap() = Some(file);
    Ok(Some(size))
}

#[tauri::command]
async fn project_chunk(projects: State<'_, Projects>) -> Result<ipc::Response, String> {
    let mut current = projects.current.lock().unwrap();
    let mut file = current.take().ok_or("No project open.")?;
    let mut bytes = vec![0; file.limit().min(CHUNK_BYTES as u64) as usize];
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    if file.limit() != 0 {
        *current = Some(file);
    }
    Ok(ipc::Response::new(bytes))
}

// Write alongside the destination. If reading a source Blob, writing or
// syncing fails, dropping the temporary file leaves the user's copy intact.
struct Export {
    temp: tempfile::NamedTempFile,
    path: PathBuf,
    remaining: u64,
}

impl Export {
    fn new(path: &Path, remaining: u64) -> Result<Self, String> {
        let temp =
            tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing destination folder.")?)
                .map_err(|e| e.to_string())?;
        Ok(Self {
            temp,
            path: path.to_owned(),
            remaining,
        })
    }

    fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.is_empty() || bytes.len() as u64 > self.remaining {
            return Err("Unexpected export data.".into());
        }
        self.temp.write_all(bytes).map_err(|e| e.to_string())?;
        self.remaining -= bytes.len() as u64;
        Ok(())
    }

    fn finish(self) -> Result<(), String> {
        if self.remaining != 0 {
            return Err("Incomplete export.".into());
        }
        self.temp.as_file().sync_all().map_err(|e| e.to_string())?;
        self.temp.persist(self.path).map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[derive(Default)]
struct Saving(Mutex<Option<Export>>);

#[tauri::command]
async fn save_export(
    window: WebviewWindow,
    saving: State<'_, Saving>,
    request: ipc::Request<'_>,
) -> Result<bool, String> {
    let size = request
        .headers()
        .get("x-studio-size")
        .and_then(|h| h.to_str().ok()?.parse::<u64>().ok())
        .ok_or("Missing export length.")?;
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
    let mut export = Export::new(path, size)?;
    export.append(bytes)?;
    let mut current = saving.0.lock().unwrap();
    if current.is_some() {
        return Err("Another save is in progress.".into());
    }
    *current = Some(export);
    Ok(true)
}

#[tauri::command]
async fn export_chunk(saving: State<'_, Saving>, request: ipc::Request<'_>) -> Result<(), String> {
    let ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Missing export data.".into());
    };
    let mut current = saving.0.lock().unwrap();
    current
        .as_mut()
        .ok_or("No save in progress.")?
        .append(bytes)
}

#[tauri::command]
async fn end_export(saving: State<'_, Saving>, complete: bool) -> Result<(), String> {
    let export = saving.0.lock().unwrap().take();
    if complete {
        export.ok_or("No save in progress.")?.finish()?;
    }
    Ok(())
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
        .manage(Saving::default())
        .invoke_handler(tauri::generate_handler![
            take_project,
            project_chunk,
            save_export,
            export_chunk,
            end_export,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("could not start Hesh Studio");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_complete_exports_replace_an_existing_project() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.hesh");
        std::fs::write(&path, b"original").unwrap();
        let mut save = Export::new(&path, 12).unwrap();
        save.append(b"HESHST01").unwrap();
        assert!(save.append(&[0; 5]).is_err());
        assert!(save.finish().is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        assert!(open_project(path.clone()).is_err());

        let mut save = Export::new(&path, 12).unwrap();
        save.append(b"HESHST01").unwrap();
        save.append(&[0; 4]).unwrap();
        save.finish().unwrap();
        assert_eq!(open_project(path).unwrap().limit(), 12);
    }
}
