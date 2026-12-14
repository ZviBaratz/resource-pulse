//! The sessions source: one row per Claude session of herdr's snapshot, with the counts and the
//! total over them. Ported from `buildSessionsSource` in the extension's `lib/sessions.js`.

use std::cmp::Ordering;
use std::collections::HashMap;

use super::herdr_snapshot::{ClaudeAgent, HerdrSnapshot};
use super::session_files::ClaudeSessionFile;
use super::session_row::SessionRow;
use super::session_times::SessionActivity;
use super::state_history::{SessionState, SessionStateHistory};
use crate::js_string::js_string_order;

/// What a full sample reads of the sessions besides the snapshot and the session files. Times are
/// in microseconds since the epoch and finite; what is not known is left out.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SessionFacts {
    /// When each session's transcript was last written, by Claude session id.
    pub transcript_mtime_usec_by_session_id: HashMap<String, f64>,
    /// When each pane's Claude process started, by pane id.
    pub process_started_at_usec_by_pane_id: HashMap<String, f64>,
    /// The memory each pane's Claude process holds, by pane id.
    pub memory_bytes_by_pane_id: HashMap<String, f64>,
    /// Each pane's Claude process, by pane id: what a check's chain of parents is matched against
    /// to name the session that queued it. Never published.
    pub process_id_by_pane_id: HashMap<String, u32>,
}

impl SessionFacts {
    /// What is known of the activity of an agent's session, with its session file.
    pub(super) fn activity_of<'a>(
        &self,
        agent: &ClaudeAgent,
        session_file: Option<&'a ClaudeSessionFile>,
    ) -> SessionActivity<'a> {
        SessionActivity {
            session_file,
            transcript_mtime_usec: fact_of(
                &self.transcript_mtime_usec_by_session_id,
                &agent.session_id,
            ),
            process_started_at_usec: fact_of(
                &self.process_started_at_usec_by_pane_id,
                &agent.pane_id,
            ),
        }
    }

    /// The pid of an agent's Claude process, when it is known.
    pub(super) fn process_id_of(&self, agent: &ClaudeAgent) -> Option<u32> {
        agent
            .pane_id
            .as_deref()
            .and_then(|pane_id| self.process_id_by_pane_id.get(pane_id))
            .copied()
    }

    /// The memory of an agent's process, when it is known as a count of bytes.
    pub(super) fn memory_bytes_of(&self, agent: &ClaudeAgent) -> Option<f64> {
        fact_of(&self.memory_bytes_by_pane_id, &agent.pane_id)
            .filter(|memory_bytes| memory_bytes.is_finite() && *memory_bytes >= 0.0)
    }
}

/// The fact of one id; `None` without an id, or a fact for it.
fn fact_of(fact_by_id: &HashMap<String, f64>, id: &Option<String>) -> Option<f64> {
    id.as_deref().and_then(|id| fact_by_id.get(id)).copied()
}

/// Everything a sample gathered. Its times and its interval are at most 2^53 - 1
/// (`Number.MAX_SAFE_INTEGER`): beyond it the JavaScript may spell a time differently, and publishes
/// no interval.
#[derive(Debug, Clone, Copy)]
pub struct SessionsInputs<'a> {
    /// herdr's snapshot.
    pub snapshot: &'a HerdrSnapshot,
    /// Each session's file, by Claude session id; a session without one is read without it.
    pub session_file_by_session_id: &'a HashMap<String, ClaudeSessionFile>,
    /// What the last full sample read.
    pub facts: &'a SessionFacts,
    /// Each session's last hour, by [`super::session_row::session_key_of`].
    pub state_history: &'a SessionStateHistory,
    /// The time idle ages and waits count to, in microseconds since the epoch: the last full
    /// sample's, so that a sample that reads no facts changes no age.
    pub now_usec: u64,
    /// When this sample was taken, in microseconds since the epoch.
    pub sampled_at_usec: u64,
    /// The seconds between samples.
    pub interval_seconds: u64,
}

/// The sessions source.
#[derive(Debug, Clone, PartialEq)]
pub struct SessionsSource {
    /// When it was sampled, in microseconds since the epoch.
    pub sampled_at_usec: u64,
    /// The seconds between samples.
    pub interval_seconds: u64,
    /// Whether herdr answered.
    pub is_herdr_running: bool,
    /// The sum of the memory known; `None` while herdr is not running.
    pub total_memory_bytes: Option<f64>,
    /// One row per Claude session, the largest memory first, then those whose memory is not known;
    /// ties by name.
    pub rows: Vec<SessionRow>,
}

impl SessionsSource {
    /// The source a sample's inputs give (`buildSessionsSource`).
    pub fn of_inputs(inputs: &SessionsInputs) -> Self {
        let mut rows: Vec<SessionRow> = inputs
            .snapshot
            .claude_agents
            .iter()
            .map(|agent| SessionRow::of_agent(agent, inputs))
            .collect();
        rows.sort_by(by_memory_then_name);
        // Summed in the rows' order: doubles added in another order can give another last digit.
        let total_memory_bytes = rows
            .iter()
            .filter_map(|row| row.memory_bytes)
            .fold(0.0, |sum, memory_bytes| sum + memory_bytes);
        Self {
            sampled_at_usec: inputs.sampled_at_usec,
            interval_seconds: inputs.interval_seconds,
            is_herdr_running: true,
            total_memory_bytes: Some(total_memory_bytes),
            rows,
        }
    }

    /// The source while herdr is not running: no session, and the total not known.
    pub fn without_herdr(sampled_at_usec: u64, interval_seconds: u64) -> Self {
        Self {
            sampled_at_usec,
            interval_seconds,
            is_herdr_running: false,
            total_memory_bytes: None,
            rows: Vec::new(),
        }
    }

    /// How many sessions herdr gives `state`.
    pub fn count_of(&self, state: SessionState) -> usize {
        self.rows.iter().filter(|row| row.state == state).count()
    }

    /// How many sessions wait on you, whatever says so.
    pub fn waiting_count(&self) -> usize {
        self.rows.iter().filter(|row| row.is_waiting_on_you).count()
    }
}

/// The order of the rows (`compareRowsByMemoryThenName`): more memory first, memory not known
/// last, ties by name as JavaScript orders text.
fn by_memory_then_name(row: &SessionRow, other_row: &SessionRow) -> Ordering {
    let by_memory = match (row.memory_bytes, other_row.memory_bytes) {
        (Some(memory_bytes), Some(other_memory_bytes)) => other_memory_bytes
            .partial_cmp(&memory_bytes)
            .unwrap_or(Ordering::Equal),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    };
    by_memory.then_with(|| js_string_order(&row.name, &other_row.name))
}

#[cfg(test)]
mod tests;
