//! How old what the sessions sampler remembers may get, at the pace the program ticks at.

use super::kept_session_files::PROCESS_CONFIRMATION_MAX_AGE_SECONDS;
use super::pane_processes::PROCESS_INFO_MAX_AGE_SECONDS;
use super::sessions_sampler::SESSION_FACTS_MAX_AGE_SECONDS;
use crate::constants::SAMPLE_INTERVAL_SECONDS;

/// The ages, in microseconds. Each keeps its shipped ratio to the interval between ticks, so that a
/// program made to tick fast samples as the shipped one does, only faster: every third watched
/// sample reads the facts (on battery, every one), and as many samples pass before a process is
/// checked again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SessionsAges {
    /// [`SESSION_FACTS_MAX_AGE_SECONDS`] at the shipped pace.
    pub(super) facts_usec: u64,
    /// [`PROCESS_INFO_MAX_AGE_SECONDS`] at the shipped pace.
    pub(super) process_info_usec: u64,
    /// [`PROCESS_CONFIRMATION_MAX_AGE_SECONDS`] at the shipped pace.
    pub(super) process_confirmation_usec: u64,
}

impl SessionsAges {
    /// The ages of a program that ticks every `tick_interval_usec`: the shipped ones, in seconds,
    /// when that is [`SAMPLE_INTERVAL_SECONDS`].
    pub fn at_tick_interval(tick_interval_usec: u64) -> SessionsAges {
        let scaled = |shipped_seconds: u64| {
            shipped_seconds.saturating_mul(tick_interval_usec) / SAMPLE_INTERVAL_SECONDS
        };
        SessionsAges {
            facts_usec: scaled(SESSION_FACTS_MAX_AGE_SECONDS),
            process_info_usec: scaled(PROCESS_INFO_MAX_AGE_SECONDS),
            process_confirmation_usec: scaled(PROCESS_CONFIRMATION_MAX_AGE_SECONDS),
        }
    }
}

#[cfg(test)]
mod tests;
