use anyhow::Result;
use async_trait::async_trait;
use serde_json::Value;
use std::path::{Component, Path, PathBuf};
use voime_llm::tool_types::ToolSpec;

use crate::tools::Tool;

pub struct ReadFileTool;

#[async_trait]
impl Tool for ReadFileTool {
    fn spec(&self) -> ToolSpec {
        ToolSpec {
            name: "read_file".into(),
            description: "Read the contents of a file. Path must be within the project root."
                .into(),
            parameters: serde_json::json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Relative or absolute file path" }
                },
                "required": ["path"]
            }),
        }
    }

    async fn execute(&self, arguments: &str, project_root: Option<&Path>) -> Result<String> {
        let args: Value = serde_json::from_str(arguments)?;
        let path_str = args["path"]
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("missing path"))?;
        let resolved = resolve_safe_path(path_str, project_root)?;
        let contents = std::fs::read_to_string(&resolved)?;
        const MAX: usize = 8 * 1024;
        if contents.len() > MAX {
            let mut end = MAX;
            while !contents.is_char_boundary(end) {
                end -= 1;
            }
            Ok(format!("{}\n[truncated]", &contents[..end]))
        } else {
            Ok(contents)
        }
    }
}

pub(crate) fn resolve_safe_path(path: &str, root: Option<&Path>) -> Result<PathBuf> {
    if path.contains('\0') {
        anyhow::bail!("path contains null byte");
    }

    let p = Path::new(path);
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        anyhow::bail!("path traversal not allowed");
    }

    let resolved = if p.is_absolute() {
        if let Some(root) = root {
            let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
            if !p.starts_with(&root) {
                anyhow::bail!("absolute path outside project root");
            }
        }
        p.to_path_buf()
    } else {
        match root {
            Some(r) => r.join(p),
            None => std::env::current_dir()?.join(p),
        }
    };

    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn rejects_null_bytes() {
        let root = TempDir::new().unwrap();
        let err = resolve_safe_path("bad\0.txt", Some(root.path())).unwrap_err();
        assert!(err.to_string().contains("null byte"));
    }

    #[test]
    fn rejects_parent_dir_components() {
        let root = TempDir::new().unwrap();
        let err = resolve_safe_path("../secret.txt", Some(root.path())).unwrap_err();
        assert!(err.to_string().contains("traversal"));
    }

    #[test]
    fn resolves_relative_paths_against_root() {
        let root = TempDir::new().unwrap();
        let resolved = resolve_safe_path("notes/todo.md", Some(root.path())).unwrap();
        assert_eq!(resolved, root.path().join("notes/todo.md"));
    }

    #[test]
    fn rejects_absolute_paths_outside_root() {
        let root = TempDir::new().unwrap();
        let outside = std::env::current_dir().unwrap();
        let err = resolve_safe_path(outside.to_str().unwrap(), Some(root.path())).unwrap_err();
        assert!(err.to_string().contains("outside project root"));
    }

    #[tokio::test]
    async fn reads_file_contents_successfully() {
        let root = TempDir::new().unwrap();
        let file = root.path().join("plan.md");
        std::fs::write(&file, "hello runtime").unwrap();

        let result = ReadFileTool
            .execute(r#"{"path":"plan.md"}"#, Some(root.path()))
            .await
            .unwrap();
        assert_eq!(result, "hello runtime");
    }

    #[tokio::test]
    async fn truncates_large_files() {
        let root = TempDir::new().unwrap();
        let file = root.path().join("large.txt");
        std::fs::write(&file, "a".repeat(8 * 1024 + 32)).unwrap();

        let result = ReadFileTool
            .execute(r#"{"path":"large.txt"}"#, Some(root.path()))
            .await
            .unwrap();
        assert!(result.ends_with("\n[truncated]"));
        assert_eq!(result.len(), 8 * 1024 + "\n[truncated]".len());
    }
}
