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
    client:          Client<OpenAIConfig>,
    /// Raw reqwest client used when llama.cpp-specific extra fields are needed
    /// (e.g. `chat_template_kwargs` for thinking control), which async-openai
    /// does not expose.
    http:            reqwest::Client,
    base_url:        String,
    api_key:         String,
    model:           String,
    temperature:     Option<f32>,
    enable_thinking: Option<bool>,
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
            base_url:        cfg.base_url,
            api_key:         cfg.api_key,
            model:           cfg.model,
            temperature:     cfg.temperature,
            enable_thinking: cfg.enable_thinking,
        }
    }

    // ── Raw JSON path (used when chat_template_kwargs is needed) ──────────

    /// Returns the base URL this client is configured to use.
    pub fn base_url(&self) -> &str { &self.base_url }

    /// Returns the model name this client is configured to use.
    pub fn model(&self) -> &str { &self.model }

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
            body["chat_template_kwargs"] = serde_json::json!({"enable_thinking": thinking});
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
}

// ── LlmProvider impl ─────────────────────────────────────────────────────────

#[async_trait]
impl LlmProvider for OpenAiCompatClient {
    async fn complete(&self, messages: Vec<LlmMessage>) -> Result<String> {
        if self.needs_raw_path() {
            return self.complete_raw(messages).await;
        }

        let mut builder = CreateChatCompletionRequestArgs::default();
        builder.model(&self.model).messages(build_chat_messages(messages)?);
        if let Some(t) = self.temperature {
            builder.temperature(t);
        }
        let request = builder.build().context("building chat completion request")?;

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
        builder.model(&self.model).messages(build_chat_messages(messages)?);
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
}

// ── Shared helpers ────────────────────────────────────────────────────────────

/// Convert `Vec<LlmMessage>` into the async-openai message enum.
/// Roles other than `"system"` are treated as `"user"`.
fn build_chat_messages(
    messages: Vec<LlmMessage>,
) -> Result<Vec<ChatCompletionRequestMessage>> {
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

