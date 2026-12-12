//! What Claude Code's session files say: one `<pid>.json` per running session under
//! `~/.claude/sessions`, which Claude Code writes for its own bookkeeping. They carry what herdr
//! does not: when a session's status began, and what a waiting session waits for. Ported from the
//! extension's `lib/claudeSessionFiles.js`.
//!
//! Claude Code documents the folder and not the files' format, so a file is believed only as far as
//! it reads: one that does not parse, or lacks its session, status or process, says nothing. The
//! folder also holds `<pid>.<hash>.key` files, which are never opened ([`is_session_file_name`]).

use serde::de::{IgnoredAny, MapAccess};

use super::json_fields::{parse_json_object, NumberOrNull, ObjectFields, TextOrNull};

/// Where Claude Code keeps its session files, under the home directory.
pub const CLAUDE_SESSIONS_RELATIVE_PATH: &str = ".claude/sessions";
/// The extension of a session file's name, after its pid.
const SESSION_FILE_EXTENSION: &str = ".json";
/// Microseconds in a millisecond.
const MICROSECONDS_PER_MILLISECOND: f64 = 1000.0;
/// The times `statusUpdatedAt` can be, in milliseconds since the epoch: 13 digits, so from 2001
/// to 2286. A time in seconds or microseconds has another number of digits, and reads as not
/// known instead of as an absurd age.
const EARLIEST_STATUS_TIME_MS: f64 = 1e12;
/// The end of those times, not itself one.
const STATUS_TIMES_END_MS: f64 = 1e13;
/// The status of a session that waits for an answer: a permission, a question, a dialog.
const WAITING_STATUS: &str = "waiting";
/// The statuses in which a session does nothing of its own since the status began: `idle`;
/// `shell`, idle with a command still running in the background; and `waiting`. The other one is
/// `busy`.
const RESTING_STATUSES: [&str; 3] = ["idle", "shell", WAITING_STATUS];

/// What one session file says.
#[derive(Debug, Clone, PartialEq)]
pub struct ClaudeSessionFile {
    /// The Claude session id, as herdr's `agent_session.value` carries it.
    pub session_id: String,
    /// The Claude Code process.
    pub pid: u32,
    /// When that process started, in clock ticks after boot: the file is believed only while its
    /// pid names a process with this start time.
    pub start_time_ticks: u64,
    /// The session's working directory, which names its transcript's project directory.
    pub cwd: Option<String>,
    /// busy, idle, shell or waiting, or one a later Claude Code adds.
    pub status: String,
    /// When that status began, in microseconds since the epoch; `None` when not known.
    pub status_since_usec: Option<f64>,
    /// What a waiting session waits for, such as `permission prompt`, as the file says it
    /// (unguarded), never empty; `None` when it does not wait or does not say.
    pub waiting_for: Option<String>,
}

impl ClaudeSessionFile {
    /// Whether the file says the session waits for an answer (`isSessionFileWaiting`).
    pub fn is_waiting(&self) -> bool {
        self.status == WAITING_STATUS
    }

    /// Since when the session does nothing of its own (`restingSinceUsecOf`): when its status
    /// began, when that status is idle, shell or waiting; `None` for a busy session, a status not
    /// known here, or a time not known.
    pub fn resting_since_usec(&self) -> Option<f64> {
        let is_resting = RESTING_STATUSES.contains(&self.status.as_str());
        if is_resting {
            self.status_since_usec
        } else {
            None
        }
    }
}

/// Whether a sessions-folder entry is a session file, by its name (`isSessionFileName`): a pid
/// with no leading zero, then `.json`. Never a key file.
pub fn is_session_file_name(entry_name: &str) -> bool {
    let Some(pid_text) = entry_name.strip_suffix(SESSION_FILE_EXTENSION) else {
        return false;
    };
    let is_all_digits = !pid_text.is_empty() && pid_text.bytes().all(|byte| byte.is_ascii_digit());
    is_all_digits && !pid_text.starts_with('0')
}

/// The fields of a session file the model reads; every other field is skipped.
#[derive(Default)]
struct SessionFileFields {
    session_id: TextOrNull,
    status: TextOrNull,
    pid: NumberOrNull,
    process_start: TextOrNull,
    cwd: TextOrNull,
    status_updated_at: NumberOrNull,
    waiting_for: TextOrNull,
}

impl ObjectFields for SessionFileFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "sessionId" => self.session_id = map.next_value()?,
            "status" => self.status = map.next_value()?,
            "pid" => self.pid = map.next_value()?,
            "procStart" => self.process_start = map.next_value()?,
            "cwd" => self.cwd = map.next_value()?,
            "statusUpdatedAt" => self.status_updated_at = map.next_value()?,
            "waitingFor" => self.waiting_for = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// What a session file's text says (`parseSessionFile`).
///
/// `None` when the text is not a JSON object, or lacks its session id, its status, its pid or its
/// process's start time. `procStart` is digits alone, as Claude Code writes `/proc/<pid>/stat`'s
/// starttime. A pid above `u32::MAX`, or a start time above `u64::MAX`, names no process there can
/// be, and also says nothing: the JavaScript keeps such a file and then finds no process to believe
/// it by. A start time above 2^53, up to `u64::MAX`, is kept exactly, where the JavaScript rounds
/// it to a double; no clock of a running machine comes near 2^53 ticks.
pub fn parse_session_file(text: &str) -> Option<ClaudeSessionFile> {
    let fields = parse_json_object::<SessionFileFields>(text)?;
    let session_id = non_empty_text(fields.session_id)?;
    let status = non_empty_text(fields.status)?;
    let pid = fields.pid.0.filter(|&pid| is_pid(pid)).and_then(pid_of)?;
    let start_time_ticks = fields.process_start.0.as_deref().and_then(start_time_of)?;
    let status_updated_at_ms = fields
        .status_updated_at
        .0
        .filter(|&milliseconds| milliseconds >= 0.0)
        .unwrap_or(0.0);
    let is_status_dated =
        (EARLIEST_STATUS_TIME_MS..STATUS_TIMES_END_MS).contains(&status_updated_at_ms);
    let waiting_for = if status == WAITING_STATUS {
        non_empty_text(fields.waiting_for)
    } else {
        None
    };
    Some(ClaudeSessionFile {
        session_id,
        pid,
        start_time_ticks,
        cwd: fields.cwd.0,
        status,
        status_since_usec: is_status_dated
            .then_some(status_updated_at_ms * MICROSECONDS_PER_MILLISECOND),
        waiting_for,
    })
}

/// The text of a field, when it is text and not empty.
fn non_empty_text(field: TextOrNull) -> Option<String> {
    field.0.filter(|text| !text.is_empty())
}

/// Whether `value` is a pid as `isPid` (`lib/procPid.js`) says: a positive whole number.
fn is_pid(value: f64) -> bool {
    value.fract() == 0.0 && value > 0.0
}

/// A positive whole number as a pid, when a `u32` holds it.
fn pid_of(pid: f64) -> Option<u32> {
    // Whole and positive already, so the comparison is the only bound to check.
    (pid <= f64::from(u32::MAX)).then_some(pid as u32)
}

/// `procStart` read as a start time: digits alone, of a value a `u64` holds.
fn start_time_of(text: &str) -> Option<u64> {
    let is_all_digits = !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());
    if is_all_digits {
        text.parse().ok()
    } else {
        None
    }
}

#[cfg(test)]
mod tests;
