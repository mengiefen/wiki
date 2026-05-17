use anyhow::Context;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// ── LlmMessage ────────────────────────────────────────────────────────────────

/// A single message in a chat completion request.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LlmMessage {
    pub role: String,
    pub content: String,
}

impl LlmMessage {
    pub fn system(content: impl Into<String>) -> Self {
        Self {
            role: "system".into(),
            content: content.into(),
        }
    }

    pub fn user(content: impl Into<String>) -> Self {
        Self {
            role: "user".into(),
            content: content.into(),
        }
    }

    pub fn assistant(content: impl Into<String>) -> Self {
        Self {
            role: "assistant".into(),
            content: content.into(),
        }
    }
}

// ── ProviderConfig ────────────────────────────────────────────────────────────

/// Pure connection data for any OpenAI-compatible (or future native) provider.
///
/// Contains no defaults or provider-specific logic — use [`crate::presets`] for
/// named constructors (Ollama, llama.cpp, OpenAI …).
///
/// Fully serialisable so it can round-trip through TOML, JSON, or env vars.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderConfig {
    /// Base URL of the `/v1` endpoint, e.g. `http://localhost:11434/v1`.
    pub base_url: String,
    /// Model name sent in the request body.
    pub model: String,
    /// API key (use `"no-key"` for local servers that ignore it).
    pub api_key: String,
    /// Per-request HTTP timeout in seconds.
    pub timeout_secs: u64,
    /// Sampling temperature sent with every request.
    /// Lower values (e.g. `0.1`) make outputs more deterministic — useful for
    /// correction/polish tasks. `None` lets the server use its own default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f32>,
    /// Controls thinking/reasoning for models that support it (e.g. Gemma 4).
    /// Passed as `chat_template_kwargs: {"enable_thinking": <value>}` via raw
    /// HTTP when set, bypassing async-openai (which has no typed field for it).
    /// Set to `false` to disable the think block and speed up short tasks.
    /// `None` lets the server decide (usually `auto`, i.e. thinking enabled).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_thinking: Option<bool>,
    /// Maximum tokens allowed for the think block (Gemma 4 `thinking_budget`).
    /// Only meaningful when `enable_thinking` is `true`.
    /// Lower values (e.g. 256) keep tool-call rounds fast; higher values
    /// (e.g. 1024) allow deeper reasoning for the final plan.
    /// `None` leaves the budget at the model/server default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking_budget: Option<u32>,
    /// Maximum agent-loop iterations for the planner.
    /// Overrides the compile-time default when set via `llm.json`.
    /// Values 8–12 cover most projects; increase for very large codebases.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_iterations: Option<usize>,
}

impl ProviderConfig {
    /// Minimal constructor — set timeout to the common default of 30 s.
    pub fn new(
        base_url: impl Into<String>,
        model: impl Into<String>,
        api_key: impl Into<String>,
    ) -> Self {
        Self {
            base_url: base_url.into(),
            model: model.into(),
            api_key: api_key.into(),
            timeout_secs: 30,
            temperature: None,
            enable_thinking: None,
            thinking_budget: None,
            max_iterations: None,
        }
    }

    // ── Builder helpers ────────────────────────────────────────────────────

    pub fn with_base_url(mut self, url: impl Into<String>) -> Self {
        self.base_url = url.into();
        self
    }

    pub fn with_model(mut self, model: impl Into<String>) -> Self {
        self.model = model.into();
        self
    }

    pub fn with_api_key(mut self, key: impl Into<String>) -> Self {
        self.api_key = key.into();
        self
    }

    pub fn with_timeout(mut self, secs: u64) -> Self {
        self.timeout_secs = secs;
        self
    }

    pub fn with_temperature(mut self, t: f32) -> Self {
        self.temperature = Some(t);
        self
    }

    /// Set whether the model should use its thinking/reasoning mode.
    /// Maps to `chat_template_kwargs: {"enable_thinking": value}` on llama.cpp.
    pub fn with_enable_thinking(mut self, enabled: bool) -> Self {
        self.enable_thinking = Some(enabled);
        self
    }

    /// Limit how many tokens the model may spend on its think block.
    /// Sets `chat_template_kwargs: {"thinking_budget": tokens}`.
    pub fn with_thinking_budget(mut self, tokens: u32) -> Self {
        self.thinking_budget = Some(tokens);
        self
    }

    /// Override the planner's maximum agent-loop iteration count.
    pub fn with_max_iterations(mut self, n: usize) -> Self {
        self.max_iterations = Some(n);
        self
    }

    /// Read config from environment variables:
    ///
    /// | Variable                | Required | Default    |
    /// |-------------------------|----------|------------|
    /// | `VOIME_LLM_BASE_URL`    | yes      | —          |
    /// | `VOIME_LLM_MODEL`       | yes      | —          |
    /// | `VOIME_LLM_API_KEY`     | no       | `"no-key"` |
    /// | `VOIME_LLM_TIMEOUT_SECS`| no       | `30`       |
    pub fn from_env() -> anyhow::Result<Self> {
        let base_url = std::env::var("VOIME_LLM_BASE_URL").context("VOIME_LLM_BASE_URL not set")?;
        let model = std::env::var("VOIME_LLM_MODEL").context("VOIME_LLM_MODEL not set")?;
        let api_key = std::env::var("VOIME_LLM_API_KEY").unwrap_or_else(|_| "no-key".into());
        let timeout_secs = std::env::var("VOIME_LLM_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(30);
        Ok(Self {
            base_url,
            model,
            api_key,
            timeout_secs,
            temperature: None,
            enable_thinking: None,
            thinking_budget: None,
            max_iterations: None,
        })
    }

    /// Load config from a JSON file at `path`.
    ///
    /// Required keys: `base_url`, `model`.
    /// Optional keys: `api_key` (default `"no-key"`), `timeout_secs` (default `30`).
    ///
    /// ```json
    /// {
    ///   "base_url": "http://localhost:8080/v1",
    ///   "model":    "unsloth/gemma-4-E2B-it-GGUF:Q4_K_M",
    ///   "api_key":  "no-key",
    ///   "timeout_secs": 30
    /// }
    /// ```
    pub fn from_file(path: &Path) -> anyhow::Result<Self> {
        let raw = std::fs::read_to_string(path)
            .with_context(|| format!("reading llm config {}", path.display()))?;
        Self::from_json_str(&raw).with_context(|| format!("parsing llm config {}", path.display()))
    }

    /// Try each path in `locations` in order; return the first one that parses
    /// successfully, or an error if none exist.
    pub fn from_locations(locations: &[PathBuf]) -> anyhow::Result<Self> {
        for p in locations {
            if p.exists() {
                return Self::from_file(p);
            }
        }
        anyhow::bail!(
            "no llm.json found; tried: {}",
            locations
                .iter()
                .map(|p| p.display().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        )
    }

    /// Try the two default search locations:
    /// 1. `./llm.json`  (project-local override)
    /// 2. `~/.config/voime/llm.json`  (user default, XDG)
    /// 3. `~/.config/voime/voime.json` `llm` section  (unified config)
    pub fn from_default_locations() -> anyhow::Result<Self> {
        let mut candidates: Vec<PathBuf> = vec![PathBuf::from("llm.json")];
        if let Some(cfg) = dirs::config_dir() {
            candidates.push(cfg.join("voime").join("llm.json"));

            // Also try the unified voime.json — extract the "llm" section.
            let unified = cfg.join("voime").join("voime.json");
            if unified.exists() {
                if let Ok(raw) = std::fs::read_to_string(&unified) {
                    #[derive(serde::Deserialize)]
                    struct Wrapper {
                        llm: Option<serde_json::Value>,
                    }
                    if let Ok(w) = serde_json::from_str::<Wrapper>(&raw) {
                        if let Some(llm_val) = w.llm {
                            if let Ok(s) = serde_json::to_string(&llm_val) {
                                if let Ok(cfg) = Self::from_json_str(&s) {
                                    return Ok(cfg);
                                }
                            }
                        }
                    }
                }
            }
        }
        Self::from_locations(&candidates)
    }

    // ── Private helpers ────────────────────────────────────────────────────

    fn from_json_str(s: &str) -> anyhow::Result<Self> {
        /// Mirrors ProviderConfig but with all fields optional so partial JSON
        /// can be deserialised without error, then defaults applied.
        #[derive(Deserialize)]
        struct Partial {
            base_url: Option<String>,
            model: Option<String>,
            api_key: Option<String>,
            timeout_secs: Option<u64>,
            temperature: Option<f32>,
            enable_thinking: Option<bool>,
            thinking_budget: Option<u32>,
            max_iterations: Option<usize>,
        }

        let p: Partial = serde_json::from_str(s).context("invalid JSON")?;
        Ok(Self {
            base_url: p.base_url.context("missing required field 'base_url'")?,
            model: p.model.context("missing required field 'model'")?,
            api_key: p.api_key.unwrap_or_else(|| "no-key".into()),
            timeout_secs: p.timeout_secs.unwrap_or(30),
            temperature: p.temperature,
            enable_thinking: p.enable_thinking,
            thinking_budget: p.thinking_budget,
            max_iterations: p.max_iterations,
        })
    }
}
