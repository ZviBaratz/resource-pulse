//! One other machine's file, `machines/<name>`: one line of JSON, written whole by the gate's link
//! to that machine and by nothing else. A file is left alone unless its `format` is 1 and it has a
//! numeric `checked_at` and a boolean `reachable`; every other value may be `null` or of another
//! type, and is then not known for that field alone. Keys this reader does not know are ignored.

use serde_json::{Map, Value};

use super::machines_state::MachineRefusal;

/// The one format number this reader knows, as the file writes it.
const KNOWN_FORMAT: u64 = 1;
/// A job's `source` when a `checks` call sent it.
const SENT_BY_CHECKS_SOURCE: &str = "checks";
/// A job's `source` when it was started on the machine directly.
const STARTED_THERE_SOURCE: &str = "other";
/// Microseconds in a second.
const MICROSECONDS_PER_SECOND: u64 = 1_000_000;
/// The same as a double, for a time the file gives with a fraction.
const MICROSECONDS_PER_SECOND_AS_DOUBLE: f64 = 1_000_000.0;
/// MiB in a GiB.
const MIB_PER_GIB: f64 = 1024.0;

/// What a machine's file says.
#[derive(Debug, Clone, PartialEq)]
pub struct GateMachine {
    /// Its name: the file's name.
    pub name: String,
    /// When the link last heard from the machine, or last tried to, in microseconds since 1970.
    pub checked_at_usec: u64,
    /// Whether the link holds a connection that gave a good line.
    pub is_reachable: bool,
    /// When the values below arrived, in microseconds since 1970.
    pub state_at_usec: Option<u64>,
    /// Whether it would take a check now.
    pub is_accepting: Option<bool>,
    /// Why it would not.
    pub refuses_because: Option<MachineRefusal>,
    /// Its load over the last minute, as the file gives it: the reader works out the whole number
    /// shown ([`super::shown_load`]), which needs the one shown before.
    pub load_over_last_minute: Option<f64>,
    /// The load above which it takes no check.
    pub load_limit: Option<f64>,
    /// Its processors.
    pub cpu_count: Option<u64>,
    /// Its available memory in whole GiB, rounded down.
    pub available_memory_gib: Option<u64>,
    /// How many jobs it runs at once.
    pub slot_count: Option<u64>,
    /// How many jobs wait there for a slot.
    pub waiting_count: Option<u64>,
    /// One for each slot in use, in the file's order.
    pub jobs: Vec<GateMachineJob>,
}

/// One job of a machine's file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateMachineJob {
    /// What runs; `None` for an empty one, or none: the machine cannot name it.
    pub label: Option<String>,
    /// The repository it runs in; `None` for an empty one, or none.
    pub project: Option<String>,
    /// When it started, by the machine's clock, in microseconds since 1970.
    pub started_at_usec: Option<u64>,
    /// `source` `checks` is true, `other` false; anything else `None`.
    pub is_sent_by_checks: Option<bool>,
    /// The run's id on the machine, when it came from here: what a `remote-runs/` file joins by.
    pub remote_run: Option<String>,
}

/// The machine named `name` whose file's text is `text`; `None` for a file this reader leaves
/// alone: not a JSON object, of another format, or without its `checked_at` or `reachable`.
pub fn parse_machine(name: &str, text: &str) -> Option<GateMachine> {
    let value: Value = serde_json::from_str(text).ok()?;
    let machine = value.as_object()?;
    if machine.get("format").and_then(Value::as_u64) != Some(KNOWN_FORMAT) {
        return None;
    }
    let checked_at_usec = seconds_as_usec(machine.get("checked_at")?)?;
    let is_reachable = machine.get("reachable")?.as_bool()?;
    Some(GateMachine {
        name: name.to_string(),
        checked_at_usec,
        is_reachable,
        state_at_usec: machine.get("state_at").and_then(seconds_as_usec),
        is_accepting: machine.get("accepting").and_then(Value::as_bool),
        refuses_because: machine
            .get("refuses_because")
            .and_then(Value::as_str)
            .and_then(MachineRefusal::from_word),
        load_over_last_minute: non_negative_number_of(machine, "load1"),
        load_limit: non_negative_number_of(machine, "load_limit"),
        cpu_count: machine.get("cpus").and_then(Value::as_u64),
        available_memory_gib: non_negative_number_of(machine, "mem_available_mib")
            .map(|mib| (mib / MIB_PER_GIB).floor() as u64),
        slot_count: machine.get("slots_total").and_then(Value::as_u64),
        waiting_count: machine.get("waiting").and_then(Value::as_u64),
        jobs: machine
            .get("jobs")
            .and_then(Value::as_array)
            .map(|jobs| {
                jobs.iter()
                    .filter_map(Value::as_object)
                    .map(job_of)
                    .collect()
            })
            .unwrap_or_default(),
    })
}

/// One job of the file.
fn job_of(job: &Map<String, Value>) -> GateMachineJob {
    let is_sent_by_checks = match job.get("source").and_then(Value::as_str) {
        Some(SENT_BY_CHECKS_SOURCE) => Some(true),
        Some(STARTED_THERE_SOURCE) => Some(false),
        _ => None,
    };
    GateMachineJob {
        label: non_empty_text_of(job, "label"),
        project: non_empty_text_of(job, "project"),
        started_at_usec: job.get("started_at").and_then(seconds_as_usec),
        is_sent_by_checks,
        remote_run: non_empty_text_of(job, "remote_run"),
    }
}

/// A string value that is not empty.
fn non_empty_text_of(object: &Map<String, Value>, key: &str) -> Option<String> {
    let text = object.get(key)?.as_str()?;
    (!text.is_empty()).then(|| text.to_string())
}

/// A finite number of zero or more.
fn non_negative_number_of(object: &Map<String, Value>, key: &str) -> Option<f64> {
    object
        .get(key)?
        .as_f64()
        .filter(|number| number.is_finite() && *number >= 0.0)
}

/// A time in seconds since 1970, in microseconds: a whole number exactly, a fraction to the
/// microsecond below; `None` for a time before 1970, or one past what microseconds can hold.
fn seconds_as_usec(value: &Value) -> Option<u64> {
    if let Some(whole_seconds) = value.as_u64() {
        return whole_seconds.checked_mul(MICROSECONDS_PER_SECOND);
    }
    let usec = value.as_f64()? * MICROSECONDS_PER_SECOND_AS_DOUBLE;
    // `u64::MAX as f64` rounds up to 2^64, which no u64 holds, so it is itself out of range.
    let is_in_range = usec.is_finite() && usec >= 0.0 && usec < u64::MAX as f64;
    is_in_range.then(|| usec.floor() as u64)
}

#[cfg(test)]
mod tests;
