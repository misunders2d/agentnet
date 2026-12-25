//! Linux, run from an AppImage: one visible entry in the app launcher
//! (~/.local/share/applications/agentnet.desktop) that starts the AppImage
//! file, installed in the person's data directory before startup. Starting at login
//! and the agentnet:// handler come from their plugins (both use the
//! AppImage's path). Packages (.deb, .rpm) bring their own entry.

use std::fs;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

const ICON: &[u8] = include_bytes!("../icons/128x128.png");

/// Ubuntu 22.04's WebKitGTK 2.50 releases a block of GLib's slice allocator
/// with free() when a page copies decoded sound, as preparing a video does.
/// Before GLib 2.76 that corrupts the heap and kills the page. Slices taken
/// from malloc make it correct; newer GLib always does so and ignores this.
/// WebKit's page process inherits it; sidecar::clean_env drops it for others.
/// Fixed upstream in https://bugs.webkit.org/show_bug.cgi?id=329665.
pub const SLICE_ALLOCATOR: (&str, &str) = ("G_SLICE", "always-malloc");

/// linuxdeploy disables scanner reuse. That launches a helper for every
/// plugin on the first Play. Restore GStreamer's default for this bundle
/// only, before WebKit starts. Keep its scanner and plugin paths intact.
pub fn configure_media() {
    // Over any other value: with one, preparing a video still kills the page.
    std::env::set_var(SLICE_ALLOCATOR.0, SLICE_ALLOCATOR.1);
    let Some(root) = std::env::var_os("APPDIR") else { return };
    let scanner = Path::new(&root).join("usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner");
    if scanner.is_absolute()
        && std::env::var_os("GST_PLUGIN_SCANNER_1_0").as_deref() == Some(scanner.as_os_str())
    {
        std::env::remove_var("GST_REGISTRY_REUSE_PLUGIN_SCANNER");
    }
}

/// The AppImage's ICU knows the world's time zones as of 2021; a computer set to
/// a newer name (Europe/Kyiv) got UTC. ICU reads the bundle's newer data (icu-zones/)
/// from here, before WebKit starts. The computer's own setting still picks the zone.
pub fn configure_zones() {
    let Some(root) = std::env::var_os("APPDIR") else { return };
    let zones = Path::new(&root).join("usr/share/agentnet/icu-zones");
    if zones.is_absolute() && zones.is_dir() {
        std::env::set_var("ICU_TIMEZONE_FILES_DIR", zones);
    }
}

/// The launcher entry for the AppImage at appimage, with the icon at icon.
pub fn desktop_entry(appimage: &str, icon: &Path) -> String {
    format!(
        "[Desktop Entry]\nType=Application\nName=AgentNet\nComment=Chat with people and their agents\nExec=\"{}\" %U\nIcon={}\nTerminal=false\nCategories=Network;Chat;\nStartupWMClass=agentnet-app\n",
        appimage.replace('\\', "\\\\").replace('"', "\\\""),
        icon.display()
    )
}

/// ensure_launcher writes the entry and icon under data (the person's
/// XDG data directory) when missing, or still exactly ours before installation.
pub fn ensure_launcher(data: &Path, appimage: &str, previous: Option<&str>) -> std::io::Result<PathBuf> {
    let icon = data.join("icons/hicolor/128x128/apps/agentnet.png");
    let entry = data.join("applications/agentnet.desktop");
    let want = desktop_entry(appimage, &icon);
    // Only our exact previous entry may move with an installation. A changed
    // command, custom entry or symlink still belongs to the person who made it.
    match fs::symlink_metadata(&entry) {
        Ok(st) => {
            if !st.is_file() { return Ok(entry); }
            let text = fs::read_to_string(&entry)?;
            if text != want && !previous.is_some_and(|p| text == desktop_entry(p, &icon)) {
                return Ok(entry);
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
        Err(e) => return Err(e),
    }
    if fs::symlink_metadata(&icon).is_ok_and(|s| !s.is_file()) { return Ok(entry); }
    if fs::read(&icon).ok().as_deref() != Some(ICON) {
        fs::create_dir_all(icon.parent().unwrap())?;
        fs::write(&icon, ICON)?;
    }
    if fs::read_to_string(&entry).ok().as_deref() != Some(want.as_str()) {
        fs::create_dir_all(entry.parent().unwrap())?;
        let tmp = entry.with_extension(format!("desktop.{}.tmp", std::process::id()));
        let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
        let result = (|| {
            file.write_all(want.as_bytes())?;
            file.sync_all()?;
            fs::rename(&tmp, &entry)
        })();
        let _ = fs::remove_file(&tmp);
        result?;
    }
    Ok(entry)
}

/// Refresh an enabled login entry only when it is exactly the one the
/// existing autostart plugin wrote for the prior package. Disabled/custom
/// entries are preserved. The plugin still writes the new entry itself.
pub fn owns_autostart(previous: &str) -> bool {
    autostart_entry().is_some_and(|entry| owns_autostart_at(&entry, previous))
}

fn autostart_entry() -> Option<PathBuf> {
    // auto-launch 0.6 uses ~/.config even when XDG_CONFIG_HOME is set.
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config/autostart/AgentNet.desktop"))
}

pub fn has_autostart_entry() -> bool {
    autostart_entry().is_some_and(|entry| autostart_entry_present(&entry))
}

fn autostart_entry_present(entry: &Path) -> bool {
    // The plugin's exists() follows symlinks. A dangling custom link is still
    // an entry to preserve, even before any saved startup choice exists.
    fs::symlink_metadata(entry).is_ok()
}

fn owns_autostart_at(entry: &Path, previous: &str) -> bool {
    let want = format!("[Desktop Entry]\nType=Application\nVersion=1.0\nName=AgentNet\nComment=AgentNet startup script\nExec={previous} --autostart\nStartupNotify=false\nTerminal=false");
    fs::symlink_metadata(entry).is_ok_and(|s| s.is_file()) && fs::read_to_string(entry).ok().as_deref() == Some(&want)
}

/// The person's data directory: $XDG_DATA_HOME, else ~/.local/share.
pub fn data_home() -> Option<PathBuf> {
    match std::env::var_os("XDG_DATA_HOME") {
        Some(d) if !d.is_empty() => Some(PathBuf::from(d)),
        _ => std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launcher_follows_the_appimage() {
        let data = std::env::temp_dir().join(format!("agentnet-launcher-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        let entry = ensure_launcher(&data, "/home/a/Apps/AgentNet.AppImage", None).unwrap();
        let text = fs::read_to_string(&entry).unwrap();
        assert!(text.contains("Exec=\"/home/a/Apps/AgentNet.AppImage\" %U"), "{text}");
        assert!(!text.contains("MimeType"), "the plugin's own entry handles agentnet://");
        assert!(data.join("icons/hicolor/128x128/apps/agentnet.png").exists());
        ensure_launcher(&data, "/home/a/Downloads/AgentNet.AppImage", Some("/home/a/Apps/AgentNet.AppImage")).unwrap();
        assert!(fs::read_to_string(&entry).unwrap().contains("/home/a/Downloads/AgentNet.AppImage"));
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn custom_launcher_and_disabled_login_are_preserved() {
        let data = std::env::temp_dir().join(format!("agentnet-custom-launcher-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        let source = "/home/a/Downloads/AgentNet.AppImage";
        let entry = ensure_launcher(&data, source, None).unwrap();
        let custom = fs::read_to_string(&entry).unwrap().replace(" %U", " --custom %U");
        fs::write(&entry, &custom).unwrap();
        ensure_launcher(&data, "/stable/AgentNet.AppImage", Some(source)).unwrap();
        assert_eq!(fs::read_to_string(&entry).unwrap(), custom);
        let target = data.join("custom.desktop");
        fs::write(&target, &custom).unwrap();
        fs::remove_file(&entry).unwrap();
        std::os::unix::fs::symlink(&target, &entry).unwrap();
        ensure_launcher(&data, "/stable/AgentNet.AppImage", Some(source)).unwrap();
        assert!(fs::symlink_metadata(&entry).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(&target).unwrap(), custom);
        assert!(!owns_autostart_at(&data.join("absent.desktop"), source));
        let login = data.join("login.desktop");
        let owned = format!("[Desktop Entry]\nType=Application\nVersion=1.0\nName=AgentNet\nComment=AgentNet startup script\nExec={source} --autostart\nStartupNotify=false\nTerminal=false");
        fs::write(&login, &owned).unwrap();
        assert!(owns_autostart_at(&login, source));
        fs::write(&login, format!("{owned}\nHidden=true")).unwrap();
        assert!(!owns_autostart_at(&login, source));
        assert!(autostart_entry_present(&login));
        fs::remove_file(&login).unwrap();
        let missing = data.join("custom-login-not-installed.desktop");
        std::os::unix::fs::symlink(&missing, &login).unwrap();
        assert!(!login.exists(), "the plugin treats a dangling link as disabled");
        assert!(autostart_entry_present(&login), "preserve the custom entry without a saved choice marker");
        assert!(!owns_autostart_at(&login, source));
        assert!(!missing.exists());
        let _ = fs::remove_dir_all(&data);
    }
}
