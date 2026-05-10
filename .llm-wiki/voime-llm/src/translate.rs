use crate::polish::PolishLanguage;
use crate::types::LlmMessage;

// ── build_translate_messages ──────────────────────────────────────────────────

/// Build the `[system, user]` message pair for translating a non-English
/// transcript into natural English.
///
/// Only makes sense when `from` is a non-English language; callers should
/// guard against calling this for English / Auto text.
pub fn build_translate_messages(text: &str, from: PolishLanguage) -> Vec<LlmMessage> {
    let lang = from.display_name();

    let sys = format!(
        "You are a professional translator. \
         Translate the following {lang} text into natural, fluent English. \
         Output only the translated text — no preamble, no explanation, no quotation marks. \
         Preserve the meaning, register, and tone of the original. \
         Do not add or remove any content."
    );

    let user = format!(
        "Translate the following {lang} text to English:\n\n{text}"
    );

    vec![LlmMessage::system(sys), LlmMessage::user(user)]
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    // T-TR01: always returns exactly two messages (system + user).
    #[test]
    fn returns_two_messages() {
        let msgs = build_translate_messages("Hallo wereld.", PolishLanguage::Dutch);
        assert_eq!(msgs.len(), 2, "must return [system, user]");
    }

    // T-TR02: system message mentions the source language.
    #[test]
    fn system_message_mentions_source_language_dutch() {
        let msgs = build_translate_messages("Hallo.", PolishLanguage::Dutch);
        assert!(
            msgs[0].content.contains("Dutch"),
            "system prompt must mention Dutch: {}",
            msgs[0].content,
        );
    }

    // T-TR03: system message mentions Spanish for Spanish input.
    #[test]
    fn system_message_mentions_source_language_spanish() {
        let msgs = build_translate_messages("Hola.", PolishLanguage::Spanish);
        assert!(
            msgs[0].content.contains("Spanish"),
            "system prompt must mention Spanish: {}",
            msgs[0].content,
        );
    }

    // T-TR04: system message instructs no preamble / no quotes.
    #[test]
    fn system_message_forbids_preamble() {
        let msgs = build_translate_messages("text", PolishLanguage::Dutch);
        let sys = &msgs[0].content;
        assert!(
            sys.contains("no preamble"),
            "system prompt must forbid preamble: {sys}"
        );
        assert!(
            sys.contains("no quotation marks"),
            "system prompt must forbid quotation marks: {sys}"
        );
    }

    // T-TR05: user message contains the source text.
    #[test]
    fn user_message_contains_source_text() {
        let source = "Dit is een test.";
        let msgs = build_translate_messages(source, PolishLanguage::Dutch);
        assert!(
            msgs[1].content.contains(source),
            "user message must embed the source text"
        );
    }

    // T-TR06: user message references the source language.
    #[test]
    fn user_message_references_source_language() {
        let msgs = build_translate_messages("Bonjour", PolishLanguage::Dutch);
        assert!(
            msgs[1].content.contains("Dutch"),
            "user message must reference source language: {}",
            msgs[1].content,
        );
    }

    // T-TR07: system instructs output in English.
    #[test]
    fn system_message_targets_english() {
        let msgs = build_translate_messages("tekst", PolishLanguage::Dutch);
        assert!(
            msgs[0].content.contains("English"),
            "system prompt must mention English as target: {}",
            msgs[0].content,
        );
    }

    // T-TR08: English source text does not break the function (edge-case guard).
    #[test]
    fn english_source_does_not_panic() {
        // Callers should avoid this in production, but the function must not panic.
        let msgs = build_translate_messages("Hello world.", PolishLanguage::English);
        assert_eq!(msgs.len(), 2);
    }
}
