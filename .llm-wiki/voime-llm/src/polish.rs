use crate::types::LlmMessage;

// ── Language (mirrors voime::types::Language, kept local to avoid dep) ────────

/// The transcript language, forwarded from the main crate via `PolishOptions`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PolishLanguage {
    #[default]
    English,
    Dutch,
    Spanish,
    Auto,
}

impl PolishLanguage {
    /// Human-readable name used inside the system prompt.
    pub fn display_name(self) -> &'static str {
        match self {
            Self::English => "English",
            Self::Dutch => "Dutch",
            Self::Spanish => "Spanish",
            Self::Auto => "English", // Auto falls back to English-style editing
        }
    }

    /// Returns true when the language is non-English and the prompt needs a
    /// language instruction so the LLM does not accidentally translate.
    pub fn needs_language_instruction(self) -> bool {
        matches!(self, Self::Dutch | Self::Spanish)
    }
}

// ── PolishOptions ─────────────────────────────────────────────────────────────

/// Options that influence the polish prompt.
#[derive(Debug, Clone, Default)]
pub struct PolishOptions {
    /// Known speaker names to embed in the system prompt.
    speakers: Vec<String>,
    /// Optional domain or session context (e.g. topic, field, glossary hints).
    context_hint: Option<String>,
    /// Transcript language — default English.
    language: PolishLanguage,
}

impl PolishOptions {
    pub fn with_speakers(mut self, names: Vec<String>) -> Self {
        self.speakers = names;
        self
    }

    /// Provide a free-text domain/context hint.
    pub fn with_context_hint(mut self, hint: impl Into<String>) -> Self {
        self.context_hint = Some(hint.into());
        self
    }

    /// Set the transcript language so the LLM keeps corrections in that language.
    pub fn with_language(mut self, lang: PolishLanguage) -> Self {
        self.language = lang;
        self
    }
}

// ── build_polish_messages ─────────────────────────────────────────────────────

/// Build the `[system, user]` message pair for transcript polishing.
pub fn build_polish_messages(raw: &str, opts: PolishOptions) -> Vec<LlmMessage> {
    let mut sys = String::from(
        "You are a transcript editor specialised in correcting automatic speech recognition (ASR) output.\n\
         ASR systems frequently produce errors: misheard words, garbled acronyms, wrong terminology, \
         dropped syllables, and phonetically similar substitutions. \
         Your task is to correct these errors to produce clean, accurate text.\n\n\
         Rules you must follow:\n\
         1. Do not add any words, sentences, or information that are not already in the original transcript.\n\
         2. Do not remove or summarise any content, except Whisper artefact tokens \
            such as [BLANK_AUDIO], [noise], [silence], [Music] — remove those entirely.\n\
         3. Preserve all speaker labels (e.g. \"Speaker 1:\", \"Alice:\") exactly as they appear.\n\
         4. Correct grammar, spelling, misheard words, and misrecognised acronyms or technical terms \
            where the intended word is clear from context.\n\
         5. Capitalise the first letter of each sentence. Proper nouns and acronyms must be capitalised correctly.\n\
         6. If a word is ambiguous and the correct form cannot be determined from context, leave it unchanged.\n\
         7. Return only the corrected transcript — no commentary, no preamble.",
    );

    // Language instruction — only injected for non-English transcripts so that
    // the LLM does not accidentally translate the output into English.
    if opts.language.needs_language_instruction() {
        let lang = opts.language.display_name();
        sys.push_str(&format!(
            "\n\n8. The transcript is in {lang}. \
             Correct it in {lang} — do NOT translate it into any other language."
        ));
    }

    if let Some(hint) = &opts.context_hint {
        sys.push_str("\n\nContext for this recording: ");
        sys.push_str(hint);
        sys.push_str(". Use this context to resolve ambiguous or misheard terms.");
    }

    if !opts.speakers.is_empty() {
        sys.push_str("\n\nKnown speaker names in this recording: ");
        sys.push_str(&opts.speakers.join(", "));
        sys.push('.');
    }

    let lang_clause = if opts.language.needs_language_instruction() {
        format!(
            " Correct it in {} — do not translate.",
            opts.language.display_name()
        )
    } else {
        String::new()
    };

    let user = format!(
        "Correct the following ASR transcript. \
         Fix misheard words, garbled acronyms, and terminology errors where the intended meaning is clear. \
         Capitalise the first word of each sentence and all proper nouns. \
         Remove any Whisper artefact tokens like [BLANK_AUDIO], [noise], [silence].{lang_clause} \
         Do not add any new information.\n\n{raw}"
    );

    vec![LlmMessage::system(sys), LlmMessage::user(user)]
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    // T-P01: English prompt contains no language instruction.
    #[test]
    fn english_prompt_has_no_language_instruction() {
        let msgs = build_polish_messages("Hello world.", PolishOptions::default());
        let sys = &msgs[0].content;
        assert!(
            !sys.contains("do NOT translate"),
            "English prompt must not inject a language instruction"
        );
        assert!(
            !sys.contains("in English"),
            "English prompt must not inject a language instruction"
        );
    }

    // T-P02: Dutch prompt injects language rule in system message.
    #[test]
    fn dutch_prompt_contains_language_instruction() {
        let opts = PolishOptions::default().with_language(PolishLanguage::Dutch);
        let msgs = build_polish_messages("Hallo wereld.", opts);
        let sys = &msgs[0].content;
        assert!(
            sys.contains("Dutch"),
            "system prompt must mention Dutch: {sys}"
        );
        assert!(
            sys.contains("do NOT translate"),
            "system prompt must forbid translation: {sys}"
        );
    }

    // T-P03: Spanish prompt injects language rule in system message.
    #[test]
    fn spanish_prompt_contains_language_instruction() {
        let opts = PolishOptions::default().with_language(PolishLanguage::Spanish);
        let msgs = build_polish_messages("Hola mundo.", opts);
        let sys = &msgs[0].content;
        assert!(
            sys.contains("Spanish"),
            "system prompt must mention Spanish"
        );
        assert!(sys.contains("do NOT translate"), "must forbid translation");
    }

    // T-P04: Dutch language clause also appears in the user message.
    #[test]
    fn dutch_user_message_contains_language_clause() {
        let opts = PolishOptions::default().with_language(PolishLanguage::Dutch);
        let msgs = build_polish_messages("Hallo.", opts);
        let user = &msgs[1].content;
        assert!(user.contains("Dutch"), "user message must reference Dutch");
        assert!(
            user.contains("do not translate"),
            "user message must forbid translation"
        );
    }

    // T-P05: Auto language behaves like English — no translation guard.
    #[test]
    fn auto_language_has_no_translation_guard() {
        let opts = PolishOptions::default().with_language(PolishLanguage::Auto);
        let msgs = build_polish_messages("Something.", opts);
        assert!(
            !msgs[0].content.contains("do NOT translate"),
            "Auto mode must not inject a translation guard"
        );
    }

    // T-P06: Context hint still works alongside a language setting.
    #[test]
    fn context_hint_and_language_both_appear() {
        let opts = PolishOptions::default()
            .with_language(PolishLanguage::Spanish)
            .with_context_hint("medical consultation");
        let msgs = build_polish_messages("texto.", opts);
        let sys = &msgs[0].content;
        assert!(
            sys.contains("medical consultation"),
            "context hint must appear"
        );
        assert!(
            sys.contains("Spanish"),
            "language instruction must still appear"
        );
    }

    // T-P07: PolishLanguage::needs_language_instruction contract.
    #[test]
    fn polish_language_needs_instruction_contract() {
        assert!(!PolishLanguage::English.needs_language_instruction());
        assert!(PolishLanguage::Dutch.needs_language_instruction());
        assert!(PolishLanguage::Spanish.needs_language_instruction());
        assert!(!PolishLanguage::Auto.needs_language_instruction());
    }

    // T-P08: two messages are always returned (system + user).
    #[test]
    fn build_polish_messages_returns_two_messages() {
        let msgs = build_polish_messages("test", PolishOptions::default());
        assert_eq!(msgs.len(), 2);
    }
}
