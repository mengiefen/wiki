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

const BLUE:   Color = Color::Rgb(95,  135, 255);
const CYAN:   Color = Color::Rgb(0,   215, 255);
const GREEN:  Color = Color::Rgb(181, 189, 104);
const YELLOW: Color = Color::Rgb(240, 198, 116);
const DIM:    Color = Color::Rgb(102, 102, 102);
const WHITE:  Color = Color::Rgb(220, 220, 220);

// ── Public types ──────────────────────────────────────────────────────────────

/// Settings collected by the wizard.
#[derive(Debug, Clone, PartialEq)]
pub struct WizardConfig {
    pub mode:   &'static str,   // "stream" | "meeting"
    pub model:  &'static str,
    pub llm:    bool,
    pub inject: bool,
}

// ── Pure helpers (unit-testable) ──────────────────────────────────────────────

/// Map a select-answer string to a canonical model name.
#[allow(dead_code)]
pub fn resolve_model(answer: &str) -> &'static str {
    let t = answer.trim_start_matches('○').trim().to_ascii_lowercase();
    if      t.starts_with("tiny")  { "tiny.en"  }
    else if t.starts_with("base")  { "base.en"  }
    else if t.starts_with("small") { "small.en" }
    else                           { "tiny.en"  }
}

/// `true` when a provider config is readable from the default search paths.
pub fn is_llm_available() -> bool {
    voime_llm::types::ProviderConfig::from_default_locations().is_ok()
}

/// Construct a `WizardConfig` from the resolved parts.
pub fn build_config(mode: &'static str, model: &'static str, llm: bool, inject: bool) -> WizardConfig {
    WizardConfig { mode, model, llm, inject }
}

// ── Wizard state ──────────────────────────────────────────────────────────────

struct WizState {
    step:      usize,  // which question is active
    mode_idx:  usize,  // 0=stream 1=meeting
    model_idx: usize,  // 0=tiny 1=base 2=small
    bool_idx:  usize,  // 0=no   1=yes  (current bool step)
    llm:       bool,
    inject:    bool,
    has_llm:   bool,
}

impl WizState {
    fn new(has_llm: bool) -> Self {
        Self { step: 0, mode_idx: 0, model_idx: 0, bool_idx: 0, llm: false, inject: false, has_llm }
    }
    // step layout:  0=mode  1=model  2=llm(optional)  last=inject
    fn steps(&self) -> usize { if self.has_llm { 4 } else { 3 } }
    fn mode_name(&self) -> &'static str {
        if self.mode_idx == 1 { "meeting" } else { "stream" }
    }
    fn model_name(&self) -> &'static str {
        match self.model_idx { 1 => "base.en", 2 => "small.en", _ => "tiny.en" }
    }
    fn step_label(&self, s: usize) -> &'static str {
        match (s, self.has_llm) {
            (0, _)    => "Mode",
            (1, _)    => "Whisper model",
            (2, true) => "LLM polish",
            _         => "Inject (⌘V)",
        }
    }
    fn step_answer(&self, s: usize) -> Option<String> {
        if s >= self.step { return None; }
        Some(match (s, self.has_llm) {
            (0, _)    => self.mode_name().to_string(),
            (1, _)    => self.model_name().to_string(),
            (2, true) => if self.llm    { "yes".into() } else { "no".into() },
            _         => if self.inject { "yes".into() } else { "no".into() },
        })
    }
    fn max_cursor(&self) -> usize {
        match self.step {
            0 => 1,     // stream / meeting
            1 => 2,     // tiny / base / small
            _ => 1,     // no / yes
        }
    }
    fn cursor(&self) -> usize {
        match self.step {
            0 => self.mode_idx,
            1 => self.model_idx,
            _ => self.bool_idx,
        }
    }
}

// ── Rendering ─────────────────────────────────────────────────────────────────

fn row(f: &mut Frame, x: u16, y: u16, w: u16, line: Line) {
    f.render_widget(Paragraph::new(line), Rect { x, y, width: w, height: 1 });
}

fn draw(f: &mut Frame, state: &WizState) {
    let area = f.area();
    let w    = area.width.min(60);
    let x    = (area.width.saturating_sub(w)) / 2;
    let mut y = 1u16;

    // ── logo block ────────────────────────────────────────────────────────────
    //   ┃  ██╗   ██╗ ██████╗ ██╗███╗   ███╗███████╗
    //   ┃  ██║   ██║██╔═══██╗██║████╗ ████║██╔════╝
    //   ┃  ██║   ██║██║   ██║██║██╔████╔██║█████╗
    //   ┃  ╚██╗ ██╔╝██║   ██║██║██║╚██╔╝██║██╔══╝
    //   ┃   ╚████╔╝ ╚██████╔╝██║██║ ╚═╝ ██║███████╗
    //   ┃    ╚═══╝   ╚═════╝ ╚═╝╚═╝     ╚═╝╚══════╝
    let accent = Style::default().fg(CYAN);
    let logo   = Style::default().fg(BLUE).add_modifier(Modifier::BOLD);
    let dim    = Style::default().fg(DIM);
    row(f, x, y, w, Line::from(vec![
        Span::styled("  ┃  ", accent),
        Span::styled("██╗   ██╗ ██████╗ ██╗███╗   ███╗███████╗", logo),
    ])); y += 1;
    row(f, x, y, w, Line::from(vec![
        Span::styled("  ┃  ", accent),
        Span::styled("██║   ██║██╔═══██╗██║████╗ ████║██╔════╝", logo),
    ])); y += 1;
    row(f, x, y, w, Line::from(vec![
        Span::styled("  ┃  ", accent),
        Span::styled("██║   ██║██║   ██║██║██╔████╔██║█████╗  ", logo),
    ])); y += 1;
    row(f, x, y, w, Line::from(vec![
        Span::styled("  ┃  ", accent),
        Span::styled("╚██╗ ██╔╝██║   ██║██║██║╚██╔╝██║██╔══╝  ", logo),
    ])); y += 1;
    row(f, x, y, w, Line::from(vec![
        Span::styled("  ┃  ", accent),
        Span::styled(" ╚████╔╝ ╚██████╔╝██║██║ ╚═╝ ██║███████╗", logo),
    ])); y += 1;
    row(f, x, y, w, Line::from(vec![
        Span::styled("  ┃  ", accent),
        Span::styled("  ╚═══╝   ╚═════╝ ╚═╝╚═╝     ╚═╝╚══════╝", logo),
    ])); y += 1;
    row(f, x, y, w, Line::from(vec![
        Span::styled("  ┃  ", accent),
        Span::styled("offline speech · Metal GPU", dim),
        Span::styled("                  v0.1", Style::default().fg(Color::Rgb(70, 72, 95))),
    ])); y += 1;
    row(f, x, y, w, Line::styled("─".repeat(w as usize), dim));
    y += 2;

    // ── steps ─────────────────────────────────────────────────────────────────
    for s in 0..state.steps() {
        let label = state.step_label(s);
        if let Some(ans) = state.step_answer(s) {
            // answered ────────────────────────────────────────────────────────
            row(f, x, y, w, Line::from(vec![
                Span::styled("✔  ", Style::default().fg(GREEN)),
                Span::styled(label, Style::default().fg(DIM)),
                Span::raw("  "),
                Span::styled(ans, Style::default().fg(CYAN).add_modifier(Modifier::BOLD)),
            ]));
            y += 2;
        } else if s == state.step {
            // active ──────────────────────────────────────────────────────────
            row(f, x, y, w, Line::from(vec![
                Span::styled("◆  ", Style::default().fg(BLUE)),
                Span::styled(label, Style::default().fg(WHITE).add_modifier(Modifier::BOLD)),
            ]));
            y += 2;

            let cursor = state.cursor();
            let opts: &[&str] = match s {
                0 => &["stream", "meeting"],
                1 => &["tiny",   "base",   "small"],
                _ => &["no",     "yes"],
            };

            for (i, opt) in opts.iter().enumerate() {
                if i == cursor {
                    row(f, x, y, w, Line::from(vec![
                        Span::styled("   ›  ● ", Style::default().fg(CYAN)),
                        Span::styled(*opt, Style::default().fg(YELLOW).add_modifier(Modifier::BOLD)),
                    ]));
                } else {
                    row(f, x, y, w, Line::from(vec![
                        Span::styled("      ○ ", Style::default().fg(DIM)),
                        Span::styled(*opt, Style::default().fg(WHITE)),
                    ]));
                }
                y += 1;
            }
            y += 1;
        } else {
            // future ──────────────────────────────────────────────────────────
            row(f, x, y, w, Line::from(vec![
                Span::styled("◇  ", Style::default().fg(DIM)),
                Span::styled(label, Style::default().fg(DIM)),
            ]));
            y += 2;
        }
    }

    // ── footer ────────────────────────────────────────────────────────────────
    let fy = area.height.saturating_sub(2);
    row(f, x, fy, w, Line::styled("─".repeat(w as usize), Style::default().fg(DIM)));

    let hint = if state.step == 0 {
        vec![
            Span::styled("↑↓",    Style::default().fg(CYAN)),
            Span::styled("  move   ", Style::default().fg(DIM)),
            Span::styled("enter",  Style::default().fg(CYAN)),
            Span::styled("  select   ", Style::default().fg(DIM)),
            Span::styled("q",      Style::default().fg(CYAN)),
            Span::styled("  quit", Style::default().fg(DIM)),
        ]
    } else {
        vec![
            Span::styled("↑↓",    Style::default().fg(CYAN)),
            Span::styled("  toggle   ", Style::default().fg(DIM)),
            Span::styled("enter",  Style::default().fg(CYAN)),
            Span::styled("  confirm   ", Style::default().fg(DIM)),
            Span::styled("q",      Style::default().fg(CYAN)),
            Span::styled("  quit", Style::default().fg(DIM)),
        ]
    };
    row(f, x, fy + 1, w, Line::from(hint));
}

// ── Interactive layer ─────────────────────────────────────────────────────────

/// Run the wizard and return the chosen config, or `None` if cancelled.
pub fn run() -> Result<Option<WizardConfig>> {
    let mut state = WizState::new(is_llm_available());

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
    state:    &mut WizState,
) -> Result<Option<WizardConfig>> {
    loop {
        terminal.draw(|f| draw(f, state))?;

        let Event::Key(key) = event::read()? else { continue };
        if key.kind != KeyEventKind::Press { continue; }

        match key.code {
            KeyCode::Char('q') | KeyCode::Esc => return Ok(None),

            KeyCode::Up => {
                match state.step {
                    0 => { if state.mode_idx  > 0 { state.mode_idx  -= 1; } }
                    1 => { if state.model_idx > 0 { state.model_idx -= 1; } }
                    _ => { if state.bool_idx  > 0 { state.bool_idx  -= 1; } }
                }
            }
            KeyCode::Down => {
                match state.step {
                    0 => { if state.mode_idx  < state.max_cursor() { state.mode_idx  += 1; } }
                    1 => { if state.model_idx < state.max_cursor() { state.model_idx += 1; } }
                    _ => { if state.bool_idx  < state.max_cursor() { state.bool_idx  += 1; } }
                }
            }

            KeyCode::Enter => {
                // commit current step's selection
                match state.step {
                    0 => {} // mode_idx already tracks selection
                    1 => {} // model_idx already tracks selection
                    _ => {
                        let yes = state.bool_idx == 1;
                        match (state.step, state.has_llm) {
                            (2, true) => state.llm    = yes,
                            _         => state.inject  = yes,
                        }
                        state.bool_idx = 0;
                    }
                }
                if state.step + 1 >= state.steps() {
                    return Ok(Some(build_config(state.mode_name(), state.model_name(), state.llm, state.inject)));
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

    #[test]
    fn resolve_model_tiny_prefix() { assert_eq!(resolve_model("○  tiny"), "tiny.en"); }
    #[test]
    fn resolve_model_base_prefix()  { assert_eq!(resolve_model("○  base"), "base.en"); }
    #[test]
    fn resolve_model_small_prefix() { assert_eq!(resolve_model("○  small"), "small.en"); }

    #[test]
    fn resolve_model_exact_names() {
        assert_eq!(resolve_model("tiny.en"),  "tiny.en");
        assert_eq!(resolve_model("base.en"),  "base.en");
        assert_eq!(resolve_model("small.en"), "small.en");
    }

    #[test]
    fn resolve_model_unknown_defaults_to_tiny() {
        assert_eq!(resolve_model("unknown"), "tiny.en");
        assert_eq!(resolve_model(""),        "tiny.en");
    }

    #[test]
    fn resolve_model_trims_whitespace() {
        assert_eq!(resolve_model("  tiny.en  "), "tiny.en");
        assert_eq!(resolve_model("  base.en  "), "base.en");
    }

    #[test]
    fn build_config_roundtrip() {
        let cfg = build_config("stream", "tiny.en", false, false);
        assert_eq!(cfg.mode, "stream");
        assert_eq!(cfg.model, "tiny.en");
        assert!(!cfg.llm);
        assert!(!cfg.inject);
    }

    #[test]
    fn build_config_all_on() {
        let cfg = build_config("meeting", "small.en", true, true);
        assert_eq!(cfg.mode, "meeting");
        assert_eq!(cfg.model, "small.en");
        assert!(cfg.llm);
        assert!(cfg.inject);
    }

    #[test]
    fn wizard_config_derives_clone_and_partialeq() {
        let a = build_config("stream", "base.en", false, true);
        assert_eq!(a.clone(), a);
    }

    #[test]
    fn resolve_model_covers_all_wizard_choices() {
        let choices = ["○  tiny", "○  base", "○  small"];
        let expected = ["tiny.en", "base.en", "small.en"];
        for (c, e) in choices.iter().zip(expected.iter()) {
            assert_eq!(resolve_model(c), *e, "failed for: {c}");
        }
    }
}

