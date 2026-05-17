/// Events emitted by the agent loop so callers can stream live progress to a UI.
#[derive(Debug, Clone)]
pub enum AgentEvent {
    /// The model is about to call a tool.
    ToolCall { name: String, args_preview: String },
    /// A tool returned a result.
    ToolResult {
        name: String,
        result_preview: String,
    },
    /// A text token streamed from the LLM.
    LlmToken(String),
}

impl AgentEvent {
    /// Truncate a potentially-huge string to a single-line preview (char-boundary safe).
    pub fn truncate(s: &str, max_chars: usize) -> String {
        let single: String = s.chars().map(|c| if c == '\n' { ' ' } else { c }).collect();
        let mut chars = single.chars();
        let truncated: String = chars.by_ref().take(max_chars).collect();
        if chars.next().is_some() {
            format!("{truncated}…")
        } else {
            truncated
        }
    }
}
