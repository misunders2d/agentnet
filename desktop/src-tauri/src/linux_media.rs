//! Prepare the packaged GStreamer registry outside the WebKit process.
use std::ffi::{c_char, c_int, c_void, CString, OsStr};
use std::fs::{self, DirBuilder};
use std::os::unix::{ffi::OsStrExt, fs::DirBuilderExt, process::CommandExt};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{Manager, WebviewWindow};

pub const HELPER: &str = "--agentnet-prepare-bundled-media";
static OWN_REGISTRY: OnceLock<PathBuf> = OnceLock::new();
const PREPARE_LIMIT: Duration = Duration::from_secs(3);

pub fn owns_registry(value: &OsStr) -> bool {
    OWN_REGISTRY
        .get()
        .is_some_and(|path| path.as_os_str() == value)
}

#[derive(Default)]
pub struct MediaRegistry {
    ready: Arc<(Mutex<bool>, Condvar)>,
    directory: Option<PathBuf>,
    stop_requested: Arc<AtomicBool>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

fn bundle() -> Option<PathBuf> {
    let root = PathBuf::from(std::env::var_os("APPDIR")?);
    let scanner = std::env::var_os("GST_PLUGIN_SCANNER_1_0")?;
    bundled_scanner(&root, &scanner).then_some(root)
}

fn bundled_scanner(root: &std::path::Path, scanner: &OsStr) -> bool {
    root.is_absolute()
        && scanner
            == root
                .join("usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner")
                .as_os_str()
}

impl MediaRegistry {
    pub fn enabled(&self) -> bool {
        self.directory.is_some()
    }

    // Before WebKit starts, select the private registry path but do not wait
    // for discovery. Respect an explicitly configured registry.
    pub fn start() -> Self {
        let mut registry = Self::default();
        let Some(root) = bundle() else {
            return registry;
        };
        if std::env::var_os("GST_REGISTRY").is_some()
            || std::env::var_os("GST_REGISTRY_1_0").is_some()
        {
            return registry;
        }
        let Ok(exe) = std::env::current_exe() else {
            return registry;
        };
        use std::hash::{BuildHasher, Hasher};
        let suffix = std::collections::hash_map::RandomState::new()
            .build_hasher()
            .finish();
        let directory = std::env::temp_dir().join(format!(
            "agentnet-media-{}-{suffix:016x}",
            std::process::id()
        ));
        if DirBuilder::new().mode(0o700).create(&directory).is_err() {
            return registry;
        }
        let private_registry = directory.join("registry.bin");
        let staging = directory.join("preparing.bin");
        let ready = registry.ready.clone();
        let stop_requested = registry.stop_requested.clone();
        let work = move || {
            let mut helper = Command::new(exe);
            helper
                .arg(HELPER)
                .env("GST_REGISTRY", &staging)
                .current_dir(root.join("usr"))
                .process_group(0)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            if !stop_requested.load(Ordering::Acquire) {
                if let Ok(mut child) = helper.spawn() {
                    if complete_helper(&mut child, &stop_requested, Instant::now() + PREPARE_LIMIT)
                    {
                        let _ = fs::rename(&staging, &private_registry);
                    }
                }
            }
            let (done, notify) = &*ready;
            *done.lock().unwrap() = true;
            notify.notify_all();
        };
        let Ok(worker) = std::thread::Builder::new().spawn(work) else {
            let _ = fs::remove_dir_all(directory);
            return registry;
        };
        registry.worker = Mutex::new(Some(worker));
        let path = directory.join("registry.bin");
        let _ = OWN_REGISTRY.set(path.clone());
        std::env::set_var("GST_REGISTRY", path);
        registry.directory = Some(directory);
        registry
    }
}

impl MediaRegistry {
    pub fn stop(&self) {
        self.stop_requested.store(true, Ordering::Release);
        if let Some(worker) = self.worker.lock().unwrap().take() {
            let _ = worker.join();
            if let Some(path) = &self.directory {
                let _ = fs::remove_dir_all(path);
            }
        }
    }
}

impl Drop for MediaRegistry {
    fn drop(&mut self) {
        self.stop();
    }
}

fn complete_helper(child: &mut Child, stopped: &AtomicBool, deadline: Instant) -> bool {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if !stopped.load(Ordering::Acquire) && Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(15));
            }
            _ => {
                // Only this helper invocation and the scanners it started.
                unsafe {
                    kill(-(child.id() as c_int), 9);
                }
                let reap_until = Instant::now() + Duration::from_millis(200);
                while Instant::now() < reap_until && matches!(child.try_wait(), Ok(None)) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                return false;
            }
        }
    }
}

#[tauri::command]
pub async fn agentnet_bundled_media_ready(window: WebviewWindow) {
    let registry = window.state::<MediaRegistry>();
    if !registry.enabled() || window.label() != "main" {
        return;
    }
    let Ok(actual) = window.url() else { return };
    if !window
        .state::<crate::Shell>()
        .page
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|page| crate::same_origin(page, &actual))
    {
        return;
    }
    let ready = registry.ready.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let (done, notify) = &*ready;
        drop(notify.wait_timeout_while(done.lock().unwrap(), PREPARE_LIMIT, |done| !*done));
    })
    .await;
}

#[link(name = "dl")]
extern "C" {
    fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(handle: *mut c_void, name: *const c_char) -> *mut c_void;
    fn kill(pid: c_int, sig: c_int) -> c_int;
}

// Only the own-app helper reaches this path. The library and plugin scanner
// come from the same bundle as WebKit, and the helper never opens an app window.
pub fn prepare() -> bool {
    let Some(root) = bundle() else { return false };
    let Some(registry) = std::env::var_os("GST_REGISTRY") else {
        return false;
    };
    if !PathBuf::from(registry).is_absolute() {
        return false;
    }
    let Ok(library) = CString::new(
        root.join("usr/lib/libgstreamer-1.0.so.0")
            .as_os_str()
            .as_bytes(),
    ) else {
        return false;
    };
    unsafe {
        let handle = dlopen(library.as_ptr(), 2); // RTLD_NOW
        if handle.is_null() {
            return false;
        }
        let symbol = dlsym(handle, c"gst_init_check".as_ptr());
        if symbol.is_null() {
            return false;
        }
        let init: unsafe extern "C" fn(
            *mut c_int,
            *mut *mut *mut c_char,
            *mut *mut c_void,
        ) -> c_int = std::mem::transmute(symbol);
        init(
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        ) != 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helper_failure_and_cancel_are_bounded() {
        let stopped = AtomicBool::new(false);
        let mut failed = Command::new("/bin/false").process_group(0).spawn().unwrap();
        assert!(!complete_helper(
            &mut failed,
            &stopped,
            Instant::now() + PREPARE_LIMIT
        ));
        assert!(failed.try_wait().unwrap().is_some());

        stopped.store(true, Ordering::Release);
        let mut running = Command::new("/bin/sleep")
            .arg("30")
            .process_group(0)
            .spawn()
            .unwrap();
        assert!(!complete_helper(
            &mut running,
            &stopped,
            Instant::now() + PREPARE_LIMIT
        ));
        assert!(running.try_wait().unwrap().is_some());
    }

    #[test]
    fn stop_joins_once_and_removes_only_the_owned_registry() {
        let directory = std::env::temp_dir().join(format!(
            "agentnet-media-cleanup-test-{}",
            std::process::id()
        ));
        DirBuilder::new().mode(0o700).create(&directory).unwrap();
        fs::write(directory.join("registry.bin"), b"synthetic").unwrap();
        let mut registry = MediaRegistry::default();
        registry.directory = Some(directory.clone());
        *registry.worker.get_mut().unwrap() = Some(std::thread::spawn(|| {}));
        registry.stop();
        registry.stop();
        assert!(registry.stop_requested.load(Ordering::Acquire));
        assert!(!directory.exists());
    }

    #[test]
    fn preparation_is_limited_to_the_packaged_scanner() {
        let root = std::path::Path::new("/mount/AgentNet");
        let relative = std::path::Path::new("AgentNet");
        let scanner = "usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner";
        assert!(bundled_scanner(root, root.join(scanner).as_os_str()));
        assert!(!bundled_scanner(
            root,
            OsStr::new("/usr/libexec/gst-plugin-scanner")
        ));
        assert!(!bundled_scanner(
            relative,
            relative.join(scanner).as_os_str()
        ));
    }
}
