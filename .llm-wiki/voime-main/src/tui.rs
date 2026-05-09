//! Ratatui live-session TUI.
//!
//! Layout (vertical):
//!   header  (2 rows)  — compact session info bar + divider
//!   body    (fill)    — scrollable transcript; each utterance is a bg-filled card
//!   status  (1 row)   — animated waveform + listening / inject indicator
//!   hints   (1 row)   — keyboard shortcuts

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use anyhow::Result;
use crossterm::{
    event::{self, Event, KeyCode, KeyEventKind, KeyModifiers},
    execute,
    terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen},
};
use ratatui::{
    backend::CrosstermBackend,
    layout::{Constraint, Direction, Layout},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::Paragraph,
    Frame, Terminal,
};

// ── Palette ───────────────────────────────────────────────────────────────────

const BLUE:    Color = Color::Rgb(95,  135, 255);
const CYAN:    Color = Color::Rgb(0,   215, 255);
const GREEN:   Color = Color::Rgb(181, 189, 104);
const YELLOW:  Color = Color::Rgb(240, 198, 116);
const RED:     Color = Color::Rgb(204, 102, 102);
const DIM:     Color = Color::Rgb(90,  92,  110);
const WHITE:   Color = Color::Rgb(218, 220, 235);
const TEAL:    Color = Color::Rgb(138, 190, 183);

/// Card body surface — transparent (uses terminal default background).
const CARD_BG: Color = Color::Reset;
/// Card meta header — subtle gray, full-width.
const META_BG: Color = Color::Rgb(38, 40, 55);

const WAVEFORM: &[&str] = &[
    "▁▁▁▁▁▁▁▁", "▁▂▁▁▁▁▁▁", "▂▃▂▁▁▁▁▁", "▃▄▃▂▁▁▁▁",
    "▄▅▄▃▂▁▁▁", "▅▆▅▄▃▂▁▁", "▆▇▆▅▄▃▂▁", "▇█▇▆▅▄▃▂",
    "█▇█▇▆▅▄▃", "▇▆▇█▇▆▅▄", "▆▅▆▇█▇▆▅", "▅▄▅▆▇█▇▆",
    "▄▃▄▅▆▇█▇", "▃▂▃▄▅▆▇█", "▂▁▂▃▄▅▆▇", "▁▁▁▂▃▄▅▆",
];

// ── Public types ──────────────────────────────────────────────────────────────

/// A single transcribed utterance sent from the audio thread to the TUI.
#[derive(Debug, Clone)]
pub struct Utterance {
    pub idx:      u32,
    pub text:     String,
    pub speaker:  Option<String>,
    pub start_ms: u64,
    pub end_ms:   u64,
    pub conf:     f32,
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

// ── App state ─────────────────────────────────────────────────────────────────

struct App {
    utterances:    Vec<Utterance>,
    scroll:        u16,
    inject:        Arc<AtomicBool>,
    #[allow(dead_code)]
    running:       Arc<AtomicBool>,
    #[allow(dead_code)]
    wave_frame:    usize,
    model:         String,
    silence_s:     f64,
    max_secs:      u64,
    recording:     bool,
    transcribing:  bool,
    card_opened_at: Option<std::time::Instant>, // when current last card started
}

impl App {
    fn new(
        inject:     Arc<AtomicBool>,
        running:    Arc<AtomicBool>,
        model:      String,
        silence_ms: u64,
        max_secs:   u64,
    ) -> Self {
        Self {
            utterances:    Vec::new(),
            scroll:        0,
            inject,
            running,
            wave_frame:    0,
            model,
            silence_s:     silence_ms as f64 / 1000.0,
            max_secs,
            recording:     false,
            transcribing:  false,
            card_opened_at: None,
        }
    }

    /// Push a new utterance or append it to the last card.
    /// Flush to a new card if: speaker changed OR current card is older than 60 s.
    fn push_utterance(&mut self, u: Utterance) {
        let flush = match self.utterances.last() {
            None => true,
            Some(last) => {
                let spk_changed = u.speaker.is_some()
                    && last.speaker.is_some()
                    && u.speaker != last.speaker;
                let too_old = self.card_opened_at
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
        }
    }
}

// ── Entry point ───────────────────────────────────────────────────────────────

/// Run the ratatui live session. Blocks until the user presses `q`/`Esc` or
/// the audio thread signals completion via [`TuiEvent::Done`].
pub fn run_live(
    inject:     Arc<AtomicBool>,
    running:    Arc<AtomicBool>,
    rx:         std::sync::mpsc::Receiver<TuiEvent>,
    model:      String,
    silence_ms: u64,
    max_secs:   u64,
) -> Result<()> {
    enable_raw_mode()?;
    let mut stdout = std::io::stdout();
    execute!(stdout, EnterAlternateScreen)?;
    let mut terminal = Terminal::new(CrosstermBackend::new(stdout))?;

    let result = event_loop(&mut terminal, inject, running, rx, model, silence_ms, max_secs);

    disable_raw_mode()?;
    execute!(terminal.backend_mut(), LeaveAlternateScreen)?;
    terminal.show_cursor()?;
    result
}

// ── Event loop ────────────────────────────────────────────────────────────────

fn event_loop(
    terminal:   &mut Terminal<CrosstermBackend<std::io::Stdout>>,
    inject:     Arc<AtomicBool>,
    running:    Arc<AtomicBool>,
    rx:         std::sync::mpsc::Receiver<TuiEvent>,
    model:      String,
    silence_ms: u64,
    max_secs:   u64,
) -> Result<()> {
    let mut app = App::new(inject, running.clone(), model, silence_ms, max_secs);

    loop {
        // ── Drain TUI events from audio thread ─────────────────────────────
        let mut got_new = false;
        loop {
            match rx.try_recv() {
                Ok(TuiEvent::Recording) => {
                    app.recording    = true;
                    app.transcribing = false;
                    got_new = true;
                }
                Ok(TuiEvent::Transcribing) => {
                    app.recording    = false;
                    app.transcribing = true;
                    got_new = true;
                }
                Ok(TuiEvent::Utterance(u)) => {
                    app.recording    = false;
                    app.transcribing = false;
                    app.push_utterance(u);
                    got_new = true;
                }
                Ok(TuiEvent::Done) | Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                    app.recording    = false;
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
        let tw = terminal
            .size()
            .map(|s| s.width as usize)
            .unwrap_or(80);
        let lines    = build_lines(&app.utterances, app.recording, app.transcribing, tw);
        let n_lines  = lines.len() as u16;

        // Auto-scroll to bottom when a new utterance arrives.
        if got_new {
            app.scroll = n_lines;
        }

        terminal.draw(|f| draw(f, &app, &lines))?;

        // ── Poll key events with 100 ms tick ───────────────────────────────
        if event::poll(Duration::from_millis(100))? {
            if let Event::Key(key) = event::read()? {
                if key.kind != KeyEventKind::Press {
                    continue;
                }
                match key.code {
                    KeyCode::Char('q') | KeyCode::Esc => {
                        running.store(false, Ordering::SeqCst);
                        break;
                    }
                    KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                        running.store(false, Ordering::SeqCst);
                        break;
                    }
                    KeyCode::Char('i') => {
                        app.inject.fetch_xor(true, Ordering::SeqCst);
                    }
                    KeyCode::Up   => { app.scroll = app.scroll.saturating_sub(1); }
                    KeyCode::Down => { app.scroll = app.scroll.saturating_add(1); }
                    KeyCode::Home => { app.scroll = 0; }
                    KeyCode::End  => { app.scroll = n_lines; }
                    _ => {}
                }
            }
        }

        if !running.load(Ordering::SeqCst) {
            break;
        }
    }

    Ok(())
}

// ── Transcript helpers ────────────────────────────────────────────────────────

fn conf_color(c: f32) -> Color {
    let p = (c * 100.0) as u8;
    if p >= 75 { GREEN } else if p >= 45 { YELLOW } else { RED }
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
    Line::from(Span::styled(
        " ".repeat(width),
        Style::default().bg(bg),
    ))
}

/// Build the full scrollable transcript as `Vec<Line>`.
/// Each utterance is a card: dark-surface meta row + padded body + bottom padding.
/// Every card line is explicitly padded to `width` columns so the bg fills edge-to-edge.
fn build_lines(utterances: &[Utterance], recording: bool, transcribing: bool, width: usize) -> Vec<Line<'static>> {
    const GUTTER: usize = 6;   // left/right gutter inside the card body

    let mut out: Vec<Line<'static>> = Vec::new();

    for utt in utterances {

        // ── card meta row ─────────────────────────────────────────────────
        //   #N  0.0s – 2.3s  ▊ 98% ▊  [👤 Speaker]
        let pct        = (utt.conf * 100.0).min(99.0) as u8;
        let conf_color = conf_color(utt.conf);
        let meta_bg    = Style::default().bg(META_BG);

        let meta_prefix = format!("#{}", utt.idx);
        let meta_time   = format!(
            "{:.1}s – {:.1}s",
            utt.start_ms as f64 / 1000.0,
            utt.end_ms   as f64 / 1000.0,
        );
        let meta_conf   = format!(" {:>2}% ", pct);
        let spk_part: String = utt.speaker.as_deref()
            .map(|s| format!("   👤 {s}"))
            .unwrap_or_default();

        // measure used width so we can pad the rest
        let used = GUTTER
            + meta_prefix.len() + 3
            + meta_time.len()   + 3
            + meta_conf.len()
            + spk_part.len();
        let meta_pad = width.saturating_sub(used);

        let mut meta: Vec<Span<'static>> = vec![
            Span::styled(" ".repeat(GUTTER), meta_bg),
            Span::styled(meta_prefix, meta_bg.fg(BLUE).add_modifier(Modifier::BOLD)),
            Span::styled("   ", meta_bg),
            Span::styled(meta_time, meta_bg.fg(DIM)),
            Span::styled("   ", meta_bg),
            Span::styled(
                meta_conf,
                Style::default().fg(Color::Black).bg(conf_color).add_modifier(Modifier::BOLD),
            ),
        ];
        if !spk_part.is_empty() {
            meta.push(Span::styled(spk_part, meta_bg.fg(TEAL).add_modifier(Modifier::BOLD)));
        }
        // fill rest of line with META_BG
        meta.push(Span::styled(" ".repeat(meta_pad), meta_bg));
        out.push(Line::from(meta));

        // ── top padding (1 row) ───────────────────────────────────────────
        out.push(blank_bg(CARD_BG, width));

        // ── body text (word-wrapped) ──────────────────────────────────────
        let body_w    = width.saturating_sub(GUTTER * 2);
        let card_text = Style::default().bg(CARD_BG);

        for wrapped in wrap_text(&utt.text, body_w) {
            let right_pad = width.saturating_sub(GUTTER + wrapped.len());
            out.push(Line::from(vec![
                Span::styled(" ".repeat(GUTTER), card_text),
                Span::styled(
                    wrapped,
                    card_text.fg(WHITE).add_modifier(Modifier::BOLD),
                ),
                Span::styled(" ".repeat(right_pad), card_text),
            ]));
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
            ("  ●  recording…",    RED)
        };
        out.push(Line::from(Span::styled(
            label,
            Style::default().fg(label_color).add_modifier(Modifier::BOLD),
        )));
        out.push(Line::default());
    }

    out
}

// ── Draw ──────────────────────────────────────────────────────────────────────

fn draw(f: &mut Frame, app: &App, lines: &[Line<'static>]) {
    let area   = f.area();
    let inj_on = app.inject.load(Ordering::SeqCst);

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
    //   ◉ voime  ·  model  ·  pause Xs  ·  max Xs  ·  ⌨ ON/OFF
    //   ─────────────────────────────────────────────────────────
    let dot_style = if inj_on {
        Style::default().fg(GREEN).add_modifier(Modifier::BOLD)
    } else {
        Style::default().fg(CYAN)
    };
    let (inj_label, inj_lbl_style) = if inj_on {
        ("⌨ ON",  Style::default().fg(GREEN).add_modifier(Modifier::BOLD))
    } else {
        ("⌨ OFF", Style::default().fg(DIM))
    };

    let info_row = Line::from(vec![
        Span::styled("  ◉ ",    dot_style),
        Span::styled("voime",   Style::default().fg(CYAN).add_modifier(Modifier::BOLD)),
        Span::styled("  ·  ",   Style::default().fg(DIM)),
        Span::styled(app.model.clone(), Style::default().fg(WHITE).add_modifier(Modifier::BOLD)),
        Span::styled("  ·  ",   Style::default().fg(DIM)),
        Span::styled(format!("{}s pause", app.silence_s), Style::default().fg(DIM)),
        Span::styled("  ·  ",   Style::default().fg(DIM)),
        Span::styled(format!("{}s max",   app.max_secs),  Style::default().fg(DIM)),
        Span::styled("  ·  ",   Style::default().fg(DIM)),
        Span::styled(inj_label, inj_lbl_style),
    ]);

    let rule_w   = area.width.saturating_sub(2) as usize;
    let rule_row = Line::styled("─".repeat(rule_w), Style::default().fg(DIM));

    f.render_widget(Paragraph::new(vec![info_row, rule_row]), chunks[0]);

    // ── Body (scrollable transcript) ───────────────────────────────────────
    let body_h = chunks[1].height as u16;
    let total  = lines.len() as u16;
    let max_sc = total.saturating_sub(body_h);
    let scroll = app.scroll.min(max_sc);
    f.render_widget(
        Paragraph::new(lines.to_vec()).scroll((scroll, 0)),
        chunks[1],
    );

    // ── Status bar ─────────────────────────────────────────────────────────
    let wave   = WAVEFORM[app.wave_frame % WAVEFORM.len()];
    let status = Paragraph::new(Line::from(vec![
        Span::styled("  ",        Style::default()),
        Span::styled(wave,        Style::default().fg(RED)),
        Span::styled("  ",        Style::default()),
        Span::styled("Listening", Style::default().fg(RED).add_modifier(Modifier::BOLD)),
        Span::styled("…",         Style::default().fg(DIM)),
    ]));
    f.render_widget(status, chunks[2]);

    // ── Hint bar ───────────────────────────────────────────────────────────
    let hints = Paragraph::new(Line::from(vec![
        Span::styled("  ",              Style::default()),
        Span::styled("↑↓",             Style::default().fg(CYAN)),
        Span::styled(" scroll",        Style::default().fg(DIM)),
        Span::styled("  ·  ",          Style::default().fg(DIM)),
        Span::styled("i",              Style::default().fg(CYAN)),
        Span::styled(" toggle inject", Style::default().fg(DIM)),
        Span::styled("  ·  ",          Style::default().fg(DIM)),
        Span::styled("q",              Style::default().fg(CYAN)),
        Span::styled(" quit",          Style::default().fg(DIM)),
    ]));
    f.render_widget(hints, chunks[3]);
}
