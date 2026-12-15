//! The checks as the bus publishes them: what `parseChecks` in the extension's
//! `lib/checksProtocol.js` makes of a checks object, field for field, so that the program's text
//! equals the tests' double's byte for byte.
//!
//! - **Every text another program wrote passes the display-name guard first.** A label and the
//!   gate's sentence are guarded whole, then cut to their limit, their last character `…`, so a
//!   credential past the cut still redacts the whole text; an empty label is the redacted name. A
//!   session's name passes the name guard, and a session's id is published only when it is 1 to
//!   [`COCKPIT_SESSION_ID_MAX_CHARS`] characters long. Characters are code points, as the reader's
//!   `[...text]` counts them.
//! - **Numbers are the reader's doubles**: a time or a size read from the gate is written as
//!   JavaScript writes the double it reads back, and a fixture's numbers keep what the reader keeps
//!   of them (a fraction, a time before 1970).

use std::collections::HashMap;

use super::checks_hour::{CHECKS_HOUR_CELLS, ENDED_LETTER, QUIET_LETTER, RAN_LETTER};
use super::checks_state::{
    Checks, ChecksHold, ChecksWait, LatestCheck, CHECKS_WAITING_MOST_LISTED,
};
use super::published_machines::{published_machines, PublishedMachine};
use crate::constants::{
    CHECKS_LABEL_MAX_CHARS, CHECKS_REASON_MAX_CHARS, COCKPIT_REDACTED_NAME,
    COCKPIT_SESSION_ID_MAX_CHARS, CUT_MARK,
};
use crate::js_number::MAX_SAFE_INTEGER;
use crate::js_string::has_at_most_chars;
use crate::sessions::name_guard::{guard_display_name, guard_free_text};

/// How many minutes the hour holds at most (`CHECKS_HOUR_CELLS`), as a count of letters.
pub const HOUR_CELLS: usize = CHECKS_HOUR_CELLS as usize;

/// The Claude Code session a check was started from, as its row in the sessions names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckSession {
    /// The row's id.
    pub id: String,
    /// The row's name.
    pub name: String,
}

/// The sessions a check can be matched to, by the pid of their Claude process.
pub type SessionByProcessId = HashMap<u32, CheckSession>;

/// One check, running or waiting, as published.
#[derive(Debug, Clone, PartialEq)]
pub struct PublishedCheck {
    /// Its label, guarded and cut; the redacted name for none.
    pub label: String,
    /// Whether it runs alone.
    pub is_exclusive: bool,
    /// When it started (`startedAtUsec`, running) or arrived (`arrivedAtUsec`, waiting).
    pub time_usec: Option<f64>,
    /// The memory it asked for.
    pub needed_memory_bytes: Option<f64>,
    /// The session that started it, as its row's id.
    pub session_id: Option<String>,
    /// That session's name, guarded.
    pub session_name: Option<String>,
}

/// What holds the queue, as published.
#[derive(Debug, Clone, PartialEq)]
pub struct PublishedHold {
    /// Since when the queue has stood still.
    pub since_usec: Option<f64>,
    /// What the first check waits on.
    pub waits_on: Option<ChecksWait>,
    /// The gate's own sentence for it, guarded and cut.
    pub reason: Option<String>,
}

/// The check that ended last, as published.
#[derive(Debug, Clone, PartialEq)]
pub struct PublishedLatest {
    /// Its label, guarded and cut.
    pub label: String,
    /// When it ended.
    pub ended_at_usec: Option<f64>,
}

/// The checks object `GetChecks` and `ChecksChanged` carry (`Checks` in the reader).
#[derive(Debug, Clone, PartialEq)]
pub struct PublishedChecks {
    /// Whether the gate is installed.
    pub is_gate_installed: Option<bool>,
    /// The checks running, the one that started first first.
    pub running: Vec<PublishedCheck>,
    /// The first [`CHECKS_WAITING_MOST_LISTED`] waiting, in the gate's order.
    pub waiting: Vec<PublishedCheck>,
    /// How many wait in all.
    pub waiting_count: Option<f64>,
    /// What holds the queue.
    pub hold: Option<PublishedHold>,
    /// The check that ended last.
    pub latest: Option<PublishedLatest>,
    /// The last hour, a letter a minute, the oldest first.
    pub hour: Option<String>,
    /// When the last letter's minute starts.
    pub hour_last_minute_usec: Option<f64>,
    /// The other machines, by name.
    pub machines: Vec<PublishedMachine>,
}

impl PublishedChecks {
    /// The checks a read of the gate gave, each check's session found by `session_of_pid` from the
    /// pid of its `checks` process, and each job a check sent to another machine's the same way.
    pub fn of_gate(
        checks: &Checks,
        mut session_of_pid: impl FnMut(u32) -> Option<CheckSession>,
    ) -> PublishedChecks {
        let mut published_check = |label: &str, is_exclusive, time_usec, memory, pid| {
            let session = session_of_pid(pid);
            PublishedCheck {
                label: published_label(Some(label)),
                is_exclusive,
                time_usec,
                needed_memory_bytes: memory,
                session_id: session.as_ref().and_then(|s| published_session_id(&s.id)),
                session_name: session.map(|s| guard_display_name(&s.name).to_string()),
            }
        };
        let running = checks
            .running
            .iter()
            .map(|check| {
                published_check(
                    &check.label,
                    check.is_exclusive,
                    check.started_at_usec.map(gate_number_as_double),
                    check.needed_memory_bytes.map(gate_number_as_double),
                    check.pid,
                )
            })
            .collect();
        let waiting = checks
            .waiting
            .iter()
            .take(CHECKS_WAITING_MOST_LISTED)
            .map(|check| {
                published_check(
                    &check.label,
                    check.is_exclusive,
                    Some(gate_number_as_double(check.arrived_at_usec)),
                    check.needed_memory_bytes.map(gate_number_as_double),
                    check.pid,
                )
            })
            .collect();
        let machines = published_machines(&checks.machines, &mut session_of_pid);
        PublishedChecks {
            is_gate_installed: Some(checks.is_gate_installed),
            running,
            waiting,
            waiting_count: count_or_null(checks.waiting_count as f64),
            hold: checks.hold.as_ref().map(published_hold),
            latest: checks.latest.as_ref().map(published_latest),
            hour: checks.hour.as_deref().map(published_hour),
            hour_last_minute_usec: checks.hour_last_minute_usec.map(gate_number_as_double),
            machines,
        }
    }
}

/// A whole number the gate gave, as the double the reader reads back from its text.
fn gate_number_as_double(value: u64) -> f64 {
    value as f64
}

/// The hold a read gave, its sentence guarded and cut.
fn published_hold(hold: &ChecksHold) -> PublishedHold {
    PublishedHold {
        since_usec: Some(gate_number_as_double(hold.since_usec)),
        waits_on: hold.waits_on,
        reason: hold.reason.as_deref().map(published_reason),
    }
}

/// The check that ended last, its label guarded and cut.
fn published_latest(latest: &LatestCheck) -> PublishedLatest {
    PublishedLatest {
        label: published_label(Some(&latest.label)),
        ended_at_usec: Some(gate_number_as_double(latest.ended_at_usec)),
    }
}

/// A text of another program's as published (`guardedAndCut`): guarded whole, then cut to
/// `most_characters`, the last of them the cut mark (`…`).
pub fn guarded_and_cut(text: &str, most_characters: usize) -> String {
    let guarded_text = guard_free_text(text);
    if has_at_most_chars(guarded_text, most_characters) {
        return guarded_text.to_string();
    }
    let mut kept_text: String = guarded_text
        .chars()
        .take(most_characters.saturating_sub(1))
        .collect();
    kept_text.push(CUT_MARK);
    kept_text
}

/// A check's label as published (`readLabel`): guarded and cut to [`CHECKS_LABEL_MAX_CHARS`]; the
/// redacted name for an empty one, or none.
pub fn published_label(label: Option<&str>) -> String {
    match label {
        Some(label) if !label.is_empty() => guarded_and_cut(label, CHECKS_LABEL_MAX_CHARS),
        _ => COCKPIT_REDACTED_NAME.to_string(),
    }
}

/// The gate's sentence as published: guarded and cut to [`CHECKS_REASON_MAX_CHARS`].
pub fn published_reason(reason: &str) -> String {
    guarded_and_cut(reason, CHECKS_REASON_MAX_CHARS)
}

/// A session's id as published (`readSessionId`): only one of 1 to
/// [`COCKPIT_SESSION_ID_MAX_CHARS`] characters.
pub fn published_session_id(session_id: &str) -> Option<String> {
    let is_session_id =
        !session_id.is_empty() && has_at_most_chars(session_id, COCKPIT_SESSION_ID_MAX_CHARS);
    is_session_id.then(|| session_id.to_string())
}

/// The hour as published (`readHour`): its newest [`HOUR_CELLS`] letters, each one the reader does
/// not know read as a quiet minute's.
pub fn published_hour(hour: &str) -> String {
    let letters: Vec<char> = hour.chars().collect();
    let first_kept = letters.len().saturating_sub(HOUR_CELLS);
    letters
        .iter()
        .skip(first_kept)
        .map(|&letter| match letter {
            QUIET_LETTER | RAN_LETTER | ENDED_LETTER => letter,
            _ => QUIET_LETTER,
        })
        .collect()
}

/// A count as published (`countOrNull`): a whole number from 0 to [`MAX_SAFE_INTEGER`].
pub fn count_or_null(value: f64) -> Option<f64> {
    let is_count = value.fract() == 0.0 && (0.0..=MAX_SAFE_INTEGER).contains(&value);
    is_count.then_some(value)
}

#[cfg(test)]
mod tests;
