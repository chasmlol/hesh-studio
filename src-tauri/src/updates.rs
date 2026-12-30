use std::{sync::Mutex, time::Duration};
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

// Keep the trusted download URL and signature in the native process. The
// frontend can only request the specific version returned by the last check.
#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

fn installer_url(version: &str) -> String {
    format!("https://github.com/chasmlol/hesh-studio/releases/download/v{version}/Hesh-Studio-{version}-Windows-x64-Setup.exe")
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<Option<(String, String)>, String> {
    let result = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    if let Some(update) = &result {
        if update.download_url.as_str() != installer_url(&update.version) {
            return Err("Unexpected Studio update source.".into());
        }
    }
    let info = result
        .as_ref()
        .map(|u| (u.version.clone(), u.body.clone().unwrap_or_default()));
    *pending.0.lock().unwrap() = result;
    Ok(info)
}

#[tauri::command]
pub async fn install_update(
    version: String,
    progress: Channel<(u64, Option<u64>)>,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let mut update = pending
        .0
        .lock()
        .unwrap()
        .take()
        .filter(|u| u.version == version)
        .ok_or("Check for updates again.")?;
    update.timeout = Some(Duration::from_secs(1800));
    let mut downloaded = 0;
    let mut sent = 0;
    // Tauri verifies the complete installer against our embedded public key
    // before handing it to Windows. No file paths or commands come from JS.
    update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk as u64;
                if downloaded - sent >= 512 * 1024 || Some(downloaded) == total {
                    sent = downloaded;
                    let _ = progress.send((downloaded, total));
                }
            },
            || {
                let _ = progress.send((0, Some(0)));
            },
        )
        .await
        .map_err(|e| e.to_string())
}
