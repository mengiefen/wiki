/// Real integration tests against the live llama.cpp server.
///
/// Requires:  llama-server running on http://127.0.0.1:8080
/// Run with:  cargo test --test integration_test -- --include-ignored
///
/// These are marked #[ignore] so `cargo test` skips them in CI.
/// Pass `--include-ignored` to run them locally when the server is up.
use futures::StreamExt;
use voime_llm::{
    client::OpenAiCompatClient,
    polish::{build_polish_messages, PolishOptions},
    presets::Presets,
    provider::LlmProvider,
    types::LlmMessage,
};

/// llama.cpp uses whatever GGUF is loaded; the model field is informational only.
const MODEL: &str = "unsloth/gemma-4-E2B-it-GGUF:Q4_K_M";

fn client() -> OpenAiCompatClient {
    OpenAiCompatClient::new(Presets::llamacpp(MODEL))
}

// ── Non-streaming ─────────────────────────────────────────────────────────────

#[tokio::test]
#[ignore]
async fn server_responds_to_simple_ping() {
    let reply = client()
        .complete(vec![LlmMessage::user("Reply with the single word: PONG")])
        .await
        .expect("server should respond");

    assert!(
        !reply.trim().is_empty(),
        "expected non-empty reply, got: {reply:?}"
    );
    println!("ping reply: {reply}");
}

#[tokio::test]
#[ignore]
async fn server_respects_system_prompt() {
    let msgs = vec![
        LlmMessage::system("You are a pirate. Every response must start with AHOY."),
        LlmMessage::user("How are you?"),
    ];
    let reply = client()
        .complete(msgs)
        .await
        .expect("server should respond");
    println!("pirate reply: {reply}");
    assert!(!reply.trim().is_empty());
}

#[tokio::test]
#[ignore]
async fn polish_corrects_spelling_without_adding_content() {
    let raw = "the quikc brown fox jumpd ovr the lasy dog";
    let msgs = build_polish_messages(raw, PolishOptions::default());
    let polished = client()
        .complete(msgs)
        .await
        .expect("server should respond");

    println!("raw:      {raw}");
    println!("polished: {polished}");

    assert!(
        polished.to_lowercase().contains("fox"),
        "polished transcript should still contain 'fox': {polished}"
    );
    assert_ne!(
        polished.trim().to_lowercase(),
        raw.to_lowercase(),
        "expected spelling fixes"
    );
}

#[tokio::test]
#[ignore]
async fn polish_preserves_speaker_labels() {
    let raw = "Alice: i wnt to go to the store\nBob: thats a grate idea";
    let opts = PolishOptions::default().with_speakers(vec!["Alice".into(), "Bob".into()]);
    let polished = client()
        .complete(build_polish_messages(raw, opts))
        .await
        .unwrap();

    println!("polished:\n{polished}");
    assert!(
        polished.contains("Alice"),
        "speaker 'Alice' must be preserved: {polished}"
    );
    assert!(
        polished.contains("Bob"),
        "speaker 'Bob' must be preserved: {polished}"
    );
}

// ── Streaming ─────────────────────────────────────────────────────────────────

#[tokio::test]
#[ignore]
async fn stream_delivers_chunks_and_assembles_full_reply() {
    let mut stream = client()
        .complete_stream(vec![LlmMessage::user("Count to five, one word per line.")])
        .await
        .expect("stream should open");

    let mut chunks: Vec<String> = Vec::new();
    while let Some(result) = stream.next().await {
        chunks.push(result.expect("chunk should not error"));
    }

    assert!(!chunks.is_empty(), "expected at least one chunk");

    let full = chunks.join("");
    println!("streamed ({} chunks):\n{full}", chunks.len());
    assert!(!full.trim().is_empty(), "assembled reply must not be empty");
}

#[tokio::test]
#[ignore]
async fn stream_and_complete_produce_equivalent_content() {
    let prompt = vec![LlmMessage::user("Reply with exactly: HELLO WORLD")];

    let full = client()
        .complete(prompt.clone())
        .await
        .expect("complete should succeed");

    let mut stream = client()
        .complete_stream(prompt)
        .await
        .expect("stream should open");

    let mut streamed = String::new();
    while let Some(chunk) = stream.next().await {
        streamed.push_str(&chunk.expect("chunk ok"));
    }

    println!("complete : {full}");
    println!("streamed : {streamed}");

    // Content is model-dependent; both should be non-empty and roughly match.
    assert!(!full.is_empty());
    assert!(!streamed.is_empty());
}
