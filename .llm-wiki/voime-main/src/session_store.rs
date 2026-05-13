//! SQLite-backed session and utterance persistence.
//!
//! Layout: `~/.local/share/voime/voime.db`
//!
//! ## Tables
//!
//! ```sql
//! sessions   (id, started_at, model, mode, llm_enabled)
//! utterances (id, session_id, recorded_at, raw_text, polished_text,
//!             speaker, start_ms, end_ms, confidence, translation_text)
//! ```
//!
//! ## Usage
//!
//! ```rust,ignore
//! let store = SessionStore::open("tiny.en", "stream", false)?;
//! store.insert_utterance("raw whisper out", None, None, None, 0, 1200, 0.91)?;
//! store.insert_utterance("raw text", Some("polished text"), Some("Alice"), None, 1300, 2800, 0.87)?;
//! ```

use anyhow::{Context, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// ── Public types ──────────────────────────────────────────────────────────────

/// A row from the `sessions` table (for read-only list endpoints).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionRow {
    pub id: i64,
    pub started_at: String,
    pub model: String,
    pub mode: String,
    pub llm_enabled: bool,
}

/// A row from the `utterances` table (for read-only list endpoints).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UtteranceRow {
    pub id: i64,
    pub session_id: i64,
    pub recorded_at: String,
    pub raw_text: String,
    pub polished_text: Option<String>,
    pub speaker: Option<String>,
    pub translation_text: Option<String>,
    pub start_ms: i64,
    pub end_ms: i64,
    pub confidence: f64,
}

/// Opened session handle.  One instance per program run.
pub struct SessionStore {
    conn: Connection,
    pub session_id: i64,
}

// ── Public API ────────────────────────────────────────────────────────────────

impl SessionStore {
    /// Open (or create) the database at the default XDG location and start a
    /// new session row.  Runs schema migrations on every open — safe to call
    /// on an existing DB because all DDL uses `IF NOT EXISTS`.
    pub fn open(model: &str, mode: &str, llm_enabled: bool) -> Result<Self> {
        let path = db_path()?;
        open_at(&path, model, mode, llm_enabled)
    }

    /// Insert one utterance into the current session.
    ///
    /// - `raw`         — always the Whisper transcript, never empty.
    /// - `polished`    — `Some(text)` when LLM polish succeeded and the result
    ///                   differs from `raw`; `None` otherwise.
    /// - `speaker`     — `None` when diarization is disabled.
    /// - `translation` — `Some(text)` when LLM translation to English succeeded;
    ///                   `None` when translation was not requested or failed.
    /// - `start_ms` / `end_ms` — segment timestamps relative to session start.
    /// - `conf`        — average segment confidence in `[0, 1]`.
    pub fn insert_utterance(
        &self,
        raw: &str,
        polished: Option<&str>,
        speaker: Option<&str>,
        translation: Option<&str>,
        start_ms: u64,
        end_ms: u64,
        conf: f32,
    ) -> Result<()> {
        let recorded_at = chrono::Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT INTO utterances
               (session_id, recorded_at, raw_text, polished_text,
                speaker, translation_text, start_ms, end_ms, confidence)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    self.session_id,
                    recorded_at,
                    raw,
                    polished,
                    speaker,
                    translation,
                    start_ms as i64,
                    end_ms as i64,
                    f64::from(conf),
                ],
            )
            .context("insert utterance")?;
        Ok(())
    }

    /// List all sessions ordered by `started_at` descending (newest first).
    pub fn list_sessions(&self) -> Result<Vec<SessionRow>> {
        list_sessions_conn(&self.conn)
    }

    /// Return all utterances for `session_id`, ordered by `start_ms` ascending.
    pub fn get_utterances(&self, session_id: i64) -> Result<Vec<UtteranceRow>> {
        get_utterances_conn(&self.conn, session_id)
    }
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/// Resolve `~/.local/share/voime/voime.db`, creating parent dirs if needed.
fn db_path() -> Result<PathBuf> {
    let base = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("voime");
    std::fs::create_dir_all(&base).with_context(|| format!("create dir {}", base.display()))?;
    Ok(base.join("voime.db"))
}

/// Open (or create) the DB at an explicit path.  Used by production code via
/// `open()` and directly by tests for hermetic temp-dir isolation.
pub fn open_at(path: &Path, model: &str, mode: &str, llm_enabled: bool) -> Result<SessionStore> {
    let conn =
        Connection::open(path).with_context(|| format!("open sqlite at {}", path.display()))?;

    // WAL mode: faster concurrent reads, safe on macOS.
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")
        .context("pragma setup")?;

    migrate(&conn).context("schema migration")?;

    let started_at = chrono::Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO sessions (started_at, model, mode, llm_enabled)
         VALUES (?1, ?2, ?3, ?4)",
        params![started_at, model, mode, llm_enabled as i64],
    )
    .context("insert session")?;

    let session_id = conn.last_insert_rowid();
    Ok(SessionStore { conn, session_id })
}

/// Idempotent schema migrations — safe to run on every open.
fn migrate(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sessions (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            started_at  TEXT    NOT NULL,
            model       TEXT    NOT NULL,
            mode        TEXT    NOT NULL,
            llm_enabled INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS utterances (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id    INTEGER NOT NULL REFERENCES sessions(id),
            recorded_at   TEXT    NOT NULL,
            raw_text      TEXT    NOT NULL,
            polished_text TEXT,
            speaker       TEXT,
            start_ms      INTEGER NOT NULL,
            end_ms        INTEGER NOT NULL,
            confidence    REAL    NOT NULL
        );",
    )
    .context("create tables")?;

    // Additive migration: add translation_text column when upgrading existing DBs.
    // SQLite's ALTER TABLE ADD COLUMN does not support IF NOT EXISTS, so we catch
    // the SqliteFailure that fires when the column already exists.
    match conn.execute_batch("ALTER TABLE utterances ADD COLUMN translation_text TEXT;") {
        Ok(_) => {}
        Err(rusqlite::Error::SqliteFailure(_, Some(ref msg)))
            if msg.contains("duplicate column name") => {}
        Err(e) => return Err(e).context("add translation_text column"),
    }

    Ok(())
}

// ── Read-only helpers (no session row created) ─────────────────────────────────

/// Return the default XDG database path (`~/.local/share/voime/voime.db`).
/// Callers can pass this to [`list_sessions_at`] and [`get_utterances_at`].
pub fn default_db_path() -> Result<PathBuf> {
    db_path()
}

/// List all sessions from the DB at `path` without opening a write session.
pub fn list_sessions_at(path: &Path) -> Result<Vec<SessionRow>> {
    let conn = Connection::open(path)
        .with_context(|| format!("open sqlite (read) at {}", path.display()))?;
    list_sessions_conn(&conn)
}

/// Return all utterances for `session_id` from the DB at `path`.
pub fn get_utterances_at(path: &Path, session_id: i64) -> Result<Vec<UtteranceRow>> {
    let conn = Connection::open(path)
        .with_context(|| format!("open sqlite (read) at {}", path.display()))?;
    get_utterances_conn(&conn, session_id)
}

fn list_sessions_conn(conn: &Connection) -> Result<Vec<SessionRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, started_at, model, mode, llm_enabled
           FROM sessions
          ORDER BY started_at DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(SessionRow {
            id: r.get(0)?,
            started_at: r.get(1)?,
            model: r.get(2)?,
            mode: r.get(3)?,
            llm_enabled: r.get::<_, i64>(4)? != 0,
        })
    })?;
    rows.collect::<std::result::Result<Vec<_>, _>>()
        .context("list sessions")
}

fn get_utterances_conn(conn: &Connection, session_id: i64) -> Result<Vec<UtteranceRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, session_id, recorded_at, raw_text, polished_text,
                speaker, translation_text, start_ms, end_ms, confidence
           FROM utterances
          WHERE session_id = ?1
          ORDER BY start_ms ASC",
    )?;
    let rows = stmt.query_map(params![session_id], |r| {
        Ok(UtteranceRow {
            id: r.get(0)?,
            session_id: r.get(1)?,
            recorded_at: r.get(2)?,
            raw_text: r.get(3)?,
            polished_text: r.get(4)?,
            speaker: r.get(5)?,
            translation_text: r.get(6)?,
            start_ms: r.get(7)?,
            end_ms: r.get(8)?,
            confidence: r.get(9)?,
        })
    })?;
    rows.collect::<std::result::Result<Vec<_>, _>>()
        .context("get utterances")
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// Convenience: open a store in a fresh temp directory.
    fn tmp_store(dir: &TempDir) -> SessionStore {
        let path = dir.path().join("voime.db");
        open_at(&path, "tiny.en", "stream", false).expect("open_at failed")
    }

    // T-01 ────────────────────────────────────────────────────────────────────
    #[test]
    fn open_at_creates_file_and_both_tables() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("voime.db");

        open_at(&path, "tiny.en", "stream", false).expect("open_at failed");

        assert!(path.exists(), "db file must be created");

        let conn = Connection::open(&path).unwrap();

        let sessions_cols: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('sessions')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(sessions_cols > 0, "sessions table must have columns");

        let utt_cols: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('utterances')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(utt_cols > 0, "utterances table must have columns");
    }

    // T-02 ────────────────────────────────────────────────────────────────────
    #[test]
    fn open_at_is_idempotent() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("voime.db");

        open_at(&path, "tiny.en", "stream", false).expect("first open failed");
        open_at(&path, "tiny.en", "stream", false).expect("second open must not fail");
    }

    // T-03 ────────────────────────────────────────────────────────────────────
    #[test]
    fn new_session_gets_unique_id() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("voime.db");

        let s1 = open_at(&path, "tiny.en", "stream", false).unwrap();
        let s2 = open_at(&path, "tiny.en", "stream", false).unwrap();

        assert!(s1.session_id > 0, "session id must be positive");
        assert!(s2.session_id > 0, "session id must be positive");
        assert_ne!(s1.session_id, s2.session_id, "ids must differ across opens");
    }

    // T-04 ────────────────────────────────────────────────────────────────────
    #[test]
    fn insert_utterance_raw_only_stored() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance("hello whisper", None, None, None, 0, 1000, 0.9)
            .unwrap();

        let (raw, polished): (String, Option<String>) = store
            .conn
            .query_row(
                "SELECT raw_text, polished_text FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();

        assert_eq!(raw, "hello whisper");
        assert!(
            polished.is_none(),
            "polished_text must be NULL when None passed"
        );
    }

    // T-05 ────────────────────────────────────────────────────────────────────
    #[test]
    fn insert_utterance_polished_stored() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance(
                "raw text here",
                Some("clean polished text"),
                None,
                None,
                0,
                1000,
                0.8,
            )
            .unwrap();

        let (raw, polished): (String, Option<String>) = store
            .conn
            .query_row(
                "SELECT raw_text, polished_text FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();

        assert_eq!(raw, "raw text here");
        assert_eq!(polished.as_deref(), Some("clean polished text"));
    }

    // T-06 ────────────────────────────────────────────────────────────────────
    #[test]
    fn insert_utterance_speaker_stored() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance("hello", None, Some("Alice"), None, 0, 1000, 0.7)
            .unwrap();

        let speaker: Option<String> = store
            .conn
            .query_row(
                "SELECT speaker FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| r.get(0),
            )
            .unwrap();

        assert_eq!(speaker.as_deref(), Some("Alice"));
    }

    // T-07 ────────────────────────────────────────────────────────────────────
    #[test]
    fn insert_utterance_timing_stored() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance("hi", None, None, None, 1500, 3200, 0.95)
            .unwrap();

        let (start, end): (i64, i64) = store
            .conn
            .query_row(
                "SELECT start_ms, end_ms FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();

        assert_eq!(start, 1500);
        assert_eq!(end, 3200);
    }

    // T-08 ────────────────────────────────────────────────────────────────────
    #[test]
    fn insert_utterance_confidence_stored() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance("test", None, None, None, 0, 500, 0.42)
            .unwrap();

        let conf: f64 = store
            .conn
            .query_row(
                "SELECT confidence FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| r.get(0),
            )
            .unwrap();

        // f32 → f64 via SQLite REAL: allow small epsilon
        assert!(
            (conf - 0.42_f64).abs() < 1e-5,
            "confidence round-trip: got {conf}"
        );
    }

    // T-09 ────────────────────────────────────────────────────────────────────
    #[test]
    fn utterance_session_id_matches() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance("words", None, None, None, 0, 800, 0.6)
            .unwrap();

        let sid: i64 = store
            .conn
            .query_row(
                "SELECT session_id FROM utterances WHERE session_id = ?1 LIMIT 1",
                params![store.session_id],
                |r| r.get(0),
            )
            .unwrap();

        assert_eq!(sid, store.session_id);
    }

    // T-10 ────────────────────────────────────────────────────────────────────
    #[test]
    fn multiple_utterances_in_one_session() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        for i in 0..3u64 {
            store
                .insert_utterance(
                    &format!("utterance {i}"),
                    None,
                    None,
                    None,
                    i * 1000,
                    i * 1000 + 900,
                    0.8,
                )
                .unwrap();
        }

        let count: i64 = store
            .conn
            .query_row(
                "SELECT COUNT(*) FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| r.get(0),
            )
            .unwrap();

        assert_eq!(count, 3);
    }

    // T-11 ────────────────────────────────────────────────────────────────────
    #[test]
    fn sessions_table_records_model_mode_llm() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("voime.db");
        let store = open_at(&path, "base.en", "meeting", true).unwrap();

        let (model, mode, llm): (String, String, i64) = store
            .conn
            .query_row(
                "SELECT model, mode, llm_enabled FROM sessions WHERE id = ?1",
                params![store.session_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();

        assert_eq!(model, "base.en");
        assert_eq!(mode, "meeting");
        assert_eq!(llm, 1);
    }

    // T-12 ────────────────────────────────────────────────────────────────────
    #[test]
    fn recorded_at_is_valid_iso8601() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance("something", None, None, None, 0, 400, 0.75)
            .unwrap();

        let recorded_at: String = store
            .conn
            .query_row(
                "SELECT recorded_at FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| r.get(0),
            )
            .unwrap();

        chrono::DateTime::parse_from_rfc3339(&recorded_at).unwrap_or_else(|e| {
            panic!("recorded_at is not valid RFC-3339: {e} — got: {recorded_at}")
        });
    }

    // T-13 ────────────────────────────────────────────────────────────────────
    #[test]
    fn insert_utterance_translation_stored() {
        let dir = TempDir::new().unwrap();
        let store = tmp_store(&dir);

        store
            .insert_utterance(
                "hallo wereld",
                None,
                None,
                Some("hello world"),
                0,
                1000,
                0.9,
            )
            .unwrap();

        let translation: Option<String> = store
            .conn
            .query_row(
                "SELECT translation_text FROM utterances WHERE session_id = ?1",
                params![store.session_id],
                |r| r.get(0),
            )
            .unwrap();

        assert_eq!(
            translation.as_deref(),
            Some("hello world"),
            "translation_text must round-trip through SQLite"
        );
    }

    // T-14 ────────────────────────────────────────────────────────────────────
    #[test]
    fn translation_text_column_migration_is_idempotent() {
        // Open the same DB twice — second open must not fail even though the
        // `translation_text` column already exists after the first migration.
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("voime.db");

        open_at(&path, "tiny.en", "stream", false).expect("first open failed");
        open_at(&path, "tiny.en", "stream", false)
            .expect("second open must not fail (duplicate column handled gracefully)");
    }
}
