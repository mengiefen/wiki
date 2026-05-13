//! Interactive setup wizard — ratatui TUI, shown when `voime` is launched with no CLI flags.
//!
//! Renders a step-by-step timeline:
//!
//! ```text
//!   voime  —  quick setup
//!   ─────────────────────────────────
//!   ✔  Whisper model?   tiny.en
//!   ◆  LLM polish?
//!      ›  ● no
//!         ○ yes
//!   ◇  Inject (⌘V)?
//!   ─────────────────────────────────
//!   ↑↓  move   enter  confirm   q  quit
//! ```

use anyhow::Result;
use crossterm::{
    event::{self, Event, KeyCode, KeyEventKind},
    execute,
    terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen},
};
use ratatui::{
    backend::CrosstermBackend,
    layout::Rect,
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::Paragraph,
    Frame, Terminal,
};
use std::io::Stdout;

// ── Palette ───────────────────────────────────────────────────────────────────

const BLUE: Color = Color::Rgb(95, 135, 255);
const CYAN: Color = Color::Rgb(0, 215, 255);
const GREEN: Color = Color::Rgb(181, 189, 104);
const YELLOW: Color = Color::Rgb(240, 198, 116);
const DIM: Color = Color::Rgb(102, 102, 102);
const WHITE: Color = Color::Rgb(220, 220, 220);

// ── Public types ──────────────────────────────────────────────────────────────

/// Settings collected by the wizard.
#[derive(Debug, Clone, PartialEq)]
pub struct WizardConfig {
    pub mode: &'static str,     // "stream" | "meeting"
    pub model: &'static str,    // e.g. "tiny.en" or "tiny" (multilingual)
    pub language: &'static str, // "en" | "nl" | "es" | "auto"
    pub llm: bool,
    pub translate: bool,
    pub inject: bool,
    pub device: Option<String>, // None → system default
}

// ── Pure helpers (unit-testable) ──────────────────────────────────────────────

/// Map a select-answer string to a canonical model name.
/// When `multilingual` is true the returned name omits the `.en` suffix so
/// the multilingual GGML file is used instead.
#[allow(dead_code)]
pub fn resolve_model(answer: &str, multilingual: bool) -> &'static str {
    let t = answer.trim_start_matches('○').trim().to_ascii_lowercase();
    if multilingual {
        if t.starts_with("tiny") {
            "tiny"
        } else if t.starts_with("base") {
            "base"
        } else if t.starts_with("small") {
            "small"
        } else {
            "tiny"
        }
    } else {
        if t.starts_with("tiny") {
            "tiny.en"
        } else if t.starts_with("base") {
            "base.en"
        } else if t.starts_with("small") {
            "small.en"
        } else {
            "tiny.en"
        }
    }
}

/// `true` when a provider config is readable from the default search paths.
pub fn is_llm_available() -> bool {
    voime_llm::types::ProviderConfig::from_default_locations().is_ok()
}

/// Construct a `WizardConfig` from the resolved parts.
pub fn build_config(
    mode: &'static str,
    model: &'static str,
    language: &'static str,
    llm: bool,
    translate: bool,
    inject: bool,
    device: Option<String>,
) -> WizardConfig {
    WizardConfig {
        mode,
        model,
        language,
        llm,
        translate,
        inject,
        device,
    }
}

// ── Wizard state ──────────────────────────────────────────────────────────────

const MAX_MIC_VISIBLE: usize = 5;

struct WizState {
    step: usize,              // which question is active
    mic_devices: Vec<String>, // ["Default", device1, device2, ...]
    mic_idx: usize,           // selected mic index (0 = Default)
    mic_scroll: usize,        // scroll offset for mic list
    lang_idx: usize,          // 0=English 1=Dutch 2=Spanish 3=Auto
    mode_idx: usize,          // 0=stream 1=meeting
    model_idx: usize,         // 0=tiny 1=base 2=small
    bool_idx: usize,          // 0=no   1=yes  (current bool step)
    llm: bool,
    translate: bool,
    inject: bool,
    has_llm: bool,
}

impl WizState {
    fn new(has_llm: bool, mic_devices: Vec<String>) -> Self {
        Self {
            step: 0,
            mic_devices,
            mic_idx: 0,
            mic_scroll: 0,
            lang_idx: 0,
            mode_idx: 0,
            model_idx: 0,
            bool_idx: 0,
            llm: false,
            translate: false,
            inject: false,
            has_llm,
        }
    }
    // step layout:
    //   0=mic  1=language  2=mode  3=model
    //   4=llm (if has_llm)
    //   5=translate (if has_llm && non-English)
    //   last=inject
    fn has_translate_step(&self) -> bool {
        self.has_llm && self.lang_idx != 0
    }
    fn steps(&self) -> usize {
        match (self.has_llm, self.has_translate_step()) {
            (true, true) => 7,
            (true, false) => 6,
            (false, _) => 5,
        }
    }
    fn mode_name(&self) -> &'static str {
        if self.mode_idx == 1 {
            "meeting"
        } else {
            "stream"
        }
    }
    fn lang_code(&self) -> &'static str {
        match self.lang_idx {
            1 => "nl",
            2 => "es",
            3 => "auto",
            _ => "en",
        }
    }
    fn lang_display(&self) -> &'static str {
        match self.lang_idx {
            1 => "Dutch",
            2 => "Spanish",
            3 => "Auto-detect",
            _ => "English",
        }
    }
    fn model_name(&self) -> &'static str {
        let multilingual = self.lang_idx != 0; // anything other than English
        match (self.model_idx, multilingual) {
            (1, false) => "base.en",
            (2, false) => "small.en",
            (_, false) => "tiny.en",
            (1, true) => "base",
            (2, true) => "small",
            (_, true) => "tiny",
        }
    }
    fn step_label(&self, s: usize) -> &'static str {
        let has_tr = self.has_translate_step();
        match s {
            0 => "Microphone",
            1 => "Language",
            2 => "Mode",
            3 => "Whisper model",
            4 if self.has_llm => "LLM polish",
            5 if has_tr => "Translate to English",
            _ => "Inject (⌘V)",
        }
    }
    fn step_answer(&self, s: usize) -> Option<String> {
        if s >= self.step {
            return None;
        }
        let has_tr = self.has_translate_step();
        Some(match s {
            0 => self
                .mic_devices
                .get(self.mic_idx)
                .cloned()
                .unwrap_or_else(|| "Default".to_string()),
            1 => self.lang_display().to_string(),
            2 => self.mode_name().to_string(),
            3 => self.model_name().to_string(),
            4 if self.has_llm => {
                if self.llm {
                    "yes".into()
                } else {
                    "no".into()
                }
            }
            5 if has_tr => {
                if self.translate {
                    "yes".into()
                } else {
                    "no".into()
                }
            }
            _ => {
                if self.inject {
                    "yes".into()
                } else {
                    "no".into()
                }
            }
        })
    }
    fn max_cursor(&self) -> usize {
        match self.step {
            0 => self.mic_devices.len().saturating_sub(1),
            1 => 3, // English / Dutch / Spanish / Auto-detect
            2 => 1, // stream / meeting
            3 => 2, // tiny / base / small
            _ => 1, // no / yes
        }
    }
    fn cursor(&self) -> usize {
        match self.step {
            0 => self.mic_idx,
            1 => self.lang_idx,
            2 => self.mode_idx,
            3 => self.model_idx,
            _ => self.bool_idx,
        }
    }
}

// ── Rendering ─────────────────────────────────────────────────────────────────

fn row(f: &mut Frame, x: u16, y: u16, w: u16, line: Line) {
    f.render_widget(
        Paragraph::new(line),
        Rect {
            x,
            y,
            width: w,
            height: 1,
        },
    );
}

fn draw(f: &mut Frame, state: &WizState) {
    let area = f.area();
    let w = area.width.min(60);
    let x = (area.width.saturating_sub(w)) / 2;
    let mut y = 1u16;

    // ── logo block ────────────────────────────────────────────────────────────
    //   ┃  ██╗   ██╗ ██████╗ ██╗███╗   ███╗███████╗
    //   ┃  ██║   ██║██╔═══██╗██║████╗ ████║██╔════╝
    //   ┃  ██║   ██║██║   ██║██║██╔████╔██║█████╗
    //   ┃  ╚██╗ ██╔╝██║   ██║██║██║╚██╔╝██║██╔══╝
    //   ┃   ╚████╔╝ ╚██████╔╝██║██║ ╚═╝ ██║███████╗
    //   ┃    ╚═══╝   ╚═════╝ ╚═╝╚═╝     ╚═╝╚══════╝
    let accent = Style::default().fg(CYAN);
    let logo = Style::default().fg(BLUE).add_modifier(Modifier::BOLD);
    let dim = Style::default().fg(DIM);
    row(
        f,
        x,
        y,
        w,
        Line::from(vec![
            Span::styled("  ┃  ", accent),
            Span::styled("██╗   ██╗ ██████╗ ██╗███╗   ███╗███████╗", logo),
        ]),
    );
    y += 1;
    row(
        f,
        x,
        y,
        w,
        Line::from(vec![
            Span::styled("  ┃  ", accent),
            Span::styled("██║   ██║██╔═══██╗██║████╗ ████║██╔════╝", logo),
        ]),
    );
    y += 1;
    row(
        f,
        x,
        y,
        w,
        Line::from(vec![
            Span::styled("  ┃  ", accent),
            Span::styled("██║   ██║██║   ██║██║██╔████╔██║█████╗  ", logo),
        ]),
    );
    y += 1;
    row(
        f,
        x,
        y,
        w,
        Line::from(vec![
            Span::styled("  ┃  ", accent),
            Span::styled("╚██╗ ██╔╝██║   ██║██║██║╚██╔╝██║██╔══╝  ", logo),
        ]),
    );
    y += 1;
    row(
        f,
        x,
        y,
        w,
        Line::from(vec![
            Span::styled("  ┃  ", accent),
            Span::styled(" ╚████╔╝ ╚██████╔╝██║██║ ╚═╝ ██║███████╗", logo),
        ]),
    );
    y += 1;
    row(
        f,
        x,
        y,
        w,
        Line::from(vec![
            Span::styled("  ┃  ", accent),
            Span::styled("  ╚═══╝   ╚═════╝ ╚═╝╚═╝     ╚═╝╚══════╝", logo),
        ]),
    );
    y += 1;
    row(
        f,
        x,
        y,
        w,
        Line::from(vec![
            Span::styled("  ┃  ", accent),
            Span::styled("offline speech · Metal GPU", dim),
            Span::styled(
                "                  v0.1",
                Style::default().fg(Color::Rgb(70, 72, 95)),
            ),
        ]),
    );
    y += 1;
    row(f, x, y, w, Line::styled("─".repeat(w as usize), dim));
    y += 2;

    // ── steps ─────────────────────────────────────────────────────────────────
    for s in 0..state.steps() {
        let label = state.step_label(s);
        if let Some(ans) = state.step_answer(s) {
            // answered ────────────────────────────────────────────────────────
            row(
                f,
                x,
                y,
                w,
                Line::from(vec![
                    Span::styled("✔  ", Style::default().fg(GREEN)),
                    Span::styled(label, Style::default().fg(DIM)),
                    Span::raw("  "),
                    Span::styled(ans, Style::default().fg(CYAN).add_modifier(Modifier::BOLD)),
                ]),
            );
            y += 2;
        } else if s == state.step {
            // active ──────────────────────────────────────────────────────────
            row(
                f,
                x,
                y,
                w,
                Line::from(vec![
                    Span::styled("◆  ", Style::default().fg(BLUE)),
                    Span::styled(
                        label,
                        Style::default().fg(WHITE).add_modifier(Modifier::BOLD),
                    ),
                ]),
            );
            y += 2;

            if s == 0 {
                // Mic step: scrollable device list
                let visible_count = MAX_MIC_VISIBLE.min(state.mic_devices.len());
                let scroll = state.mic_scroll;
                for vi in 0..visible_count {
                    let di = scroll + vi;
                    let dev = state
                        .mic_devices
                        .get(di)
                        .map(|s| s.as_str())
                        .unwrap_or("Default");
                    if di == state.mic_idx {
                        row(
                            f,
                            x,
                            y,
                            w,
                            Line::from(vec![
                                Span::styled("   ›  ● ", Style::default().fg(CYAN)),
                                Span::styled(
                                    dev,
                                    Style::default().fg(YELLOW).add_modifier(Modifier::BOLD),
                                ),
                            ]),
                        );
                    } else {
                        row(
                            f,
                            x,
                            y,
                            w,
                            Line::from(vec![
                                Span::styled("      ○ ", Style::default().fg(DIM)),
                                Span::styled(dev, Style::default().fg(WHITE)),
                            ]),
                        );
                    }
                    y += 1;
                }
                if state.mic_devices.len() > MAX_MIC_VISIBLE {
                    let remaining = state
                        .mic_devices
                        .len()
                        .saturating_sub(scroll + visible_count);
                    if remaining > 0 {
                        row(
                            f,
                            x,
                            y,
                            w,
                            Line::from(vec![Span::styled(
                                format!("      ↓ {remaining} more"),
                                Style::default().fg(DIM),
                            )]),
                        );
                        y += 1;
                    }
                }
            } else {
                let opts: &[&str] = match s {
                    1 => &["English", "Dutch", "Spanish", "Auto-detect"],
                    2 => &["stream", "meeting"],
                    3 => &["tiny", "base", "small"],
                    _ => &["no", "yes"],
                };

                let cursor = state.cursor();
                for (i, opt) in opts.iter().enumerate() {
                    if i == cursor {
                        row(
                            f,
                            x,
                            y,
                            w,
                            Line::from(vec![
                                Span::styled("   ›  ● ", Style::default().fg(CYAN)),
                                Span::styled(
                                    *opt,
                                    Style::default().fg(YELLOW).add_modifier(Modifier::BOLD),
                                ),
                            ]),
                        );
                    } else {
                        row(
                            f,
                            x,
                            y,
                            w,
                            Line::from(vec![
                                Span::styled("      ○ ", Style::default().fg(DIM)),
                                Span::styled(*opt, Style::default().fg(WHITE)),
                            ]),
                        );
                    }
                    y += 1;
                }
            }
            y += 1;
        } else {
            // future ──────────────────────────────────────────────────────────
            row(
                f,
                x,
                y,
                w,
                Line::from(vec![
                    Span::styled("◇  ", Style::default().fg(DIM)),
                    Span::styled(label, Style::default().fg(DIM)),
                ]),
            );
            y += 2;
        }
    }

    // ── footer ────────────────────────────────────────────────────────────────
    let fy = area.height.saturating_sub(2);
    row(
        f,
        x,
        fy,
        w,
        Line::styled("─".repeat(w as usize), Style::default().fg(DIM)),
    );

    let hint = if state.step == 0 {
        vec![
            Span::styled("↑↓", Style::default().fg(CYAN)),
            Span::styled("  move   ", Style::default().fg(DIM)),
            Span::styled("enter", Style::default().fg(CYAN)),
            Span::styled("  select   ", Style::default().fg(DIM)),
            Span::styled("q", Style::default().fg(CYAN)),
            Span::styled("  quit", Style::default().fg(DIM)),
        ]
    } else {
        vec![
            Span::styled("↑↓", Style::default().fg(CYAN)),
            Span::styled("  toggle   ", Style::default().fg(DIM)),
            Span::styled("enter", Style::default().fg(CYAN)),
            Span::styled("  confirm   ", Style::default().fg(DIM)),
            Span::styled("q", Style::default().fg(CYAN)),
            Span::styled("  quit", Style::default().fg(DIM)),
        ]
    };
    row(f, x, fy + 1, w, Line::from(hint));
}

// ── Interactive layer ─────────────────────────────────────────────────────────

/// Run the wizard and return the chosen config, or `None` if cancelled.
pub fn run() -> Result<Option<WizardConfig>> {
    let mut mic_devices = vec!["Default".to_string()];
    mic_devices.extend(voime::audio_capture::list_input_device_names());
    let mut state = WizState::new(is_llm_available(), mic_devices);

    enable_raw_mode()?;
    let mut out = std::io::stdout();
    execute!(out, EnterAlternateScreen)?;
    let mut terminal = Terminal::new(CrosstermBackend::new(out))?;

    let result = event_loop(&mut terminal, &mut state);

    disable_raw_mode()?;
    execute!(terminal.backend_mut(), LeaveAlternateScreen)?;
    terminal.show_cursor()?;
    result
}

fn event_loop(
    terminal: &mut Terminal<CrosstermBackend<Stdout>>,
    state: &mut WizState,
) -> Result<Option<WizardConfig>> {
    loop {
        terminal.draw(|f| draw(f, state))?;

        let Event::Key(key) = event::read()? else {
            continue;
        };
        if key.kind != KeyEventKind::Press {
            continue;
        }

        match key.code {
            KeyCode::Char('q') | KeyCode::Esc => return Ok(None),

            KeyCode::Up => match state.step {
                0 => {
                    if state.mic_idx > 0 {
                        state.mic_idx -= 1;
                        if state.mic_idx < state.mic_scroll {
                            state.mic_scroll = state.mic_idx;
                        }
                    }
                }
                1 => {
                    if state.lang_idx > 0 {
                        state.lang_idx -= 1;
                    }
                }
                2 => {
                    if state.mode_idx > 0 {
                        state.mode_idx -= 1;
                    }
                }
                3 => {
                    if state.model_idx > 0 {
                        state.model_idx -= 1;
                    }
                }
                _ => {
                    if state.bool_idx > 0 {
                        state.bool_idx -= 1;
                    }
                }
            },
            KeyCode::Down => match state.step {
                0 => {
                    if state.mic_idx < state.max_cursor() {
                        state.mic_idx += 1;
                        if state.mic_idx >= state.mic_scroll + MAX_MIC_VISIBLE {
                            state.mic_scroll = state.mic_idx + 1 - MAX_MIC_VISIBLE;
                        }
                    }
                }
                1 => {
                    if state.lang_idx < state.max_cursor() {
                        state.lang_idx += 1;
                    }
                }
                2 => {
                    if state.mode_idx < state.max_cursor() {
                        state.mode_idx += 1;
                    }
                }
                3 => {
                    if state.model_idx < state.max_cursor() {
                        state.model_idx += 1;
                    }
                }
                _ => {
                    if state.bool_idx < state.max_cursor() {
                        state.bool_idx += 1;
                    }
                }
            },

            KeyCode::Enter => {
                // commit current step's selection
                match state.step {
                    0 => {} // mic_idx already tracks selection
                    1 => {} // lang_idx already tracks selection
                    2 => {} // mode_idx already tracks selection
                    3 => {} // model_idx already tracks selection
                    _ => {
                        let yes = state.bool_idx == 1;
                        let has_tr = state.has_translate_step();
                        match (state.step, state.has_llm, has_tr) {
                            (4, true, _) => state.llm = yes,
                            (5, true, true) => state.translate = yes,
                            _ => state.inject = yes,
                        }
                        state.bool_idx = 0;
                    }
                }
                if state.step + 1 >= state.steps() {
                    let device = if state.mic_idx == 0 {
                        None
                    } else {
                        state.mic_devices.get(state.mic_idx).cloned()
                    };
                    return Ok(Some(build_config(
                        state.mode_name(),
                        state.model_name(),
                        state.lang_code(),
                        state.llm,
                        state.translate,
                        state.inject,
                        device,
                    )));
                }
                state.step += 1;
            }

            _ => {}
        }
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    // ── resolve_model ─────────────────────────────────────────────────────────

    #[test]
    fn resolve_model_english_returns_en_suffix() {
        assert_eq!(resolve_model("○  tiny", false), "tiny.en");
        assert_eq!(resolve_model("○  base", false), "base.en");
        assert_eq!(resolve_model("○  small", false), "small.en");
    }

    #[test]
    fn resolve_model_multilingual_omits_en_suffix() {
        assert_eq!(resolve_model("○  tiny", true), "tiny");
        assert_eq!(resolve_model("○  base", true), "base");
        assert_eq!(resolve_model("○  small", true), "small");
    }

    #[test]
    fn resolve_model_exact_en_names_english() {
        assert_eq!(resolve_model("tiny.en", false), "tiny.en");
        assert_eq!(resolve_model("base.en", false), "base.en");
        assert_eq!(resolve_model("small.en", false), "small.en");
    }

    #[test]
    fn resolve_model_unknown_defaults_to_tiny() {
        assert_eq!(resolve_model("unknown", false), "tiny.en");
        assert_eq!(resolve_model("", false), "tiny.en");
        assert_eq!(resolve_model("unknown", true), "tiny");
    }

    #[test]
    fn resolve_model_trims_whitespace() {
        assert_eq!(resolve_model("  tiny.en  ", false), "tiny.en");
        assert_eq!(resolve_model("  base.en  ", false), "base.en");
    }

    // ── build_config ──────────────────────────────────────────────────────────

    #[test]
    fn build_config_roundtrip() {
        let cfg = build_config("stream", "tiny.en", "en", false, false, false, None);
        assert_eq!(cfg.mode, "stream");
        assert_eq!(cfg.model, "tiny.en");
        assert_eq!(cfg.language, "en");
        assert!(!cfg.llm);
        assert!(!cfg.inject);
        assert_eq!(cfg.device, None);
    }

    #[test]
    fn build_config_dutch() {
        let cfg = build_config("stream", "tiny", "nl", false, false, false, None);
        assert_eq!(cfg.language, "nl");
        assert_eq!(cfg.model, "tiny");
    }

    #[test]
    fn build_config_spanish() {
        let cfg = build_config("meeting", "small", "es", true, false, true, None);
        assert_eq!(cfg.language, "es");
        assert_eq!(cfg.model, "small");
        assert!(cfg.llm);
        assert!(cfg.inject);
    }

    #[test]
    fn build_config_auto_language() {
        let cfg = build_config("stream", "base", "auto", false, false, false, None);
        assert_eq!(cfg.language, "auto");
        assert_eq!(cfg.model, "base");
    }

    #[test]
    fn build_config_all_on() {
        let cfg = build_config("meeting", "small.en", "en", true, false, true, None);
        assert_eq!(cfg.mode, "meeting");
        assert_eq!(cfg.model, "small.en");
        assert!(cfg.llm);
        assert!(cfg.inject);
    }

    #[test]
    fn wizard_config_derives_clone_and_partialeq() {
        let a = build_config("stream", "base.en", "en", false, false, true, None);
        assert_eq!(a.clone(), a);
    }

    // ── WizState model_name resolves by language ──────────────────────────────

    #[test]
    fn wiz_state_model_name_english_returns_en_suffix() {
        let mut st = WizState::new(false, vec!["Default".into()]);
        st.lang_idx = 0; // English
        st.model_idx = 0; // tiny
        assert_eq!(st.model_name(), "tiny.en");
        st.model_idx = 1;
        assert_eq!(st.model_name(), "base.en");
        st.model_idx = 2;
        assert_eq!(st.model_name(), "small.en");
    }

    #[test]
    fn wiz_state_model_name_dutch_returns_multilingual() {
        let mut st = WizState::new(false, vec!["Default".into()]);
        st.lang_idx = 1; // Dutch
        st.model_idx = 0;
        assert_eq!(st.model_name(), "tiny");
        st.model_idx = 1;
        assert_eq!(st.model_name(), "base");
        st.model_idx = 2;
        assert_eq!(st.model_name(), "small");
    }

    #[test]
    fn wiz_state_model_name_auto_returns_multilingual() {
        let mut st = WizState::new(false, vec!["Default".into()]);
        st.lang_idx = 3; // Auto
        st.model_idx = 0;
        assert_eq!(st.model_name(), "tiny");
    }

    // ── WizState step layout ──────────────────────────────────────────────────

    #[test]
    fn wiz_state_steps_with_llm() {
        let st = WizState::new(true, vec!["Default".into()]);
        assert_eq!(st.steps(), 6);
    }

    #[test]
    fn wiz_state_steps_without_llm() {
        let st = WizState::new(false, vec!["Default".into()]);
        assert_eq!(st.steps(), 5);
    }

    #[test]
    fn wiz_state_lang_code_mapping() {
        let mut st = WizState::new(false, vec!["Default".into()]);
        st.lang_idx = 0;
        assert_eq!(st.lang_code(), "en");
        st.lang_idx = 1;
        assert_eq!(st.lang_code(), "nl");
        st.lang_idx = 2;
        assert_eq!(st.lang_code(), "es");
        st.lang_idx = 3;
        assert_eq!(st.lang_code(), "auto");
    }
}
