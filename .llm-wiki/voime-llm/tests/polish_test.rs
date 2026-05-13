/// TDD — transcript polish prompt construction.
/// Verifies the prompt enforces "correct only, never add content" semantics.
use voime_llm::polish::{build_polish_messages, PolishOptions};

#[test]
fn messages_has_system_and_user_roles() {
    let msgs = build_polish_messages("hello wrold", PolishOptions::default());
    assert_eq!(msgs.len(), 2);
    assert_eq!(msgs[0].role, "system");
    assert_eq!(msgs[1].role, "user");
}

#[test]
fn user_message_contains_raw_transcript() {
    let raw = "the quikc brown fox";
    let msgs = build_polish_messages(raw, PolishOptions::default());
    assert!(
        msgs[1].content.contains(raw),
        "user message must embed the raw transcript verbatim"
    );
}

#[test]
fn system_prompt_forbids_adding_content() {
    let msgs = build_polish_messages("test", PolishOptions::default());
    let sys = &msgs[0].content.to_lowercase();
    // Must instruct the model NOT to add words/sentences not in the original.
    assert!(
        sys.contains("do not add")
            || sys.contains("only correct")
            || sys.contains("no new information"),
        "system prompt must prohibit adding content; got:\n{sys}"
    );
}

#[test]
fn system_prompt_mentions_grammar_and_spelling() {
    let msgs = build_polish_messages("test", PolishOptions::default());
    let sys = &msgs[0].content.to_lowercase();
    assert!(
        sys.contains("grammar") || sys.contains("spelling"),
        "system prompt must mention grammar/spelling correction"
    );
}

#[test]
fn system_prompt_mentions_speaker_labels_preserved() {
    let msgs = build_polish_messages("test", PolishOptions::default());
    let sys = &msgs[0].content.to_lowercase();
    assert!(
        sys.contains("speaker") || sys.contains("label"),
        "system prompt must mention speaker label preservation"
    );
}

#[test]
fn with_speaker_hint_embeds_names_in_system_prompt() {
    let opts = PolishOptions::default().with_speakers(vec!["Alice".into(), "Bob".into()]);
    let msgs = build_polish_messages("Alice: hi  Bob: hello", opts);
    let sys = &msgs[0].content;
    assert!(
        sys.contains("Alice") && sys.contains("Bob"),
        "known speaker names should be included in the system prompt"
    );
}

#[test]
fn empty_transcript_returns_messages_without_panic() {
    let msgs = build_polish_messages("", PolishOptions::default());
    assert_eq!(msgs.len(), 2);
}
