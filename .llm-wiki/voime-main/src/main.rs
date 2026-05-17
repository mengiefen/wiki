use anyhow::{Context, Result};
use clap::{Parser, Subcommand, ValueEnum};
use colored::Colorize;
use indicatif::{ProgressBar, ProgressStyle};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

mod followup;
mod tui;
mod wizard;

use voime::{
    audio_capture::{AudioSource, CaptureConfig, CaptureError, CpalAudioSource},
    diarize::assign_speaker,
    embedding::{EmbeddingExtractor, SherpaEmbeddingExtractor},
    model_manager::ModelManager,
    pipeline::PipelineOutput,
    offline_diarize::{merge_with_transcript, OfflineDiarizer},
    session_store::SessionStore,
    speaker_store::SpeakerStore,
    transcribe::{TranscribeRequest, TranscribeResponse, Transcriber, WhisperTranscriber},
    types::{DiarizeConfig, Language, VoiceConfig, VoiceSegment, WhisperModel},
    vad::{SherpaVad, VadEvent, VadProcessor},
};

// ── Palette (pi-mono dark theme) ──────────────────────────────────────────────
// cyan    #00d7ff   (0, 215, 255)
// blue    #5f87ff   (95, 135, 255)
// green   #b5bd68   (181, 189, 104)
// red     #cc6666   (204, 102, 102)
// yellow  #f0c674   (240, 198, 116)
// gray    #808080   (128, 128, 128)
// dimGray #666666   (102, 102, 102)
// userBg  #343541   (52,  53,  65)
// toolBg  #282832   (40,  40,  50)
// accent  #8abeb7   (138, 190, 183)

trait PiColor: Sized {
    fn pi_cyan(self) -> colored::ColoredString
    where
        Self: Into<String>;
    fn pi_blue(self) -> colored::ColoredString
    where
        Self: Into<String>;
    fn pi_green(self) -> colored::ColoredString
    where
        Self: Into<String>;
    fn pi_red(self) -> colored::ColoredString
    where
        Self: Into<String>;
    fn pi_yellow(self) -> colored::ColoredString
    where
        Self: Into<String>;
    fn pi_dim(self) -> colored::ColoredString
    where
        Self: Into<String>;
}

impl PiColor for &str {
    fn pi_cyan(self) -> colored::ColoredString {
        self.truecolor(0, 215, 255)
    }
    fn pi_blue(self) -> colored::ColoredString {
        self.truecolor(95, 135, 255)
    }
    fn pi_green(self) -> colored::ColoredString {
        self.truecolor(181, 189, 104)
    }
    fn pi_red(self) -> colored::ColoredString {
        self.truecolor(204, 102, 102)
    }
    fn pi_yellow(self) -> colored::ColoredString {
        self.truecolor(240, 198, 116)
    }
    fn pi_dim(self) -> colored::ColoredString {
        self.truecolor(102, 102, 102)
    }
}

impl PiColor for String {
    fn pi_cyan(self) -> colored::ColoredString {
        self.truecolor(0, 215, 255)
    }
    fn pi_blue(self) -> colored::ColoredString {
        self.truecolor(95, 135, 255)
    }
    fn pi_green(self) -> colored::ColoredString {
        self.truecolor(181, 189, 104)
    }
    fn pi_red(self) -> colored::ColoredString {
        self.truecolor(204, 102, 102)
    }
    fn pi_yellow(self) -> colored::ColoredString {
        self.truecolor(240, 198, 116)
    }
    fn pi_dim(self) -> colored::ColoredString {
        self.truecolor(102, 102, 102)
    }
}

// ── Card width ────────────────────────────────────────────────────────────────

fn term_width() -> usize {
    // Try ioctl TIOCGWINSZ, fall back to 80
    #[cfg(target_os = "macos")]
    unsafe {
        #[repr(C)]
        struct Winsize {
            ws_row: u16,
            ws_col: u16,
            ws_xpixel: u16,
            ws_ypixel: u16,
        }
        let mut ws = Winsize {
            ws_row: 0,
            ws_col: 0,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        if libc::ioctl(1, libc::TIOCGWINSZ, &mut ws as *mut _) == 0 && ws.ws_col > 20 {
            return (ws.ws_col as usize).min(100);
        }
    }
    80
}

// ── CLI ───────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, ValueEnum)]
enum ModelArg {
    // English-only (smaller, more accurate for EN)
    #[value(name = "tiny.en")]
    TinyEn,
    #[value(name = "base.en")]
    BaseEn,
    #[value(name = "small.en")]
    SmallEn,
    // Multilingual (required for Dutch, Spanish, Auto-detect)
    #[value(name = "tiny")]
    Tiny,
    #[value(name = "base")]
    Base,
    #[value(name = "small")]
    Small,
}
impl From<ModelArg> for WhisperModel {
    fn from(m: ModelArg) -> Self {
        match m {
            ModelArg::TinyEn => WhisperModel::TinyEn,
            ModelArg::BaseEn => WhisperModel::BaseEn,
            ModelArg::SmallEn => WhisperModel::SmallEn,
            ModelArg::Tiny => WhisperModel::Tiny,
            ModelArg::Base => WhisperModel::Base,
            ModelArg::Small => WhisperModel::Small,
        }
    }
}

#[derive(Debug, Clone, ValueEnum)]
enum ModeArg {
    Stream,
    Meeting,
}

/// Top-level subcommands (recording mode is the default when no subcommand given).
#[derive(Subcommand, Debug)]
enum Command {
    /// Download all required models (Whisper, VAD, SpeakerNet, Pyannote, Eres2Net).
    ///
    /// Models are saved to DIR (default: ~/.local/share/voime/models).
    /// Already-present models are skipped.
    DownloadModels {
        /// Directory to save models into.
        /// Defaults to the same directory voime uses at runtime
        /// (~/.local/share/voime/models).
        #[arg(long, value_name = "PATH")]
        dir: Option<std::path::PathBuf>,
    },
}

#[derive(Parser, Debug)]
#[command(
    name = "voime",
    about = "Offline speech recognition — Metal GPU",
    version
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,

    #[arg(long, default_value = "stream")]
    mode: ModeArg,
    #[arg(long, default_value = "tiny.en")]
    model: ModelArg,
    #[arg(long, default_value_t = 2000)]
    silence_ms: u64,
    #[arg(long, default_value_t = 60)]
    max_secs: u64,
    #[arg(long)]
    json: bool,
    #[arg(long)]
    once: bool,
    #[arg(long)]
    speakers: bool,
    #[arg(long, value_name = "NAME")]
    enroll: Option<String>,
    #[arg(long, value_name = "PATH")]
    transcribe: Option<std::path::PathBuf>,

    /// Name of the input device to use (e.g. "MacBook Pro Microphone").
    /// Defaults to the system default input device.
    #[arg(long, value_name = "NAME")]
    mic: Option<String>,

    // ── LLM polishing (optional) ───────────────────────────────────────────
    /// Enable LLM transcript polishing after each Whisper utterance.
    #[arg(long)]
    llm: bool,

    /// Translate each utterance to English via LLM (requires a non-English
    /// language and a configured LLM). Implies an LLM client is created even
    /// when --llm is not set.
    #[arg(long)]
    translate: bool,

    /// Path to llm.json config file.
    /// Defaults: ./llm.json → ~/.config/voime/llm.json
    #[arg(long, value_name = "PATH")]
    llm_config: Option<std::path::PathBuf>,

    /// Override the model from llm.json (e.g. unsloth/gemma-4-E2B-it-GGUF:Q4_K_M).
    #[arg(long, value_name = "MODEL")]
    llm_model: Option<String>,

    /// Override the base URL from llm.json (e.g. http://localhost:8080/v1).
    #[arg(long, value_name = "URL")]
    llm_base_url: Option<String>,

    /// Domain/session context hint for the LLM (e.g. "compliance meeting",
    /// "medical consultation"). Helps resolve misheard acronyms and terms.
    #[arg(long, value_name = "HINT")]
    llm_context: Option<String>,

    // ── Cursor injection ──────────────────────────────────────────────────
    /// Paste each polished transcript at the current cursor position after
    /// recording ends. Uses clipboard + ⌘V (macOS). Requires Accessibility
    /// permission: System Settings → Privacy & Security → Accessibility.
    #[arg(long)]
    inject: bool,

    /// Transcription language: en | nl | es | auto
    /// Non-English languages require a multilingual model (tiny/base/small).
    /// If an English-only model is selected with a non-English language the
    /// model is automatically upgraded to its multilingual counterpart.
    #[arg(long, default_value = "en", value_name = "LANG")]
    lang: String,

    /// Milliseconds to wait after recording ends before injecting.
    /// Use this to click your target field before the paste fires.
    #[arg(long, default_value_t = 500, value_name = "MS")]
    inject_delay: u64,

    /// String appended after each injected transcript (default: single space).
    #[arg(long, default_value = " ", value_name = "STR")]
    inject_suffix: String,

    // ── Diarization model paths (optional overrides) ───────────────────────
    /// Base directory for all models.
    /// Defaults to ~/.local/share/cdd-desk/voice-models.
    /// Individual --embedding-model / --segmentation-model / --batch-embedding-model
    /// flags override specific paths within this directory.
    #[arg(long, value_name = "PATH")]
    models_dir: Option<std::path::PathBuf>,

    /// Path to the speakernet ONNX model for real-time speaker ID.
    /// Defaults to `<models-dir>/nemo_en_speakerverification_speakernet.onnx`.
    #[arg(long, value_name = "PATH")]
    embedding_model: Option<std::path::PathBuf>,

    /// Path to the pyannote segmentation ONNX model for batch diarization.
    /// Defaults to `<models-dir>/sherpa-onnx-pyannote-segmentation-3-0/model.onnx`.
    #[arg(long, value_name = "PATH")]
    segmentation_model: Option<std::path::PathBuf>,

    /// Path to the eres2net batch speaker embedding ONNX model.
    /// Defaults to `<models-dir>/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx`.
    #[arg(long, value_name = "PATH")]
    batch_embedding_model: Option<std::path::PathBuf>,

    /// Automatically enroll unknown voices as anonymous speakers during real-time
    /// streaming.  Each distinct voice gets a generated name (e.g. `auto_001`).
    /// Has no effect when no embedding model is loaded.
    #[arg(long)]
    auto_enroll: bool,
}

// ── Main ──────────────────────────────────────────────────────────────────────

fn main() -> Result<()> {
    #[allow(unused_mut)] // mutated conditionally in single-arg wizard path
    let mut cli = Cli::parse();

    // ── download-models subcommand ─────────────────────────────────────────
    if let Some(Command::DownloadModels { dir }) = cli.command {
        let config = match dir {
            Some(d) => voime::types::VoiceConfig::default_with_models_dir(d),
            None => voime::types::VoiceConfig::default(),
        };
        let mgr = ModelManager::new(config)?;
        tokio::runtime::Runtime::new()?.block_on(mgr.ensure_models())?;
        println!();
        println!("  {} All models ready.", "✓".green().bold());
        return Ok(());
    }

    // ── Interactive wizard when launched with no flags ─────────────────────
    // Matches the Vite/create-next-app experience: arrow-key prompts guide the
    // user through model, LLM polish, and inject settings.
    let mut cli = Cli::parse();
    let mut mic_device: Option<String> = cli.mic.clone();
    if std::env::args().len() == 1 {
        match wizard::run()? {
            None => {
                println!("  {}", "Cancelled.".dimmed().italic());
                println!();
                return Ok(());
            }
            Some(wz) => {
                cli.model = match wz.model {
                    "base.en" => ModelArg::BaseEn,
                    "small.en" => ModelArg::SmallEn,
                    "tiny" => ModelArg::Tiny,
                    "base" => ModelArg::Base,
                    "small" => ModelArg::Small,
                    _ => ModelArg::TinyEn,
                };
                cli.lang = wz.language.to_string();
                cli.llm = wz.llm;
                cli.translate = wz.translate;
                cli.inject = wz.inject;
                mic_device = wz.device;
            }
        }
    }

    // ── Language + model resolution ────────────────────────────────────────
    let language = Language::from_str(&cli.lang).unwrap_or(Language::English);

    // Auto-upgrade an English-only model when a non-English language is chosen.
    if language.requires_multilingual_model() {
        if let Some(upgraded) = match &cli.model {
            ModelArg::TinyEn => Some(ModelArg::Tiny),
            ModelArg::BaseEn => Some(ModelArg::Base),
            ModelArg::SmallEn => Some(ModelArg::Small),
            _ => None,
        } {
            cli.model = upgraded;
        }
    }

    let model = WhisperModel::from(cli.model.clone());
    let mut config = match cli.models_dir {
        Some(ref d) => {
            let mut c = VoiceConfig::default_with_models_dir_and_model(d.clone(), model);
            c.language = language;
            c
        }
        None => VoiceConfig::default_with_model_and_language(model, language),
    };

    // Apply CLI overrides for individual model paths (take precedence over --models-dir).
    if let Some(p) = cli.embedding_model {
        config.embedding_model = p;
    }
    if let Some(p) = cli.segmentation_model {
        config.diarize.segmentation_model = p;
    }
    if let Some(p) = cli.batch_embedding_model {
        config.diarize.batch_embedding_model = p;
    }
    config.diarize.auto_enroll = cli.auto_enroll;

    // ── Diarization model startup check ───────────────────────────────────
    {
        let warn = |label: &str, path: &std::path::Path| {
            if !path.exists() {
                eprintln!(
                    "  \x1b[33mwarn\x1b[0m  {label} not found at {}\n        Speaker diarization will be skipped. Run `voime download-models` to fetch it.",
                    path.display()
                );
            }
        };
        warn("Speakernet embedding model", &config.embedding_model);
        warn(
            "Pyannote segmentation model",
            &config.diarize.segmentation_model,
        );
        warn(
            "Eres2net batch embedding model",
            &config.diarize.batch_embedding_model,
        );
    }

    // ── LLM config resolution ──────────────────────────────────────────────
    // Priority: --llm-config path > ./llm.json > ~/.config/voime/llm.json
    // --llm-model and --llm-base-url override individual fields afterwards.
    let llm_client: Option<voime_llm::client::OpenAiCompatClient> = if cli.llm || cli.translate {
        use voime_llm::{client::OpenAiCompatClient, types::ProviderConfig};

        let mut cfg = match cli.llm_config.as_deref() {
            Some(p) => ProviderConfig::from_file(p)
                .with_context(|| format!("loading llm config from {}", p.display()))?,
            None    => ProviderConfig::from_default_locations()
                .context("--llm/--translate enabled but no llm.json found; create ./llm.json or ~/.config/voime/llm.json")?,
        };
        if let Some(m) = cli.llm_model.clone() {
            cfg = cfg.with_model(m);
        }
        if let Some(u) = cli.llm_base_url {
            cfg = cfg.with_base_url(u);
        }

        let display = format!(
            "{}  {}",
            cfg.base_url.as_str().pi_cyan().bold(),
            cfg.model.as_str().pi_yellow(),
        );
        pi_ok(&format!("LLM polish  active  ·  {display}"));
        Some(OpenAiCompatClient::new(cfg))
    } else {
        None
    };

    if cli.speakers {
        let profiles = SpeakerStore::new(config.speakers_dir.clone()).list()?;
        if cli.json {
            println!("{}", serde_json::to_string_pretty(&profiles)?);
            return Ok(());
        }
        pi_header("Enrolled Speakers", term_width());
        if profiles.is_empty() {
            pi_row_dim("  No speakers enrolled.", term_width());
        } else {
            for p in &profiles {
                pi_row(&format!("  ▸  {}", p.name), term_width());
            }
        }
        pi_footer_bar(term_width());
        return Ok(());
    }

    // Ensure models
    {
        let sp = pi_spinner("Checking models…");
        tokio::runtime::Runtime::new()?
            .block_on(ModelManager::new(config.clone())?.ensure_models())?;
        sp.finish_and_clear();
    }

    if let Some(name) = cli.enroll {
        pi_header("Speaker Enrollment", term_width());
        let sp = pi_spinner(format!(
            "Recording 10s for  {}…",
            name.as_str().pi_yellow().bold()
        ));
        let mut src = CpalAudioSource::open(CaptureConfig {
            device_name: mic_device.clone(),
            ..CaptureConfig::default()
        })?;
        let buf = capture_n_seconds(&mut src, 10)?;
        sp.finish_and_clear();
        let mut extractor = SherpaEmbeddingExtractor::new(&config.embedding_model)
            .context("failed to load embedding model for enrollment")?;
        let features = extractor.extract(&buf, 16_000)?;
        let mut store = SpeakerStore::new(config.speakers_dir.clone());
        let id = store.enroll(&name, vec![features])?;
        pi_ok(&format!(
            "Enrolled  {}  {}",
            name.as_str().pi_yellow().bold(),
            id.as_str().pi_dim()
        ));
        pi_footer_bar(term_width());
        return Ok(());
    }

    if let Some(wav_path) = cli.transcribe {
        pi_header(
            &format!("Transcribing  {}", wav_path.display()),
            term_width(),
        );
        let samples = read_pcm_file(&wav_path)?;
        let sp = pi_spinner("Loading model…");
        let txr = suppress_stderr(|| {
            WhisperTranscriber::new_with_language(&config.whisper_model_path(), language)
        })?;
        sp.finish_and_clear();
        let sp = pi_spinner("Transcribing…");
        let resp = suppress_stderr(|| {
            txr.transcribe(&TranscribeRequest {
                samples,
                sample_rate: 16_000,
            })
        })?;
        sp.finish_and_clear();
        if cli.json {
            println!(
                "{}",
                serde_json::to_string_pretty(&to_pipeline_output(resp))?
            );
        } else {
            pi_transcript_card(&resp, None, 1, term_width());
        }
        pi_footer_bar(term_width());
        return Ok(());
    }

    // ── Live session ───────────────────────────────────────────────────────
    let running = Arc::new(AtomicBool::new(true));
    install_sigint(running.clone());

    let w = term_width();

    // ── Inject toggle: AtomicBool shared between audio + TUI threads ──────
    // --inject sets the initial state; pressing [i] in the TUI toggles it.
    let inject_active = Arc::new(AtomicBool::new(cli.inject));

    // Load model ONCE
    let sp = pi_spinner(format!(
        "Loading {}…",
        config.whisper_model.file_name().pi_cyan()
    ));
    let t0 = Instant::now();
    let txr = suppress_stderr(|| {
        WhisperTranscriber::new_with_language(&config.whisper_model_path(), language)
    })?;
    let load_ms = t0.elapsed().as_millis();
    sp.finish_and_clear();
    pi_ok(&format!(
        "{}  ready  ·  {}",
        config.whisper_model.file_name().pi_cyan().bold(),
        format!("{:.2}s", load_ms as f64 / 1000.0).as_str().pi_dim(),
    ));

    // Open mic + VAD ONCE
    let sp = pi_spinner("Opening microphone…");
    let mut source = CpalAudioSource::open(CaptureConfig {
        device_name: mic_device.clone(),
        ..CaptureConfig::default()
    })?;
    let vad = suppress_stderr(|| SherpaVad::new(&config.silero_vad_path(), 16_000))?;
    sp.finish_and_clear();
    pi_ok(&format!(
        "Microphone  {}  ·  16 kHz mono",
        "open".pi_green().bold()
    ));

    // Load speaker store (used for diarization if any speakers are enrolled,
    // or when --auto-enroll is active so unknown voices can be registered).
    let speaker_store = SpeakerStore::new(config.speakers_dir.clone());
    let has_speakers = speaker_store.list().map(|v| !v.is_empty()).unwrap_or(false);
    let mut speaker_store = if has_speakers || config.diarize.auto_enroll {
        Some(speaker_store)
    } else {
        None
    };
    if let Some(_) = &speaker_store {
        if has_speakers {
            pi_ok("Speaker diarization  active");
        } else {
            pi_ok("Speaker diarization  auto-enroll mode (no speakers enrolled yet)");
        }
    }
    println!();

    // ── Session store (SQLite persistence) ────────────────────────────────────
    let model_for_store = match &cli.model {
        ModelArg::TinyEn => "tiny.en",
        ModelArg::BaseEn => "base.en",
        ModelArg::SmallEn => "small.en",
        ModelArg::Tiny => "tiny",
        ModelArg::Base => "base",
        ModelArg::Small => "small",
    };
    let mode_for_store = match &cli.mode {
        ModeArg::Stream => "stream",
        ModeArg::Meeting => "meeting",
    };
    let store = SessionStore::open(model_for_store, mode_for_store, cli.llm)?;

    // Mode dispatch
    match cli.mode {
        ModeArg::Stream => {
            if cli.json {
                // JSON output mode — plain stdout, no TUI.
                stream_loop_json(
                    &mut source,
                    &vad,
                    &txr,
                    speaker_store.as_mut(),
                    config.diarize.id_threshold,
                    &config.embedding_model,
                    config.diarize.auto_enroll,
                    &config.diarize,
                    running,
                    cli.silence_ms,
                    cli.max_secs,
                    cli.once,
                    llm_client.as_ref(),
                    cli.llm_context.as_deref(),
                    language,
                    cli.translate,
                    inject_active,
                    cli.inject_delay,
                    &cli.inject_suffix,
                    &store,
                )?;
            } else {
                // Ratatui TUI mode — audio on background thread, TUI on main.
                let (tui_tx, tui_rx) = std::sync::mpsc::channel::<tui::TuiEvent>();
                let model_name = config.whisper_model.file_name().to_string();
                let silence_ms = cli.silence_ms;
                let max_secs = cli.max_secs;

                // Shared flags toggled by the TUI and read by the audio thread.
                let paused = Arc::new(AtomicBool::new(false));
                let llm_on = Arc::new(AtomicBool::new(cli.llm || cli.translate));

                let inject2 = Arc::clone(&inject_active);
                let paused2 = Arc::clone(&paused);
                let llm_on2 = Arc::clone(&llm_on);
                let running2 = Arc::clone(&running);

                std::thread::scope(|sc| -> Result<()> {
                    let _audio = sc.spawn(|| {
                        stream_audio(
                            &mut source,
                            &vad,
                            &txr,
                            speaker_store.as_mut(),
                            config.diarize.id_threshold,
                            &config.embedding_model,
                            config.diarize.auto_enroll,
                            &config.diarize,
                            running2,
                            paused2,
                            llm_on2,
                            silence_ms,
                            max_secs,
                            cli.once,
                            llm_client.as_ref(),
                            cli.llm_context.as_deref(),
                            language,
                            cli.translate,
                            inject2,
                            cli.inject_delay,
                            &cli.inject_suffix,
                            tui_tx,
                            store,
                        )
                    });
                    let utterances = tui::run_live(
                        inject_active,
                        paused,
                        llm_on,
                        running,
                        tui_rx,
                        model_name,
                        silence_ms,
                        max_secs,
                    )?;
                    followup::run_followup(&utterances, llm_client.as_ref())?;
                    Ok(())
                })?;
            }
        }
        ModeArg::Meeting => {
            meeting_loop(
                &mut source,
                &txr,
                speaker_store.as_mut(),
                config.diarize.id_threshold,
                &config.embedding_model,
                config.diarize.auto_enroll,
                running,
                cli.json,
                w,
                &config.diarize,
            )?;
            println!();
            pi_rule(w);
            println!("  {}", "Goodbye.".pi_dim().italic());
            println!();
        }
    }

    Ok(())
}

// ── Stream loop ───────────────────────────────────────────────────────────────

// ── Shared LLM helper ─────────────────────────────────────────────────────────

/// Run the LLM polish + optional translation pass for one utterance.
///
/// Returns `(display_text, translation)` where `display_text` is the polished
/// form (falls back to `raw_text` on any error or when `llm` is `None`), and
/// `translation` is `Some(english)` when `translate` is true and the language
/// requires a multilingual model.
///
/// The caller is responsible for pre-filtering `llm` with `llm_on` (i.e. pass
/// `llm.filter(|_| llm_on.load(…))` from TUI mode; pass `llm` directly in
/// JSON mode which has no in-session toggle).
fn apply_llm<'a>(
    rt: &tokio::runtime::Runtime,
    llm: Option<&voime_llm::client::OpenAiCompatClient>,
    raw_text: &'a str,
    language: Language,
    context_hint: Option<&str>,
    translate: bool,
    polished_buf: &'a mut String,
    translation_buf: &'a mut String,
) -> (&'a str, Option<&'a str>) {
    use voime_llm::{
        polish::{build_polish_messages, PolishLanguage, PolishOptions},
        provider::LlmProvider,
        translate::build_translate_messages,
    };

    let polish_lang = match language {
        Language::Dutch => PolishLanguage::Dutch,
        Language::Spanish => PolishLanguage::Spanish,
        Language::Auto => PolishLanguage::Auto,
        _ => PolishLanguage::English,
    };

    // ── Polish ────────────────────────────────────────────────────────────
    let display: &str = if let Some(client) = llm {
        if !raw_text.is_empty() && !is_whisper_noise(raw_text) {
            let mut opts = PolishOptions::default().with_language(polish_lang);
            if let Some(h) = context_hint {
                opts = opts.with_context_hint(h);
            }
            let msgs = build_polish_messages(raw_text, opts);
            match rt.block_on(client.complete(msgs)) {
                Ok(p) => {
                    *polished_buf = p;
                    polished_buf.trim()
                }
                Err(_) => raw_text,
            }
        } else {
            raw_text
        }
    } else {
        raw_text
    };

    // ── Translate ─────────────────────────────────────────────────────────
    let translation: Option<&str> = if translate
        && !display.is_empty()
        && !is_whisper_noise(display)
        && language.requires_multilingual_model()
    {
        if let Some(client) = llm {
            let tr_lang = match language {
                Language::Dutch => PolishLanguage::Dutch,
                Language::Spanish => PolishLanguage::Spanish,
                _ => PolishLanguage::Auto,
            };
            let msgs = build_translate_messages(display, tr_lang);
            match rt.block_on(client.complete(msgs)) {
                Ok(t) => {
                    *translation_buf = t;
                    Some(translation_buf.trim())
                }
                Err(_) => None,
            }
        } else {
            None
        }
    } else {
        None
    };

    (display, translation)
}

// ── JSON stream loop (no TUI — used when --json is set) ──────────────────────

fn stream_loop_json(
    source: &mut CpalAudioSource,
    vad: &SherpaVad,
    transcriber: &WhisperTranscriber,
    mut speakers: Option<&mut SpeakerStore>,
    spk_thresh: f32,
    embedding_model: &std::path::Path,
    auto_enroll: bool,
    diarize_config: &DiarizeConfig,
    running: Arc<AtomicBool>,
    silence_ms: u64,
    max_secs: u64,
    once: bool,
    llm: Option<&voime_llm::client::OpenAiCompatClient>,
    llm_context_hint: Option<&str>,
    language: Language,
    translate: bool,
    inject_active: Arc<AtomicBool>,
    inject_delay: u64,
    inject_suffix: &str,
    store: &SessionStore,
) -> Result<()> {
    let _ = (silence_ms, max_secs); // informational only in JSON mode

    // One Tokio runtime for all LLM calls in this function.
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;

    // Load the embedding extractor when speakers are enrolled or auto-enroll is on.
    let mut extractor: Option<SherpaEmbeddingExtractor> = if speakers.is_some() || auto_enroll {
        Some(
            SherpaEmbeddingExtractor::new(embedding_model)
                .context("failed to load speaker embedding model")?,
        )
    } else {
        None
    };

    // Create offline diarizer once at stream start.
    let mut offline_diarizer: Option<OfflineDiarizer> =
        if diarize_config.segmentation_model.exists()
            && diarize_config.batch_embedding_model.exists()
        {
            match OfflineDiarizer::new(
                &diarize_config.segmentation_model,
                &diarize_config.batch_embedding_model,
                diarize_config.num_speakers,
                diarize_config.cluster_threshold,
            ) {
                Ok(d) => Some(d),
                Err(e) => {
                    let _ = std::fs::OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open("/tmp/voime-diarize.log")
                        .and_then(|mut f| {
                            use std::io::Write;
                            writeln!(f, "[offline diarizer init failed] {e}")
                        });
                    None
                }
            }
        } else {
            None
        };

    const VAD_END_SECS: f64 = 2.5;
    const MAX_SPEECH_SAMPLES: usize = 16_000 * 30;

    let mut utt_idx: u32 = 0;
    let mut session_elapsed_ms: u64 = 0;

    while running.load(Ordering::SeqCst) {
        let mut buf = Vec::<f32>::new();
        let mut spoke = false;
        let mut last_vad_at: Option<Instant> = None;

        'collect: loop {
            if !running.load(Ordering::SeqCst) {
                break;
            }
            if buf.len() >= MAX_SPEECH_SAMPLES {
                break;
            }
            let window = match source.next_window() {
                Ok(w) => w,
                Err(CaptureError::EndOfStream) => break,
                Err(e) => return Err(anyhow::anyhow!("{e}")),
            };
            let vad_ev = vad.process_window(&window);
            let is_speech = matches!(vad_ev, VadEvent::Speech | VadEvent::SpeechStart);
            if is_speech {
                spoke = true;
                last_vad_at = Some(Instant::now());
            }
            if spoke {
                buf.extend_from_slice(&window);
            }
            if spoke {
                let silence = last_vad_at.map_or(VAD_END_SECS + 1.0, |t| t.elapsed().as_secs_f64());
                if silence >= VAD_END_SECS {
                    break 'collect;
                }
            }
        }

        if buf.is_empty() {
            if once {
                break;
            }
            continue;
        }

        let buf_duration_ms = (buf.len() as u64 * 1000) / 16_000;
        let utt_offset_ms = session_elapsed_ms;
        session_elapsed_ms += buf_duration_ms;

        let req = TranscribeRequest {
            samples: buf.clone(),
            sample_rate: 16_000,
        };
        let res = suppress_stderr(|| transcriber.transcribe(&req));

        match res {
            Err(e) => eprintln!("transcribe error: {e}"),
            Ok(r) => {
                utt_idx += 1;
                let raw = strip_whisper_artefacts(r.full_text().trim());
                let raw_text = raw.trim();

                let mut polished_buf = String::new();
                let mut translation_buf = String::new();
                let (text, translation) = apply_llm(
                    &rt,
                    llm,
                    raw_text,
                    language,
                    llm_context_hint,
                    translate,
                    &mut polished_buf,
                    &mut translation_buf,
                );

                if inject_active.load(Ordering::SeqCst)
                    && !text.is_empty()
                    && !is_whisper_noise(text)
                {
                    inject_transcript(text, inject_suffix, inject_delay);
                }

                let raw_segs: Vec<VoiceSegment> = r
                    .segments
                    .iter()
                    .map(|s| VoiceSegment {
                        text: s.text.clone(),
                        start_ms: s.start_ms,
                        end_ms: s.end_ms,
                        speaker: None,
                        confidence: s.confidence,
                    })
                    .collect();

                let relative_segs = label_utterance_segments(
                    &buf,
                    raw_segs,
                    offline_diarizer.as_mut(),
                    speakers.as_deref_mut(),
                    extractor.as_mut(),
                    spk_thresh,
                    auto_enroll,
                );

                // Apply session-absolute offset after diarization (helpers
                // work on utterance-relative timestamps).
                let labeled_segs: Vec<VoiceSegment> = relative_segs
                    .into_iter()
                    .map(|s| VoiceSegment {
                        start_ms: utt_offset_ms + s.start_ms,
                        end_ms: utt_offset_ms + s.end_ms,
                        ..s
                    })
                    .collect();

                let utt_speaker: Option<String> = {
                    let mut counts: std::collections::HashMap<String, usize> =
                        std::collections::HashMap::new();
                    for seg in &labeled_segs {
                        if let Some(ref sp) = seg.speaker {
                            *counts.entry(sp.clone()).or_insert(0) += 1;
                        }
                    }
                    counts.into_iter().max_by_key(|(_, c)| *c).map(|(n, _)| n)
                };

                let avg_conf: f32 = if labeled_segs.is_empty() {
                    0.0
                } else {
                    labeled_segs.iter().map(|s| s.confidence).sum::<f32>()
                        / labeled_segs.len() as f32
                };

                let mut out = PipelineOutput {
                    transcript: r.full_text(),
                    speaker: utt_speaker.clone(),
                    segments: labeled_segs,
                    duration_ms: buf_duration_ms,
                };
                // Apply polished text if available.
                if text != raw_text {
                    out.transcript = text.to_string();
                }

                // ── persist utterance ─────────────────────────────────────
                let polished_to_store: Option<&str> = if llm.is_some() && text != raw_text {
                    Some(text)
                } else {
                    None
                };
                let _ = store.insert_utterance(
                    raw_text,
                    polished_to_store,
                    utt_speaker.as_deref(),
                    translation,
                    utt_offset_ms,
                    utt_offset_ms + buf_duration_ms,
                    avg_conf,
                );

                println!("{}", serde_json::to_string_pretty(&out).unwrap_or_default());

                let _ = utt_idx; // silence unused warning in JSON path
            }
        }

        if once || !running.load(Ordering::SeqCst) {
            break;
        }
    }

    Ok(())
}

// ── Speaker labelling helpers ─────────────────────────────────────────────────

/// Assign speaker labels to the whisper segments of one utterance.
///
/// Strategy (priority order):
/// 1. **Offline diarization** (pyannote + eres2net) when `offline_diarizer` is
///    `Some` *and* the buffer is ≥3 s — produces per-segment labels via clustering.
/// 2. **Per-segment speakernet identification** — one embedding per whisper segment
///    so adjacent segments with different speakers get distinct labels.
/// 3. No speaker — segments are returned unchanged.
///
/// Auto-enroll: voices not matching any enrolled speaker are registered as
/// `auto_NNN` when `auto_enroll` is `true`.
fn label_utterance_segments(
    samples: &[f32],
    raw_segs: Vec<VoiceSegment>,
    offline_diarizer: Option<&mut OfflineDiarizer>,
    speakers: Option<&mut SpeakerStore>,
    extractor: Option<&mut SherpaEmbeddingExtractor>,
    spk_thresh: f32,
    auto_enroll: bool,
) -> Vec<VoiceSegment> {
    // pyannote needs at least ~3 s of audio to produce meaningful segmentation.
    const MIN_OFFLINE_SAMPLES: usize = 16_000 * 3;

    if let Some(diarizer) = offline_diarizer {
        if samples.len() >= MIN_OFFLINE_SAMPLES {
            match diarizer.process(samples.to_vec()) {
                Ok(diarize_segs) => {
                    let mut segs = merge_with_transcript(&raw_segs, &diarize_segs);
                    if let (Some(ext), Some(store)) = (extractor, speakers) {
                        resolve_speaker_clusters(
                            &mut segs, samples, ext, store, spk_thresh, auto_enroll,
                        );
                    }
                    return segs;
                }
                Err(e) => {
                    // TUI hides stderr; write to a log file so failures are visible.
                    let _ = std::fs::OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open("/tmp/voime-diarize.log")
                        .and_then(|mut f| {
                            use std::io::Write;
                            writeln!(f, "[offline diarize failed] {e}")
                        });
                }
            }
        }
    }

    // Fallback: assign speaker per whisper segment by extracting an embedding
    // from the audio window that corresponds to each segment.  This gives
    // per-segment speaker resolution even without offline diarization models.
    let (store, ext) = match (speakers, extractor) {
        (Some(s), Some(e)) => (s, e),
        _ => return raw_segs, // no speaker identification at all
    };

    raw_segs
        .into_iter()
        .map(|seg| {
            // Convert segment timestamps (ms, relative to utterance) to sample indices.
            let start = (seg.start_ms as usize * 16_000) / 1000;
            let end = ((seg.end_ms as usize * 16_000) / 1000).min(samples.len());

            let speaker = if end > start + 3_200 {
                // ≥200 ms — enough for a meaningful embedding.
                let window = &samples[start..end];
                match ext.extract(window, 16_000) {
                    Ok(emb) => {
                        let matched = assign_speaker(&emb, store, spk_thresh).unwrap_or(None);
                        if matched.is_none() && auto_enroll {
                            let idx = store.list().map(|v| v.len()).unwrap_or(0);
                            let name = format!("auto_{:03}", idx);
                            let _ = store.enroll(&name, vec![emb]);
                            Some(name)
                        } else {
                            matched
                        }
                    }
                    Err(_) => None,
                }
            } else {
                None
            };

            VoiceSegment { speaker, ..seg }
        })
        .collect()
}

/// Map ephemeral pyannote cluster labels (`"speaker_0"`, `"speaker_1"`, …) to
/// persistent enrolled-speaker names.
///
/// For each unique cluster label the function collects the audio that belongs to
/// that cluster, extracts a speaker embedding, and looks it up in the speaker
/// store.  Unknown voices are auto-enrolled as `auto_NNN` when `auto_enroll`
/// is `true`; otherwise the raw cluster label is kept as-is.
fn resolve_speaker_clusters(
    segs: &mut Vec<VoiceSegment>,
    samples: &[f32],
    extractor: &mut SherpaEmbeddingExtractor,
    store: &mut SpeakerStore,
    threshold: f32,
    auto_enroll: bool,
) {
    use std::collections::{HashMap, HashSet};

    let cluster_labels: Vec<String> = {
        let mut seen = HashSet::new();
        segs.iter()
            .filter_map(|s| s.speaker.clone())
            .filter(|l| seen.insert(l.clone()))
            .collect()
    };

    let mut label_map: HashMap<String, Option<String>> = HashMap::new();

    for label in &cluster_labels {
        // Gather all audio that pyannote attributed to this speaker cluster.
        let cluster_samples: Vec<f32> = segs
            .iter()
            .filter(|s| s.speaker.as_deref() == Some(label.as_str()))
            .flat_map(|s| {
                let start = (s.start_ms as usize * 16_000) / 1000;
                let end = ((s.end_ms as usize * 16_000) / 1000).min(samples.len());
                samples.get(start..end).unwrap_or(&[]).to_vec()
            })
            .collect();

        // Need at least 200 ms (3 200 samples) for a meaningful embedding.
        if cluster_samples.len() < 3_200 {
            label_map.insert(label.clone(), Some(label.clone()));
            continue;
        }

        let resolved = match extractor.extract(&cluster_samples, 16_000) {
            Err(_) => Some(label.clone()),
            Ok(emb) => {
                let matched = assign_speaker(&emb, store, threshold).unwrap_or(None);
                if let Some(name) = matched {
                    Some(name)
                } else if auto_enroll {
                    let idx = store.list().map(|v| v.len()).unwrap_or(0);
                    let name = format!("auto_{:03}", idx);
                    let _ = store.enroll(&name, vec![emb]);
                    Some(name)
                } else {
                    Some(label.clone()) // keep raw cluster label
                }
            }
        };

        label_map.insert(label.clone(), resolved);
    }

    for seg in segs.iter_mut() {
        if let Some(ref lbl) = seg.speaker.clone() {
            seg.speaker = label_map.get(lbl).and_then(|v| v.clone());
        }
    }
}

// ── Ratatui audio thread (sends TuiEvent to the live TUI) ─────────────────────

fn stream_audio(
    source: &mut CpalAudioSource,
    vad: &SherpaVad,
    transcriber: &WhisperTranscriber,
    mut speakers: Option<&mut SpeakerStore>,
    spk_thresh: f32,
    embedding_model: &std::path::Path,
    auto_enroll: bool,
    diarize_config: &DiarizeConfig,
    running: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    llm_on: Arc<AtomicBool>,
    silence_ms: u64,
    max_secs: u64,
    once: bool,
    llm: Option<&voime_llm::client::OpenAiCompatClient>,
    llm_context_hint: Option<&str>,
    language: Language,
    translate: bool,
    inject_active: Arc<AtomicBool>,
    inject_delay: u64,
    inject_suffix: &str,
    tx: std::sync::mpsc::Sender<tui::TuiEvent>,
    store: SessionStore,
) -> Result<()> {
    let _ = (silence_ms, max_secs);

    // One Tokio runtime for all LLM calls in this function.
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;

    // Load the embedding extractor when speakers are enrolled or auto-enroll is on.
    let mut extractor: Option<SherpaEmbeddingExtractor> = if speakers.is_some() || auto_enroll {
        Some(
            SherpaEmbeddingExtractor::new(embedding_model)
                .context("failed to load speaker embedding model")?,
        )
    } else {
        None
    };

    // Create offline diarizer once — loading pyannote + eres2net models on every
    // utterance would be prohibitively slow and risks C++ exception aborts.
    let mut offline_diarizer: Option<OfflineDiarizer> =
        if diarize_config.segmentation_model.exists()
            && diarize_config.batch_embedding_model.exists()
        {
            match OfflineDiarizer::new(
                &diarize_config.segmentation_model,
                &diarize_config.batch_embedding_model,
                diarize_config.num_speakers,
                diarize_config.cluster_threshold,
            ) {
                Ok(d) => {
                    let _ = std::fs::OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open("/tmp/voime-diarize.log")
                        .and_then(|mut f| {
                            use std::io::Write;
                            writeln!(f, "[offline diarizer] ready")
                        });
                    Some(d)
                }
                Err(e) => {
                    let _ = std::fs::OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open("/tmp/voime-diarize.log")
                        .and_then(|mut f| {
                            use std::io::Write;
                            writeln!(f, "[offline diarizer init failed] {e}")
                        });
                    None
                }
            }
        } else {
            None
        };

    // 30 s per utterance: long enough for a natural sentence/turn but short
    // enough that pyannote diarization stays responsive and single-speaker
    // embeddings remain coherent.  Continuous speech (podcast/interview) is
    // sliced at this boundary rather than accumulating a 5-minute monolith.
    const VAD_END_SECS: f64 = 2.5;
    const MAX_SPEECH_SAMPLES: usize = 16_000 * 30;
    // Pre-roll: keep ~500 ms of audio before VAD fires so the onset of the
    // first word is never clipped.  At 16 kHz a typical window is 512 samples
    // (~32 ms), so 16 windows ≈ 512 ms.
    const PREROLL_WINDOWS: usize = 16;
    let mut utt_idx: u32 = 0;
    // Cumulative time across utterances so the TUI shows absolute wall-clock
    // positions rather than per-utterance relative offsets.
    let mut session_elapsed_ms: u64 = 0;
    let mut preroll: std::collections::VecDeque<Vec<f32>> =
        std::collections::VecDeque::with_capacity(PREROLL_WINDOWS + 1);

    'outer: while running.load(Ordering::SeqCst) {
        // When paused, drain one audio window (to avoid buffer build-up) and retry.
        if paused.load(Ordering::SeqCst) {
            let _ = source.next_window();
            continue;
        }

        let mut buf = Vec::<f32>::new();
        let mut spoke = false;
        let mut last_vad_at: Option<Instant> = None;

        'collect: loop {
            if !running.load(Ordering::SeqCst) {
                break;
            }
            if paused.load(Ordering::SeqCst) {
                break;
            } // abort collect if paused mid-utterance
            if buf.len() >= MAX_SPEECH_SAMPLES {
                break;
            }
            let window = match source.next_window() {
                Ok(w) => w,
                Err(CaptureError::EndOfStream) => break,
                Err(e) => {
                    let _ = tx.send(tui::TuiEvent::Done);
                    return Err(anyhow::anyhow!("{e}"));
                }
            };
            let vad_ev = vad.process_window(&window);
            let is_speech = matches!(vad_ev, VadEvent::Speech | VadEvent::SpeechStart);
            if is_speech {
                if !spoke {
                    // Flush pre-roll into buf so the word onset isn't clipped.
                    for pre in preroll.drain(..) {
                        buf.extend_from_slice(&pre);
                    }
                    let _ = tx.send(tui::TuiEvent::Recording);
                }
                spoke = true;
                last_vad_at = Some(Instant::now());
            }
            if spoke {
                buf.extend_from_slice(&window);
            } else {
                // Still in silence — maintain a rolling pre-roll window.
                if preroll.len() == PREROLL_WINDOWS {
                    preroll.pop_front();
                }
                preroll.push_back(window.to_vec());
            }
            if spoke {
                let silence = last_vad_at.map_or(VAD_END_SECS + 1.0, |t| t.elapsed().as_secs_f64());
                if silence >= VAD_END_SECS {
                    break 'collect;
                }
            }
        }

        if buf.is_empty() {
            if once {
                break 'outer;
            }
            continue;
        }

        let _ = tx.send(tui::TuiEvent::Transcribing);

        let buf_duration_ms = (buf.len() as u64 * 1000) / 16_000;
        let utt_offset_ms = session_elapsed_ms;
        session_elapsed_ms += buf_duration_ms;

        let req = TranscribeRequest {
            samples: buf.clone(),
            sample_rate: 16_000,
        };
        let res = suppress_stderr(|| transcriber.transcribe(&req));

        match res {
            Err(e) => eprintln!("transcribe error: {e}"),
            Ok(r) => {
                let raw = strip_whisper_artefacts(r.full_text().trim());
                let raw_text = raw.trim();

                // Pre-filter llm by llm_on so apply_llm is unaware of the toggle.
                let llm_gated = llm.filter(|_| llm_on.load(Ordering::SeqCst));
                let mut polished_buf = String::new();
                let mut translation_buf = String::new();
                let (new_text, translation) = apply_llm(
                    &rt,
                    llm_gated,
                    raw_text,
                    language,
                    llm_context_hint,
                    translate,
                    &mut polished_buf,
                    &mut translation_buf,
                );

                if inject_active.load(Ordering::SeqCst)
                    && !new_text.is_empty()
                    && !is_whisper_noise(new_text)
                {
                    inject_transcript(new_text, inject_suffix, inject_delay);
                }

                if !new_text.is_empty() && !is_whisper_noise(new_text) {
                    utt_idx += 1;

                    // Build utterance-relative VoiceSegments (0-based within this
                    // buffer). label_utterance_segments and its helpers — pyannote
                    // overlap matching and sample-index extraction — all expect
                    // timestamps relative to the utterance buffer start.
                    let raw_segs: Vec<VoiceSegment> = r
                        .segments
                        .iter()
                        .map(|s| VoiceSegment {
                            text: s.text.clone(),
                            start_ms: s.start_ms,
                            end_ms: s.end_ms,
                            speaker: None,
                            confidence: s.confidence,
                        })
                        .collect();

                    // Run offline diarization (pyannote + eres2net) when models
                    // are available, falling back to per-segment speakernet identification.
                    // Result timestamps are still utterance-relative.
                    let relative_segs = label_utterance_segments(
                        &buf,
                        raw_segs,
                        offline_diarizer.as_mut(),
                        speakers.as_deref_mut(),
                        extractor.as_mut(),
                        spk_thresh,
                        auto_enroll,
                    );

                    // Convert to session-absolute timestamps.
                    let labeled_segs: Vec<VoiceSegment> = relative_segs
                        .into_iter()
                        .map(|s| VoiceSegment {
                            start_ms: utt_offset_ms + s.start_ms,
                            end_ms: utt_offset_ms + s.end_ms,
                            ..s
                        })
                        .collect();

                    // Utterance-level speaker: the most common label across
                    // segments, used for the TUI card header and session store.
                    let utt_speaker: Option<String> = {
                        let mut counts: std::collections::HashMap<String, usize> =
                            std::collections::HashMap::new();
                        for seg in &labeled_segs {
                            if let Some(ref sp) = seg.speaker {
                                *counts.entry(sp.clone()).or_insert(0) += 1;
                            }
                        }
                        counts.into_iter().max_by_key(|(_, c)| *c).map(|(n, _)| n)
                    };

                    let avg_conf: f32 = if labeled_segs.is_empty() {
                        0.0
                    } else {
                        labeled_segs.iter().map(|s| s.confidence).sum::<f32>()
                            / labeled_segs.len() as f32
                    };
                    let start_ms = labeled_segs.first().map_or(utt_offset_ms, |s| s.start_ms);
                    let end_ms = labeled_segs
                        .last()
                        .map_or(utt_offset_ms + buf_duration_ms, |s| s.end_ms);

                    // ── persist utterance ─────────────────────────────────
                    let polished_to_store: Option<&str> = if llm.is_some() && new_text != raw_text
                    {
                        Some(new_text)
                    } else {
                        None
                    };
                    let _ = store.insert_utterance(
                        raw_text,
                        polished_to_store,
                        utt_speaker.as_deref(),
                        translation,
                        start_ms,
                        end_ms,
                        avg_conf,
                    );

                    let utt = tui::Utterance {
                        idx: utt_idx,
                        text: new_text.to_string(),
                        speaker: utt_speaker,
                        start_ms,
                        end_ms,
                        conf: avg_conf,
                        translation: translation.map(|s| s.to_string()),
                    };
                    if tx.send(tui::TuiEvent::Utterance(utt)).is_err() {
                        break 'outer; // TUI has exited
                    }
                }
            }
        }

        if once || !running.load(Ordering::SeqCst) {
            break 'outer;
        }
    }

    let _ = tx.send(tui::TuiEvent::Done);
    Ok(())
}

// ── Cursor injection ──────────────────────────────────────────────────────────

/// Paste `text` at the current cursor position on macOS via clipboard + ⌘V.
///
/// Steps:
///   1. Write text to system clipboard (arboard).
///   2. Wait `delay_ms` so the user can focus the target field.
///   3. Simulate ⌘V with enigo (CGEventPost under the hood).
///
/// Requires Accessibility permission on macOS:
///   System Settings → Privacy & Security → Accessibility → voime
fn inject_transcript(text: &str, suffix: &str, delay_ms: u64) {
    use arboard::Clipboard;
    use enigo::{
        Direction::{Click, Press, Release},
        Enigo, Key, Keyboard, Settings,
    };

    let payload = format!("{}{}", text, suffix);

    // Write to clipboard
    let mut clipboard = match Clipboard::new() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("  ⚠  clipboard error: {e}");
            return;
        }
    };
    if let Err(e) = clipboard.set_text(payload) {
        eprintln!("  ⚠  clipboard set error: {e}");
        return;
    }

    // Brief pause so the user can click a target field
    if delay_ms > 0 {
        std::thread::sleep(std::time::Duration::from_millis(delay_ms));
    }

    // Simulate ⌘V (Command+V on macOS)
    let mut enigo = match Enigo::new(&Settings::default()) {
        Ok(e) => e,
        Err(e) => {
            eprintln!("  ⚠  enigo init error: {e}");
            return;
        }
    };
    let _ = enigo.key(Key::Meta, Press);
    let _ = enigo.key(Key::Unicode('v'), Click);
    let _ = enigo.key(Key::Meta, Release);
}

/// Removes inline Whisper artefact tokens from within a longer transcript.
/// Handles tokens like [BLANK_AUDIO], [noise], [silence], [Music] and
/// parenthetical ASR labels like (applause), (speaking foreign language).
fn strip_whisper_artefacts(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.char_indices().peekable();
    while let Some((i, ch)) = chars.next() {
        if ch == '[' {
            // Scan for closing ']'
            let rest = &text[i..];
            if let Some(end) = rest.find(']') {
                // Only strip if the bracket content is ASCII uppercase / underscore / space
                let inner = &rest[1..end];
                if inner
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c == '_' || c == ' ')
                {
                    // Skip past the ']'
                    for _ in 0..=(end) {
                        chars.next();
                    }
                    // Eat one trailing space if present
                    if out.ends_with(' ') {
                    } else if text.get(i + end + 1..i + end + 2) == Some(" ") {
                        chars.next();
                    }
                    continue;
                }
            }
        }
        if ch == '(' {
            let rest = &text[i..];
            if let Some(end) = rest.find(')') {
                let inner = &rest[1..end];
                // Only strip short parenthetical ASR labels (≤ 40 chars, no digits)
                if inner.len() <= 40 && !inner.chars().any(|c| c.is_ascii_digit()) {
                    for _ in 0..=(end) {
                        chars.next();
                    }
                    if text.get(i + end + 1..i + end + 2) == Some(" ") {
                        chars.next();
                    }
                    continue;
                }
            }
        }
        out.push(ch);
    }
    // Collapse multiple spaces left by removed tokens
    let mut result = String::with_capacity(out.len());
    let mut prev_space = false;
    for c in out.chars() {
        if c == ' ' {
            if !prev_space {
                result.push(c);
            }
            prev_space = true;
        } else {
            prev_space = false;
            result.push(c);
        }
    }
    result
}

/// Returns true for Whisper hallucination tokens that should be silently dropped.
fn is_whisper_noise(text: &str) -> bool {
    let t = text.trim();
    // [bracket tokens]: [BLANK_AUDIO], [noise], [silence], [Music], etc.
    if t.starts_with('[') && t.ends_with(']') {
        return true;
    }
    // (paren tokens): (speaking in foreign language), (applause), (music), etc.
    if t.starts_with('(') && t.ends_with(')') {
        return true;
    }
    // Very short hallucinations common with tiny.en on near-silence.
    matches!(
        t.to_lowercase().trim_end_matches('.'),
        "nobody" | "you" | "bye" | "thanks" | "thank you" | "okay" | "ok"
    )
}

// ── Meeting loop ──────────────────────────────────────────────────────────────

const CHUNK_SECS: usize = 30;
const CHUNK_SAMPLES: usize = CHUNK_SECS * 16_000;
const OVERLAP_SECS: usize = 2;
const OVERLAP_SAMPLES: usize = OVERLAP_SECS * 16_000;

fn meeting_loop(
    source: &mut CpalAudioSource,
    transcriber: &WhisperTranscriber,
    mut speakers: Option<&mut SpeakerStore>,
    spk_thresh: f32,
    embedding_model: &std::path::Path,
    auto_enroll: bool,
    running: Arc<AtomicBool>,
    is_json: bool,
    w: usize,
    diarize_config: &voime::types::DiarizeConfig,
) -> Result<()> {
    // Load the embedding extractor when speakers are enrolled or auto-enroll is on.
    let mut extractor: Option<SherpaEmbeddingExtractor> = if speakers.is_some() || auto_enroll {
        Some(
            SherpaEmbeddingExtractor::new(embedding_model)
                .context("failed to load speaker embedding model")?,
        )
    } else {
        None
    };

    pi_row(
        &format!(
            "  {}  Recording — press {} when done",
            "●".pi_red().bold(),
            "^C".bold()
        ),
        w,
    );
    println!();

    let mut buf = Vec::<f32>::new();
    let start = Instant::now();

    let rec = pi_rec_spinner();
    loop {
        if !running.load(Ordering::SeqCst) {
            break;
        }
        match source.next_window() {
            Ok(wnd) => {
                buf.extend_from_slice(&wnd);
                let e = start.elapsed().as_secs();
                rec.set_message(format!(
                    "{}  {}  {}",
                    "● REC".pi_red().bold(),
                    format!("{:02}:{:02}", e / 60, e % 60)
                        .as_str()
                        .pi_yellow()
                        .bold(),
                    format!("{:.1} MB", buf.len() as f64 * 4.0 / 1_000_000.0)
                        .as_str()
                        .pi_dim(),
                ));
            }
            Err(CaptureError::EndOfStream) => break,
            Err(e) => {
                rec.finish_and_clear();
                return Err(anyhow::anyhow!("{e}"));
            }
        }
    }
    rec.finish_and_clear();

    let total_s = start.elapsed().as_secs_f64();
    let n_chunks =
        ((buf.len() + CHUNK_SAMPLES - 1) / (CHUNK_SAMPLES - OVERLAP_SAMPLES).max(1)).max(1);
    println!();
    pi_ok(&format!(
        "Captured {:.1}s  ·  {} chunks to transcribe",
        total_s, n_chunks
    ));
    println!();

    if buf.is_empty() {
        pi_row_dim("  · No audio captured.", w);
        return Ok(());
    }

    let mut segments: Vec<VoiceSegment> = Vec::new();
    let mut chunk_start = 0usize;
    let mut chunk_idx = 0u32;

    while chunk_start < buf.len() {
        chunk_idx += 1;
        let chunk_end = (chunk_start + CHUNK_SAMPLES).min(buf.len());
        let time_offset = (chunk_start as u64 * 1000) / 16_000;
        let sp = pi_spinner(format!(
            "Chunk {chunk_idx}/{n_chunks}  ·  {}",
            fmt_ms(time_offset).as_str().pi_dim()
        ));
        let req = TranscribeRequest {
            samples: buf[chunk_start..chunk_end].to_vec(),
            sample_rate: 16_000,
        };
        let res = suppress_stderr(|| transcriber.transcribe(&req));
        sp.finish_and_clear();
        if let Ok(r) = res {
            let is_last = chunk_end >= buf.len();
            let cutoff_ms = if is_last {
                u64::MAX
            } else {
                ((CHUNK_SECS - OVERLAP_SECS) as u64) * 1000
            };
            // Identify speaker for this chunk.
            let chunk_speaker: Option<String> = match (speakers.as_deref_mut(), extractor.as_mut())
            {
                (Some(spk_store), Some(ext)) => {
                    if let Ok(emb) = ext.extract(&buf[chunk_start..chunk_end], 16_000) {
                        let matched = assign_speaker(&emb, spk_store, spk_thresh).unwrap_or(None);
                        if matched.is_none() && auto_enroll {
                            let idx = spk_store.list().map(|v| v.len()).unwrap_or(0);
                            let name = format!("auto_{:03}", idx);
                            let _ = spk_store.enroll(&name, vec![emb]);
                            Some(name)
                        } else {
                            matched
                        }
                    } else {
                        None
                    }
                }
                _ => None,
            };
            for seg in &r.segments {
                if seg.start_ms < cutoff_ms {
                    segments.push(VoiceSegment {
                        text: seg.text.clone(),
                        start_ms: seg.start_ms + time_offset,
                        end_ms: seg.end_ms + time_offset,
                        speaker: chunk_speaker.clone(),
                        confidence: seg.confidence,
                    });
                }
            }
        }
        if chunk_end >= buf.len() {
            break;
        }
        chunk_start += CHUNK_SAMPLES - OVERLAP_SAMPLES;
    }

    // Post-hoc offline diarization — replace chunk-level enrolled-speaker labels
    // with per-segment cluster labels when both models are present.
    if !segments.is_empty()
        && diarize_config.segmentation_model.exists()
        && diarize_config.batch_embedding_model.exists()
    {
        let diarize_buf = buf.clone();
        match voime::offline_diarize::OfflineDiarizer::new(
            &diarize_config.segmentation_model,
            &diarize_config.batch_embedding_model,
            diarize_config.num_speakers,
            diarize_config.cluster_threshold,
        )
        .and_then(|mut d| d.process(diarize_buf))
        {
            Ok(diarize_segs) => {
                segments = voime::offline_diarize::merge_with_transcript(&segments, &diarize_segs);
            }
            Err(e) => eprintln!("[voime] offline diarization failed: {e}"),
        }
    }

    println!();
    if is_json {
        println!("{}", serde_json::to_string_pretty(&segments)?);
    } else {
        pi_ok(&format!("{} segment(s) transcribed", segments.len()));
        println!();
        // render all segments as one big card
        let full_text: String = segments
            .iter()
            .map(|s| s.text.trim())
            .collect::<Vec<_>>()
            .join(" ");
        let avg_conf: f32 = if segments.is_empty() {
            0.0
        } else {
            segments.iter().map(|s| s.confidence).sum::<f32>() / segments.len() as f32
        };
        let start_ms = segments.first().map_or(0, |s| s.start_ms);
        let end_ms = segments.last().map_or(0, |s| s.end_ms);
        // Majority-vote speaker across chunks.
        let spk = segments.iter().find_map(|s| s.speaker.as_deref());
        pi_card_render(
            &full_text,
            spk,
            avg_conf,
            start_ms,
            end_ms,
            segments.len() as u32,
            w,
        );
    }
    Ok(())
}

// ── pi-mono-style rendering ───────────────────────────────────────────────────

/// Full-width rule in border-blue
fn pi_rule(w: usize) {
    println!("  {}", "─".repeat(w.saturating_sub(4)).pi_blue());
}

/// Header: cyan overline + title + underline
fn pi_header(title: &str, w: usize) {
    let inner = w.saturating_sub(4);
    println!();
    println!("  {}", "▄".repeat(inner).pi_cyan());
    println!("  {}  {}", "│".pi_blue(), title.bold().white());
    println!("  {}", "▀".repeat(inner).pi_cyan());
    println!();
}

/// Print just the ASCII logo + tagline — used by the wizard before prompts.
fn pi_row(msg: &str, _w: usize) {
    println!("{msg}");
}

fn pi_row_dim(msg: &str, _w: usize) {
    println!("{}", msg.pi_dim().italic());
}

fn pi_ok(msg: &str) {
    println!("  {}  {}", "✓".pi_green().bold(), msg);
}

fn pi_footer_bar(w: usize) {
    println!();
    pi_rule(w);
    println!();
}

// ── Transcript card (pi userMessage style) ────────────────────────────────────

fn pi_transcript_card(resp: &TranscribeResponse, speaker: Option<&str>, idx: u32, w: usize) {
    let text = resp.full_text();
    let text = text.trim();
    if text.is_empty() {
        return;
    }

    let avg_conf: f32 = if resp.segments.is_empty() {
        0.0
    } else {
        resp.segments.iter().map(|s| s.confidence).sum::<f32>() / resp.segments.len() as f32
    };
    let start_ms = resp.segments.first().map_or(0, |s| s.start_ms);
    let end_ms = resp.segments.last().map_or(resp.duration_ms, |s| s.end_ms);

    pi_card_render(text, speaker, avg_conf, start_ms, end_ms, idx, w);
}

fn pi_card_render(
    text: &str,
    speaker: Option<&str>,
    conf: f32,
    start_ms: u64,
    end_ms: u64,
    idx: u32,
    w: usize,
) {
    // card inner width = terminal width - 4 (2 left indent + 2 for borders)
    let card_w = w.saturating_sub(4);
    let inner_w = card_w.saturating_sub(4); // 2 border chars + 2 padding each side
    let lines = word_wrap(text, inner_w);

    // userMsgBg = #343541  (52, 53, 65)
    let bg = |s: &str| -> String { s.on_truecolor(52, 53, 65).to_string() };
    let blank_row = bg(&" ".repeat(card_w));

    // ── label row (above card): utterance number + timestamp + confidence ──
    let speaker_pill = speaker
        .map(|s| {
            format!(
                "  {} {}",
                "👤".to_string(),
                s.truecolor(138, 190, 183).bold()
            )
        })
        .unwrap_or_default();
    println!();
    println!(
        "  {}  {}  {}{}",
        format!(" #{idx} ")
            .on_truecolor(95, 135, 255)
            .black()
            .bold(),
        format!("{} → {}", fmt_ms(start_ms), fmt_ms(end_ms))
            .as_str()
            .pi_dim(),
        pi_confidence_pill(conf),
        speaker_pill,
    );

    // ── card body ──
    println!("  {}", blank_row);
    for line in &lines {
        // pad line to inner_w, then wrap with 2 spaces left + 2 right
        let pad = inner_w.saturating_sub(visible_len(line));
        let row = format!("  {}{}  ", line, " ".repeat(pad));
        println!("  {}", bg(&row));
    }
    println!("  {}", blank_row);
    println!();
}

/// Visible (non-ANSI) length of a string
fn visible_len(s: &str) -> usize {
    // Strip ANSI escape sequences for length calculation
    let mut len = 0;
    let mut in_escape = false;
    for c in s.chars() {
        if c == '\x1b' {
            in_escape = true;
            continue;
        }
        if in_escape {
            if c == 'm' {
                in_escape = false;
            }
            continue;
        }
        len += 1;
    }
    len
}

fn pi_confidence_pill(c: f32) -> String {
    let pct = (c * 100.0).round() as u8;
    let txt = format!(" {pct:>3}% ");
    if pct >= 75 {
        txt.on_truecolor(181, 189, 104).black().bold().to_string()
    }
    // pi green
    else if pct >= 45 {
        txt.on_truecolor(240, 198, 116).black().bold().to_string()
    }
    // pi yellow
    else {
        txt.on_truecolor(204, 102, 102).white().bold().to_string()
    } // pi red
}

fn fmt_ms(ms: u64) -> String {
    format!("{:.1}s", ms as f64 / 1000.0)
}

/// Naive word-wrap (no ANSI in input)
fn word_wrap(s: &str, max_w: usize) -> Vec<String> {
    if max_w == 0 {
        return vec![s.to_string()];
    }
    let mut lines = Vec::new();
    let mut cur = String::new();
    for word in s.split_whitespace() {
        if cur.is_empty() {
            cur.push_str(word);
        } else if cur.len() + 1 + word.len() <= max_w {
            cur.push(' ');
            cur.push_str(word);
        } else {
            lines.push(cur.clone());
            cur = word.to_string();
        }
    }
    if !cur.is_empty() {
        lines.push(cur);
    }
    if lines.is_empty() {
        lines.push(String::new());
    }
    lines
}

// ── Spinners ──────────────────────────────────────────────────────────────────

const BRAILLE: &[&str] = &["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

fn pi_spinner(msg: impl Into<String>) -> ProgressBar {
    let pb = ProgressBar::new_spinner();
    pb.set_style(
        ProgressStyle::with_template("  {spinner:.cyan}  {msg}")
            .unwrap()
            .tick_strings(BRAILLE),
    );
    pb.set_message(msg.into());
    pb.enable_steady_tick(Duration::from_millis(80));
    pb
}

fn pi_rec_spinner() -> ProgressBar {
    let pb = ProgressBar::new_spinner();
    pb.set_style(
        ProgressStyle::with_template("  {spinner:.red}  {msg}")
            .unwrap()
            .tick_strings(&["◉ ", "◎ ", "◉ ", "◎ "]),
    );
    pb.set_message("● REC   00:00".pi_red().bold().to_string());
    pb.enable_steady_tick(Duration::from_millis(500));
    pb
}

// ── stderr suppression ────────────────────────────────────────────────────────

fn suppress_stderr<F, T>(f: F) -> T
where
    F: FnOnce() -> T,
{
    unsafe {
        let null = libc::open(
            b"/dev/null\0".as_ptr() as *const libc::c_char,
            libc::O_WRONLY,
        );
        if null < 0 {
            return f();
        }
        let saved = libc::dup(2);
        libc::dup2(null, 2);
        libc::close(null);
        let result = f();
        if saved >= 0 {
            libc::dup2(saved, 2);
            libc::close(saved);
        }
        result
    }
}

// ── Signal handler ────────────────────────────────────────────────────────────

fn install_sigint(flag: Arc<AtomicBool>) {
    use std::sync::OnceLock;
    static FLAG: OnceLock<Arc<AtomicBool>> = OnceLock::new();
    FLAG.set(flag).ok();
    extern "C" fn handler(_: libc::c_int) {
        if let Some(f) = FLAG.get() {
            f.store(false, Ordering::SeqCst);
        }
        let _ = std::io::Write::write_all(&mut std::io::stderr(), b"\n");
    }
    unsafe {
        libc::signal(libc::SIGINT, handler as *const () as libc::sighandler_t);
    }
}

// ── Audio helpers ─────────────────────────────────────────────────────────────

fn capture_n_seconds(src: &mut CpalAudioSource, secs: u64) -> Result<Vec<f32>> {
    let target = (16_000 * secs) as usize;
    let mut buf = Vec::new();
    while buf.len() < target {
        match src.next_window() {
            Ok(w) => buf.extend_from_slice(&w),
            Err(CaptureError::EndOfStream) => break,
            Err(e) => return Err(anyhow::anyhow!("{e}")),
        }
    }
    Ok(buf)
}

fn to_pipeline_output(resp: TranscribeResponse) -> PipelineOutput {
    let segments: Vec<VoiceSegment> = resp
        .segments
        .iter()
        .map(|s| VoiceSegment {
            text: s.text.clone(),
            start_ms: s.start_ms,
            end_ms: s.end_ms,
            speaker: None,
            confidence: s.confidence,
        })
        .collect();
    PipelineOutput {
        transcript: resp.full_text(),
        speaker: None,
        segments,
        duration_ms: resp.duration_ms,
    }
}

fn read_pcm_file(path: &std::path::Path) -> Result<Vec<f32>> {
    let bytes = std::fs::read(path).with_context(|| format!("reading {}", path.display()))?;
    Ok(bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect())
}
