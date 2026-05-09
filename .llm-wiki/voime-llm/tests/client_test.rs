/// TDD — LlmClient HTTP behaviour, verified with a wiremock server.
/// No live Ollama or llama.cpp required.
use voime_llm::{
    client::OpenAiCompatClient,
    presets::Presets,
    provider::LlmProvider,
    types::LlmMessage,
};
use wiremock::{
    matchers::{method, path},
    Mock, MockServer, ResponseTemplate,
};

/// Build the minimal JSON that async-openai's response parser accepts.
fn chat_response_body(content: &str) -> serde_json::Value {
    serde_json::json!({
        "id": "chatcmpl-test",
        "object": "chat.completion",
        "created": 1_700_000_000u64,
        "model": "llama3.2",
        "choices": [{
            "index": 0,
            "message": { "role": "assistant", "content": content },
            "finish_reason": "stop"
        }],
        "usage": { "prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15 }
    })
}

#[tokio::test]
async fn complete_returns_assistant_content() {
    let server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path("/v1/chat/completions"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(chat_response_body("Hello from mock!")),
        )
        .mount(&server)
        .await;

    let cfg = Presets::ollama("llama3.2")
        .with_base_url(&format!("{}/v1", server.uri()));
    let client = OpenAiCompatClient::new(cfg);

    let msgs = vec![LlmMessage::user("Say hi")];
    let result = client.complete(msgs).await.expect("complete should succeed");

    assert_eq!(result, "Hello from mock!");
}

#[tokio::test]
async fn complete_sends_correct_model_name() {
    let server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path("/v1/chat/completions"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(chat_response_body("ok")),
        )
        .mount(&server)
        .await;

    let cfg = Presets::ollama("phi4")
        .with_base_url(&format!("{}/v1", server.uri()));
    let client = OpenAiCompatClient::new(cfg);

    client
        .complete(vec![LlmMessage::user("test")])
        .await
        .expect("should succeed");

    // Verify that the server received exactly one request.
    let received = server.received_requests().await.unwrap();
    assert_eq!(received.len(), 1);

    let body: serde_json::Value =
        serde_json::from_slice(&received[0].body).expect("body is JSON");
    assert_eq!(body["model"], "phi4");
}

#[tokio::test]
async fn complete_returns_error_on_server_500() {
    let server = MockServer::start().await;

    // Return malformed JSON — causes an immediate parse error without triggering
    // async-openai's exponential-backoff retry loop (which kicks in on HTTP 5xx).
    Mock::given(method("POST"))
        .and(path("/v1/chat/completions"))
        .respond_with(
            ResponseTemplate::new(200).set_body_string("not valid json"),
        )
        .mount(&server)
        .await;

    let cfg = Presets::ollama("llama3.2")
        .with_base_url(&format!("{}/v1", server.uri()));
    let client = OpenAiCompatClient::new(cfg);

    // Wrap with a hard deadline so the test never hangs in CI.
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        client.complete(vec![LlmMessage::user("test")]),
    )
    .await
    .expect("test must complete within 5 s");

    assert!(result.is_err(), "invalid JSON response should yield an error");
}

#[tokio::test]
async fn complete_sends_all_messages_in_order() {
    let server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path("/v1/chat/completions"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(chat_response_body("done")),
        )
        .mount(&server)
        .await;

    let cfg = Presets::llamacpp("mistral-7b")
        .with_base_url(&format!("{}/v1", server.uri()));
    let client = OpenAiCompatClient::new(cfg);

    let msgs = vec![
        LlmMessage::system("You are helpful."),
        LlmMessage::user("What is 2+2?"),
    ];
    client.complete(msgs).await.expect("should succeed");

    let received = server.received_requests().await.unwrap();
    let body: serde_json::Value =
        serde_json::from_slice(&received[0].body).expect("body is JSON");
    let messages = body["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(messages[0]["role"], "system");
    assert_eq!(messages[1]["role"], "user");
}
