/// TDD — ProviderConfig::from_file and from_default_locations.
/// All tests are offline; no LLM server required.
use std::io::Write;

use tempfile::NamedTempFile;
use voime_llm::types::ProviderConfig;

// ── from_file ─────────────────────────────────────────────────────────────────

#[test]
fn from_file_reads_all_fields() {
    let mut f = NamedTempFile::new().unwrap();
    write!(
        f,
        r#"{{
            "base_url":    "http://myserver:9000/v1",
            "model":       "gemma-4-Q4",
            "api_key":     "sk-secret",
            "timeout_secs": 60
        }}"#
    )
    .unwrap();

    let cfg = ProviderConfig::from_file(f.path()).unwrap();
    assert_eq!(cfg.base_url, "http://myserver:9000/v1");
    assert_eq!(cfg.model, "gemma-4-Q4");
    assert_eq!(cfg.api_key, "sk-secret");
    assert_eq!(cfg.timeout_secs, 60);
}

#[test]
fn from_file_applies_defaults_for_missing_optional_fields() {
    let mut f = NamedTempFile::new().unwrap();
    // Only the two required fields; optionals must get defaults.
    write!(
        f,
        r#"{{
            "base_url": "http://localhost:8080/v1",
            "model":    "phi4"
        }}"#
    )
    .unwrap();

    let cfg = ProviderConfig::from_file(f.path()).unwrap();
    assert_eq!(cfg.api_key, "no-key");
    assert_eq!(cfg.timeout_secs, 30);
}

#[test]
fn from_file_error_when_base_url_missing() {
    let mut f = NamedTempFile::new().unwrap();
    write!(f, r#"{{"model": "phi4"}}"#).unwrap();

    let result = ProviderConfig::from_file(f.path());
    assert!(result.is_err(), "missing base_url must return Err");
}

#[test]
fn from_file_error_when_model_missing() {
    let mut f = NamedTempFile::new().unwrap();
    write!(f, r#"{{"base_url": "http://localhost:8080/v1"}}"#).unwrap();

    let result = ProviderConfig::from_file(f.path());
    assert!(result.is_err(), "missing model must return Err");
}

#[test]
fn from_file_error_on_invalid_json() {
    let mut f = NamedTempFile::new().unwrap();
    write!(f, "not json at all").unwrap();

    assert!(ProviderConfig::from_file(f.path()).is_err());
}

#[test]
fn from_file_error_when_path_does_not_exist() {
    let path = std::path::Path::new("/tmp/__voime_does_not_exist_12345.json");
    assert!(ProviderConfig::from_file(path).is_err());
}

#[test]
fn builder_chain_after_from_file() {
    let mut f = NamedTempFile::new().unwrap();
    write!(
        f,
        r#"{{"base_url":"http://localhost:8080/v1","model":"phi4"}}"#
    )
    .unwrap();

    let cfg = ProviderConfig::from_file(f.path())
        .unwrap()
        .with_model("gemma-4")
        .with_timeout(120);

    assert_eq!(cfg.model, "gemma-4");
    assert_eq!(cfg.timeout_secs, 120);
}

// ── from_default_locations ────────────────────────────────────────────────────

#[test]
fn from_default_locations_returns_err_when_no_file_present() {
    // Run in a temp dir that has no llm.json and override XDG_CONFIG_HOME to
    // another empty dir so neither search location exists.
    let dir = tempfile::tempdir().unwrap();
    let xdg = tempfile::tempdir().unwrap();

    // Change working directory for this test via std::env::set_current_dir is
    // not safe across threads — instead we use the explicit-path variant and
    // test the helper that accepts a search list.
    let result = ProviderConfig::from_locations(&[
        dir.path().join("llm.json"),
        xdg.path().join("voime/llm.json"),
    ]);
    assert!(result.is_err(), "no files → must return Err");
}

#[test]
fn from_default_locations_first_found_wins() {
    let dir1 = tempfile::tempdir().unwrap();
    let dir2 = tempfile::tempdir().unwrap();

    // Write a valid config only in the SECOND location.
    let p2 = dir2.path().join("llm.json");
    std::fs::write(
        &p2,
        r#"{"base_url":"http://second:8080/v1","model":"second-model"}"#,
    )
    .unwrap();

    let cfg = ProviderConfig::from_locations(&[dir1.path().join("llm.json"), p2]).unwrap();
    assert_eq!(cfg.base_url, "http://second:8080/v1");
}

#[test]
fn from_default_locations_first_file_shadows_second() {
    let dir1 = tempfile::tempdir().unwrap();
    let dir2 = tempfile::tempdir().unwrap();

    let p1 = dir1.path().join("llm.json");
    let p2 = dir2.path().join("llm.json");

    std::fs::write(
        &p1,
        r#"{"base_url":"http://first:8080/v1","model":"first"}"#,
    )
    .unwrap();
    std::fs::write(
        &p2,
        r#"{"base_url":"http://second:8080/v1","model":"second"}"#,
    )
    .unwrap();

    let cfg = ProviderConfig::from_locations(&[p1, p2]).unwrap();
    assert_eq!(cfg.model, "first");
}
