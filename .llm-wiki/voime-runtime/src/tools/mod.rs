use anyhow::Result;
use async_trait::async_trait;
use voime_llm::tool_types::ToolSpec;

#[async_trait]
pub trait Tool: Send + Sync {
    fn spec(&self) -> ToolSpec;
    async fn execute(
        &self,
        arguments: &str,
        project_root: Option<&std::path::Path>,
    ) -> Result<String>;
}

pub mod grep_search;
pub mod list_files;
pub mod read_file;

pub use grep_search::GrepSearchTool;
pub use list_files::ListFilesTool;
pub use read_file::ReadFileTool;

pub fn default_tools() -> Vec<Box<dyn Tool>> {
    vec![
        Box::new(ReadFileTool),
        Box::new(ListFilesTool),
        Box::new(GrepSearchTool),
    ]
}
