//! How much memory a process holds, read from its `/proc/<pid>/status` (`memoryBytesFromProcStatus`
//! in the extension's `lib/sessions.js`).

use std::iter;

use crate::parsers::{
    is_js_line_terminator, is_js_whitespace, skip_whitespace_run, take_digit_run, BYTES_PER_KIB,
};

/// The name of the line that says how much of the process is in memory.
const RESIDENT_LINE_NAME: &str = "VmRSS:";
/// The name of the line that says how much of it is swapped out.
const SWAPPED_LINE_NAME: &str = "VmSwap:";
/// The unit of both lines.
const KIB_UNIT: &str = "kB";

/// The process's resident memory plus what is swapped out, when the text says, in bytes; `None`
/// when it does not give the resident memory.
pub fn memory_bytes_from_proc_status(text: &str) -> Option<f64> {
    let resident_kib = kib_from_status_line(text, RESIDENT_LINE_NAME)?;
    let swapped_kib = kib_from_status_line(text, SWAPPED_LINE_NAME).unwrap_or(0.0);
    Some((resident_kib + swapped_kib) * BYTES_PER_KIB as f64)
}

/// The count of the first line `line_name` starts that reads as a count of kibibytes
/// (`/^<line name>\s+(\d+)\s*kB\s*$/m`).
fn kib_from_status_line(text: &str, line_name: &str) -> Option<f64> {
    line_starts(text)
        .filter_map(|line_onwards| line_onwards.strip_prefix(line_name))
        .find_map(kib_after_line_name)
}

/// The rest of the text from the start of each of its lines.
fn line_starts(text: &str) -> impl Iterator<Item = &str> {
    iter::successors(Some(text), |line_onwards| {
        line_onwards
            .split_once(is_js_line_terminator)
            .map(|(_, next_line_onwards)| next_line_onwards)
    })
}

/// The count of kibibytes a line gives after its name.
fn kib_after_line_name(after_name: &str) -> Option<f64> {
    let count_onwards = skip_whitespace_run(after_name)?;
    let after_count = take_digit_run(count_onwards).rest;
    let after_unit = after_count
        .trim_start_matches(is_js_whitespace)
        .strip_prefix(KIB_UNIT)?;
    let after_space = after_unit.trim_start_matches(is_js_whitespace);
    let is_line_ended = after_space.is_empty()
        || after_unit
            .strip_suffix(after_space)
            .is_some_and(|space| space.contains(is_js_line_terminator));
    if !is_line_ended {
        return None;
    }
    // No digit at all is no number, so the parse gives none.
    count_onwards.strip_suffix(after_count)?.parse().ok()
}

#[cfg(test)]
mod tests;
