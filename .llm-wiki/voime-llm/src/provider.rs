use anyhow::Result;
use async_trait::async_trait;
use futures::stream::BoxStream;

use crate::types::LlmMessage;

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
}

