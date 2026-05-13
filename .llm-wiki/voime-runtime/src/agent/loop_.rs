use anyhow::Result;
use std::path::Path;
use std::sync::mpsc::Sender;
use voime_llm::provider::LlmProvider;
use voime_llm::tool_types::{ChatResponse, ConversationMessage};

use crate::agent::dispatch;
use crate::agent::event::AgentEvent;
use crate::tools::Tool;

const MAX_ITERATIONS: usize = 5;

pub fn run_agent_loop(
    client: &dyn LlmProvider,
    messages: Vec<ConversationMessage>,
    tools: &[Box<dyn Tool>],
    project_root: Option<&Path>,
    progress: Option<&Sender<AgentEvent>>,
) -> Result<ChatResponse> {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;

    let specs: Vec<_> = tools.iter().map(|tool| tool.spec()).collect();
    let mut msgs = messages;

    for _ in 0..MAX_ITERATIONS {
        let resp = rt.block_on(client.complete_with_tools(&msgs, &specs))?;
        if !resp.has_tool_calls() {
            return Ok(resp);
        }

        msgs.push(ConversationMessage::Assistant {
            text: resp.text.clone(),
            tool_calls: resp.tool_calls.clone(),
        });

        for tool_call in &resp.tool_calls {
            if let Some(tx) = progress {
                let _ = tx.send(AgentEvent::ToolCall {
                    name: tool_call.name.clone(),
                    args_preview: AgentEvent::truncate(&tool_call.arguments, 80),
                });
            }

            let result = dispatch::dispatch(tools, tool_call, project_root);

            if let Some(tx) = progress {
                let _ = tx.send(AgentEvent::ToolResult {
                    name: tool_call.name.clone(),
                    result_preview: AgentEvent::truncate(&result, 120),
                });
            }

            msgs.push(ConversationMessage::ToolResult {
                tool_call_id: tool_call.id.clone(),
                content: result,
            });
        }
    }

    let final_resp = rt.block_on(client.complete_with_tools(&msgs, &[]))?;
    Ok(final_resp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Result;
    use async_trait::async_trait;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };
    use voime_llm::tool_types::{ToolCall, ToolSpec};
    use voime_llm::types::LlmMessage;

    struct EchoTool;

    impl Tool for EchoTool {
        fn spec(&self) -> ToolSpec {
            ToolSpec {
                name: "echo".into(),
                description: "Echo tool".into(),
                parameters: serde_json::json!({"type":"object"}),
            }
        }

        fn execute(
            &self,
            arguments: &str,
            _project_root: Option<&std::path::Path>,
        ) -> Result<String> {
            Ok(format!("echo:{arguments}"))
        }
    }

    struct MockProvider {
        responses: Mutex<Vec<ChatResponse>>,
        calls: AtomicUsize,
    }

    impl MockProvider {
        fn new(responses: Vec<ChatResponse>) -> Self {
            Self {
                responses: Mutex::new(responses),
                calls: AtomicUsize::new(0),
            }
        }

        fn call_count(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    #[async_trait]
    impl LlmProvider for MockProvider {
        async fn complete(&self, _messages: Vec<LlmMessage>) -> Result<String> {
            panic!("complete should not be called in loop tests")
        }

        async fn complete_stream(
            &self,
            _messages: Vec<LlmMessage>,
        ) -> Result<futures::stream::BoxStream<'static, Result<String>>> {
            panic!("complete_stream should not be called in loop tests")
        }

        async fn complete_with_tools(
            &self,
            _messages: &[ConversationMessage],
            tools: &[ToolSpec],
        ) -> Result<ChatResponse> {
            let idx = self.calls.fetch_add(1, Ordering::SeqCst);
            if idx >= MAX_ITERATIONS {
                return Ok(ChatResponse {
                    text: Some(format!("final:{}", tools.len())),
                    tool_calls: vec![],
                });
            }
            Ok(self.responses.lock().unwrap().remove(0))
        }
    }

    #[test]
    fn returns_text_only_response_immediately() {
        let provider = MockProvider::new(vec![ChatResponse {
            text: Some("done".into()),
            tool_calls: vec![],
        }]);
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];

        let response = run_agent_loop(
            &provider,
            vec![ConversationMessage::User("hello".into())],
            &tools,
            None,
            None,
        )
        .unwrap();

        assert_eq!(response.text.as_deref(), Some("done"));
        assert_eq!(provider.call_count(), 1);
    }

    #[test]
    fn completes_tool_round_trip() {
        let provider = MockProvider::new(vec![
            ChatResponse {
                text: Some("calling tool".into()),
                tool_calls: vec![ToolCall {
                    id: "call-1".into(),
                    name: "echo".into(),
                    arguments: "{\"msg\":\"hi\"}".into(),
                }],
            },
            ChatResponse {
                text: Some("done after tool".into()),
                tool_calls: vec![],
            },
        ]);
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];

        let response = run_agent_loop(
            &provider,
            vec![ConversationMessage::User("hello".into())],
            &tools,
            None,
            None,
        )
        .unwrap();

        assert_eq!(response.text.as_deref(), Some("done after tool"));
        assert_eq!(provider.call_count(), 2);
    }

    #[test]
    fn respects_max_iterations_cap() {
        let responses = (0..MAX_ITERATIONS)
            .map(|i| ChatResponse {
                text: Some(format!("round {i}")),
                tool_calls: vec![ToolCall {
                    id: format!("call-{i}"),
                    name: "echo".into(),
                    arguments: format!("{{\"round\":{i}}}"),
                }],
            })
            .collect();
        let provider = MockProvider::new(responses);
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];

        let response = run_agent_loop(
            &provider,
            vec![ConversationMessage::User("hello".into())],
            &tools,
            None,
            None,
        )
        .unwrap();

        assert_eq!(response.text.as_deref(), Some("final:0"));
        assert_eq!(provider.call_count(), MAX_ITERATIONS + 1);
    }
}
