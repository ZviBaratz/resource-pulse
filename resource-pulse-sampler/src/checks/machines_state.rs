//! Other machines as the tile reads them (the extension's `lib/checksProtocol.js`, `Machine` and
//! `MachineJob`): what each runs, whether it answers and whether it would take a check, worked out
//! from the gate's `machines/` and `remote-runs/` files ([`super::machines_reader`]). Its figures
//! are already as coarse as they are published, so a machine that answers with nothing new reads
//! the same.

/// The most other machines listed, the first by their file's name. Defined with the constants
/// both languages hold.
pub use crate::constants::CHECKS_MACHINES_MOST_LISTED;
/// The most jobs listed for one machine, the earliest started first.
pub use crate::constants::CHECKS_MACHINE_JOBS_MOST_LISTED;

/// Why a machine would take no check now, as its file's `refuses_because` says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MachineRefusal {
    /// Every slot is in use.
    Slots,
    /// Its load is above its limit.
    Load,
    /// Too little of its memory is available.
    Memory,
}

impl MachineRefusal {
    /// Every refusal, in the order the reader lists them.
    pub const ALL: [MachineRefusal; 3] = [
        MachineRefusal::Slots,
        MachineRefusal::Load,
        MachineRefusal::Memory,
    ];

    /// The refusal a word names; `None` for a word this reader does not know.
    pub fn from_word(word: &str) -> Option<MachineRefusal> {
        MachineRefusal::ALL
            .into_iter()
            .find(|refusal| refusal.word() == word)
    }

    /// The word the tile reads (`MachineRefusal` in `lib/checksProtocol.js`), the file's own.
    pub fn word(self) -> &'static str {
        match self {
            MachineRefusal::Slots => "slots",
            MachineRefusal::Load => "load",
            MachineRefusal::Memory => "memory",
        }
    }
}

/// Where a check sent to another machine stands, as its `remote-runs/` file's `phase` says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteRunPhase {
    /// Its checkout is being sent.
    Sending,
    /// The machine is getting it ready to run.
    Preparing,
    /// It runs.
    Running,
    /// The connection to the machine dropped, and is being made again.
    Reconnecting,
}

impl RemoteRunPhase {
    /// Every phase, in the order the reader lists them.
    pub const ALL: [RemoteRunPhase; 4] = [
        RemoteRunPhase::Sending,
        RemoteRunPhase::Preparing,
        RemoteRunPhase::Running,
        RemoteRunPhase::Reconnecting,
    ];

    /// The phase a word names; `None` for a word this reader does not know.
    pub fn from_word(word: &str) -> Option<RemoteRunPhase> {
        RemoteRunPhase::ALL
            .into_iter()
            .find(|phase| phase.word() == word)
    }

    /// The word the tile reads (`RemoteRunPhase` in `lib/checksProtocol.js`), the file's own.
    pub fn word(self) -> &'static str {
        match self {
            RemoteRunPhase::Sending => "sending",
            RemoteRunPhase::Preparing => "preparing",
            RemoteRunPhase::Running => "running",
            RemoteRunPhase::Reconnecting => "reconnecting",
        }
    }
}

/// A job that runs on another machine: one of its slots in use, or a check sent there that has no
/// slot yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MachineJob {
    /// What runs, as the machine names it; `None` when it cannot. Never a command line. The
    /// display-name guard is the publisher's to apply.
    pub label: Option<String>,
    /// The repository it runs in; `None` when not said.
    pub project: Option<String>,
    /// When it started, by the machine's clock, in microseconds since 1970.
    pub started_at_usec: Option<u64>,
    /// Whether a `checks` call sent it (`source` `checks`), or it was started there directly
    /// (`other`); `None` when not said.
    pub is_sent_by_checks: Option<bool>,
    /// Where a check sent from here stands; `None` for a job no live `remote-runs/` file joins.
    pub phase: Option<RemoteRunPhase>,
    /// The `checks` process here that sent it, whose parents lead to the session that called it;
    /// `None` for a job no live `remote-runs/` file joins.
    pub pid: Option<u32>,
}

/// Another machine, as last read.
#[derive(Debug, Clone, PartialEq)]
pub struct Machine {
    /// Its name: its file's name, the machine's ssh name.
    pub name: String,
    /// Whether it answers: its link holds a connection that gave a good line, heard from within
    /// [`super::machines_reader::MACHINE_SILENCE_AGE_USEC`].
    pub is_answering: bool,
    /// When the values below arrived, in microseconds since 1970, once it no longer answers;
    /// `None` while it does, so that the minute's heartbeat changes nothing.
    pub last_answer_at_usec: Option<u64>,
    /// Whether it would take a check now.
    pub is_accepting: Option<bool>,
    /// Why it would not.
    pub refuses_because: Option<MachineRefusal>,
    /// Its load over the last minute as a whole number: rounded, and held while the load sits near
    /// a half ([`super::shown_load`]).
    pub load: Option<u64>,
    /// The load above which it takes no check, as its file gives it.
    pub load_limit: Option<f64>,
    /// Its processors.
    pub cpu_count: Option<u64>,
    /// Its available memory in whole GiB, rounded down.
    pub available_memory_gib: Option<u64>,
    /// How many jobs it runs at once.
    pub slot_count: Option<u64>,
    /// How many jobs wait there for a slot.
    pub waiting_count: Option<u64>,
    /// What runs there, the earliest started first, a job whose start is not known last.
    pub jobs: Vec<MachineJob>,
}

#[cfg(test)]
mod tests;
