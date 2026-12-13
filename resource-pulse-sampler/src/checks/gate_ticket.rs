//! One waiting call's ticket, `queue/<arrival>-<pid>`, and the order the gate admits them in.

use std::cmp::Ordering;

use super::checks_state::ChecksWait;
use super::key_value_text::{is_known_format, two_numbers_of_name, value_of, whole_number};

/// The kind of a call that runs alone.
pub(super) const EXCLUSIVE_KIND: &str = "exclusive";
/// Bytes in a MiB, the unit of the gate's needs.
pub(super) const BYTES_PER_MIB: u64 = 1_048_576;

/// What a ticket says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateTicket {
    /// When the call arrived, in microseconds since 1970, from the file's name.
    pub arrival_usec: u64,
    /// The `checks` process that waits, from the file's name.
    pub pid: u32,
    /// Whether it is an `--exclusive` call.
    pub is_exclusive: bool,
    /// Its label.
    pub label: String,
    /// The memory it asks for, in bytes.
    pub needed_memory_bytes: Option<u64>,
    /// Why it waits, as a sentence; `None` while empty, before the gate has looked.
    pub reason: Option<String>,
    /// The same as one word; `None` for a ticket of an earlier gate, which has no `waits_on`.
    pub waits_on: Option<ChecksWait>,
}

/// The arrival and pid a ticket's name holds; `None` for a name that is not a ticket's.
pub fn ticket_name_parts(name: &str) -> Option<(u64, u32)> {
    let (arrival_usec, pid) = two_numbers_of_name(name)?;
    Some((arrival_usec, u32::try_from(pid).ok()?))
}

/// The ticket of the file `name` whose text is `text`; `None` for a name that is not a ticket's,
/// or a file of a format this reader does not know.
pub fn parse_ticket(name: &str, text: &str) -> Option<GateTicket> {
    let (arrival_usec, pid) = ticket_name_parts(name)?;
    if !is_known_format(text) {
        return None;
    }
    let reason = value_of(text, "reason").filter(|reason| !reason.is_empty());
    Some(GateTicket {
        arrival_usec,
        pid,
        is_exclusive: value_of(text, "kind") == Some(EXCLUSIVE_KIND),
        label: value_of(text, "label").unwrap_or_default().to_string(),
        needed_memory_bytes: needed_memory_bytes_of(text),
        reason: reason.map(str::to_string),
        waits_on: value_of(text, "waits_on").map(ChecksWait::from_word),
    })
}

/// The `need_mib` of a ticket's or a run's text, in bytes.
pub(super) fn needed_memory_bytes_of(text: &str) -> Option<u64> {
    let need_mib = whole_number(value_of(text, "need_mib")?)?;
    need_mib.checked_mul(BYTES_PER_MIB)
}

/// The gate's order of admission: `exclusive` calls first, then the earliest arrival, then the
/// lowest pid.
pub fn admission_order(first: &GateTicket, second: &GateTicket) -> Ordering {
    second
        .is_exclusive
        .cmp(&first.is_exclusive)
        .then(first.arrival_usec.cmp(&second.arrival_usec))
        .then(first.pid.cmp(&second.pid))
}

#[cfg(test)]
mod tests;
