//! Opens the help file that ships with the app. It is a compiled HTML help file
//! (CHM), so it needs no network and no browser.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, Runtime};

/// Built by scripts/build-help.mjs and listed in `bundle.resources`.
const FILE: &str = "resources/help/Jan.chm";

/// Opens the help at `topic`, a page inside the file such as
/// `desktop/quickstart.html`, or at its first page.
#[tauri::command]
pub fn open_help<R: Runtime>(app: AppHandle<R>, topic: Option<String>) -> Result<(), String> {
    let file = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join(FILE);
    if !file.is_file() {
        return Err(format!("The help file is missing: {}", file.display()));
    }
    let topic = topic.filter(|topic| is_topic(topic));
    open(&app, file, topic)
}

/// A page name, and nothing that could mean something else to the viewer.
fn is_topic(topic: &str) -> bool {
    let (page, anchor) = topic.split_once('#').unwrap_or((topic, ""));
    let plain = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c))
    };
    page.ends_with(".html") && plain(page) && plain(anchor)
}

/// What `hh.exe` takes: the file, and the page after `::`. It does not
/// understand the `\\?\` prefix a resolved path can carry.
#[cfg(any(windows, test))]
fn viewer_target(file: &str, topic: Option<&str>) -> String {
    let file = file.strip_prefix(r"\\?\").unwrap_or(file);
    match topic {
        Some(topic) => format!("{file}::/{topic}"),
        None => file.to_string(),
    }
}

#[cfg(windows)]
fn open<R: Runtime>(_: &AppHandle<R>, file: PathBuf, topic: Option<String>) -> Result<(), String> {
    let windows = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    std::process::Command::new(PathBuf::from(windows).join("hh.exe"))
        .arg(viewer_target(&file.to_string_lossy(), topic.as_deref()))
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open {}: {e}", file.display()))
}

/// Elsewhere the default CHM reader opens it, and none takes a page.
#[cfg(not(windows))]
fn open<R: Runtime>(app: &AppHandle<R>, file: PathBuf, _: Option<String>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|e| format!("Could not open {}: {e}", file.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_viewer_gets_the_file_and_the_page() {
        let file = r"C:\Program Files\Jan\resources\help\Jan.chm";
        assert_eq!(viewer_target(file, None), file);
        assert_eq!(
            viewer_target(&format!(r"\\?\{file}"), Some("desktop/index.html")),
            format!("{file}::/desktop/index.html")
        );
    }

    #[test]
    fn only_page_names_are_topics() {
        assert!(is_topic("desktop/quickstart.html"));
        assert!(is_topic("agent/index.html#install"));
        for other in ["", "desktop", "a.html\" -x", "https://jan.ai/a.html", "a b.html"] {
            assert!(!is_topic(other), "{other}");
        }
    }
}
