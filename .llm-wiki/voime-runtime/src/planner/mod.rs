use anyhow::Result;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use voime_llm::provider::LlmProvider;
use voime_llm::tool_types::ConversationMessage;

use crate::agent::event::AgentEvent;
use crate::agent::loop_::DEFAULT_MAX_ITERATIONS;
use crate::agent::run_agent_loop;
use crate::planner::prompt::SYSTEM_PROMPT;
use crate::tools::default_tools;

pub mod prompt;

pub struct LlmPlanner<'a> {
    client: &'a dyn LlmProvider,
    project_path: Option<PathBuf>,
    progress_tx: Option<Sender<AgentEvent>>,
    max_iterations: usize,
}

impl<'a> LlmPlanner<'a> {
    pub fn new(client: &'a dyn LlmProvider, project_path: Option<PathBuf>) -> Self {
        Self {
            client,
            project_path,
            progress_tx: None,
            max_iterations: DEFAULT_MAX_ITERATIONS,
        }
    }

    /// Attach a sender; the agent loop will emit `AgentEvent`s as it calls tools.
    pub fn with_progress(mut self, tx: Sender<AgentEvent>) -> Self {
        self.progress_tx = Some(tx);
        self
    }

    /// Override the maximum number of agent-loop iterations (default: [`DEFAULT_MAX_ITERATIONS`]).
    pub fn with_max_iterations(mut self, n: usize) -> Self {
        self.max_iterations = n;
        self
    }

    pub async fn run(&self, transcript: &str, extra_context: &str) -> Result<String> {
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
            self.max_iterations,
        )
        .await?;
        Ok(resp.text_or_empty().to_string())
    }

    pub fn save(&self, plan: &str, project_name: &str) -> Result<PathBuf> {
        save_plan(plan, project_name)
    }
}

pub(crate) fn save_plan_to_dir(plan: &str, project_name: &str, base_dir: &Path) -> Result<PathBuf> {
    let dir = base_dir.join(project_name);
    std::fs::create_dir_all(&dir)?;
    let path = dir.join(format!("{}.md", chrono::Local::now().format("%Y-%m-%d")));
    std::fs::write(&path, plan)?;
    Ok(path)
}

/// Save a plan to `~/.plans/<project_name>/<date>.md` without needing a planner instance.
/// Useful for saving from the TUI preview step after the agent has already finished.
pub fn save_plan(plan: &str, project_name: &str) -> Result<PathBuf> {
    let home = dirs::home_dir().ok_or_else(|| anyhow::anyhow!("cannot find home directory"))?;
    save_plan_to_dir(plan, project_name, &home.join(".plans"))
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
    fn save_plan_to_dir_writes_plan_file() {
        let temp = TempDir::new().unwrap();
        let path = save_plan_to_dir("# Plan", "demo-project", temp.path()).unwrap();

        assert!(path.exists());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "# Plan");
    }

    #[test]
    fn save_plan_helper_writes_expected_project_path() {
        let temp = TempDir::new().unwrap();
        let path = save_plan_to_dir("# Free Plan", "free-project", temp.path()).unwrap();

        assert!(path.starts_with(temp.path().join("free-project")));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "# Free Plan");
    }

    #[test]
    fn with_max_iterations_sets_field() {
        let planner = LlmPlanner::new(&NoopProvider, None).with_max_iterations(12);
        assert_eq!(planner.max_iterations, 12);
    }
}
