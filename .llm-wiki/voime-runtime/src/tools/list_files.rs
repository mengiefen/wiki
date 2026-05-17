use anyhow::Result;
use async_trait::async_trait;
use serde_json::Value;
use std::path::Path;
use voime_llm::tool_types::ToolSpec;

use crate::tools::read_file::resolve_safe_path;
use crate::tools::Tool;

pub struct ListFilesTool;

#[async_trait]
impl Tool for ListFilesTool {
    fn spec(&self) -> ToolSpec {
        ToolSpec {
            name: "list_files".into(),
            description: "List files matching a glob pattern.".into(),
            parameters: serde_json::json!({
                "type": "object",
                "properties": {
                    "pattern": { "type": "string", "description": "Glob pattern to match" },
                    "dir": { "type": "string", "description": "Optional directory to search from" }
                },
                "required": ["pattern"]
            }),
        }
    }

    async fn execute(&self, arguments: &str, project_root: Option<&Path>) -> Result<String> {
        let args: Value = serde_json::from_str(arguments)?;
        let pattern = args["pattern"]
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("missing pattern"))?;
        if pattern.contains('\0') {
            anyhow::bail!("pattern contains null byte");
        }
        if Path::new(pattern)
            .components()
            .any(|component| matches!(component, std::path::Component::ParentDir))
        {
            anyhow::bail!("pattern traversal not allowed");
        }

        let base_dir = match args.get("dir").and_then(Value::as_str) {
            Some(dir) => resolve_safe_path(dir, project_root)?,
            None => match project_root {
                Some(root) => root.to_path_buf(),
                None => std::env::current_dir()?,
            },
        };

        let glob_pattern = base_dir.join(pattern).to_string_lossy().into_owned();
        let mut matches = Vec::new();
        for entry in glob::glob(&glob_pattern)? {
            let path = entry?;
            if path.is_file() {
                matches.push(path);
            }
        }
        matches.sort();
        matches.truncate(50);

        let display_base = project_root.unwrap_or(&base_dir);
        Ok(matches
            .into_iter()
            .map(|path| format_path(&path, display_base))
            .collect::<Vec<_>>()
            .join("\n"))
    }
}

fn format_path(path: &Path, base: &Path) -> String {
    path.strip_prefix(base)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[tokio::test]
    async fn lists_matching_files() {
        let root = TempDir::new().unwrap();
        let src = root.path().join("src");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("lib.rs"), "").unwrap();
        std::fs::write(src.join("main.rs"), "").unwrap();
        std::fs::write(src.join("notes.txt"), "").unwrap();

        let result = ListFilesTool
            .execute(r#"{"pattern":"*.rs","dir":"src"}"#, Some(root.path()))
            .await
            .unwrap();
        let lines: Vec<_> = result.lines().collect();
        assert_eq!(lines.len(), 2);
        assert!(lines.contains(&"src/lib.rs"));
        assert!(lines.contains(&"src/main.rs"));
    }

    #[tokio::test]
    async fn limits_results_to_fifty() {
        let root = TempDir::new().unwrap();
        let src = root.path().join("many");
        std::fs::create_dir_all(&src).unwrap();
        for i in 0..55 {
            std::fs::write(src.join(format!("file-{i}.txt")), "").unwrap();
        }

        let result = ListFilesTool
            .execute(r#"{"pattern":"*.txt","dir":"many"}"#, Some(root.path()))
            .await
            .unwrap();
        assert_eq!(result.lines().count(), 50);
    }
}
