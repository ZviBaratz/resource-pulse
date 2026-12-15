//! The published machines read from a JSON value, as `parseChecks` in the extension's
//! `lib/checksProtocol.js` reads a checks object's `machines` (`readMachineList`): for the checks
//! fixture. A field that is missing, or not of its type, is `None` for that field alone; a list that
//! is missing is empty, and an entry of one that is not an object is left out before the list is
//! cut to its most. Every text passes the same guard as a read of the gate.

use serde_json::{Map, Value};

use super::machines_state::{
    MachineRefusal, RemoteRunPhase, CHECKS_MACHINES_MOST_LISTED, CHECKS_MACHINE_JOBS_MOST_LISTED,
};
use super::published_checks::{count_or_null, published_label, published_session_id};
use super::published_machines::{published_optional_label, PublishedMachine, PublishedMachineJob};
use crate::sessions::name_guard::guard_display_name;

/// The machines a checks object's `machines` holds (`readMachineList`).
pub fn published_machines_of_value(machine_list: Option<&Value>) -> Vec<PublishedMachine> {
    objects_of_list(machine_list, CHECKS_MACHINES_MOST_LISTED)
        .map(machine_of)
        .collect()
}

/// The first `most_entries` entries of a list that are objects; none for a value that is no list.
fn objects_of_list(
    list: Option<&Value>,
    most_entries: usize,
) -> impl Iterator<Item = &Map<String, Value>> {
    list.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .take(most_entries)
}

/// One machine.
fn machine_of(machine: &Map<String, Value>) -> PublishedMachine {
    let count_of = |key: &str| finite_number_of(machine.get(key)).and_then(count_or_null);
    PublishedMachine {
        name: published_label(machine.get("name").and_then(Value::as_str)),
        is_answering: machine.get("isAnswering").and_then(Value::as_bool),
        last_answer_at_usec: finite_number_of(machine.get("lastAnswerAtUsec")),
        is_accepting: machine.get("isAccepting").and_then(Value::as_bool),
        refuses_because: machine
            .get("refusesBecause")
            .and_then(Value::as_str)
            .and_then(MachineRefusal::from_word),
        load: non_negative_number_of(machine.get("load")),
        load_limit: non_negative_number_of(machine.get("loadLimit")),
        cpu_count: count_of("cpuCount"),
        available_memory_gib: count_of("availableMemoryGib"),
        slot_count: count_of("slotCount"),
        waiting_count: count_of("waitingCount"),
        jobs: objects_of_list(machine.get("jobs"), CHECKS_MACHINE_JOBS_MOST_LISTED)
            .map(job_of)
            .collect(),
    }
}

/// One job (`readMachineJobList`'s entry).
fn job_of(job: &Map<String, Value>) -> PublishedMachineJob {
    PublishedMachineJob {
        label: published_optional_label(job.get("label").and_then(Value::as_str)),
        project: published_optional_label(job.get("project").and_then(Value::as_str)),
        started_at_usec: finite_number_of(job.get("startedAtUsec")),
        is_sent_by_checks: job.get("isSentByChecks").and_then(Value::as_bool),
        phase: job
            .get("phase")
            .and_then(Value::as_str)
            .and_then(RemoteRunPhase::from_word),
        session_id: job
            .get("sessionId")
            .and_then(Value::as_str)
            .and_then(published_session_id),
        session_name: job
            .get("sessionName")
            .and_then(Value::as_str)
            .map(|name| guard_display_name(name).to_string()),
    }
}

/// A number that is finite (`finiteNumberOrNull`).
fn finite_number_of(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|number| number.is_finite())
}

/// A finite number of zero or more (`nonNegativeNumberOrNull`).
fn non_negative_number_of(value: Option<&Value>) -> Option<f64> {
    finite_number_of(value).filter(|&number| number >= 0.0)
}
