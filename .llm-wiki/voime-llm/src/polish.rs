use crate::types::LlmMessage;

// ── PolishOptions ─────────────────────────────────────────────────────────────

/// Options that influence the polish prompt.
#[derive(Debug, Clone, Default)]
pub struct PolishOptions {
    /// Known speaker names to embed in the system prompt.
    speakers: Vec<String>,
    /// Optional domain or session context (e.g. topic, field, glossary hints).
    /// Used to help the model recognise misheard domain terms and acronyms.
    context_hint: Option<String>,
}

impl PolishOptions {
    pub fn with_speakers(mut self, names: Vec<String>) -> Self {
        self.speakers = names;
        self
    }

    /// Provide a free-text domain/context hint that helps the model resolve
    /// ASR ambiguities — misheard acronyms, specialist terminology, etc.
    pub fn with_context_hint(mut self, hint: impl Into<String>) -> Self {
        self.context_hint = Some(hint.into());
        self
    }
}

// ── build_polish_messages ─────────────────────────────────────────────────────

/// Build the `[system, user]` message pair for transcript polishing.
///
/// The prompt instructs the model to:
/// - Fix grammar, spelling, and likely ASR misrecognitions (wrong words, dropped
///   syllables, garbled acronyms) using context when available.
/// - Preserve speaker labels exactly.
/// - Do not add any new information not present in the original.
/// - Do not remove or summarise content.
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

    let user = format!(
        "Correct the following ASR transcript. \
         Fix misheard words, garbled acronyms, and terminology errors where the intended meaning is clear. \
         Capitalise the first word of each sentence and all proper nouns. \
         Remove any Whisper artefact tokens like [BLANK_AUDIO], [noise], [silence]. \
         Do not add any new information.\n\n{raw}"
    );

    vec![LlmMessage::system(sys), LlmMessage::user(user)]
}
