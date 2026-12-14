//! The other machines as the bus publishes them: what `parseChecks` in the extension's
//! `lib/checksProtocol.js` makes of a checks object's `machines`, field for field, so that the
//! program's text equals the tests' double's byte for byte.
//!
//! - **A machine's name** is guarded and cut as a check's label is, the redacted name for none.
//! - **A job's label and project** are guarded and cut the same way, but one the machine cannot
//!   give is `None`, never the redacted name: the tile draws such a job as a slot in use.
//! - **At most** [`CHECKS_MACHINES_MOST_LISTED`] machines, and [`CHECKS_MACHINE_JOBS_MOST_LISTED`]
//!   jobs of each, the first.

use super::machines_state::{
    Machine, MachineJob, MachineRefusal, RemoteRunPhase, CHECKS_MACHINES_MOST_LISTED,
    CHECKS_MACHINE_JOBS_MOST_LISTED,
};
use super::published_checks::{
    count_or_null, guarded_and_cut, published_label, published_session_id, CheckSession,
};
use crate::constants::CHECKS_LABEL_MAX_CHARS;
use crate::sessions::name_guard::guard_display_name;

/// One job on another machine, as published (`MachineJob` in the reader).
#[derive(Debug, Clone, PartialEq)]
pub struct PublishedMachineJob {
    /// What runs, guarded and cut; `None` when the machine cannot name it.
    pub label: Option<String>,
    /// The repository it runs in, guarded and cut; `None` when not said.
    pub project: Option<String>,
    /// When it started, by the machine's clock.
    pub started_at_usec: Option<f64>,
    /// Whether a `checks` call sent it.
    pub is_sent_by_checks: Option<bool>,
    /// Where a check sent from here stands.
    pub phase: Option<RemoteRunPhase>,
    /// The session that sent it, as its row's id.
    pub session_id: Option<String>,
    /// That session's name, guarded.
    pub session_name: Option<String>,
}

/// Another machine, as published (`Machine` in the reader).
#[derive(Debug, Clone, PartialEq)]
pub struct PublishedMachine {
    /// Its name, guarded and cut; the redacted name for none.
    pub name: String,
    /// Whether it answers.
    pub is_answering: Option<bool>,
    /// When it last answered, once it no longer does.
    pub last_answer_at_usec: Option<f64>,
    /// Whether it would take a check now.
    pub is_accepting: Option<bool>,
    /// Why it would not.
    pub refuses_because: Option<MachineRefusal>,
    /// Its load, a whole number.
    pub load: Option<f64>,
    /// The load above which it takes no check.
    pub load_limit: Option<f64>,
    /// Its processors.
    pub cpu_count: Option<f64>,
    /// Its available memory in whole GiB.
    pub available_memory_gib: Option<f64>,
    /// How many jobs it runs at once.
    pub slot_count: Option<f64>,
    /// How many jobs wait there for a slot.
    pub waiting_count: Option<f64>,
    /// What runs there, the earliest started first.
    pub jobs: Vec<PublishedMachineJob>,
}

/// The machines a read of the gate gave, each job's session found by `session_of_pid` from the pid
/// of the `checks` process that sent it.
pub fn published_machines(
    machines: &[Machine],
    session_of_pid: &mut impl FnMut(u32) -> Option<CheckSession>,
) -> Vec<PublishedMachine> {
    machines
        .iter()
        .take(CHECKS_MACHINES_MOST_LISTED)
        .map(|machine| published_machine(machine, session_of_pid))
        .collect()
}

/// One machine a read gave.
fn published_machine(
    machine: &Machine,
    session_of_pid: &mut impl FnMut(u32) -> Option<CheckSession>,
) -> PublishedMachine {
    let count_of = |count: Option<u64>| count.and_then(|count| count_or_null(count as f64));
    PublishedMachine {
        name: published_label(Some(&machine.name)),
        is_answering: Some(machine.is_answering),
        last_answer_at_usec: machine.last_answer_at_usec.map(|usec| usec as f64),
        is_accepting: machine.is_accepting,
        refuses_because: machine.refuses_because,
        load: machine.load.map(|load| load as f64),
        load_limit: machine.load_limit,
        cpu_count: count_of(machine.cpu_count),
        available_memory_gib: count_of(machine.available_memory_gib),
        slot_count: count_of(machine.slot_count),
        waiting_count: count_of(machine.waiting_count),
        jobs: machine
            .jobs
            .iter()
            .take(CHECKS_MACHINE_JOBS_MOST_LISTED)
            .map(|job| published_job(job, session_of_pid))
            .collect(),
    }
}

/// One job a read gave, its session found from the process that sent it.
fn published_job(
    job: &MachineJob,
    session_of_pid: &mut impl FnMut(u32) -> Option<CheckSession>,
) -> PublishedMachineJob {
    let session = job.pid.and_then(&mut *session_of_pid);
    PublishedMachineJob {
        label: published_optional_label(job.label.as_deref()),
        project: published_optional_label(job.project.as_deref()),
        started_at_usec: job.started_at_usec.map(|usec| usec as f64),
        is_sent_by_checks: job.is_sent_by_checks,
        phase: job.phase,
        session_id: session
            .as_ref()
            .and_then(|session| published_session_id(&session.id)),
        session_name: session.map(|session| guard_display_name(&session.name).to_string()),
    }
}

/// A job's label or project as published (`readOptionalLabel`): guarded and cut to
/// [`CHECKS_LABEL_MAX_CHARS`]; `None` for an empty one, or none.
pub fn published_optional_label(label: Option<&str>) -> Option<String> {
    label
        .filter(|label| !label.is_empty())
        .map(|label| guarded_and_cut(label, CHECKS_LABEL_MAX_CHARS))
}

#[cfg(test)]
mod tests;
