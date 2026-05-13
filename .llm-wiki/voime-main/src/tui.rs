//! Ratatui live-session TUI.
//!
//! Layout (vertical):
//!   header  (2 rows)  — compact session info bar + divider
//!   body    (fill)    — scrollable transcript; each utterance is a bg-filled card
//!   status  (1 row)   — animated waveform + listening / inject indicator
//!   hints   (1 row)   — keyboard shortcuts
//!
//! Overlay (History mode):
//!   Clear + Block::bordered() rendered over the full area;
//!   scrollable list of all utterances, Esc returns to live view.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use arboard::Clipboard;
use crossterm::{
    event::{self, Event, KeyCode, KeyEventKind, KeyModifiers},
    execute,
    terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen},
};
use ratatui::{
    backend::CrosstermBackend,
    layout::{Constraint, Direction, Layout, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, Borders, Clear, Paragraph, Scrollbar, ScrollbarOrientation, ScrollbarState},
    Frame, Terminal,
};

// ── Palette ───────────────────────────────────────────────────────────────────

const BLUE: Color = Color::Rgb(95, 135, 255);
const CYAN: Color = Color::Rgb(0, 215, 255);
const GREEN: Color = Color::Rgb(181, 189, 104);
const YELLOW: Color = Color::Rgb(240, 198, 116);
const RED: Color = Color::Rgb(204, 102, 102);
const DIM: Color = Color::Rgb(90, 92, 110);
const WHITE: Color = Color::Rgb(218, 220, 235);
const TEAL: Color = Color::Rgb(138, 190, 183);

/// Card body surface — transparent (uses terminal default background).
const CARD_BG: Color = Color::Reset;
/// Card meta header — subtle gray, full-width.
const META_BG: Color = Color::Rgb(38, 40, 55);
/// History overlay background.
const HIST_BG: Color = Color::Rgb(22, 24, 36);

const WAVEFORM: &[&str] = &[
    "▁▁▁▁▁▁▁▁",
    "▁▂▁▁▁▁▁▁",
    "▂▃▂▁▁▁▁▁",
    "▃▄▃▂▁▁▁▁",
    "▄▅▄▃▂▁▁▁",
    "▅▆▅▄▃▂▁▁",
    "▆▇▆▅▄▃▂▁",
    "▇█▇▆▅▄▃▂",
    "█▇█▇▆▅▄▃",
    "▇▆▇█▇▆▅▄",
    "▆▅▆▇█▇▆▅",
    "▅▄▅▆▇█▇▆",
    "▄▃▄▅▆▇█▇",
    "▃▂▃▄▅▆▇█",
    "▂▁▂▃▄▅▆▇",
    "▁▁▁▂▃▄▅▆",
];

// ── Public types ──────────────────────────────────────────────────────────────

/// A single transcribed utterance sent from the audio thread to the TUI.
#[derive(Debug, Clone)]
pub struct Utterance {
    pub idx: u32,
    pub text: String,
    pub speaker: Option<String>,
    pub start_ms: u64,
    pub end_ms: u64,
    pub conf: f32,
    pub translation: Option<String>,
}

/// Messages sent from the audio thread to the TUI event loop.
#[allow(dead_code)]
pub enum TuiEvent {
    /// Speech detected — show a live "recording" card.
    Recording,
    /// VAD ended, Whisper is running — update card to "transcribing".
    Transcribing,
    /// A new transcribed utterance is ready to display.
    Utterance(Utterance),
    /// Audio thread has finished; TUI should display idle state.
    Done,
}

// ── View ──────────────────────────────────────────────────────────────────────

/// Which screen is the TUI currently showing.
enum View {
    /// Normal live-transcription view.
    Live,
    /// History overlay (full-screen popup over the live view).
    History { scroll: usize },
}

// ── App state ─────────────────────────────────────────────────────────────────

struct App {
    utterances: Vec<Utterance>,
    scroll: usize,
    inject: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    llm_on: Arc<AtomicBool>,
    wave_frame: usize,
    model: String,
    silence_s: f64,
    max_secs: u64,
    recording: bool,
    transcribing: bool,
    card_opened_at: Option<std::time::Instant>,
    view: View,
    copy_feedback: Option<std::time::Instant>,
    hist_page_height: usize,
}

impl App {
    fn new(
        inject: Arc<AtomicBool>,
        paused: Arc<AtomicBool>,
        llm_on: Arc<AtomicBool>,
        model: String,
        silence_ms: u64,
        max_secs: u64,
    ) -> Self {
        Self {
            utterances: Vec::new(),
            scroll: 0,
            inject,
            paused,
            llm_on,
            wave_frame: 0,
            model,
            silence_s: silence_ms as f64 / 1000.0,
            max_secs,
            recording: false,
            transcribing: false,
            card_opened_at: None,
            view: View::Live,
            copy_feedback: None,
            hist_page_height: 20,
        }
    }

    /// Push a new utterance or append it to the last card.
    /// Flush to a new card if: speaker changed OR current card is older than 60 s.
    fn push_utterance(&mut self, u: Utterance) {
        let flush = match self.utterances.last() {
            None => true,
            Some(last) => {
                let spk_changed =
                    u.speaker.is_some() && last.speaker.is_some() && u.speaker != last.speaker;
                let too_old = self
                    .card_opened_at
                    .map_or(true, |t| t.elapsed().as_secs_f64() >= 60.0);
                spk_changed || too_old
            }
        };

        if flush {
            self.card_opened_at = Some(std::time::Instant::now());
            self.utterances.push(u);
        } else {
            let last = self.utterances.last_mut().unwrap();
            last.text.push(' ');
            last.text.push_str(&u.text);
            last.end_ms = u.end_ms;
            // running average confidence
            last.conf = (last.conf + u.conf) / 2.0;
            // merge translation: append with space; if new has one and old does not, adopt it
            match (&mut last.translation, u.translation) {
                (Some(existing), Some(new)) => {
                    existing.push(' ');
                    existing.push_str(&new);
                }
                (None, Some(new)) => {
                    last.translation = Some(new);
                }
                _ => {}
            }
        }
    }
}

// ── Entry point ───────────────────────────────────────────────────────────────

/// Run the ratatui live session. Blocks until the user presses `q`/`Esc` or
/// the audio thread signals completion via [`TuiEvent::Done`].
///
/// Returns all utterances collected during the session so the caller can
/// launch a post-recording follow-up wizard.
pub fn run_live(
    inject: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    llm_on: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    rx: std::sync::mpsc::Receiver<TuiEvent>,
    model: String,
    silence_ms: u64,
    max_secs: u64,
) -> Result<Vec<Utterance>> {
    enable_raw_mode()?;
    let mut stdout = std::io::stdout();
    execute!(stdout, EnterAlternateScreen)?;
    let mut terminal = Terminal::new(CrosstermBackend::new(stdout))?;

    let result = event_loop(
        &mut terminal,
        inject,
        paused,
        llm_on,
        running,
        rx,
        model,
        silence_ms,
        max_secs,
    );

    disable_raw_mode()?;
    execute!(terminal.backend_mut(), LeaveAlternateScreen)?;
    terminal.show_cursor()?;
    result
}

// ── Event loop ────────────────────────────────────────────────────────────────

fn event_loop(
    terminal: &mut Terminal<CrosstermBackend<std::io::Stdout>>,
    inject: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    llm_on: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    rx: std::sync::mpsc::Receiver<TuiEvent>,
    model: String,
    silence_ms: u64,
    max_secs: u64,
) -> Result<Vec<Utterance>> {
    let mut app = App::new(inject, paused, llm_on, model, silence_ms, max_secs);

    loop {
        // ── Drain TUI events from audio thread ─────────────────────────────
        let mut got_new = false;
        loop {
            match rx.try_recv() {
                Ok(TuiEvent::Recording) => {
                    app.recording = true;
                    app.transcribing = false;
                    got_new = true;
                }
                Ok(TuiEvent::Transcribing) => {
                    app.recording = false;
                    app.transcribing = true;
                    got_new = true;
                }
                Ok(TuiEvent::Utterance(u)) => {
                    app.recording = false;
                    app.transcribing = false;
                    app.push_utterance(u);
                    got_new = true;
                }
                Ok(TuiEvent::Done) | Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                    app.recording = false;
                    app.transcribing = false;
                    running.store(false, Ordering::SeqCst);
                    break;
                }
                Err(std::sync::mpsc::TryRecvError::Empty) => break,
            }
        }

        // ── Advance waveform animation frame ───────────────────────────────
        app.wave_frame = (app.wave_frame + 1) % WAVEFORM.len();

        // ── Build transcript lines (sized to current terminal width) ───────
        let tw = terminal.size().map(|s| s.width as usize).unwrap_or(80);
        let lines = build_lines(&app.utterances, app.recording, app.transcribing, tw);
        let n_lines = lines.len();

        // Auto-scroll to bottom when a new utterance arrives (only in live view).
        if got_new {
            if let View::Live = app.view {
                app.scroll = n_lines;
            }
        }

        terminal.draw(|f| draw(f, &mut app, &lines))?;

        // ── Poll key events with 100 ms tick ───────────────────────────────
        if event::poll(Duration::from_millis(100))? {
            if let Event::Key(key) = event::read()? {
                if key.kind != KeyEventKind::Press {
                    continue;
                }

                if matches!(app.view, View::History { .. }) {
                    // ── History overlay keys ───────────────────────────
                    // Extract scroll so there is no borrow overlap.
                    let cur_scroll = if let View::History { scroll } = app.view {
                        scroll
                    } else {
                        0
                    };
                    let page = app.hist_page_height;
                    let new_scroll: Option<usize> = match key.code {
                        KeyCode::Esc | KeyCode::Char('h') | KeyCode::Char('q') => {
                            app.view = View::Live;
                            None
                        }
                        KeyCode::Up | KeyCode::Char('k') => Some(cur_scroll.saturating_sub(1)),
                        KeyCode::Down | KeyCode::Char('j') => Some(cur_scroll.saturating_add(1)),
                        KeyCode::PageUp => Some(cur_scroll.saturating_sub(page)),
                        KeyCode::PageDown => Some(cur_scroll.saturating_add(page)),
                        KeyCode::Home | KeyCode::Char('g') => Some(0),
                        KeyCode::End | KeyCode::Char('G') => Some(usize::MAX),
                        KeyCode::Char('y') => {
                            let text = history_plain_text(&app.utterances);
                            if let Ok(mut cb) = Clipboard::new() {
                                let _ = cb.set_text(text);
                            }
                            app.copy_feedback = Some(std::time::Instant::now());
                            None
                        }
                        KeyCode::Char('Y') => {
                            let text = history_formatted_text(&app.utterances);
                            if let Ok(mut cb) = Clipboard::new() {
                                let _ = cb.set_text(text);
                            }
                            app.copy_feedback = Some(std::time::Instant::now());
                            None
                        }
                        _ => None,
                    };
                    if let Some(s) = new_scroll {
                        app.view = View::History { scroll: s };
                    }
                } else {
                    // ── Live view keys ─────────────────────────────────────
                    match key.code {
                        KeyCode::Char('q') => {
                            running.store(false, Ordering::SeqCst);
                            break;
                        }
                        KeyCode::Esc => {
                            running.store(false, Ordering::SeqCst);
                            break;
                        }
                        KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                            running.store(false, Ordering::SeqCst);
                            break;
                        }
                        // inject toggle
                        KeyCode::Char('i') => {
                            app.inject.fetch_xor(true, Ordering::SeqCst);
                        }
                        // llm polish toggle
                        KeyCode::Char('l') => {
                            app.llm_on.fetch_xor(true, Ordering::SeqCst);
                        }
                        // pause / resume
                        KeyCode::Char('p') => {
                            app.paused.store(true, Ordering::SeqCst);
                        }
                        KeyCode::Char('r') => {
                            app.paused.store(false, Ordering::SeqCst);
                        }
                        // history overlay
                        KeyCode::Char('h') => {
                            app.view = View::History { scroll: usize::MAX };
                        }
                        // scroll live transcript
                        KeyCode::Up => {
                            app.scroll = app.scroll.saturating_sub(1);
                        }
                        KeyCode::Down => {
                            app.scroll = app.scroll.saturating_add(1);
                        }
                        KeyCode::Home => {
                            app.scroll = 0;
                        }
                        KeyCode::End => {
                            app.scroll = n_lines;
                        }
                        _ => {}
                    }
                }
            }
        }

        if !running.load(Ordering::SeqCst) {
            break;
        }
    }

    Ok(app.utterances)
}

// ── Transcript helpers ────────────────────────────────────────────────────────

fn conf_color(c: f32) -> Color {
    let p = (c * 100.0) as u8;
    if p >= 75 {
        GREEN
    } else if p >= 45 {
        YELLOW
    } else {
        RED
    }
}

fn wrap_text(text: &str, max_w: usize) -> Vec<String> {
    if max_w == 0 {
        return vec![text.to_string()];
    }
    let mut out: Vec<String> = Vec::new();
    let mut cur = String::new();
    for word in text.split_whitespace() {
        if cur.is_empty() {
            cur.push_str(word);
        } else if cur.len() + 1 + word.len() <= max_w {
            cur.push(' ');
            cur.push_str(word);
        } else {
            out.push(std::mem::take(&mut cur));
            cur.push_str(word);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    if out.is_empty() {
        out.push(String::new());
    }
    out
}

/// Returns a blank line whose background colour fills the full `width` columns.
fn blank_bg(bg: Color, width: usize) -> Line<'static> {
    Line::from(Span::styled(" ".repeat(width), Style::default().bg(bg)))
}

/// Build the full scrollable transcript as `Vec<Line>`.
/// Each utterance is a card: dark-surface meta row + padded body + bottom padding.
/// Every card line is explicitly padded to `width` columns so the bg fills edge-to-edge.
fn build_lines(
    utterances: &[Utterance],
    recording: bool,
    transcribing: bool,
    width: usize,
) -> Vec<Line<'static>> {
    const GUTTER: usize = 6; // left/right gutter inside the card body

    let mut out: Vec<Line<'static>> = Vec::new();

    for utt in utterances {
        // ── card meta row ─────────────────────────────────────────────────
        //   #N  0.0s – 2.3s  ▊ 98% ▊  [👤 Speaker]
        let pct = (utt.conf * 100.0).min(99.0) as u8;
        let conf_color = conf_color(utt.conf);
        let meta_bg = Style::default().bg(META_BG);

        let meta_prefix = format!("#{}", utt.idx);
        let meta_time = format!(
            "{:.1}s – {:.1}s",
            utt.start_ms as f64 / 1000.0,
            utt.end_ms as f64 / 1000.0,
        );
        let meta_conf = format!(" {:>2}% ", pct);
        let spk_part: String = utt
            .speaker
            .as_deref()
            .map(|s| format!("   👤 {s}"))
            .unwrap_or_default();

        // measure used width so we can pad the rest
        let used =
            GUTTER + meta_prefix.len() + 3 + meta_time.len() + 3 + meta_conf.len() + spk_part.len();
        let meta_pad = width.saturating_sub(used);

        let mut meta: Vec<Span<'static>> = vec![
            Span::styled(" ".repeat(GUTTER), meta_bg),
            Span::styled(meta_prefix, meta_bg.fg(BLUE).add_modifier(Modifier::BOLD)),
            Span::styled("   ", meta_bg),
            Span::styled(meta_time, meta_bg.fg(DIM)),
            Span::styled("   ", meta_bg),
            Span::styled(
                meta_conf,
                Style::default()
                    .fg(Color::Black)
                    .bg(conf_color)
                    .add_modifier(Modifier::BOLD),
            ),
        ];
        if !spk_part.is_empty() {
            meta.push(Span::styled(
                spk_part,
                meta_bg.fg(TEAL).add_modifier(Modifier::BOLD),
            ));
        }
        // fill rest of line with META_BG
        meta.push(Span::styled(" ".repeat(meta_pad), meta_bg));
        out.push(Line::from(meta));

        // ── top padding (1 row) ───────────────────────────────────────────
        out.push(blank_bg(CARD_BG, width));

        // ── body text (word-wrapped) ──────────────────────────────────────
        let body_w = width.saturating_sub(GUTTER * 2);
        let card_text = Style::default().bg(CARD_BG);

        for wrapped in wrap_text(&utt.text, body_w) {
            let right_pad = width.saturating_sub(GUTTER + wrapped.len());
            out.push(Line::from(vec![
                Span::styled(" ".repeat(GUTTER), card_text),
                Span::styled(wrapped, card_text.fg(WHITE).add_modifier(Modifier::BOLD)),
                Span::styled(" ".repeat(right_pad), card_text),
            ]));
        }

        // ── translation line (teal, dim, indented) ─────────────────────────
        if let Some(ref tr) = utt.translation {
            let tr_style = Style::default().bg(CARD_BG).fg(TEAL);
            let tr_prefix = "→ ";
            let tr_body_w = body_w.saturating_sub(tr_prefix.len());
            for (i, wrapped) in wrap_text(tr, tr_body_w).into_iter().enumerate() {
                let prefix = if i == 0 { tr_prefix } else { "  " };
                let line_text = format!("{prefix}{wrapped}");
                let right_pad = width.saturating_sub(GUTTER + line_text.len());
                out.push(Line::from(vec![
                    Span::styled(" ".repeat(GUTTER), card_text),
                    Span::styled(line_text, tr_style),
                    Span::styled(" ".repeat(right_pad), card_text),
                ]));
            }
        }

        // ── bottom padding (1 row) ────────────────────────────────────────
        out.push(blank_bg(CARD_BG, width));
    }

    // trailing spacer so the last card isn't flush against the status bar
    out.push(Line::default());

    // ── live status indicator (transparent bg, just dot + text) ───────────────
    if recording || transcribing {
        let (label, label_color) = if transcribing {
            ("  ⧗  transcribing…", YELLOW)
        } else {
            ("  ●  recording…", RED)
        };
        out.push(Line::from(Span::styled(
            label,
            Style::default()
                .fg(label_color)
                .add_modifier(Modifier::BOLD),
        )));
        out.push(Line::default());
    }

    out
}

// ── History overlay lines ─────────────────────────────────────────────────────

/// Build compact history lines for the overlay panel.
/// Each utterance is one (or a few) rows: time · speaker · text (→ translation).
fn build_history_lines(utterances: &[Utterance], inner_w: usize) -> Vec<Line<'static>> {
    const GUTTER: usize = 2;
    let mut out: Vec<Line<'static>> = Vec::new();

    if utterances.is_empty() {
        out.push(Line::from(Span::styled(
            "  No utterances yet.",
            Style::default().fg(DIM),
        )));
        return out;
    }

    for utt in utterances {
        // ── separator ─────────────────────────────────────────────────────
        out.push(Line::from(Span::styled(
            "─".repeat(inner_w),
            Style::default().fg(Color::Rgb(50, 52, 70)),
        )));

        // ── meta line: #N · time · conf% · speaker ────────────────────────
        let pct = (utt.conf * 100.0).min(99.0) as u8;
        let time_str = format!(
            "{:.1}s–{:.1}s",
            utt.start_ms as f64 / 1000.0,
            utt.end_ms as f64 / 1000.0,
        );
        let spk = utt.speaker.as_deref().unwrap_or("");
        let meta_str = if spk.is_empty() {
            format!("#{} · {} · {}%", utt.idx, time_str, pct)
        } else {
            format!("#{} · {} · {}%  👤 {}", utt.idx, time_str, pct, spk)
        };
        out.push(Line::from(vec![
            Span::styled(" ".repeat(GUTTER), Style::default().bg(HIST_BG)),
            Span::styled(meta_str, Style::default().fg(DIM).bg(HIST_BG)),
        ]));

        // ── body text (word-wrapped) ───────────────────────────────────────
        let body_w = inner_w.saturating_sub(GUTTER);
        for line in wrap_text(&utt.text, body_w) {
            out.push(Line::from(vec![
                Span::styled(" ".repeat(GUTTER), Style::default().bg(HIST_BG)),
                Span::styled(
                    line,
                    Style::default()
                        .fg(WHITE)
                        .add_modifier(Modifier::BOLD)
                        .bg(HIST_BG),
                ),
            ]));
        }

        // ── translation ────────────────────────────────────────────────────
        if let Some(ref tr) = utt.translation {
            let tr_prefix = "→ ";
            let tr_w = body_w.saturating_sub(tr_prefix.len());
            for (i, wrapped) in wrap_text(tr, tr_w).into_iter().enumerate() {
                let prefix = if i == 0 { tr_prefix } else { "  " };
                out.push(Line::from(vec![
                    Span::styled(" ".repeat(GUTTER), Style::default().bg(HIST_BG)),
                    Span::styled(
                        format!("{prefix}{wrapped}"),
                        Style::default().fg(TEAL).bg(HIST_BG),
                    ),
                ]));
            }
        }
    }

    // final separator
    out.push(Line::from(Span::styled(
        "─".repeat(inner_w),
        Style::default().fg(Color::Rgb(50, 52, 70)),
    )));

    out
}

// ── Clipboard helpers ─────────────────────────────────────────────────────────

/// All utterance texts joined by newlines — for a quick plain-text copy.
fn history_plain_text(utterances: &[Utterance]) -> String {
    utterances
        .iter()
        .map(|u| u.text.as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Each utterance as `[0.0s–2.3s] Speaker: text` lines — for a rich copy.
fn history_formatted_text(utterances: &[Utterance]) -> String {
    utterances
        .iter()
        .map(|u| {
            let spk = u.speaker.as_deref().unwrap_or("?");
            format!(
                "[{:.1}s\u{2013}{:.1}s] {}: {}",
                u.start_ms as f64 / 1000.0,
                u.end_ms as f64 / 1000.0,
                spk,
                u.text,
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ── Centering helper ──────────────────────────────────────────────────────────

/// Returns a [`Rect`] centered inside `r` with the given percentage dimensions.
fn centered_rect(percent_x: u16, percent_y: u16, r: Rect) -> Rect {
    let margin_v = (100 - percent_y) / 2;
    let margin_h = (100 - percent_x) / 2;
    let popup_vert = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Percentage(margin_v),
            Constraint::Percentage(percent_y),
            Constraint::Percentage(margin_v),
        ])
        .split(r);
    Layout::default()
        .direction(Direction::Horizontal)
        .constraints([
            Constraint::Percentage(margin_h),
            Constraint::Percentage(percent_x),
            Constraint::Percentage(margin_h),
        ])
        .split(popup_vert[1])[1]
}

// ── Draw ──────────────────────────────────────────────────────────────────────

fn draw(f: &mut Frame, app: &mut App, lines: &[Line<'static>]) {
    let area = f.area();
    let inj_on = app.inject.load(Ordering::SeqCst);
    let is_paused = app.paused.load(Ordering::SeqCst);
    let llm_on = app.llm_on.load(Ordering::SeqCst);

    // ── Layout: header(2) | body(fill) | status(1) | hints(1) ─────────────
    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(2),
            Constraint::Min(1),
            Constraint::Length(1),
            Constraint::Length(1),
        ])
        .split(area);

    // ── Header ─────────────────────────────────────────────────────────────
    //   ◉ voime  ·  model  ·  pause Xs  ·  max Xs  ·  ⌨ ON/OFF  ·  ⏸/▶  ·  LLM ON/OFF
    let dot_style = if inj_on {
        Style::default().fg(GREEN).add_modifier(Modifier::BOLD)
    } else {
        Style::default().fg(CYAN)
    };
    let (inj_label, inj_lbl_style) = if inj_on {
        (
            "⌨ ON",
            Style::default().fg(GREEN).add_modifier(Modifier::BOLD),
        )
    } else {
        ("⌨ OFF", Style::default().fg(DIM))
    };
    let (pause_label, pause_style) = if is_paused {
        (
            "⏸ PAUSED",
            Style::default().fg(YELLOW).add_modifier(Modifier::BOLD),
        )
    } else {
        ("▶ live", Style::default().fg(DIM))
    };
    let (llm_label, llm_style) = if llm_on {
        (
            "LLM ON",
            Style::default().fg(TEAL).add_modifier(Modifier::BOLD),
        )
    } else {
        ("LLM OFF", Style::default().fg(DIM))
    };

    let info_row = Line::from(vec![
        Span::styled("  ◉ ", dot_style),
        Span::styled(
            "voime",
            Style::default().fg(CYAN).add_modifier(Modifier::BOLD),
        ),
        Span::styled("  ·  ", Style::default().fg(DIM)),
        Span::styled(
            app.model.clone(),
            Style::default().fg(WHITE).add_modifier(Modifier::BOLD),
        ),
        Span::styled("  ·  ", Style::default().fg(DIM)),
        Span::styled(
            format!("{}s pause", app.silence_s),
            Style::default().fg(DIM),
        ),
        Span::styled("  ·  ", Style::default().fg(DIM)),
        Span::styled(format!("{}s max", app.max_secs), Style::default().fg(DIM)),
        Span::styled("  ·  ", Style::default().fg(DIM)),
        Span::styled(inj_label, inj_lbl_style),
        Span::styled("  ·  ", Style::default().fg(DIM)),
        Span::styled(pause_label, pause_style),
        Span::styled("  ·  ", Style::default().fg(DIM)),
        Span::styled(llm_label, llm_style),
    ]);

    let rule_w = area.width.saturating_sub(2) as usize;
    let rule_row = Line::styled("─".repeat(rule_w), Style::default().fg(DIM));

    f.render_widget(Paragraph::new(vec![info_row, rule_row]), chunks[0]);

    // ── Body (scrollable transcript) ───────────────────────────────────────
    let body_h = chunks[1].height as usize;
    let total = lines.len();
    let max_sc = total.saturating_sub(body_h);
    let scroll = app.scroll.min(max_sc);
    f.render_widget(
        Paragraph::new(lines.to_vec()).scroll((scroll.min(u16::MAX as usize) as u16, 0)),
        chunks[1],
    );

    // ── Status bar ─────────────────────────────────────────────────────────
    let (wave_str, wave_color, status_label) = if is_paused {
        ("  ⏸  ", YELLOW, "Paused")
    } else {
        (WAVEFORM[app.wave_frame % WAVEFORM.len()], RED, "Listening")
    };
    let status = Paragraph::new(Line::from(vec![
        Span::styled("  ", Style::default()),
        Span::styled(wave_str, Style::default().fg(wave_color)),
        Span::styled("  ", Style::default()),
        Span::styled(
            status_label,
            Style::default().fg(wave_color).add_modifier(Modifier::BOLD),
        ),
        Span::styled("…", Style::default().fg(DIM)),
    ]));
    f.render_widget(status, chunks[2]);

    // ── Hint bar — live view only (history hints live inside the popup) ───────
    let hints = Paragraph::new(Line::from(vec![
        Span::styled("  ", Style::default()),
        Span::styled("↑↓", Style::default().fg(CYAN)),
        Span::styled(" scroll  ", Style::default().fg(DIM)),
        Span::styled("i", Style::default().fg(CYAN)),
        Span::styled(" inject  ", Style::default().fg(DIM)),
        Span::styled("l", Style::default().fg(CYAN)),
        Span::styled(" llm  ", Style::default().fg(DIM)),
        Span::styled("p", Style::default().fg(CYAN)),
        Span::styled("/", Style::default().fg(DIM)),
        Span::styled("r", Style::default().fg(CYAN)),
        Span::styled(" pause/resume  ", Style::default().fg(DIM)),
        Span::styled("h", Style::default().fg(CYAN)),
        Span::styled(" history  ", Style::default().fg(DIM)),
        Span::styled("q", Style::default().fg(CYAN)),
        Span::styled(" quit", Style::default().fg(DIM)),
    ]));
    f.render_widget(hints, chunks[3]);

    // ── History overlay ────────────────────────────────────────────────────
    if let View::History {
        scroll: hist_scroll,
    } = app.view
    {
        let popup_area = centered_rect(92, 88, area);

        // 1. Clear the area beneath the popup so old content doesn't bleed through.
        f.render_widget(Clear, popup_area);

        // 2. Draw the bordered box.
        let count = app.utterances.len();
        let title = format!(
            " History — {} utterance{} ",
            count,
            if count == 1 { "" } else { "s" }
        );
        let block = Block::default()
            .title(title)
            .title_style(Style::default().fg(CYAN).add_modifier(Modifier::BOLD))
            .borders(Borders::ALL)
            .border_style(Style::default().fg(BLUE))
            .style(Style::default().bg(HIST_BG));

        let inner = block.inner(popup_area);
        f.render_widget(block, popup_area);

        // 3. Split inner area: [content | footer(1 row)]
        let inner_chunks = Layout::default()
            .direction(Direction::Vertical)
            .constraints([Constraint::Min(1), Constraint::Length(1)])
            .split(inner);
        let content_area = inner_chunks[0];
        let footer_area = inner_chunks[1];

        // 4. Build scrollable history lines.
        //    Reserve 1 column on the right for the scrollbar track.
        let inner_w = content_area.width.saturating_sub(1) as usize;
        let hist_lines = build_history_lines(&app.utterances, inner_w);
        let hist_total = hist_lines.len();
        let hist_body = content_area.height as usize;
        let max_hist = hist_total.saturating_sub(hist_body);
        let clamped = hist_scroll.min(max_hist);

        // Store page height for PageUp / PageDown next tick.
        // Store page height AND write the clamped scroll back so key handlers
        // always read the real display position (not a stale usize::MAX sentinel).
        app.hist_page_height = hist_body.saturating_sub(1).max(1);
        app.view = View::History { scroll: clamped };

        // 5. Render paragraph (narrowed by 1 col for scrollbar).
        let para_area = Rect {
            width: content_area.width.saturating_sub(1),
            ..content_area
        };
        f.render_widget(
            Paragraph::new(hist_lines)
                .scroll((clamped.min(u16::MAX as usize) as u16, 0))
                .style(Style::default().bg(HIST_BG)),
            para_area,
        );

        // 6. Render vertical scrollbar.
        let mut sb_state = ScrollbarState::new(max_hist).position(clamped);
        f.render_stateful_widget(
            Scrollbar::new(ScrollbarOrientation::VerticalRight).style(Style::default().fg(DIM)),
            content_area,
            &mut sb_state,
        );

        // 7. Footer row: copy-feedback toast OR key hints — always visible.
        let show_toast = app
            .copy_feedback
            .map_or(false, |t| t.elapsed() < std::time::Duration::from_secs(2));
        let footer_line = if show_toast {
            Line::from(Span::styled(
                "  ✓ Copied!",
                Style::default().fg(GREEN).add_modifier(Modifier::BOLD),
            ))
        } else {
            Line::from(vec![
                Span::styled(" ", Style::default()),
                Span::styled("j/k ↑↓", Style::default().fg(CYAN)),
                Span::styled(" scroll  ", Style::default().fg(DIM)),
                Span::styled("PgUp/Dn", Style::default().fg(CYAN)),
                Span::styled(" page  ", Style::default().fg(DIM)),
                Span::styled("g/G", Style::default().fg(CYAN)),
                Span::styled(" top/bot  ", Style::default().fg(DIM)),
                Span::styled("y", Style::default().fg(CYAN)),
                Span::styled("/", Style::default().fg(DIM)),
                Span::styled("Y", Style::default().fg(CYAN)),
                Span::styled(" copy  ", Style::default().fg(DIM)),
                Span::styled("esc", Style::default().fg(CYAN)),
                Span::styled(" close", Style::default().fg(DIM)),
            ])
        };
        f.render_widget(
            Paragraph::new(footer_line).style(Style::default().bg(HIST_BG)),
            footer_area,
        );
    }
}
