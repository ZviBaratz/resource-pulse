//! Whether checks read later are the same checks: the extension's `lib/checksHour.js`
//! (`checksHourAt`, `isSameChecks`), ported, so that the program sends a change exactly when the
//! tests' double does. A message says the hour as it was when it was read, and none is sent while
//! nothing changes, so a reader carries the hour on to the present minute itself: each minute gone
//! by since is one in which a check ran where one is running, and a quiet one where none is.

use super::checks_hour::{MICROSECONDS_PER_MINUTE, QUIET_LETTER, RAN_LETTER};
use super::published_checks::{PublishedChecks, HOUR_CELLS};

/// Microseconds in a minute, as a double: the reader's minutes are worked out in doubles.
const MICROSECONDS_PER_MINUTE_AS_DOUBLE: f64 = MICROSECONDS_PER_MINUTE as f64;

/// The minute a wall-clock time falls in, counted from 1970 (`minuteIndexOfUsec`).
fn minute_index_of_usec(usec: f64) -> f64 {
    (usec / MICROSECONDS_PER_MINUTE_AS_DOUBLE).floor()
}

/// The hour as it stands at `at_usec` (`checksHourAt`): the one published, carried on to that
/// time's minute, [`HOUR_CELLS`] letters, quiet ones before the first published. As published when
/// the time is before the hour's last minute or that minute was not said; `None` when the checks
/// carry no hour.
pub fn checks_hour_at(checks: &PublishedChecks, at_usec: f64) -> Option<String> {
    let hour = checks.hour.as_deref()?;
    let minutes_gone_by = checks
        .hour_last_minute_usec
        .map_or(0.0, |last_minute_usec| {
            (minute_index_of_usec(at_usec) - minute_index_of_usec(last_minute_usec)).max(0.0)
        });
    let letter_since = if checks.running.is_empty() {
        QUIET_LETTER
    } else {
        RAN_LETTER
    };
    let letters_since_count = minutes_gone_by.min(HOUR_CELLS as f64) as usize;
    let letters: Vec<char> = hour
        .chars()
        .chain(std::iter::repeat_n(letter_since, letters_since_count))
        .collect();
    let first_kept = letters.len().saturating_sub(HOUR_CELLS);
    let kept_letters = letters.get(first_kept..).unwrap_or_default();
    let quiet_letters_before = HOUR_CELLS.saturating_sub(kept_letters.len());
    Some(
        std::iter::repeat_n(QUIET_LETTER, quiet_letters_before)
            .chain(kept_letters.iter().copied())
            .collect(),
    )
}

/// Whether `later_checks` are the same as `earlier_checks` once the earlier ones' hour is carried
/// on to the later ones' minute (`isSameChecks`): true when only time has passed. Checks that could
/// not be read (`None`) are the same only as each other.
pub fn is_same_checks(
    earlier_checks: Option<&PublishedChecks>,
    later_checks: Option<&PublishedChecks>,
) -> bool {
    let (Some(earlier_checks), Some(later_checks)) = (earlier_checks, later_checks) else {
        return earlier_checks.is_none() && later_checks.is_none();
    };
    let hour_last_minute_usec = later_checks.hour_last_minute_usec;
    let hour_at_later_minute = |checks: &PublishedChecks| match hour_last_minute_usec {
        Some(last_minute_usec) => checks_hour_at(checks, last_minute_usec),
        None => checks.hour.clone(),
    };
    let earlier_carried_on = PublishedChecks {
        hour: hour_at_later_minute(earlier_checks),
        hour_last_minute_usec,
        ..earlier_checks.clone()
    };
    let later_at_its_minute = PublishedChecks {
        hour: hour_at_later_minute(later_checks),
        ..later_checks.clone()
    };
    earlier_carried_on == later_at_its_minute
}

#[cfg(test)]
mod tests;
