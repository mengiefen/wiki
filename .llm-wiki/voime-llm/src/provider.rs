use anyhow::Result;
use async_trait::async_trait;
use futures::stream::BoxStream;

use crate::{
    tool_types::{ChatResponse, ConversationMessage, ToolSpec},
    types::LlmMessage,
};

/// Core abstraction over any LLM backend.
///
/// Implement this trait to add a new provider (Anthropic, Gemini, …).
/// The two required methods differ only in how they deliver the reply:
///
/// - [`complete`][LlmProvider::complete] — waits for the full response.
/// - [`complete_stream`][LlmProvider::complete_stream] — returns a `Stream`
///   that yields text chunks as they arrive, enabling real-time display.
///
/// Both accept the same `Vec<LlmMessage>` input so callers can swap
/// providers without changing their message-building code.
#[async_trait]
pub trait LlmProvider: Send + Sync {
    /// Blocking completion — collect the full reply into a `String`.
    async fn complete(&self, messages: Vec<LlmMessage>) -> Result<String>;

    /// Streaming completion — returns a pinned `Stream` that yields
    /// successive text chunks.  Empty delta chunks (e.g. role-only frames)
    /// are filtered out before they reach the caller.
    ///
    /// # Example
    /// ```no_run
    /// use futures::StreamExt;
    /// # async fn example(provider: impl voime_llm::provider::LlmProvider) -> anyhow::Result<()> {
    /// use voime_llm::types::LlmMessage;
    /// let mut stream = provider
    ///     .complete_stream(vec![LlmMessage::user("Hello")])
    ///     .await?;
    /// while let Some(chunk) = stream.next().await {
    ///     print!("{}", chunk?);
    /// }
    /// # Ok(())
    /// # }
    /// ```
    async fn complete_stream(
        &self,
        messages: Vec<LlmMessage>,
    ) -> Result<BoxStream<'static, Result<String>>>;

    #[allow(unused_variables)]
    async fn complete_with_tools(
        &self,
        messages: &[ConversationMessage],
        tools: &[ToolSpec],
    ) -> Result<ChatResponse> {
        let simple: Vec<LlmMessage> = messages
            .iter()
            .filter_map(|m| match m {
                ConversationMessage::System(s) => Some(LlmMessage::system(s)),
                ConversationMessage::User(s) => Some(LlmMessage::user(s)),
                ConversationMessage::Assistant { text: Some(t), .. } => {
                    Some(LlmMessage::assistant(t))
                }
                _ => None,
            })
            .collect();
        let text = self.complete(simple).await?;
        Ok(ChatResponse {
            text: Some(text),
            tool_calls: vec![],
        })
    }

    /// Like [`complete_with_tools`] but calls `on_token` with each text chunk
    /// as it arrives from the server, enabling real-time display.
    ///
    /// Default impl ignores the callback and falls back to [`complete_with_tools`].
    /// Override in providers that support SSE streaming.
    #[allow(unused_variables)]
    async fn complete_with_tools_streaming(
        &self,
        messages: &[ConversationMessage],
        tools: &[ToolSpec],
        on_token: Option<std::sync::Arc<dyn Fn(String) + Send + Sync>>,
    ) -> Result<ChatResponse> {
        self.complete_with_tools(messages, tools).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures::{stream, StreamExt};

    use crate::tool_types::ConversationMessage;

    struct MockProvider {
        reply: String,
    }

    #[async_trait]
    impl LlmProvider for MockProvider {
        async fn complete(&self, _: Vec<LlmMessage>) -> Result<String> {
            Ok(self.reply.clone())
        }

        async fn complete_stream(
            &self,
            _: Vec<LlmMessage>,
        ) -> Result<BoxStream<'static, Result<String>>> {
            let reply = self.reply.clone();
            Ok(stream::once(async move { Ok(reply) }).boxed())
        }
    }

    #[tokio::test]
    async fn test_complete_with_tools_default_fallback() {
        let p = MockProvider {
            reply: "my plan".to_string(),
        };
        let msgs = vec![ConversationMessage::User("hello".to_string())];
        let resp = p.complete_with_tools(&msgs, &[]).await.unwrap();
        assert_eq!(resp.text.as_deref(), Some("my plan"));
        assert!(!resp.has_tool_calls());
    }
}
