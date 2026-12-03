//! Linux WebKit downloads blob links through its native download facility.
//! Never turn blob HTML into navigation with the app's IPC authority.
use tauri::{Manager, Url, WebviewWindow};

#[cfg(target_os = "linux")]
thread_local! {
    // WebKit objects stay on their native main thread; never in Shell's Send state.
    static ACTIVE: std::cell::RefCell<std::collections::HashMap<String, (webkit2gtk::Download, std::rc::Rc<std::cell::Cell<bool>>)>> = Default::default();
}

pub fn notice(window: &WebviewWindow, url: &str, name: &str, state: &str, progress: Option<f64>) {
    let data = serde_json::json!({"url":url,"name":name,"state":state,"progress":progress});
    let _ = window.eval(format!("window.__agentnetDownloadProgress?.({data})"));
}

#[tauri::command]
pub async fn agentnet_cancel_download(window: WebviewWindow, url: String) -> Result<(), String> {
    let actual = window.url().map_err(|_| "Download is unavailable.")?;
    let blob = Url::parse(&url).map_err(|_| "Invalid download.")?;
    {
        let shell = window.state::<crate::Shell>();
        let page = shell.page.lock().unwrap();
        if window.label() != "main" || !page.as_ref().is_some_and(|p| crate::same_origin(p, &actual) && crate::navigation::page_blob(p, &blob)) {
            return Err("Download is unavailable on this page.".into());
        }
    }
    #[cfg(target_os = "linux")]
    {
        window.with_webview(move |_| {
            use webkit2gtk::DownloadExt;
            let active = ACTIVE.with(|downloads| downloads.borrow().get(&url).cloned());
            if let Some((download, cancelled)) = active { cancelled.set(true); download.cancel(); }
        }).map_err(|_| "The download could not be cancelled.".to_string())
    }
    #[cfg(not(target_os = "linux"))]
    { Err("Use this platform's download controls.".into()) }
}

fn filename(name: &str) -> bool {
    !name.is_empty() && name.len() <= 255 && name != "." && name != ".."
        && !name.contains(['/', '\\', ':']) && !name.chars().any(|c| c.is_control())
}

#[tauri::command]
pub async fn agentnet_download_blob(window: WebviewWindow, url: String, name: String) -> Result<(), String> {
    let actual = window.url().map_err(|_| "Download is unavailable.")?;
    let blob = Url::parse(&url).map_err(|_| "Invalid download.")?;
    if !filename(&name) { return Err("Invalid download filename.".into()); }
    {
        let shell = window.state::<crate::Shell>();
        let page = shell.page.lock().unwrap();
        if window.label() != "main" || !page.as_ref().is_some_and(|p| crate::same_origin(p, &actual) && crate::navigation::page_blob(p, &blob)) {
            return Err("Download is unavailable on this page.".into());
        }
        let mut pending = shell.downloads.lock().unwrap();
        if pending.len() >= 32 { return Err("Too many downloads are starting. Try again shortly.".into()); }
        pending.insert(url.clone(), name.into());
    }
    #[cfg(target_os = "linux")]
    {
        let uri = url.clone();
        let native_window = window.clone();
        let (done, result) = std::sync::mpsc::channel();
        if window.with_webview(move |view| {
            use webkit2gtk::{DownloadExt, WebViewExt};
            if ACTIVE.with(|downloads| downloads.borrow().len() >= 32) {
                native_window.state::<crate::Shell>().downloads.lock().unwrap().remove(&uri);
                let _ = done.send(Err("Too many active downloads. Try again shortly.".to_string()));
                return;
            }
            let Some(download) = view.inner().download_uri(&uri) else {
                native_window.state::<crate::Shell>().downloads.lock().unwrap().remove(&uri);
                let _ = done.send(Err("The download could not start.".to_string()));
                return;
            };
            let cancelled = std::rc::Rc::new(std::cell::Cell::new(false));
            ACTIVE.with(|downloads| downloads.borrow_mut().insert(uri.clone(), (download.clone(), cancelled.clone())));
			// The native handle now exists, so cancellation can reach WebKit
			// even when a blob emits all received data in one batch.
			notice(&native_window, &uri, "", "saving", None);
            let failed = std::rc::Rc::new(std::cell::RefCell::new(None));
            let failure = failed.clone();
            download.connect_failed(move |_, error| {
                *failure.borrow_mut() = Some(if cancelled.get() && error.matches(webkit2gtk::DownloadError::CancelledByUser) {
                    "Download cancelled.".to_string()
                } else { "The download did not finish. Retry from its message.".to_string() });
            });
            let progress_window = native_window.clone();
            let progress_uri = uri.clone();
            let last_progress = std::cell::Cell::new(-1i32);
            download.connect_received_data(move |download, _| {
                let progress = download.estimated_progress().clamp(0.0, 1.0);
                let percent = (progress * 100.0) as i32;
                if last_progress.replace(percent) != percent {
                    notice(&progress_window, &progress_uri, "", "saving", Some(progress));
                }
            });
            download.connect_finished(move |_| {
                ACTIVE.with(|downloads| downloads.borrow_mut().remove(&uri));
                let shell = native_window.state::<crate::Shell>();
                shell.downloads.lock().unwrap().remove(&uri);
                // This download's own failure signal, not Wry's flag shared by all downloads.
                let outcome = finish(&mut shell.download_destinations.lock().unwrap(), &mut shell.saved_downloads.lock().unwrap(), &uri, failed.borrow_mut().take());
                let _ = done.send(outcome);
            });
        }).is_err() {
            window.state::<crate::Shell>().downloads.lock().unwrap().remove(&url);
            return Err("The download could not start.".into());
        }
        // Completion is WebKit's terminal download signal, not IPC acceptance.
        tauri::async_runtime::spawn_blocking(move || result.recv().unwrap_or_else(|_| Err("The download ended before completion.".into())))
            .await.map_err(|_| "The download ended before completion.".to_string())?
    }
    #[cfg(not(target_os = "linux"))]
    { window.state::<crate::Shell>().downloads.lock().unwrap().remove(&url); Err("Use this platform's normal download link.".into()) }
}

/// Records a file the native downloader finished saving; nothing else is revealable.
pub fn remember(shell: &crate::Shell, url: &str, path: std::path::PathBuf) {
    record(&mut shell.saved_downloads.lock().unwrap(), url, path);
}

fn record(saved: &mut Vec<(String, std::path::PathBuf)>, url: &str, path: std::path::PathBuf) {
    if saved.len() >= 32 { saved.remove(0); }
    saved.push((url.into(), path));
}

/// Settles one AgentNet-owned Linux download: releases its destination and
/// makes it revealable only when this download itself succeeded.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn finish(destinations: &mut std::collections::HashMap<String, std::path::PathBuf>, saved: &mut Vec<(String, std::path::PathBuf)>, url: &str, failure: Option<String>) -> Result<(), String> {
    let path = destinations.remove(url);
    if let Some(error) = failure { return Err(error); }
    if let Some(path) = path { record(saved, url, path); }
    Ok(())
}

/// Whether AgentNet's own per-download callback settles this download.
pub fn native_owned(url: &str) -> bool {
    #[cfg(target_os = "linux")]
    { ACTIVE.with(|downloads| downloads.borrow().contains_key(url)) }
    #[cfg(not(target_os = "linux"))]
    { let _ = url; false }
}

/// The saved file for this download, or a clear reason it cannot be shown.
fn reveal_target(saved: &[(String, std::path::PathBuf)], url: &str) -> Result<std::path::PathBuf, String> {
    let path = saved.iter().rev().find(|(u, _)| u == url).map(|(_, p)| p.clone())
        .ok_or("AgentNet can only show files it saved since it started.")?;
    if !path.parent().is_some_and(|dir| dir.is_dir()) { return Err("The folder this file was saved to no longer exists.".into()); }
    // A file replaced by a symlink would reveal the link's target instead.
    if !std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_file()) { return Err("This file was moved or deleted.".into()); }
    Ok(path)
}

/// Shows a file this app saved in the system file manager, selected where supported.
#[tauri::command]
pub async fn agentnet_reveal_download(window: WebviewWindow, url: String) -> Result<(), String> {
    let actual = window.url().map_err(|_| "Download is unavailable.")?;
    let shell = window.state::<crate::Shell>();
    if window.label() != "main" || !shell.page.lock().unwrap().as_ref().is_some_and(|p| crate::same_origin(p, &actual)) {
        return Err("Download is unavailable on this page.".into());
    }
    let path = reveal_target(&shell.saved_downloads.lock().unwrap(), &url)?;
    let Err(_) = tauri_plugin_opener::reveal_item_in_dir(&path) else { return Ok(()) };
    // The plugin's Linux fallback asks a portal for a URI where it needs a
    // file descriptor: open the validated folder with the AppImage-safe launcher.
    #[cfg(target_os = "linux")]
    if let Some(folder) = path.parent().and_then(|dir| Url::from_directory_path(dir).ok()) {
        crate::external::open(window.app_handle(), &folder, &crate::log_path(window.app_handle()));
        return Ok(());
    }
    Err("Couldn’t open your file manager.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn download_names_cannot_choose_a_path() {
        for n in ["agent-result.txt", "unsafe.html", "picture.svg"] { assert!(filename(n)); }
        for n in ["", ".", "..", "../secret", "/tmp/secret", "C:\\secret", "x\0y", "x\ny"] { assert!(!filename(n)); }
    }
    #[test]
    fn reveal_shows_only_files_this_app_saved() {
        let dir = std::env::temp_dir().join(format!("agentnet-reveal-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("saved.txt");
        std::fs::write(&file, b"x").unwrap();
        let saved = vec![("blob:host/a".to_string(), file.clone()), ("blob:host/gone".to_string(), dir.join("missing").join("f.txt"))];
        assert_eq!(reveal_target(&saved, "blob:host/a"), Ok(file.clone()));
        assert!(reveal_target(&saved, "/etc/passwd").unwrap_err().contains("only show files it saved"));
        assert!(reveal_target(&saved, "blob:host/gone").unwrap_err().contains("no longer exists"));
        std::fs::remove_file(&file).unwrap();
        assert_eq!(reveal_target(&saved, "blob:host/a"), Err("This file was moved or deleted.".into()));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc", &file).unwrap();
            assert_eq!(reveal_target(&saved, "blob:host/a"), Err("This file was moved or deleted.".into()), "a symlink never reveals its target");
            std::fs::remove_file(&file).unwrap();
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn cancelled_download_never_makes_a_later_save_unrevealable_or_wrong() {
        let dir = std::env::temp_dir().join(format!("agentnet-cancel-save-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (mut destinations, mut saved) = (std::collections::HashMap::new(), Vec::new());
        destinations.insert("blob:host/cancel".to_string(), dir.join("cancel.txt"));
        assert_eq!(finish(&mut destinations, &mut saved, "blob:host/cancel", Some("Download cancelled.".into())), Err("Download cancelled.".into()));
        assert!(destinations.is_empty() && saved.is_empty(), "a cancelled download releases its name and is never revealable");
        let file = dir.join("save.txt");
        std::fs::write(&file, b"x").unwrap();
        destinations.insert("blob:host/save".to_string(), file.clone());
        assert_eq!(finish(&mut destinations, &mut saved, "blob:host/save", None), Ok(()));
        assert_eq!(reveal_target(&saved, "blob:host/save"), Ok(file));
        assert!(reveal_target(&saved, "blob:host/cancel").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
