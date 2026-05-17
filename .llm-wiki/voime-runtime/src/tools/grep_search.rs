use anyhow::Result;
use async_trait::async_trait;
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use voime_llm::tool_types::ToolSpec;

use crate::tools::read_file::resolve_safe_path;
use crate::tools::Tool;

pub struct GrepSearchTool;

#[async_trait]
impl Tool for GrepSearchTool {
    fn spec(&self) -> ToolSpec {
        ToolSpec {
            name: "grep_search".into(),
            description: "Search for a literal substring in files.".into(),
            parameters: serde_json::json!({
                "type": "object",
                "properties": {
                    "pattern": { "type": "string", "description": "Substring to search for" },
                    "path": { "type": "string", "description": "Optional file path to search" },
                    "dir": { "type": "string", "description": "Optional directory to search recursively" }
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
        let needle = pattern.to_lowercase();
        let display_base = match project_root {
            Some(root) => root.to_path_buf(),
            None => std::env::current_dir()?,
        };

        let files = if let Some(path) = args.get("path").and_then(Value::as_str) {
            vec![resolve_safe_path(path, project_root)?]
        } else {
            let search_dir = match args.get("dir").and_then(Value::as_str) {
                Some(dir) => resolve_safe_path(dir, project_root)?,
                None => display_base.clone(),
            };
            let mut files = Vec::new();
            collect_files(&search_dir, &mut files)?;
            files
        };

        let mut results = Vec::new();
        for file in files {
            search_file(&file, &needle, &display_base, &mut results)?;
            if results.len() >= 20 {
                break;
            }
        }

        results.truncate(20);
        Ok(results.join("\n"))
    }
}

fn collect_files(dir: &Path, files: &mut Vec<PathBuf>) -> Result<()> {
    let mut entries = std::fs::read_dir(dir)?.collect::<std::result::Result<Vec<_>, _>>()?;
    entries.sort_by_key(|entry| entry.path());

    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, files)?;
        } else if path.is_file() {
            files.push(path);
        }
    }

    Ok(())
}

fn search_file(
    file: &Path,
    needle: &str,
    display_base: &Path,
    results: &mut Vec<String>,
) -> Result<()> {
    let reader = BufReader::new(File::open(file)?);
    for (line_no, line) in reader.lines().enumerate() {
        let line = match line {
            Ok(line) => line,
            Err(_) => continue,
        };
        if line.to_lowercase().contains(needle) {
            results.push(format!(
                "{}:{}:{}",
                file.strip_prefix(display_base)
                    .unwrap_or(file)
                    .to_string_lossy()
                    .replace('\\', "/"),
                line_no + 1,
                line
            ));
            if results.len() >= 20 {
                break;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[tokio::test]
    async fn finds_case_insensitive_matches() {
        let root = TempDir::new().unwrap();
        let src = root.path().join("src");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("alpha.txt"), "Hello World\nbye").unwrap();
        std::fs::write(src.join("beta.txt"), "nothing to see").unwrap();

        let result = GrepSearchTool
            .execute(r#"{"pattern":"hello","dir":"src"}"#, Some(root.path()))
            .await
            .unwrap();
        assert_eq!(result.trim(), "src/alpha.txt:1:Hello World");
    }

    #[tokio::test]
    async fn searches_single_file_when_path_is_given() {
        let root = TempDir::new().unwrap();
        let src = root.path().join("src");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("alpha.txt"), "match here").unwrap();
        std::fs::write(src.join("beta.txt"), "match here too").unwrap();

        let result = GrepSearchTool
            .execute(
                r#"{"pattern":"match","path":"src/beta.txt"}"#,
                Some(root.path()),
            )
            .await
            .unwrap();
        assert_eq!(result.trim(), "src/beta.txt:1:match here too");
    }

    #[tokio::test]
    async fn limits_matches_to_twenty() {
        let root = TempDir::new().unwrap();
        let src = root.path().join("src");
        std::fs::create_dir_all(&src).unwrap();
        let mut contents = String::new();
        for _ in 0..25 {
            contents.push_str("match\n");
        }
        std::fs::write(src.join("alpha.txt"), contents).unwrap();

        let result = GrepSearchTool
            .execute(r#"{"pattern":"match","dir":"src"}"#, Some(root.path()))
            .await
            .unwrap();
        assert_eq!(result.lines().count(), 20);
    }
}
