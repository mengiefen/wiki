use crate::types::ProviderConfig;

/// Named constructors for common providers.
///
/// Each method returns a [`ProviderConfig`] with sensible defaults.
/// Override any field with the builder methods on `ProviderConfig`.
///
/// # Examples
/// ```no_run
/// use voime_llm::presets::Presets;
///
/// // Local Ollama, non-default port
/// let cfg = Presets::ollama("llama3.2").with_base_url("http://10.0.0.5:11434/v1");
///
/// // Local llama.cpp with a longer timeout for slow hardware
/// let cfg = Presets::llamacpp("mistral-7b").with_timeout(120);
///
/// // OpenAI — reads OPENAI_API_KEY from env
/// let cfg = Presets::openai("gpt-4o");
/// ```
pub struct Presets;

impl Presets {
    // ── Local / self-hosted ────────────────────────────────────────────────

    /// Ollama running on the default local port.
    ///
    /// API key is set to `"ollama"` — required by the client but ignored by Ollama.
    pub fn ollama(model: impl Into<String>) -> ProviderConfig {
        ProviderConfig::new("http://localhost:11434/v1", model, "ollama")
    }

    /// llama.cpp server running on the default local port.
    pub fn llamacpp(model: impl Into<String>) -> ProviderConfig {
        ProviderConfig::new("http://localhost:8080/v1", model, "no-key")
    }

    // ── Cloud / OpenAI-compatible ──────────────────────────────────────────

    /// OpenAI cloud API.
    ///
    /// Reads `OPENAI_API_KEY` from the environment at call time.
    /// Panics if the variable is not set — validate early in your CLI/main.
    pub fn openai(model: impl Into<String>) -> ProviderConfig {
        let key = std::env::var("OPENAI_API_KEY")
            .expect("OPENAI_API_KEY must be set to use Presets::openai()");
        ProviderConfig::new("https://api.openai.com/v1", model, key)
    }

    /// Any OpenAI-compatible endpoint (Azure OpenAI, Together, Groq, …).
    pub fn openai_compatible(
        base_url: impl Into<String>,
        model: impl Into<String>,
        api_key: impl Into<String>,
    ) -> ProviderConfig {
        ProviderConfig::new(base_url, model, api_key)
    }

    // ── Future native providers (not yet implemented) ─────────────────────
    //
    // Anthropic and Gemini use different wire formats and will each require
    // their own `impl LlmProvider` structs.  Presets will be added here once
    // those client modules exist:
    //
    //   pub fn anthropic(model: impl Into<String>) -> ProviderConfig { ... }
    //   pub fn gemini(model: impl Into<String>) -> ProviderConfig { ... }
}
