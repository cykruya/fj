//! The browser extension that Jan Browser MCP works through. The installer has
//! it, as no browser can fetch it from a store without a network.

use tauri::{AppHandle, Manager, Runtime};

/// Made by scripts/mcp-servers/build.mjs and listed in `bundle.resources`.
const FOLDER: &str = "resources/browser-extension/unpacked";

/// The folder to choose under "Load unpacked" in the browser.
#[tauri::command]
pub fn browser_extension_folder<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    let folder = crate::core::mcp::bundled::plain(&resources).join(
        // With the separators that a file dialog takes.
        FOLDER.split('/').collect::<std::path::PathBuf>(),
    );
    if !folder.join("manifest.json").is_file() {
        return Err(format!(
            "The browser extension is missing: {}",
            folder.display()
        ));
    }
    Ok(folder.to_string_lossy().into_owned())
}
