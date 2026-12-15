//! The checks queue as the tile reads it (the extension's `lib/checksProtocol.js`, `Checks`), with
//! the other machines beside it ([`super::machines_state`]), and the gate's own words for what holds
//! a call. Times are wall-clock microseconds since 1970: a
//! message carries when each check arrived or started, never an age.

/// The most waiting checks listed, the first in the gate's order; [`Checks::waiting_count`] counts
/// them all. Defined with the constants both languages hold.
pub use crate::constants::CHECKS_WAITING_MOST_LISTED;

use super::machines_state::Machine;

/// What a waiting call waits on, as the gate's ticket says it in `waits_on`: the first thing in
/// the way, in this order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChecksWait {
    /// A registered window or hold blocks every call.
    Window,
    /// Another call goes first.
    Turn,
    /// An earlier run is still alive, and there is no room beside it.
    Run,
    /// Too little memory is available.
    Memory,
    /// The gate has not looked yet, cannot tell, or said a word this reader does not know.
    Unknown,
}

impl ChecksWait {
    /// The word of a ticket's `waits_on`; [`ChecksWait::Unknown`] for any other.
    pub fn from_word(word: &str) -> ChecksWait {
        match word {
            "window" => ChecksWait::Window,
            "turn" => ChecksWait::Turn,
            "run" => ChecksWait::Run,
            "memory" => ChecksWait::Memory,
            _ => ChecksWait::Unknown,
        }
    }

    /// The word the tile reads (`ChecksWait` in `lib/checksProtocol.js`).
    pub fn word(self) -> &'static str {
        match self {
            ChecksWait::Window => "window",
            ChecksWait::Turn => "turn",
            ChecksWait::Run => "run",
            ChecksWait::Memory => "memory",
            ChecksWait::Unknown => "unknown",
        }
    }
}

/// A check that runs now, or is starting.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunningCheck {
    /// Its label, as the gate wrote it: never a command line. The display-name guard is the
    /// publisher's to apply.
    pub label: String,
    /// Whether it runs alone (`--exclusive`, a measurement).
    pub is_exclusive: bool,
    /// When the gate admitted it; `None` when its record does not say.
    pub started_at_usec: Option<u64>,
    /// The memory it was admitted with; `None` when its record does not say.
    pub needed_memory_bytes: Option<u64>,
    /// The `checks` process that runs it, whose parents lead to the session that called it.
    pub pid: u32,
}

/// A check that waits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WaitingCheck {
    /// As [`RunningCheck::label`].
    pub label: String,
    /// Whether it will run alone.
    pub is_exclusive: bool,
    /// When the call arrived, from its ticket's name: what its wait is counted from.
    pub arrived_at_usec: u64,
    /// The memory it asks for; `None` when its ticket does not say.
    pub needed_memory_bytes: Option<u64>,
    /// The `checks` process that waits.
    pub pid: u32,
}

/// What holds the queue: there whenever nothing runs and checks wait, from the first moment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChecksHold {
    /// Since when the queue has stood still: the later of the end of the last run and the earliest
    /// arrival among the checks still waiting.
    pub since_usec: u64,
    /// What the first check waits on; `None` when its ticket does not say, as an earlier gate's.
    pub waits_on: Option<ChecksWait>,
    /// The gate's own sentence for it; `None` before the gate has looked.
    pub reason: Option<String>,
}

/// The check that ended last, on this machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LatestCheck {
    /// Its label.
    pub label: String,
    /// When it ended.
    pub ended_at_usec: u64,
}

/// The checks queue, as last read.
#[derive(Debug, Clone, PartialEq)]
pub struct Checks {
    /// Whether the gate is installed: its runtime folder or its journal exists.
    pub is_gate_installed: bool,
    /// The checks running, the one that started first first.
    pub running: Vec<RunningCheck>,
    /// The first [`CHECKS_WAITING_MOST_LISTED`] waiting, in the gate's order.
    pub waiting: Vec<WaitingCheck>,
    /// How many wait in all.
    pub waiting_count: usize,
    /// What holds the queue, when nothing runs and checks wait.
    pub hold: Option<ChecksHold>,
    /// The check that ended last.
    pub latest: Option<LatestCheck>,
    /// The last hour, a letter a minute, the oldest first ([`super::checks_hour`]); `None` with
    /// no gate.
    pub hour: Option<String>,
    /// When the last letter's minute starts; `None` with no gate.
    pub hour_last_minute_usec: Option<u64>,
    /// The other machines, by their file's name; none with no gate.
    pub machines: Vec<Machine>,
}

impl Checks {
    /// The checks of a machine with no gate.
    pub fn without_gate() -> Checks {
        Checks {
            is_gate_installed: false,
            running: Vec::new(),
            waiting: Vec::new(),
            waiting_count: 0,
            hold: None,
            latest: None,
            hour: None,
            hour_last_minute_usec: None,
            machines: Vec::new(),
        }
    }

    /// The `checks` processes of every check listed, running or waiting, and of every job on
    /// another machine that one sent: what their sessions are found from.
    pub fn listed_process_ids(&self) -> impl Iterator<Item = u32> + '_ {
        let machine_job_pids = self
            .machines
            .iter()
            .flat_map(|machine| machine.jobs.iter().filter_map(|job| job.pid));
        self.running
            .iter()
            .map(|check| check.pid)
            .chain(self.waiting.iter().map(|check| check.pid))
            .chain(machine_job_pids)
    }
}
