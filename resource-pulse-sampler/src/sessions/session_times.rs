//! How long a session has been idle, ported from the extension's `lib/sessions.js`.
//!
//! Times are microseconds since the epoch as doubles, and an age is computed as the JavaScript
//! computes it, so that a fraction of a microsecond rounds the same way.

use super::session_files::ClaudeSessionFile;

/// Microseconds in a second, where a time is a whole number.
pub(super) const USEC_PER_SECOND: u64 = 1_000_000;
/// Microseconds in a second, where a time is a double.
pub(super) const MICROSECONDS_PER_SECOND: f64 = USEC_PER_SECOND as f64;

/// What is known about a session's activity.
#[derive(Debug, Clone, Copy)]
pub struct SessionActivity<'a> {
    /// The session's file; `None` when it has none.
    pub session_file: Option<&'a ClaudeSessionFile>,
    /// When its transcript was last written; `None` when no transcript was found, or none was
    /// looked for.
    pub transcript_mtime_usec: Option<f64>,
    /// When its process started; `None` when not known.
    pub process_started_at_usec: Option<f64>,
}

/// How long a session has been idle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IdleAge {
    /// Whole seconds, rounded down and at least 0; `None` when no time is known.
    pub idle_seconds: Option<f64>,
    /// Whether it is the age of the session's process, which is only the most it can have been
    /// idle.
    pub is_from_process_age: bool,
}

impl SessionActivity<'_> {
    /// How long the session has been idle at `now_usec` (`idleAgeForSession`).
    ///
    /// Its file says it, for a session that does nothing of its own: since its status began, and not
    /// since its transcript was last written, which a backup or another tool can do to a session
    /// idle for days. For a busy session it is the time since its last output, its transcript's age
    /// (Claude appends to it while it works), or since it became busy where that is later. Without a
    /// file it is the transcript's age, else the age of its process.
    pub fn idle_age_at(&self, now_usec: f64) -> IdleAge {
        let resting_since_usec = self
            .session_file
            .and_then(ClaudeSessionFile::resting_since_usec);
        let status_since_usec = self.session_file.and_then(|file| file.status_since_usec);
        let last_output_usec = [self.transcript_mtime_usec, status_since_usec]
            .into_iter()
            .flatten()
            .reduce(f64::max);
        if let Some(last_active_usec) = resting_since_usec.or(last_output_usec) {
            return IdleAge {
                idle_seconds: Some(seconds_between(last_active_usec, now_usec)),
                is_from_process_age: false,
            };
        }
        IdleAge {
            idle_seconds: self
                .process_started_at_usec
                .map(|started_at_usec| seconds_between(started_at_usec, now_usec)),
            is_from_process_age: self.process_started_at_usec.is_some(),
        }
    }
}

/// Whole seconds from a past time to now, rounded down; 0 for a time in the future
/// (`secondsSince`).
pub(super) fn seconds_between(since_usec: f64, now_usec: f64) -> f64 {
    ((now_usec - since_usec) / MICROSECONDS_PER_SECOND)
        .floor()
        .max(0.0)
}

#[cfg(test)]
mod tests;
