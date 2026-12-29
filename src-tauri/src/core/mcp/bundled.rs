//! The MCP servers that the installer has, so that `npx` need not download
//! them: those of the default list that run on Node.js.
//!
//! scripts/mcp-servers/build.mjs makes a single file of each. They run on the
//! Node.js 12.20.1 beside them, which no other server is started with: current
//! packages need a newer one, and `bun` runs those.

use std::path::{Path, PathBuf};

use serde_json::Value;

/// The npm package and its file in `resources/mcp`.
const SERVERS: [(&str, &str); 4] = [
    ("search-mcp-server", "search-mcp-server.cjs"),
    (
        "@modelcontextprotocol/server-filesystem",
        "server-filesystem.cjs",
    ),
    (
        "@modelcontextprotocol/server-sequential-thinking",
        "server-sequential-thinking.cjs",
    ),
    (
        "serper-search-scrape-mcp-server",
        "serper-search-scrape-mcp-server.cjs",
    ),
];

/// How to start a bundled server instead of the configured command.
#[derive(Debug, PartialEq)]
pub struct BundledServer {
    pub node: PathBuf,
    /// The server's file, then the configured arguments that are for it.
    pub args: Vec<String>,
}

/// The bundled server that `command` with `args` asks for. None when it asks
/// for anything else, for a certain version, or when the files are not there.
pub fn find(command: &str, args: &[Value], resource_dir: &Path) -> Option<BundledServer> {
    if command != "npx" {
        return None;
    }
    let mut args = args
        .iter()
        .filter_map(Value::as_str)
        .skip_while(|arg| matches!(*arg, "-y" | "--yes"));
    let package = args.next()?;
    let package = package.strip_suffix("@latest").unwrap_or(package);
    let (_, file) = SERVERS.iter().find(|(name, _)| *name == package)?;

    let resources = plain(resource_dir).join("resources");
    let node = resources
        .join("bin")
        .join(if cfg!(windows) { "node.exe" } else { "node" });
    let script = resources.join("mcp").join(file);
    (node.is_file() && script.is_file()).then(|| BundledServer {
        node,
        args: std::iter::once(script.to_string_lossy().into_owned())
            .chain(args.map(str::to_string))
            .collect(),
    })
}

/// Without the `\\?\` that a resolved path can carry: Node.js cannot load a
/// script from such a path.
pub fn plain(path: &Path) -> PathBuf {
    match path.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::mcp::constants::DEFAULT_MCP_CONFIG;
    use serde_json::json;

    fn installed() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let node = if cfg!(windows) { "node.exe" } else { "node" };
        std::fs::create_dir_all(dir.path().join("resources/bin")).unwrap();
        std::fs::create_dir_all(dir.path().join("resources/mcp")).unwrap();
        std::fs::write(dir.path().join("resources/bin").join(node), "").unwrap();
        for (_, file) in SERVERS {
            std::fs::write(dir.path().join("resources/mcp").join(file), "").unwrap();
        }
        dir
    }

    fn args(value: Value) -> Vec<Value> {
        value.as_array().unwrap().clone()
    }

    #[test]
    fn a_bundled_server_keeps_its_own_arguments() {
        let dir = installed();
        let asked = args(json!([
            "-y",
            "@modelcontextprotocol/server-filesystem",
            "/data",
            "-y"
        ]));
        let server = find("npx", &asked, dir.path()).unwrap();
        assert!(server.args[0].ends_with("server-filesystem.cjs"));
        assert_eq!(server.args[1..], ["/data", "-y"]);
    }

    #[test]
    fn anything_else_is_left_to_npx() {
        let dir = installed();
        for (command, asked) in [
            ("npx", json!(["-y", "some-other-server"])),
            ("npx", json!(["-y", "search-mcp-server@0.13.2"])),
            ("npx", json!(["--package", "search-mcp-server", "x"])),
            ("npx", json!([])),
            ("uvx", json!(["search-mcp-server"])),
        ] {
            assert_eq!(
                find(command, &args(asked.clone()), dir.path()),
                None,
                "{asked}"
            );
        }
    }

    #[test]
    fn missing_files_are_left_to_npx() {
        let dir = tempfile::tempdir().unwrap();
        let asked = args(json!(["search-mcp-server@latest"]));
        assert_eq!(find("npx", &asked, dir.path()), None);
    }

    /// Browser MCP is the one left out: it needs Node.js 20 and an extension of
    /// its own.
    #[test]
    fn the_npx_servers_of_the_default_list_are_bundled() {
        let dir = installed();
        let config: Value = serde_json::from_str(DEFAULT_MCP_CONFIG).unwrap();
        for (name, server) in config["mcpServers"].as_object().unwrap() {
            if server["command"] == "npx" {
                let found = find("npx", &args(server["args"].clone()), dir.path());
                assert_eq!(found.is_some(), name != "browsermcp", "{name}");
            }
        }
    }

    #[test]
    fn node_gets_a_plain_path() {
        let plain = |p: &str| super::plain(Path::new(p)).to_string_lossy().into_owned();
        assert_eq!(plain(r"\\?\C:\Jan"), r"C:\Jan");
        assert_eq!(plain(r"C:\Jan"), r"C:\Jan");
        assert_eq!(plain(r"\\?\UNC\server\Jan"), r"\\?\UNC\server\Jan");
    }
}
