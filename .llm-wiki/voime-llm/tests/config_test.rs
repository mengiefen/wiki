/// TDD — ProviderConfig construction and URL resolution via Presets.
/// These tests compile and run without any network access.
use std::sync::Mutex;

use voime_llm::presets::Presets;

/// Serialise every test that mutates process-wide env vars so they don't race.
static ENV_LOCK: Mutex<()> = Mutex::new(());

#[test]
fn ollama_default_base_url() {
    let cfg = Presets::ollama("llama3.2");
    assert_eq!(cfg.base_url, "http://localhost:11434/v1");
    assert_eq!(cfg.model, "llama3.2");
    assert_eq!(cfg.api_key, "ollama");
}

#[test]
fn llamacpp_default_base_url() {
    let cfg = Presets::llamacpp("mistral-7b");
    assert_eq!(cfg.base_url, "http://localhost:8080/v1");
    assert_eq!(cfg.model, "mistral-7b");
    assert_eq!(cfg.api_key, "no-key");
}

#[test]
fn custom_base_url_overrides_default() {
    let cfg = Presets::ollama("phi4")
        .with_base_url("http://192.168.1.10:11434/v1");
    assert_eq!(cfg.base_url, "http://192.168.1.10:11434/v1");
}

#[test]
fn custom_model_overrides() {
    let cfg = Presets::llamacpp("original").with_model("qwen2.5");
    assert_eq!(cfg.model, "qwen2.5");
}

#[test]
fn custom_timeout() {
    let cfg = Presets::llamacpp("phi4").with_timeout(120);
    assert_eq!(cfg.timeout_secs, 120);
}

#[test]
fn openai_compatible_preset_stores_all_fields() {
    let cfg = Presets::openai_compatible(
        "http://groq.example.com/v1",
        "llama3-70b",
        "gsk_test",
    );
    assert_eq!(cfg.base_url, "http://groq.example.com/v1");
    assert_eq!(cfg.model, "llama3-70b");
    assert_eq!(cfg.api_key, "gsk_test");
}

#[test]
fn provider_config_clone_and_debug() {
    let cfg = Presets::ollama("llama3.2");
    let cloned = cfg.clone();
    assert_eq!(cfg.model, cloned.model);
    let _ = format!("{:?}", cloned);
}

#[test]
fn from_env_reads_variables() {
    let _guard = ENV_LOCK.lock().unwrap();
    std::env::set_var("VOIME_LLM_BASE_URL", "http://test:8080/v1");
    std::env::set_var("VOIME_LLM_MODEL", "test-model");
    std::env::remove_var("VOIME_LLM_API_KEY");
    std::env::remove_var("VOIME_LLM_TIMEOUT_SECS");

    let cfg = voime_llm::types::ProviderConfig::from_env()
        .expect("from_env should succeed when required vars are set");

    assert_eq!(cfg.base_url, "http://test:8080/v1");
    assert_eq!(cfg.model, "test-model");
    assert_eq!(cfg.api_key, "no-key");   // default
    assert_eq!(cfg.timeout_secs, 30);    // default
}

#[test]
fn from_env_fails_when_base_url_missing() {
    let _guard = ENV_LOCK.lock().unwrap();
    std::env::remove_var("VOIME_LLM_BASE_URL");
    std::env::set_var("VOIME_LLM_MODEL", "anything");
    assert!(voime_llm::types::ProviderConfig::from_env().is_err());
}
