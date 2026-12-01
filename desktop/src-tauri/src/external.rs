//! Web links leave the window for the person's browser.
//!
//! On Linux the AppImage runtime points LD_LIBRARY_PATH, GIO_MODULE_DIR,
//! XDG_DATA_DIRS and more into its own mount. The opener plugin handed all
//! of that to the system's xdg-open, whose /bin/sh then loaded the bundled
//! libreadline (a dependency of a bundled GStreamer plugin) and died with
//! exit 127 before any browser started: every link and YouTube card did
//! nothing (owner's report, December 1, 2026). The launcher now gets the
//! cleaned environment the agentnet program gets, and a launcher that fails
//! is logged instead of ignored. The log names only the link's scheme and
//! host: paths and queries can carry private tokens.

use std::path::Path;

use url::Url;

/// describe names a link for the log without its credentials, path or query.
pub fn describe(url: &Url) -> String {
    match url.host_str() {
        Some(host) => format!("{}://{host}", url.scheme()),
        None => format!("{}:", url.scheme()),
    }
}

fn note(log: &Path, what: &str, problem: &str) {
    crate::sidecar::append_log(log, format!("agentnet-app: could not open {what} in the browser: {problem}\n").as_bytes());
}

/// launchers are the system's link openers, tried in order, each with the
/// AppImage's own variables removed from vars.
#[cfg(target_os = "linux")]
pub fn launchers(url: &str, vars: Vec<(std::ffi::OsString, std::ffi::OsString)>, appdir: Option<&str>) -> Vec<std::process::Command> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let changes = crate::sidecar::clean_env(vars.clone().into_iter(), appdir);
    [("xdg-open", None), ("gio", Some("open"))]
        .into_iter()
        .map(|(program, verb)| {
            let mut cmd = Command::new(program);
            cmd.args(verb).arg(url).env_clear().envs(vars.iter().cloned());
            for (k, v) in &changes {
                match v {
                    Some(v) => cmd.env(k, v),
                    None => cmd.env_remove(k),
                };
            }
            // Its own process group: the browser it may start outlives the app.
            cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).current_dir("/").process_group(0);
            cmd
        })
        .collect()
}

/// open hands url to the system's browser and logs a failure.
#[cfg(target_os = "linux")]
pub fn open<R: tauri::Runtime>(_app: &tauri::AppHandle<R>, url: &Url, log: &Path) {
    let appdir = std::env::var("APPDIR").ok();
    let what = describe(url);
    let mut problem = String::from("no launcher");
    for mut cmd in launchers(url.as_str(), std::env::vars_os().collect(), appdir.as_deref()) {
        match cmd.spawn() {
            Ok(mut child) => {
                // xdg-open can run as long as a browser it started: wait aside.
                let (log, what) = (log.to_owned(), what.clone());
                std::thread::spawn(move || match child.wait() {
                    Ok(status) if status.success() => {}
                    Ok(status) => note(&log, &what, &format!("the launcher failed ({status})")),
                    Err(e) => note(&log, &what, &e.to_string()),
                });
                return;
            }
            Err(e) => problem = format!("{:?}: {e}", cmd.get_program()),
        }
    }
    note(log, &what, &problem);
}

#[cfg(not(target_os = "linux"))]
pub fn open<R: tauri::Runtime>(app: &tauri::AppHandle<R>, url: &Url, log: &Path) {
    use tauri_plugin_opener::OpenerExt;
    if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        note(log, &describe(url), &e.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_log_never_names_a_path_query_or_password() {
        let u = Url::parse("https://user:secret@www.youtube.com/watch?v=DZl0J-eTjz8&t=private#x").unwrap();
        assert_eq!(describe(&u), "https://www.youtube.com");
        assert_eq!(describe(&Url::parse("mailto:a@example.com").unwrap()), "mailto:");
    }

    /// The owner's failure, reproduced on any Linux: an AppImage mount whose
    /// library directory breaks every dynamically linked program, as the
    /// bundled libreadline broke /bin/sh. The link opener must still run and
    /// receive the link; with the inherited environment it never ran.
    #[cfg(target_os = "linux")]
    #[test]
    fn links_open_outside_the_appimage_environment() {
        use std::ffi::OsString;
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("agentnet-external-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let mount = root.join(".mount_AgentXYZ");
        let lib = mount.join("usr/lib");
        let bin = root.join("bin");
        std::fs::create_dir_all(&lib).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(mount.join("usr/bin")).unwrap();
        std::fs::write(lib.join("libc.so.6"), b"not a library").unwrap();
        let record = root.join("opened");
        let opener = bin.join("xdg-open");
        std::fs::write(&opener, format!("#!/bin/sh\nprintf '%s\\n' \"$1\" \"${{LD_LIBRARY_PATH-unset}}\" >'{}'\n", record.display())).unwrap();
        std::fs::set_permissions(&opener, std::fs::Permissions::from_mode(0o755)).unwrap();
        let link = "https://youtu.be/DZl0J-eTjz8";
        let vars: Vec<(OsString, OsString)> = vec![
            ("PATH".into(), format!("{}/usr/bin:{}:/usr/bin:/bin", mount.display(), bin.display()).into()),
            ("LD_LIBRARY_PATH".into(), lib.clone().into_os_string()),
            ("APPDIR".into(), mount.clone().into_os_string()),
            ("HOME".into(), root.clone().into_os_string()),
        ];
        let appdir = mount.to_str().unwrap();

        // The old path: the opener inherited the mount's libraries and died.
        let mut inherited = std::process::Command::new(&opener);
        inherited.arg(link).env_clear().envs(vars.iter().cloned()).stderr(std::process::Stdio::null());
        let status = inherited.status().unwrap();
        assert!(!status.success() && !record.exists(), "fixture must break an inheriting launcher: {status}");

        let mut cmds = launchers(link, vars, Some(appdir));
        assert_eq!(cmds.len(), 2);
        let envs: Vec<_> = cmds[0].get_envs().map(|(k, v)| (k.to_owned(), v.map(|v| v.to_owned()))).collect();
        assert!(envs.iter().all(|(_, v)| v.as_ref().map_or(true, |v| !v.to_string_lossy().contains(appdir))), "{envs:?}");
        let status = cmds[0].status().unwrap();
        assert!(status.success(), "{status}");
        assert_eq!(std::fs::read_to_string(&record).unwrap(), format!("{link}\nunset\n"));
        assert_eq!(cmds[1].get_program(), "gio");
        assert_eq!(cmds[1].get_args().collect::<Vec<_>>(), ["open", link]);
        std::fs::remove_dir_all(root).unwrap();
    }
}
