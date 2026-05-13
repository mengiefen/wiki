use anyhow::Result;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use voime_llm::provider::LlmProvider;
use voime_llm::tool_types::ConversationMessage;

use crate::agent::event::AgentEvent;
use crate::agent::run_agent_loop;
use crate::planner::prompt::SYSTEM_PROMPT;
use crate::tools::default_tools;

pub mod prompt;

pub struct LlmPlanner<'a> {
    client: &'a dyn LlmProvider,
    project_path: Option<PathBuf>,
    progress_tx: Option<Sender<AgentEvent>>,
}

impl<'a> LlmPlanner<'a> {
    pub fn new(client: &'a dyn LlmProvider, project_path: Option<PathBuf>) -> Self {
        Self {
            client,
            project_path,
            progress_tx: None,
        }
    }

    /// Attach a sender; the agent loop will emit `AgentEvent`s as it calls tools.
    pub fn with_progress(mut self, tx: Sender<AgentEvent>) -> Self {
        self.progress_tx = Some(tx);
        self
    }

    pub fn run(&self, transcript: &str, extra_context: &str) -> Result<String> {
        let user_prompt =
            build_user_prompt(transcript, extra_context, self.project_path.as_deref());
        let messages = vec![
            ConversationMessage::System(SYSTEM_PROMPT.to_string()),
            ConversationMessage::User(user_prompt),
        ];
        let tools = default_tools();
        let resp = run_agent_loop(
            self.client,
            messages,
            &tools,
            self.project_path.as_deref(),
            self.progress_tx.as_ref(),
        )?;
        Ok(resp.text_or_empty().to_string())
    }

    pub fn save(&self, plan: &str, project_name: &str) -> Result<PathBuf> {
        let home = dirs::home_dir().ok_or_else(|| anyhow::anyhow!("cannot find home directory"))?;
        self.save_to_base(plan, project_name, &home.join(".plans"))
    }

    pub(crate) fn save_to_base(&self, plan: &str, project_name: &str, base_dir: &Path) -> Result<PathBuf> {
        let base = base_dir.join(project_name);
        std::fs::create_dir_all(&base)?;
        let date = chrono::Local::now().format("%Y-%m-%d").to_string();
        let path = base.join(format!("{date}.md"));
        std::fs::write(&path, plan)?;
        Ok(path)
    }
}

fn build_user_prompt(transcript: &str, extra: &str, project_path: Option<&Path>) -> String {
    let mut prompt = String::new();

    if let Some(path) = project_path {
        prompt.push_str(&format!(
            "**Project path:** `{}`\n\n\
             Step 1 — call `list_files` with dir=`{}` and pattern=`*` to see the top-level structure.\n\
             Step 2 — call `read_file` on the most relevant files (README, Cargo.toml, package.json, main entry points).\n\
             Step 3 — write the plan based on what you found.\n\n",
            path.display(),
            path.display()
        ));
    }

    if !transcript.is_empty() {
        prompt.push_str(&format!("**Voice transcript:**\n{transcript}\n\n"));
    }
    if !extra.is_empty() {
        prompt.push_str(&format!("**Additional context:**\n{extra}\n\n"));
    }

    if project_path.is_some() {
        prompt.push_str("Explore the project with tools first, then write the markdown plan.");
    } else {
        prompt.push_str("Generate a structured markdown plan.");
    }
    prompt
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Result;
    use async_trait::async_trait;
    use tempfile::TempDir;
    use voime_llm::types::LlmMessage;

    struct NoopProvider;

    #[async_trait]
    impl LlmProvider for NoopProvider {
        async fn complete(&self, _messages: Vec<LlmMessage>) -> Result<String> {
            Ok("unused".into())
        }

        async fn complete_stream(
            &self,
            _messages: Vec<LlmMessage>,
        ) -> Result<futures::stream::BoxStream<'static, Result<String>>> {
            panic!("complete_stream not used")
        }
    }

    #[test]
    fn build_user_prompt_includes_all_sections() {
        let prompt = build_user_prompt(
            "ship the runtime crate",
            "Need strict TDD",
            Some(Path::new("/repo/project")),
        );

        assert!(prompt.contains("**Project path:**"));
        assert!(prompt.contains("/repo/project"));
        assert!(prompt.contains("**Voice transcript:**\nship the runtime crate"));
        assert!(prompt.contains("**Additional context:**\nNeed strict TDD"));
        assert!(prompt.contains("Explore the project with tools first"));
    }

    #[test]
    fn build_user_prompt_skips_empty_optional_sections() {
        let prompt = build_user_prompt("", "", None);
        assert_eq!(prompt, "Generate a structured markdown plan.");
    }

    #[test]
    fn save_to_base_writes_plan_file() {
        let temp = TempDir::new().unwrap();
        let planner = LlmPlanner::new(&NoopProvider, None);

        let path = planner
            .save_to_base("# Plan", "demo-project", temp.path())
            .unwrap();

        assert!(path.exists());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "# Plan");
    }
}
