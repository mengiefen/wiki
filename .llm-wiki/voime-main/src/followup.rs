use anyhow::{Context, Result};
use crossterm_compat::{
    event::{self, Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers},
    execute,
    terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen},
};
use ratatui_compat::{
    backend::CrosstermBackend,
    layout::{Constraint, Direction, Layout, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, Paragraph, Wrap},
    Frame, Terminal,
};
use std::{
    io::{stdout, Stdout},
    path::{Path, PathBuf},
    sync::mpsc::{self, Receiver},
    thread::JoinHandle,
    time::Duration,
};
use tui_input::{backend::crossterm::EventHandler, Input};
use tui_textarea::TextArea;
use voime_llm::client::OpenAiCompatClient;
use voime_runtime::{agent::AgentEvent, planner::LlmPlanner};

use crate::tui::Utterance;

const BLUE: Color = Color::Rgb(95, 135, 255);
const CYAN: Color = Color::Rgb(0, 215, 255);
const GREEN: Color = Color::Rgb(181, 189, 104);
const DIM: Color = Color::Rgb(90, 92, 110);
const WHITE: Color = Color::Rgb(218, 220, 235);
const RED: Color = Color::Rgb(204, 102, 102);
const SPINNER: &[&str] = &["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

pub fn run_followup(
    utterances: &[Utterance],
    llm_client: Option<&OpenAiCompatClient>,
) -> Result<()> {
    let mut state = FollowupState::new(utterances_to_transcript(utterances), llm_client.cloned());
    with_terminal(|terminal| event_loop(terminal, &mut state))
}

#[derive(Debug, Clone)]
struct CompletedStep {
    question: &'static str,
    answer: String,
}

enum WizardStep {
    AskContinue,
    AskHasProject,
    EnterPath { input: Input },
    EnterContext { textarea: TextArea<'static> },
    Generating {
        spinner_frame: usize,
        handle: Option<JoinHandle<Result<PathBuf>>>,
        rx: Receiver<AgentEvent>,
        events: Vec<AgentEvent>,
    },
    Result { path: PathBuf },
}

struct ResultStatus {
    message: String,
    is_error: bool,
}

struct FollowupState {
    step: WizardStep,
    completed_steps: Vec<CompletedStep>,
    transcript: String,
    context: String,
    project_name: String,
    project_path: Option<PathBuf>,
    llm_client: Option<OpenAiCompatClient>,
    result: Option<ResultStatus>,
}

impl FollowupState {
    fn new(transcript: String, llm_client: Option<OpenAiCompatClient>) -> Self {
        Self {
            step: WizardStep::AskContinue,
            completed_steps: Vec::new(),
            transcript,
            context: String::new(),
            project_name: "untitled".to_string(),
            project_path: None,
            llm_client,
            result: None,
        }
    }

    fn tick(&mut self) {
        let should_join = matches!(
            &self.step,
            WizardStep::Generating {
                handle: Some(handle), ..
            } if handle.is_finished()
        );

        if let WizardStep::Generating { spinner_frame, rx, events, .. } = &mut self.step {
            *spinner_frame = (*spinner_frame + 1) % SPINNER.len();
            // Drain all pending agent events without blocking.
            while let Ok(ev) = rx.try_recv() {
                events.push(ev);
            }
        }

        if !should_join {
            return;
        }

        let Some(handle) = (match &mut self.step {
            WizardStep::Generating { handle, .. } => handle.take(),
            _ => None,
        }) else {
            return;
        };

        match handle.join() {
            Ok(Ok(path)) => self.set_result(path, "Plan saved.".to_string()),
            // Use full anyhow chain: "context: cause: root cause"
            Ok(Err(err)) => self.set_error(format!("{err:#}")),
            Err(_) => self.set_error("planner thread panicked".to_string()),
        }
    }

    fn start_context_step(&mut self) {
        let mut textarea = TextArea::default();
        textarea.set_block(Block::bordered().border_style(Style::default().fg(BLUE)));
        textarea.set_style(Style::default().fg(WHITE));
        self.step = WizardStep::EnterContext { textarea };
    }

    fn finish_context(&mut self, content: String) {
        self.context = content;
        self.completed_steps.push(CompletedStep {
            question: "Additional context:",
            answer: summarize_context(&self.context),
        });
        self.start_generation();
    }

    fn start_generation(&mut self) {
        let transcript = self.transcript.clone();
        let context = self.context.clone();
        let project_name = self.project_name.clone();
        let project_path = self.project_path.clone();

        // Channel: agent loop sends events, TUI receives them each tick.
        let (tx, rx) = mpsc::channel::<AgentEvent>();

        // Always try to build a client: prefer the one passed in, fall back to
        // ~/.config/voime/llm.json (so the wizard works even when --llm wasn't passed).
        let prebuilt = self.llm_client.clone();
        let handle = std::thread::spawn(move || {
            use voime_llm::{client::OpenAiCompatClient, presets::Presets, types::ProviderConfig};
            let client = match prebuilt {
                Some(c) => c,
                None => {
                    let cfg = ProviderConfig::from_default_locations().unwrap_or_else(|_| {
                        Presets::llamacpp("unsloth/gemma-4-E2B-it-GGUF:Q4_K_M")
                    })
                    // Agentic loop makes multiple LLM calls; each can take 30-60s on local hardware.
                    .with_timeout(180)
                    // Keep thinking enabled but capped — fast enough for tool calls.
                    .with_enable_thinking(true)
                    .with_thinking_budget(256);
                    OpenAiCompatClient::new(cfg)
                }
            };
            let planner = LlmPlanner::new(&client, project_path.clone())
                .with_progress(tx);
            // Save the raw transcript alongside the AI plan (best-effort).
            let _ = save_raw_transcript(
                &project_name,
                project_path.as_deref(),
                &transcript,
                &context,
            );
            let plan = planner.run(&transcript, &context)?;
            planner.save(&plan, &project_name)
        });
        self.result = None;
        self.step = WizardStep::Generating {
            spinner_frame: 0,
            handle: Some(handle),
            rx,
            events: Vec::new(),
        };
    }

    fn set_result(&mut self, path: PathBuf, message: String) {
        self.result = Some(ResultStatus {
            message,
            is_error: false,
        });
        self.step = WizardStep::Result { path };
    }

    fn set_error(&mut self, message: String) {
        self.result = Some(ResultStatus {
            message,
            is_error: true,
        });
        self.step = WizardStep::Result {
            path: PathBuf::new(),
        };
    }
}

enum Action {
    Continue,
    Quit,
}

fn event_loop(
    terminal: &mut Terminal<CrosstermBackend<Stdout>>,
    state: &mut FollowupState,
) -> Result<()> {
    loop {
        terminal.draw(|f| draw(f, state))?;

        if event::poll(Duration::from_millis(80))? {
            if let Event::Key(key) = event::read()? {
                if key.kind != KeyEventKind::Press {
                    continue;
                }
                if matches!(handle_key(state, key), Action::Quit) {
                    break;
                }
            }
        }

        state.tick();
    }

    Ok(())
}

fn handle_key(state: &mut FollowupState, key: KeyEvent) -> Action {
    if matches!(state.step, WizardStep::AskContinue) {
        return match key.code {
            KeyCode::Enter | KeyCode::Char('y') | KeyCode::Char('Y') => {
                state.completed_steps.push(CompletedStep {
                    question: "Continue planning?",
                    answer: "yes".into(),
                });
                state.step = WizardStep::AskHasProject;
                Action::Continue
            }
            KeyCode::Char('n') | KeyCode::Char('N') | KeyCode::Esc | KeyCode::Char('q') => {
                Action::Quit
            }
            _ => Action::Continue,
        };
    }

    if matches!(state.step, WizardStep::AskHasProject) {
        return match key.code {
            KeyCode::Char('y') | KeyCode::Char('Y') => {
                state.completed_steps.push(CompletedStep {
                    question: "Specific project?",
                    answer: "yes".into(),
                });
                state.step = WizardStep::EnterPath {
                    input: Input::default(),
                };
                Action::Continue
            }
            KeyCode::Enter | KeyCode::Char('n') | KeyCode::Char('N') | KeyCode::Esc => {
                state.project_name = "untitled".into();
                state.project_path = None;
                state.completed_steps.push(CompletedStep {
                    question: "Specific project?",
                    answer: "no".into(),
                });
                state.start_context_step();
                Action::Continue
            }
            _ => Action::Continue,
        };
    }

    if let WizardStep::EnterPath { input } = &mut state.step {
        return match key.code {
            KeyCode::Enter => {
                let raw = input.value().trim().to_string();
                match expand_project_path(&raw) {
                    Ok(path) => {
                        state.project_path = path;
                        state.project_name = state
                            .project_path
                            .as_deref()
                            .map(project_name_from_path)
                            .unwrap_or_else(|| "untitled".to_string());
                        let answer = state
                            .project_path
                            .as_deref()
                            .map(display_path)
                            .unwrap_or_else(|| "untitled".to_string());
                        state.completed_steps.push(CompletedStep {
                            question: "Project path:",
                            answer,
                        });
                        state.start_context_step();
                    }
                    Err(err) => state.set_error(err.to_string()),
                }
                Action::Continue
            }
            KeyCode::Esc => {
                state.completed_steps.pop();
                state.step = WizardStep::AskHasProject;
                Action::Continue
            }
            _ => {
                let _ = input.handle_event(&Event::Key(key));
                Action::Continue
            }
        };
    }

    if let WizardStep::EnterContext { textarea } = &mut state.step {
        let should_finish = matches!(key.code, KeyCode::Esc)
            || matches!(key.code, KeyCode::Char('d') | KeyCode::Char('D'))
                && key.modifiers.contains(KeyModifiers::CONTROL);
        if should_finish {
            let content = textarea.lines().join("\n");
            state.finish_context(content);
            return Action::Continue;
        }
        let _ = textarea.input(key);
        return Action::Continue;
    }

    match state.step {
        WizardStep::Generating { .. } => Action::Continue,
        WizardStep::Result { .. } => Action::Quit,
        _ => Action::Continue,
    }
}

fn draw(f: &mut Frame, state: &FollowupState) {
    let area = centered_rect(92, 88, f.area());
    let block = Block::bordered().border_style(Style::default().fg(DIM));
    let inner = block.inner(area);
    f.render_widget(block, area);

    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(1),
            Constraint::Length(1),
            Constraint::Min(1),
            Constraint::Length(1),
        ])
        .split(inner);

    f.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled("voime", Style::default().fg(CYAN).add_modifier(Modifier::BOLD)),
            Span::styled(" › ", Style::default().fg(DIM)),
            Span::styled("Plan", Style::default().fg(CYAN).add_modifier(Modifier::BOLD)),
        ])),
        chunks[0],
    );

    f.render_widget(
        Paragraph::new("─".repeat(chunks[1].width as usize)).style(Style::default().fg(DIM)),
        chunks[1],
    );

    let completed_height = state.completed_steps.len() as u16;
    let body_chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([Constraint::Length(completed_height), Constraint::Min(1)])
        .split(chunks[2]);

    if !state.completed_steps.is_empty() {
        let lines: Vec<Line<'static>> = state
            .completed_steps
            .iter()
            .map(|step| {
                Line::from(vec![Span::styled(
                    format!("✓  {:<18} {}", step.question, step.answer),
                    Style::default().fg(DIM),
                )])
            })
            .collect();
        f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), body_chunks[0]);
    }

    draw_active(f, body_chunks[1], state);

    f.render_widget(
        Paragraph::new(active_hint(state)).style(Style::default().fg(DIM)),
        chunks[3],
    );
}

fn draw_active(f: &mut Frame, area: Rect, state: &FollowupState) {
    match &state.step {
        WizardStep::AskContinue => {
            let lines = vec![
                active_header("Continue planning next step? [Y/n]"),
                Line::default(),
                Line::from(vec![
                    Span::styled("Enter", Style::default().fg(CYAN)),
                    Span::styled("  continue   ", Style::default().fg(DIM)),
                    Span::styled("n", Style::default().fg(CYAN)),
                    Span::styled("  skip", Style::default().fg(DIM)),
                ]),
            ];
            f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), area);
        }
        WizardStep::AskHasProject => {
            let lines = vec![
                active_header("Specific project? [y/N]"),
                Line::default(),
                Line::from(vec![
                    Span::styled("y", Style::default().fg(CYAN)),
                    Span::styled("  add path   ", Style::default().fg(DIM)),
                    Span::styled("Enter", Style::default().fg(CYAN)),
                    Span::styled("  untitled", Style::default().fg(DIM)),
                ]),
            ];
            f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), area);
        }
        WizardStep::EnterPath { input } => {
            let chunks = Layout::default()
                .direction(Direction::Vertical)
                .constraints([Constraint::Length(1), Constraint::Length(1), Constraint::Length(3)])
                .split(area);
            f.render_widget(Paragraph::new(active_header("Project path:")), chunks[0]);
            let input_area = chunks[2];
            let widget = Paragraph::new(input.value().to_string())
                .style(Style::default().fg(WHITE))
                .block(Block::bordered().border_style(Style::default().fg(BLUE)));
            f.render_widget(widget, input_area);
            let cursor_x = input_area.x + 1 + input.visual_cursor() as u16;
            let cursor_y = input_area.y + 1;
            f.set_cursor_position((cursor_x, cursor_y));
        }
        WizardStep::EnterContext { textarea } => {
            let chunks = Layout::default()
                .direction(Direction::Vertical)
                .constraints([Constraint::Length(1), Constraint::Length(1), Constraint::Min(3)])
                .split(area);
            f.render_widget(Paragraph::new(active_header("Additional context:")), chunks[0]);
            f.render_widget(textarea, chunks[2]);
        }
        WizardStep::Generating { spinner_frame, events, .. } => {
            let spinner = SPINNER[*spinner_frame % SPINNER.len()];
            let mut lines = vec![
                active_header("Generating plan…"),
                Line::default(),
                Line::from(vec![
                    Span::styled(format!("{spinner} "), Style::default().fg(CYAN)),
                    Span::styled("Agent is exploring…", Style::default().fg(WHITE)),
                ]),
            ];

            // Show the most recent events, newest at the bottom.
            // Reserve ~3 header lines; show as many events as fit (2 lines each).
            let max_visible = (area.height.saturating_sub(4) / 2) as usize;
            let start = events.len().saturating_sub(max_visible.max(1));
            for ev in &events[start..] {
                match ev {
                    AgentEvent::ToolCall { name, args_preview } => {
                        lines.push(Line::default());
                        lines.push(Line::from(vec![
                            Span::styled("→ ", Style::default().fg(CYAN)),
                            Span::styled(name.clone(), Style::default().fg(WHITE).add_modifier(Modifier::BOLD)),
                            Span::styled(format!("  {args_preview}"), Style::default().fg(DIM)),
                        ]));
                    }
                    AgentEvent::ToolResult { result_preview, .. } => {
                        lines.push(Line::from(vec![
                            Span::styled("  ✓ ", Style::default().fg(GREEN)),
                            Span::styled(result_preview.clone(), Style::default().fg(DIM)),
                        ]));
                    }
                }
            }

            f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), area);
        }
        WizardStep::Result { path } => {
            let status = state.result.as_ref();
            let mut lines = vec![active_header("Result")];
            lines.push(Line::default());
            if let Some(status) = status {
                let color = if status.is_error { RED } else { GREEN };
                let prefix = if status.is_error { "✗  Error: " } else { "✓  " };
                lines.push(Line::from(vec![Span::styled(
                    format!("{prefix}{}", status.message),
                    Style::default().fg(color).add_modifier(Modifier::BOLD),
                )]));
            }
            if !path.as_os_str().is_empty() {
                lines.push(Line::default());
                lines.push(Line::from(vec![Span::styled(
                    display_path(path),
                    Style::default().fg(WHITE),
                )]));
            }
            lines.push(Line::default());
            lines.push(Line::from(vec![Span::styled(
                "Press any key to exit",
                Style::default().fg(DIM),
            )]));
            f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: false }), area);
        }
    }
}

fn active_header(label: &str) -> Line<'static> {
    Line::from(vec![
        Span::styled("◆  ", Style::default().fg(BLUE).add_modifier(Modifier::BOLD)),
        Span::styled(label.to_string(), Style::default().fg(BLUE).add_modifier(Modifier::BOLD)),
    ])
}

fn active_hint(state: &FollowupState) -> Line<'static> {
    let text = match state.step {
        WizardStep::AskContinue => "Enter continue · n skip · Esc quit",
        WizardStep::AskHasProject => "y add path · Enter untitled · Esc skip",
        WizardStep::EnterPath { .. } => "Enter confirm · Esc back",
        WizardStep::EnterContext { .. } => "Ctrl-D finish · Esc finish",
        WizardStep::Generating { .. } => "Generating plan…",
        WizardStep::Result { .. } => "Press any key to exit",
    };
    Line::from(Span::styled(text.to_string(), Style::default().fg(DIM)))
}

fn with_terminal<F>(f: F) -> Result<()>
where
    F: FnOnce(&mut Terminal<CrosstermBackend<Stdout>>) -> Result<()>,
{
    enable_raw_mode()?;
    let mut out = stdout();
    if let Err(err) = execute!(out, EnterAlternateScreen) {
        let _ = disable_raw_mode();
        return Err(err.into());
    }
    let terminal = match Terminal::new(CrosstermBackend::new(out)) {
        Ok(terminal) => terminal,
        Err(err) => {
            let _ = disable_raw_mode();
            let _ = execute!(stdout(), LeaveAlternateScreen);
            return Err(err.into());
        }
    };

    let mut guard = TerminalGuard { terminal };
    f(&mut guard.terminal)
}

struct TerminalGuard {
    terminal: Terminal<CrosstermBackend<Stdout>>,
}

impl Drop for TerminalGuard {
    fn drop(&mut self) {
        let _ = disable_raw_mode();
        let _ = execute!(self.terminal.backend_mut(), LeaveAlternateScreen);
        let _ = self.terminal.show_cursor();
    }
}

fn utterances_to_transcript(utterances: &[Utterance]) -> String {
    utterances
        .iter()
        .map(|u| {
            if let Some(speaker) = &u.speaker {
                format!("[{speaker}]: {}", u.text)
            } else {
                u.text.clone()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn expand_project_path(raw: &str) -> Result<Option<PathBuf>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }

    let path = if trimmed == "~" {
        dirs::home_dir().context("cannot find home directory")?
    } else if let Some(rest) = trimmed.strip_prefix("~/") {
        dirs::home_dir()
            .context("cannot find home directory")?
            .join(rest)
    } else {
        PathBuf::from(trimmed)
    };

    if path.is_absolute() {
        Ok(Some(path))
    } else {
        Ok(Some(std::env::current_dir()?.join(path)))
    }
}

fn project_name_from_path(path: &Path) -> String {
    path.file_name()
        .or_else(|| path.components().next_back().map(|c| c.as_os_str()))
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "untitled".to_string())
}

fn summarize_context(context: &str) -> String {
    let trimmed = context.trim();
    if trimmed.is_empty() {
        return "none".to_string();
    }

    let first = trimmed
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or(trimmed)
        .trim();
    let mut chars = first.chars();
    let preview: String = chars.by_ref().take(36).collect();
    if chars.next().is_some() {
        format!("{preview}…")
    } else {
        preview
    }
}

fn save_raw_transcript(
    project_name: &str,
    project_path: Option<&Path>,
    transcript: &str,
    context: &str,
) -> Result<PathBuf> {
    let home = dirs::home_dir().context("cannot find home directory")?;
    let base = home.join(".plans").join(project_name);
    std::fs::create_dir_all(&base)?;
    let date = chrono::Local::now().format("%Y-%m-%d").to_string();
    let path = base.join(format!("{date}-transcript.md"));

    let mut body = String::new();
    if let Some(project_path) = project_path {
        body.push_str(&format!("**Project:** {}\n\n", project_path.display()));
    }
    body.push_str("**Voice transcript:**\n");
    body.push_str(transcript);
    body.push('\n');
    if !context.trim().is_empty() {
        body.push_str("\n**Additional context:**\n");
        body.push_str(context);
        body.push('\n');
    }

    std::fs::write(&path, body)?;
    Ok(path)
}

fn display_path(path: &Path) -> String {
    if let Some(home) = dirs::home_dir() {
        if let Ok(stripped) = path.strip_prefix(&home) {
            let suffix = stripped.display().to_string();
            return if suffix.is_empty() {
                "~".to_string()
            } else {
                format!("~/{suffix}")
            };
        }
    }
    path.display().to_string()
}

fn centered_rect(percent_x: u16, percent_y: u16, area: Rect) -> Rect {
    let margin_v = (100 - percent_y) / 2;
    let margin_h = (100 - percent_x) / 2;
    let vertical = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Percentage(margin_v),
            Constraint::Percentage(percent_y),
            Constraint::Percentage(margin_v),
        ])
        .split(area);
    Layout::default()
        .direction(Direction::Horizontal)
        .constraints([
            Constraint::Percentage(margin_h),
            Constraint::Percentage(percent_x),
            Constraint::Percentage(margin_h),
        ])
        .split(vertical[1])[1]
}
