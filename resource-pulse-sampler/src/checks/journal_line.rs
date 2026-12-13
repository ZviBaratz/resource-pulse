//! One line of the gate's journal, `journal.tsv`: tab-separated columns, no header, in the order
//! the gate's guide lists them, and a newer gate's columns after the last. Only what the hour and
//! the last check need is read: a run's start, and its end.

use super::key_value_text::whole_number;

/// The columns read, by their place on the line.
const TIME_COLUMN: usize = 0;
const EVENT_COLUMN: usize = 1;
const LABEL_COLUMN: usize = 3;
const PID_COLUMN: usize = 5;
const RUN_SECONDS_COLUMN: usize = 11;
/// The column that names the machine a run ran on, after `detail`: empty for this machine. A
/// journal of a gate that runs nothing elsewhere has no such column, and every line is this
/// machine's.
const MACHINE_COLUMN: usize = 15;
/// The event of a run's start.
const STARTED_EVENT: &str = "started";
/// The events that end a run that started, one of which is its last line.
const RUN_END_EVENTS: [&str; 5] = ["ended", "run-limit", "starved", "oom-kill", "interrupted"];
/// Microseconds in a second, and the most decimals of a second kept.
const MICROSECONDS_PER_SECOND: u64 = 1_000_000;
const MOST_SECOND_DECIMALS: usize = 6;
/// The length of the time column, `2026-12-13T21:03:32+0200`, and where its parts are.
const TIME_TEXT_LENGTH: usize = 24;
const DATE_SEPARATOR_POSITIONS: [usize; 2] = [4, 7];
const DATE_TIME_SEPARATOR_POSITION: usize = 10;
const TIME_SEPARATOR_POSITIONS: [usize; 2] = [13, 16];
const OFFSET_SIGN_POSITION: usize = 19;
/// Where each number of the time column is, from its first byte to the one after its last.
const YEAR_SPAN: (usize, usize) = (0, 4);
const MONTH_SPAN: (usize, usize) = (5, 7);
const DAY_SPAN: (usize, usize) = (8, 10);
const HOUR_SPAN: (usize, usize) = (11, 13);
const MINUTE_SPAN: (usize, usize) = (14, 16);
const SECOND_SPAN: (usize, usize) = (17, 19);
const OFFSET_HOURS_SPAN: (usize, usize) = (20, 22);
const OFFSET_MINUTES_SPAN: (usize, usize) = (22, 24);
/// The largest hour, minute and second of a time (a leap second is 60), and of an offset's minutes.
const LARGEST_HOUR: i64 = 23;
const LARGEST_MINUTE: i64 = 59;
const LARGEST_SECOND: i64 = 60;
/// Seconds in a minute, an hour and a day.
const SECONDS_PER_MINUTE: i64 = 60;
const SECONDS_PER_HOUR: i64 = 3_600;
const SECONDS_PER_DAY: i64 = 86_400;

/// What a line says of a run on this machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JournalEntry {
    /// A run started.
    Started {
        /// When, in microseconds since 1970.
        time_usec: u64,
        /// Its `checks` process.
        pid: u32,
    },
    /// A run ended.
    Ended {
        /// When, in microseconds since 1970.
        time_usec: u64,
        /// Its `checks` process.
        pid: u32,
        /// How long it ran, as the gate counted it.
        run_usec: u64,
        /// Its label.
        label: String,
    },
}

impl JournalEntry {
    /// When the line was written.
    pub fn time_usec(&self) -> u64 {
        match self {
            JournalEntry::Started { time_usec, .. } | JournalEntry::Ended { time_usec, .. } => {
                *time_usec
            }
        }
    }
}

/// What `line` says of a run on this machine; `None` for any other event, a line of a run on
/// another machine, or one that is not the shape the gate writes. An `interrupted` line ends a run
/// only when it has the run's `run_s`: a call interrupted while it waited has none.
pub fn parse_journal_line(line: &str) -> Option<JournalEntry> {
    let columns: Vec<&str> = line.split('\t').collect();
    let column = |index: usize| columns.get(index).copied().unwrap_or_default();
    if !column(MACHINE_COLUMN).is_empty() {
        return None;
    }
    let event = column(EVENT_COLUMN);
    let time_usec = journal_time_usec(column(TIME_COLUMN))?;
    let pid = u32::try_from(whole_number(column(PID_COLUMN))?).ok()?;
    if event == STARTED_EVENT {
        return Some(JournalEntry::Started { time_usec, pid });
    }
    if !RUN_END_EVENTS.contains(&event) {
        return None;
    }
    Some(JournalEntry::Ended {
        time_usec,
        pid,
        run_usec: decimal_seconds_usec(column(RUN_SECONDS_COLUMN))?,
        label: column(LABEL_COLUMN).to_string(),
    })
}

/// Seconds the gate writes with decimals, `38.353`, in microseconds; `None` for an empty value or
/// any other shape.
fn decimal_seconds_usec(text: &str) -> Option<u64> {
    let (whole_text, decimals_text) = text.split_once('.').unwrap_or((text, ""));
    let whole_seconds = whole_number(whole_text)?;
    let decimals_usec = if decimals_text.is_empty() {
        0
    } else {
        let kept_decimals: String = decimals_text.chars().take(MOST_SECOND_DECIMALS).collect();
        let padded_decimals = format!("{kept_decimals:0<MOST_SECOND_DECIMALS$}");
        // The decimals past the sixth must be digits too.
        whole_number(decimals_text)?;
        whole_number(&padded_decimals)?
    };
    whole_seconds
        .checked_mul(MICROSECONDS_PER_SECOND)?
        .checked_add(decimals_usec)
}

/// The journal's local time with its offset, `2026-12-13T21:03:32+0200`, in microseconds since
/// 1970; `None` for any other shape, or a time before 1970.
pub fn journal_time_usec(text: &str) -> Option<u64> {
    let bytes = text.as_bytes();
    let byte_at = |position: usize| bytes.get(position).copied();
    let is_shape = bytes.len() == TIME_TEXT_LENGTH
        && DATE_SEPARATOR_POSITIONS
            .iter()
            .all(|&p| byte_at(p) == Some(b'-'))
        && byte_at(DATE_TIME_SEPARATOR_POSITION) == Some(b'T')
        && TIME_SEPARATOR_POSITIONS
            .iter()
            .all(|&p| byte_at(p) == Some(b':'))
        && matches!(byte_at(OFFSET_SIGN_POSITION), Some(b'+' | b'-'));
    if !is_shape {
        return None;
    }
    let number_at = |(start, end): (usize, usize)| -> Option<i64> {
        let part = text.get(start..end)?;
        i64::try_from(whole_number(part)?).ok()
    };
    let days = days_from_civil(
        number_at(YEAR_SPAN)?,
        number_at(MONTH_SPAN)?,
        number_at(DAY_SPAN)?,
    )?;
    let (hour, minute, second) = (
        number_at(HOUR_SPAN)?,
        number_at(MINUTE_SPAN)?,
        number_at(SECOND_SPAN)?,
    );
    let (offset_hours, offset_minutes) = (
        number_at(OFFSET_HOURS_SPAN)?,
        number_at(OFFSET_MINUTES_SPAN)?,
    );
    let is_in_range = hour <= LARGEST_HOUR
        && minute <= LARGEST_MINUTE
        && second <= LARGEST_SECOND
        && offset_minutes <= LARGEST_MINUTE;
    if !is_in_range {
        return None;
    }
    let offset_sign = if byte_at(OFFSET_SIGN_POSITION) == Some(b'-') {
        -1
    } else {
        1
    };
    let offset_seconds =
        offset_sign * (offset_hours * SECONDS_PER_HOUR + offset_minutes * SECONDS_PER_MINUTE);
    let local_seconds =
        days * SECONDS_PER_DAY + hour * SECONDS_PER_HOUR + minute * SECONDS_PER_MINUTE + second;
    let utc_seconds = u64::try_from(local_seconds - offset_seconds).ok()?;
    utc_seconds.checked_mul(MICROSECONDS_PER_SECOND)
}

/// Days in a 400-year era of the Gregorian calendar, and from the start of era 0 (0000-03-01) to
/// 1970-01-01.
const DAYS_PER_ERA: i64 = 146_097;
const DAYS_FROM_ERA_ZERO_TO_EPOCH: i64 = 719_468;

/// Days from 1970-01-01 to a date of the proleptic Gregorian calendar, by Howard Hinnant's
/// `days_from_civil`: years are counted from March, so a leap day is the last of its year, and
/// `(153 * m + 2) / 5` is the days before month `m` of such a year. `None` for a month or day out
/// of range.
fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let year_of_era_start = if month <= 2 { year - 1 } else { year };
    let era = year_of_era_start.div_euclid(400);
    let year_of_era = year_of_era_start - era * 400;
    let month_from_march = (month + 9) % 12;
    let day_of_year = (153 * month_from_march + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some(era * DAYS_PER_ERA + day_of_era - DAYS_FROM_ERA_ZERO_TO_EPOCH)
}

#[cfg(test)]
mod tests;
