//! The last hour of the queue, a letter a minute (`hour` in the extension's
//! `lib/checksProtocol.js`): a minute in which a check ended, one in which a check ran and none
//! ended, or a quiet one. A minute is the wall clock's, as the strip is drawn against "now".

/// How many minutes the hour holds, defined with the constants both languages hold.
pub use crate::constants::CHECKS_HOUR_CELLS;
use crate::constants::CHECKS_HOUR_LETTERS;

/// The letter of a minute in which nothing ran.
pub const QUIET_LETTER: char = CHECKS_HOUR_LETTERS.quiet;
/// The letter of a minute in which a check ran and none ended.
pub const RAN_LETTER: char = CHECKS_HOUR_LETTERS.ran;
/// The letter of a minute in which a check ended.
pub const ENDED_LETTER: char = CHECKS_HOUR_LETTERS.ended;
/// Microseconds in a minute.
pub const MICROSECONDS_PER_MINUTE: u64 = 60_000_000;

/// When a run ran: from its start to its end, or to now while it runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RunSpan {
    /// When it started, in microseconds since 1970.
    pub start_usec: u64,
    /// When it ended; `None` while it runs.
    pub end_usec: Option<u64>,
}

/// The hour that ends in the minute of `now_usec`, and when that minute starts: a letter for each
/// of the last [`CHECKS_HOUR_CELLS`] minutes, the oldest first.
pub fn checks_hour(now_usec: u64, run_spans: &[RunSpan]) -> (String, u64) {
    let now_minute = now_usec / MICROSECONDS_PER_MINUTE;
    let first_minute = now_minute.saturating_sub(CHECKS_HOUR_CELLS - 1);
    let quiet_minutes_before = (CHECKS_HOUR_CELLS - 1).saturating_sub(now_minute);
    let mut letters: String =
        std::iter::repeat_n(QUIET_LETTER, quiet_minutes_before as usize).collect();
    for minute in first_minute..=now_minute {
        letters.push(letter_of_minute(minute, now_usec, run_spans));
    }
    (letters, now_minute * MICROSECONDS_PER_MINUTE)
}

/// The letter of the minute `minute`, counted from 1970.
fn letter_of_minute(minute: u64, now_usec: u64, run_spans: &[RunSpan]) -> char {
    let minute_start_usec = minute * MICROSECONDS_PER_MINUTE;
    let next_minute_start_usec = minute_start_usec + MICROSECONDS_PER_MINUTE;
    let is_in_minute = |usec: u64| (minute_start_usec..next_minute_start_usec).contains(&usec);
    let has_end = run_spans
        .iter()
        .any(|span| span.end_usec.is_some_and(is_in_minute));
    if has_end {
        return ENDED_LETTER;
    }
    let has_run = run_spans.iter().any(|span| {
        let end_usec = span.end_usec.unwrap_or(now_usec);
        span.start_usec < next_minute_start_usec && end_usec >= minute_start_usec
    });
    if has_run {
        RAN_LETTER
    } else {
        QUIET_LETTER
    }
}

#[cfg(test)]
mod tests;
