use serde::{Deserialize, Serialize};

/// JSON Schema parameters object for a tool.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub parameters: serde_json::Value,
}

/// A single tool call requested by the LLM.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

/// LLM response that may contain text, tool calls, or both.
#[derive(Debug, Clone)]
pub struct ChatResponse {
    pub text: Option<String>,
    pub tool_calls: Vec<ToolCall>,
}

impl ChatResponse {
    pub fn has_tool_calls(&self) -> bool {
        !self.tool_calls.is_empty()
    }

    pub fn text_or_empty(&self) -> &str {
        self.text.as_deref().unwrap_or("")
    }
}

/// A message in a multi-turn conversation, including tool round-trips.
/// Adapted from zeroclaw-api/src/provider.rs ConversationMessage.
#[derive(Debug, Clone)]
pub enum ConversationMessage {
    System(String),
    User(String),
    Assistant {
        text: Option<String>,
        tool_calls: Vec<ToolCall>,
    },
    ToolResult {
        tool_call_id: String,
        content: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_chat_response_no_tool_calls() {
        let resp = ChatResponse {
            text: None,
            tool_calls: vec![],
        };
        assert!(!resp.has_tool_calls());
    }

    #[test]
    fn test_chat_response_has_tool_calls() {
        let resp = ChatResponse {
            text: None,
            tool_calls: vec![ToolCall {
                id: "call_1".into(),
                name: "read_file".into(),
                arguments: "{}".into(),
            }],
        };
        assert!(resp.has_tool_calls());
    }

    #[test]
    fn test_chat_response_text_or_empty_none() {
        let resp = ChatResponse {
            text: None,
            tool_calls: vec![],
        };
        assert_eq!(resp.text_or_empty(), "");
    }

    #[test]
    fn test_chat_response_text_or_empty_some() {
        let resp = ChatResponse {
            text: Some("hello".into()),
            tool_calls: vec![],
        };
        assert_eq!(resp.text_or_empty(), "hello");
    }

    #[test]
    fn test_tool_spec_serializes_to_json() {
        let spec = ToolSpec {
            name: "read_file".into(),
            description: "Read a file".into(),
            parameters: json!({
                "type": "object",
                "properties": {"path": {"type": "string"}}
            }),
        };

        assert_eq!(
            serde_json::to_value(&spec).unwrap(),
            json!({
                "name": "read_file",
                "description": "Read a file",
                "parameters": {
                    "type": "object",
                    "properties": {"path": {"type": "string"}}
                }
            })
        );
    }

    #[test]
    fn test_conversation_message_variants_compile() {
        let tool_call = ToolCall {
            id: "call_1".into(),
            name: "read_file".into(),
            arguments: "{\"path\":\"README.md\"}".into(),
        };

        let _ = ConversationMessage::System("system".into());
        let _ = ConversationMessage::User("user".into());
        let _ = ConversationMessage::Assistant {
            text: Some("assistant".into()),
            tool_calls: vec![tool_call.clone()],
        };
        let _ = ConversationMessage::ToolResult {
            tool_call_id: tool_call.id,
            content: "contents".into(),
        };
    }
}
