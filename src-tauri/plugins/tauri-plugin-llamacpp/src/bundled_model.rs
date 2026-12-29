//! The small embedding model that ships with the app. The setup guide runs it
//! to test the engine, and document search uses it until another one is set.

use std::path::{Path, PathBuf};

use tauri::Manager;

/// Placed by scripts/download-bin.mjs and listed in `bundle.resources`.
const FILE: &str = "resources/models/all-MiniLM-L6-v2-ggml-model-f16.gguf";

/// Copies the bundled model to `target`, replacing what is there.
#[tauri::command]
pub async fn install_bundled_embedding_model<R: tauri::Runtime>(
    app_handle: tauri::AppHandle<R>,
    target: PathBuf,
) -> Result<(), String> {
    let source = app_handle
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join(FILE);
    tauri::async_runtime::spawn_blocking(move || install(&source, &target))
        .await
        .map_err(|e| e.to_string())?
}

/// Goes through a temporary name, so that an interrupted copy never leaves a
/// truncated model under the real one.
fn install(source: &Path, target: &Path) -> Result<(), String> {
    let fail = |e: std::io::Error| {
        format!(
            "Could not copy {} to {}: {e}",
            source.display(),
            target.display()
        )
    };
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).map_err(fail)?;
    }
    let partial = target.with_extension("part");
    std::fs::copy(source, &partial).map_err(fail)?;
    std::fs::rename(&partial, target).map_err(fail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_into_a_new_folder_and_replaces_an_old_copy() {
        let dir = std::env::temp_dir().join(format!("jan-bundled-model-{}", std::process::id()));
        let source = dir.join("bundle/model.gguf");
        let target = dir.join("models/mini/model.gguf");
        std::fs::create_dir_all(source.parent().unwrap()).unwrap();

        for content in ["first", "second"] {
            std::fs::write(&source, content).unwrap();
            install(&source, &target).unwrap();
            assert_eq!(std::fs::read_to_string(&target).unwrap(), content);
        }
        assert!(!target.with_extension("part").exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_model_names_the_file() {
        let missing = Path::new("/nonexistent/mini.gguf");
        let error = install(missing, &std::env::temp_dir().join("jan-none/model.gguf"));
        assert!(error.unwrap_err().contains("mini.gguf"));
    }
}
