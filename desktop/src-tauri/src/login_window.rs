//! How the window appears when Windows starts AgentNet at login (MEL-909):
//! the open window, minimized on the taskbar (its button restores it), or
//! the tray only. The person's choice is a small file in the app's config
//! directory; the login entry keeps its one `--autostart` argument, so
//! existing Run entries keep working. No saved choice is the tray only,
//! as before. Telegram Desktop decides the same way at its first show: an
//! `-autostart` start with "Launch minimized" either hides to the tray or
//! minimizes to the taskbar (tdesktop 0dd1acb, mainwindow.cpp:117-140).

use std::{fs, io::Write, path::Path};

pub const FILE: &str = "login-window";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Window,
    Taskbar,
    Tray,
}

impl Mode {
    pub const ALL: [Mode; 3] = [Mode::Window, Mode::Taskbar, Mode::Tray];

    fn word(self) -> &'static str {
        match self {
            Mode::Window => "window",
            Mode::Taskbar => "taskbar",
            Mode::Tray => "tray",
        }
    }

    /// The tray menu item's id.
    pub fn id(self) -> String {
        format!("{FILE}-{}", self.word())
    }

    pub fn label(self) -> &'static str {
        match self {
            Mode::Window => "Open the window",
            Mode::Taskbar => "Minimized on the taskbar",
            Mode::Tray => "In the tray only",
        }
    }

    pub fn from_id(id: &str) -> Option<Mode> {
        Mode::ALL.into_iter().find(|m| m.id() == id)
    }

    /// Anything unknown (an empty, damaged or newer file) is the tray only.
    fn parse(text: &str) -> Mode {
        Mode::ALL.into_iter().find(|m| m.word() == text.trim()).unwrap_or(Mode::Tray)
    }
}

pub fn read(dir: &Path) -> Mode {
    std::fs::read_to_string(dir.join(FILE)).map(|t| Mode::parse(&t)).unwrap_or(Mode::Tray)
}

pub fn write(dir: &Path, mode: Mode) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!("{FILE}.{}.tmp", std::process::id()));
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
    let written = writeln!(file, "{}", mode.word()).and_then(|()| file.sync_all());
    drop(file);
    let result = written.and_then(|()| fs::rename(&tmp, dir.join(FILE)));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

/// at_start is how this start shows the window: an ordinary start always
/// opens it; only a login start follows the saved choice.
pub fn at_start(autostart: bool, saved: impl FnOnce() -> Mode) -> Mode {
    if autostart { saved() } else { Mode::Window }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("agentnet-login-window-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn ordinary_start_opens_the_window_whatever_was_chosen() {
        for mode in Mode::ALL {
            assert_eq!(at_start(false, || mode), Mode::Window);
            assert_eq!(at_start(true, || mode), mode);
        }
    }

    #[test]
    fn no_or_unknown_choice_keeps_the_tray_only() {
        let d = dir("missing");
        assert_eq!(read(&d), Mode::Tray);
        std::fs::create_dir_all(&d).unwrap();
        for text in ["", "minimized", "WINDOW", "\u{feff}taskbar", "window taskbar"] {
            std::fs::write(d.join(FILE), text).unwrap();
            assert_eq!(read(&d), Mode::Tray, "{text:?}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn each_choice_persists_and_is_found_by_its_menu_item() {
        let d = dir("persist");
        for mode in Mode::ALL {
            write(&d, mode).unwrap();
            assert_eq!(read(&d), mode);
            assert_eq!(Mode::from_id(&mode.id()), Some(mode));
        }
        assert_eq!(Mode::from_id("login"), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn failed_write_preserves_the_saved_choice() {
        let d = dir("write-failed");
        write(&d, Mode::Window).unwrap();
        let tmp = d.join(format!("{FILE}.{}.tmp", std::process::id()));
        fs::create_dir(&tmp).unwrap();
        assert!(write(&d, Mode::Taskbar).is_err());
        assert_eq!(read(&d), Mode::Window);
        fs::remove_dir_all(d).unwrap();
    }
}
