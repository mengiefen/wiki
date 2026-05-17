use anyhow::Result;
use std::path::Path;
use std::sync::{mpsc::Sender, Arc};
use voime_llm::provider::LlmProvider;
use voime_llm::tool_types::{ChatResponse, ConversationMessage};

use crate::agent::dispatch;
use crate::agent::event::AgentEvent;
use crate::tools::Tool;

/// Default maximum agent-loop iterations; enough for most projects.
pub const DEFAULT_MAX_ITERATIONS: usize = 8;

#[tracing::instrument(skip_all, fields(max_iterations))]
pub async fn run_agent_loop(
    client: &dyn LlmProvider,
    messages: Vec<ConversationMessage>,
    tools: &[Box<dyn Tool>],
    project_root: Option<&Path>,
    progress: Option<&Sender<AgentEvent>>,
    max_iterations: usize,
) -> Result<ChatResponse> {
    let specs: Vec<_> = tools.iter().map(|tool| tool.spec()).collect();
    let mut msgs = messages;

    let token_cb: Option<Arc<dyn Fn(String) + Send + Sync>> = progress.map(|tx| {
        let tx = tx.clone();
        let f: Arc<dyn Fn(String) + Send + Sync> = Arc::new(move |token: String| {
            let _ = tx.send(AgentEvent::LlmToken(token));
        });
        f
    });

    for _ in 0..max_iterations {
        let resp = client
            .complete_with_tools_streaming(&msgs, &specs, token_cb.clone())
            .await?;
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

            let result = dispatch::dispatch(tools, tool_call, project_root).await;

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

    let final_resp = client
        .complete_with_tools_streaming(&msgs, &[], token_cb)
        .await?;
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

    const TEST_MAX: usize = 5;

    struct EchoTool;

    #[async_trait]
    impl Tool for EchoTool {
        fn spec(&self) -> ToolSpec {
            ToolSpec {
                name: "echo".into(),
                description: "Echo tool".into(),
                parameters: serde_json::json!({"type":"object"}),
            }
        }

        async fn execute(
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

        // `complete_with_tools_streaming` uses the documented default fallback to this method.
        async fn complete_with_tools(
            &self,
            _messages: &[ConversationMessage],
            tools: &[ToolSpec],
        ) -> Result<ChatResponse> {
            let idx = self.calls.fetch_add(1, Ordering::SeqCst);
            let mut q = self.responses.lock().unwrap();
            if idx >= TEST_MAX || q.is_empty() {
                return Ok(ChatResponse {
                    text: Some(format!("final:{}", tools.len())),
                    tool_calls: vec![],
                });
            }
            Ok(q.remove(0))
        }
    }

    #[tokio::test]
    async fn returns_text_only_response_immediately() {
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
            DEFAULT_MAX_ITERATIONS,
        )
        .await
        .unwrap();

        assert_eq!(response.text.as_deref(), Some("done"));
        assert_eq!(provider.call_count(), 1);
    }

    #[tokio::test]
    async fn completes_tool_round_trip() {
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
            DEFAULT_MAX_ITERATIONS,
        )
        .await
        .unwrap();

        assert_eq!(response.text.as_deref(), Some("done after tool"));
        assert_eq!(provider.call_count(), 2);
    }

    #[tokio::test]
    async fn respects_max_iterations_cap() {
        let responses = (0..TEST_MAX)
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
            TEST_MAX,
        )
        .await
        .unwrap();

        assert_eq!(response.text.as_deref(), Some("final:0"));
        assert_eq!(provider.call_count(), TEST_MAX + 1);
    }

    #[tokio::test]
    async fn with_max_iterations_one_stops_after_single_tool_round() {
        let provider = MockProvider::new(vec![ChatResponse {
            text: Some("round 0".into()),
            tool_calls: vec![ToolCall {
                id: "call-0".into(),
                name: "echo".into(),
                arguments: "{}".into(),
            }],
        }]);
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];

        let response = run_agent_loop(
            &provider,
            vec![ConversationMessage::User("hello".into())],
            &tools,
            None,
            None,
            1,
        )
        .await
        .unwrap();

        assert_eq!(response.text.as_deref(), Some("final:0"));
        assert_eq!(provider.call_count(), 2);
    }
}
