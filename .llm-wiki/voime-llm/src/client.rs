use anyhow::{anyhow, Context, Result};
use async_openai::{
    config::OpenAIConfig,
    types::chat::{
        ChatCompletionRequestMessage, ChatCompletionRequestSystemMessageArgs,
        ChatCompletionRequestUserMessageArgs, CreateChatCompletionRequestArgs,
        CreateChatCompletionResponse,
    },
    Client,
};
use async_trait::async_trait;
use futures::{stream::BoxStream, StreamExt};

use crate::{
    provider::LlmProvider,
    tool_types::{ChatResponse, ConversationMessage, ToolCall, ToolSpec},
    types::{LlmMessage, ProviderConfig},
};

// ── OpenAiCompatClient ────────────────────────────────────────────────────────

/// LLM client for **any OpenAI-compatible** `/v1/chat/completions` endpoint.
///
/// Works unchanged with:
/// - Ollama (`Presets::ollama`)
/// - llama.cpp server (`Presets::llamacpp`)
/// - OpenAI cloud (`Presets::openai`)
/// - Azure OpenAI, Together, Groq, … (`Presets::openai_compatible`)
///
/// Anthropic and Gemini require their own structs (different wire protocols).
#[derive(Clone)]
pub struct OpenAiCompatClient {
    client: Client<OpenAIConfig>,
    /// Raw reqwest client used when llama.cpp-specific extra fields are needed
    /// (e.g. `chat_template_kwargs` for thinking control), which async-openai
    /// does not expose.
    http: reqwest::Client,
    base_url: String,
    api_key: String,
    model: String,
    temperature: Option<f32>,
    enable_thinking: Option<bool>,
    thinking_budget: Option<u32>,
}

impl OpenAiCompatClient {
    /// Build from a `ProviderConfig` — typically from [`crate::presets::Presets`].
    pub fn new(cfg: ProviderConfig) -> Self {
        let openai_cfg = OpenAIConfig::new()
            .with_api_base(&cfg.base_url)
            .with_api_key(&cfg.api_key);

        let http = reqwest::ClientBuilder::new()
            .timeout(std::time::Duration::from_secs(cfg.timeout_secs))
            .build()
            .expect("reqwest client build");

        Self {
            client: Client::with_config(openai_cfg).with_http_client(http.clone()),
            http,
            base_url: cfg.base_url,
            api_key: cfg.api_key,
            model: cfg.model,
            temperature: cfg.temperature,
            enable_thinking: cfg.enable_thinking,
            thinking_budget: cfg.thinking_budget,
        }
    }

    // ── Raw JSON path (used when chat_template_kwargs is needed) ──────────

    /// Returns the base URL this client is configured to use.
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    /// Returns the model name this client is configured to use.
    pub fn model(&self) -> &str {
        &self.model
    }

    /// POST a raw JSON body to `/v1/chat/completions`.
    /// Used when `enable_thinking` is set, since `async-openai` has no typed
    /// field for the llama.cpp `chat_template_kwargs` extension.
    async fn complete_raw(&self, messages: Vec<LlmMessage>) -> Result<String> {
        let msgs: Vec<serde_json::Value> = messages
            .into_iter()
            .map(|m| serde_json::json!({"role": m.role, "content": m.content}))
            .collect();

        let mut body = serde_json::json!({
            "model":    self.model,
            "messages": msgs,
        });

        if let Some(t) = self.temperature {
            body["temperature"] = serde_json::json!(t);
        }
        if let Some(thinking) = self.enable_thinking {
            let mut kwargs = serde_json::json!({"enable_thinking": thinking});
            if let Some(budget) = self.thinking_budget {
                kwargs["thinking_budget"] = serde_json::json!(budget);
            }
            body["chat_template_kwargs"] = kwargs;
        }

        let url = format!("{}/chat/completions", self.base_url.trim_end_matches('/'));
        let resp = self
            .http
            .post(&url)
            .bearer_auth(&self.api_key)
            .json(&body)
            .send()
            .await
            .context("POST /v1/chat/completions")?;

        let status = resp.status();
        let text = resp.text().await.context("reading response body")?;
        if !status.is_success() {
            anyhow::bail!("server returned {status}: {text}");
        }

        let parsed: serde_json::Value =
            serde_json::from_str(&text).context("parsing response JSON")?;
        parsed["choices"][0]["message"]["content"]
            .as_str()
            .map(|s| s.to_owned())
            .ok_or_else(|| anyhow!("no content in response: {text}"))
    }

    /// Returns `true` when the raw HTTP path must be used (i.e. any llama.cpp
    /// extension field is set that async-openai doesn't support).
    fn needs_raw_path(&self) -> bool {
        self.enable_thinking.is_some()
    }

    /// Build the common JSON body for tool-aware completions.
    fn build_tools_body(
        &self,
        messages: &[ConversationMessage],
        tools: &[ToolSpec],
    ) -> serde_json::Value {
        let msgs_json: Vec<serde_json::Value> = messages.iter().map(conv_msg_to_json).collect();
        let tools_json: Vec<serde_json::Value> = tools
            .iter()
            .map(|t| {
                serde_json::json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters
                    }
                })
            })
            .collect();

        let mut body = serde_json::json!({
            "model": self.model,
            "messages": msgs_json,
        });
        if !tools_json.is_empty() {
            body["tools"] = serde_json::json!(tools_json);
            body["tool_choice"] = serde_json::json!("auto");
        }
        if let Some(t) = self.temperature {
            body["temperature"] = serde_json::json!(t);
        }
        if let Some(thinking) = self.enable_thinking {
            let mut kwargs = serde_json::json!({"enable_thinking": thinking});
            if let Some(budget) = self.thinking_budget {
                kwargs["thinking_budget"] = serde_json::json!(budget);
            }
            body["chat_template_kwargs"] = kwargs;
        }
        body
    }

    /// Execute a non-streaming tools request from a pre-built JSON body.
    async fn complete_with_tools_body(&self, body: serde_json::Value) -> Result<ChatResponse> {
        let url = format!("{}/chat/completions", self.base_url.trim_end_matches('/'));
        let resp = self
            .http
            .post(&url)
            .bearer_auth(&self.api_key)
            .json(&body)
            .send()
            .await
            .context("POST /v1/chat/completions")?;
        let status = resp.status();
        let text = resp.text().await.context("reading response body")?;
        if !status.is_success() {
            anyhow::bail!("{status}: {text}");
        }

        let parsed: serde_json::Value =
            serde_json::from_str(&text).context("parsing response JSON")?;
        let msg = &parsed["choices"][0]["message"];

        // Gemma 4 returns chain-of-thought in `reasoning_content` and the answer in `content`.
        // Fall back to `reasoning_content` only when `content` is absent/empty AND no tool calls.
        let content = msg["content"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                msg["reasoning_content"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
            });
        let tool_calls = msg["tool_calls"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|tc| {
                        Some(ToolCall {
                            id: tc["id"].as_str()?.to_owned(),
                            name: tc["function"]["name"].as_str()?.to_owned(),
                            arguments: tc["function"]["arguments"].as_str()?.to_owned(),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        Ok(ChatResponse {
            text: content,
            tool_calls,
        })
    }
}

// ── LlmProvider impl ─────────────────────────────────────────────────────────

#[async_trait]
impl LlmProvider for OpenAiCompatClient {
    async fn complete(&self, messages: Vec<LlmMessage>) -> Result<String> {
        if self.needs_raw_path() {
            return self.complete_raw(messages).await;
        }

        let mut builder = CreateChatCompletionRequestArgs::default();
        builder
            .model(&self.model)
            .messages(build_chat_messages(messages)?);
        if let Some(t) = self.temperature {
            builder.temperature(t);
        }
        let request = builder
            .build()
            .context("building chat completion request")?;

        let response: CreateChatCompletionResponse = self
            .client
            .chat()
            .create(request)
            .await
            .context("calling /v1/chat/completions")?;

        response
            .choices
            .into_iter()
            .next()
            .ok_or_else(|| anyhow!("no choices in response"))?
            .message
            .content
            .ok_or_else(|| anyhow!("assistant message has no content"))
    }

    async fn complete_stream(
        &self,
        messages: Vec<LlmMessage>,
    ) -> Result<BoxStream<'static, Result<String>>> {
        let mut builder = CreateChatCompletionRequestArgs::default();
        builder
            .model(&self.model)
            .messages(build_chat_messages(messages)?);
        if let Some(t) = self.temperature {
            builder.temperature(t);
        }
        let request = builder.build().context("building stream request")?;

        let stream = self
            .client
            .chat()
            .create_stream(request)
            .await
            .context("opening /v1/chat/completions stream")?;

        // Filter out empty delta frames (role-only, finish-reason frames, etc.)
        // so callers only receive non-empty text chunks.
        let boxed = stream
            .filter_map(|result| async move {
                match result {
                    Err(e) => Some(Err(anyhow!("{e}"))),
                    Ok(resp) => resp
                        .choices
                        .into_iter()
                        .next()
                        .and_then(|c| c.delta.content)
                        .filter(|s| !s.is_empty())
                        .map(Ok),
                }
            })
            .boxed();

        Ok(boxed)
    }

    async fn complete_with_tools(
        &self,
        messages: &[ConversationMessage],
        tools: &[ToolSpec],
    ) -> Result<ChatResponse> {
        let body = self.build_tools_body(messages, tools);
        self.complete_with_tools_body(body).await
    }

    async fn complete_with_tools_streaming(
        &self,
        messages: &[ConversationMessage],
        tools: &[ToolSpec],
        on_token: Option<std::sync::Arc<dyn Fn(String) + Send + Sync>>,
    ) -> Result<ChatResponse> {
        let mut body = self.build_tools_body(messages, tools);
        body["stream"] = serde_json::json!(true);

        let url = format!("{}/chat/completions", self.base_url.trim_end_matches('/'));
        let resp = self
            .http
            .post(&url)
            .bearer_auth(&self.api_key)
            .json(&body)
            .send()
            .await
            .context("POST /v1/chat/completions (stream)")?;

        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.context("reading error body")?;
            anyhow::bail!("{status}: {text}");
        }

        let mut byte_stream = resp.bytes_stream();
        let mut buf = String::new();
        let mut accumulated_text = String::new();
        // index → (id, name, arguments)
        let mut tc_accum: std::collections::HashMap<usize, (String, String, String)> =
            std::collections::HashMap::new();

        while let Some(chunk) = byte_stream.next().await {
            let bytes = chunk.context("reading SSE chunk")?;
            buf.push_str(&String::from_utf8_lossy(&bytes));

            loop {
                match buf.find('\n') {
                    None => break,
                    Some(pos) => {
                        let line = buf[..pos].trim_end_matches('\r').to_string();
                        buf = buf[pos + 1..].to_string();

                        let Some(data) = line.strip_prefix("data: ") else {
                            continue;
                        };
                        if data == "[DONE]" {
                            continue;
                        }
                        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(data) else {
                            continue;
                        };
                        let delta = &parsed["choices"][0]["delta"];

                        // Content tokens (not reasoning_content — that's chain-of-thought)
                        if let Some(content) = delta["content"].as_str().filter(|s| !s.is_empty()) {
                            accumulated_text.push_str(content);
                            if let Some(cb) = &on_token {
                                cb(content.to_string());
                            }
                        }

                        // Tool call argument chunks
                        if let Some(tcs) = delta["tool_calls"].as_array() {
                            for tc in tcs {
                                let idx = tc["index"].as_u64().unwrap_or(0) as usize;
                                let entry = tc_accum.entry(idx).or_insert_with(|| {
                                    (String::new(), String::new(), String::new())
                                });
                                if let Some(id) = tc["id"].as_str() {
                                    entry.0 = id.to_string();
                                }
                                if let Some(name) = tc["function"]["name"].as_str() {
                                    entry.1 = name.to_string();
                                }
                                if let Some(args) = tc["function"]["arguments"].as_str() {
                                    entry.2.push_str(args);
                                }
                            }
                        }
                    }
                }
            }
        }

        let mut sorted_tc: Vec<_> = tc_accum.into_iter().collect();
        sorted_tc.sort_by_key(|(idx, _)| *idx);
        let tool_calls: Vec<ToolCall> = sorted_tc
            .into_iter()
            .filter_map(|(_, (id, name, args))| {
                if name.is_empty() {
                    None
                } else {
                    Some(ToolCall {
                        id,
                        name,
                        arguments: args,
                    })
                }
            })
            .collect();

        let text = if accumulated_text.is_empty() {
            None
        } else {
            Some(accumulated_text)
        };
        Ok(ChatResponse { text, tool_calls })
    }
}

/// Integration tests that require a running llama.cpp (or OpenAI-compat) instance.
/// Run with:  VOIME_TEST_LLM=1 cargo test -p voime-llm -- --ignored
#[cfg(test)]
mod real_model_tests {
    use super::*;
    use crate::{presets::Presets, types::ProviderConfig};

    fn skip_unless_real_llm() -> bool {
        std::env::var("VOIME_TEST_LLM").unwrap_or_default() != "1"
    }

    fn load_client() -> OpenAiCompatClient {
        // Try config file first, fall back to llama.cpp default
        let cfg = ProviderConfig::from_default_locations()
            .unwrap_or_else(|_| Presets::llamacpp("unsloth/gemma-4-E2B-it-GGUF:Q4_K_M"));
        OpenAiCompatClient::new(cfg)
    }

    #[tokio::test]
    #[ignore = "requires VOIME_TEST_LLM=1 and running llama.cpp"]
    async fn test_real_complete_with_tools_text_response() {
        if skip_unless_real_llm() {
            return;
        }
        let client = load_client();
        let msgs = vec![ConversationMessage::User(
            "Reply with exactly: OK".to_string(),
        )];
        let resp = client.complete_with_tools(&msgs, &[]).await.unwrap();
        assert!(
            resp.text.is_some(),
            "expected text response, got: {:?}",
            resp
        );
    }

    #[tokio::test]
    #[ignore = "requires VOIME_TEST_LLM=1 and running llama.cpp"]
    async fn test_real_complete_with_tools_receives_tool_or_text() {
        if skip_unless_real_llm() {
            return;
        }
        let client = load_client();
        let msgs = vec![ConversationMessage::User(
            "What is in the file README.md?".to_string(),
        )];
        let tools = vec![ToolSpec {
            name: "read_file".into(),
            description: "Read the contents of a file by path".into(),
            parameters: serde_json::json!({
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path to read"}
                },
                "required": ["path"]
            }),
        }];
        let resp = client.complete_with_tools(&msgs, &tools).await.unwrap();
        // Model may respond with a tool call or fall back to text — both are valid
        let valid = resp.has_tool_calls() || resp.text.is_some();
        assert!(valid, "expected tool call or text, got: {:?}", resp);
    }
}

// ── Shared helpers ────────────────────────────────────────────────────────────

/// Convert `Vec<LlmMessage>` into the async-openai message enum.
/// Roles other than `"system"` are treated as `"user"`.
fn conv_msg_to_json(msg: &ConversationMessage) -> serde_json::Value {
    match msg {
        ConversationMessage::System(s) => serde_json::json!({"role":"system","content":s}),
        ConversationMessage::User(s) => serde_json::json!({"role":"user","content":s}),
        ConversationMessage::Assistant { text, tool_calls } => {
            let mut message = serde_json::json!({"role":"assistant"});
            if let Some(text) = text {
                message["content"] = serde_json::json!(text);
            }
            if !tool_calls.is_empty() {
                message["tool_calls"] = serde_json::json!(tool_calls
                    .iter()
                    .map(|tc| serde_json::json!({
                        "id": tc.id,
                        "type": "function",
                        "function": {"name": tc.name, "arguments": tc.arguments}
                    }))
                    .collect::<Vec<_>>());
            }
            message
        }
        ConversationMessage::ToolResult {
            tool_call_id,
            content,
        } => {
            serde_json::json!({"role":"tool","tool_call_id":tool_call_id,"content":content})
        }
    }
}

fn build_chat_messages(messages: Vec<LlmMessage>) -> Result<Vec<ChatCompletionRequestMessage>> {
    messages
        .into_iter()
        .map(|m| {
            Ok(match m.role.as_str() {
                "system" => ChatCompletionRequestSystemMessageArgs::default()
                    .content(m.content)
                    .build()
                    .context("building system message")?
                    .into(),
                _ => ChatCompletionRequestUserMessageArgs::default()
                    .content(m.content)
                    .build()
                    .context("building user message")?
                    .into(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tool_tests {
    use super::*;
    use std::sync::Arc;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use crate::tool_types::{ConversationMessage, ToolSpec};

    #[tokio::test]
    async fn test_complete_with_tools_parses_tool_call() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "choices": [{"message": {
                    "role": "assistant",
                    "content": null,
                    "tool_calls": [{"id":"call_1","type":"function","function":{"name":"read_file","arguments":"{\"path\":\"README.md\"}"}}]
                }}]
            })))
            .mount(&server)
            .await;

        let client = test_client(server.uri());

        let msgs = vec![ConversationMessage::User("read the readme".into())];
        let tools = vec![ToolSpec {
            name: "read_file".into(),
            description: "Read a file".into(),
            parameters: serde_json::json!({
                "type":"object",
                "properties":{"path":{"type":"string"}}
            }),
        }];
        let resp = client.complete_with_tools(&msgs, &tools).await.unwrap();

        assert!(resp.has_tool_calls());
        assert_eq!(resp.tool_calls[0].name, "read_file");
        assert_eq!(resp.tool_calls[0].id, "call_1");
    }

    #[tokio::test]
    async fn test_complete_with_tools_parses_text_response() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "choices": [{"message": {"role":"assistant","content":"Here is your plan","tool_calls":[]}}]
            })))
            .mount(&server)
            .await;

        let client = test_client(server.uri());
        let msgs = vec![ConversationMessage::User("make a plan".into())];
        let resp = client.complete_with_tools(&msgs, &[]).await.unwrap();
        assert!(!resp.has_tool_calls());
        assert_eq!(resp.text.as_deref(), Some("Here is your plan"));
    }

    /// Verify that the SSE `[DONE]` sentinel is handled correctly by
    /// `complete_with_tools_streaming` — the response must parse successfully
    /// and accumulate all text tokens before `[DONE]`.
    #[tokio::test]
    async fn test_streaming_handles_done_sentinel() {
        let server = MockServer::start().await;

        // Build a minimal SSE stream: two text chunks then [DONE].
        let sse_body = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"Hello\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\" world\"}}]}\n\n",
            "data: [DONE]\n\n",
        );
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(
                ResponseTemplate::new(200)
                    .insert_header("content-type", "text/event-stream")
                    .set_body_raw(sse_body, "text/event-stream"),
            )
            .mount(&server)
            .await;

        let client = test_client(server.uri());
        let msgs = vec![ConversationMessage::User("hi".into())];
        let cb: Arc<dyn Fn(String) + Send + Sync> = Arc::new(|_t: String| {});

        let resp = client
            .complete_with_tools_streaming(&msgs, &[], Some(cb))
            .await
            .unwrap();

        // Text should be the concatenation of both chunks; no tool calls.
        assert_eq!(resp.text.as_deref(), Some("Hello world"));
        assert!(!resp.has_tool_calls());
    }

    /// Verify that streaming with a tool-call response (no content tokens)
    /// returns tool calls and `text: None`.
    #[tokio::test]
    async fn test_streaming_accumulates_tool_call_arguments() {
        let server = MockServer::start().await;

        // Split the arguments across two chunks to exercise the accumulation.
        let sse_body = concat!(
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"read_file\",\"arguments\":\"\"}}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"{\\\"path\\\":\\\"README\\\"}}\"}}]}}]}\n\n",
            "data: [DONE]\n\n",
        );
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(
                ResponseTemplate::new(200)
                    .insert_header("content-type", "text/event-stream")
                    .set_body_raw(sse_body, "text/event-stream"),
            )
            .mount(&server)
            .await;

        let client = test_client(server.uri());
        let msgs = vec![ConversationMessage::User("read README".into())];

        let resp = client
            .complete_with_tools_streaming(&msgs, &[], None)
            .await
            .unwrap();

        assert!(resp.has_tool_calls());
        assert_eq!(resp.tool_calls[0].name, "read_file");
        assert_eq!(resp.tool_calls[0].id, "call_1");
        assert!(resp.text.is_none());
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    fn test_client(base_uri: String) -> OpenAiCompatClient {
        OpenAiCompatClient::new(ProviderConfig {
            base_url: base_uri + "/v1",
            api_key: "test".into(),
            model: "test-model".into(),
            temperature: None,
            timeout_secs: 10,
            enable_thinking: None,
            thinking_budget: None,
            max_iterations: None,
        })
    }
}
