//! The reader: on each tick it is given, it looks at the gate, and reads it again only when
//! something a reader shows may have changed.
//!
//! - **The look.** The modification times of `queue/` and `runs/`. A folder's time changes when a
//!   file in it is made, removed or replaced, and not when a ticket is touched, which is how a
//!   waiting call says it is still there, about every 10 s. So that touch costs no read.
//! - **A folder changed again within the same clock step** keeps the time it had, as file times
//!   step with the kernel's coarse clock. A folder whose time is within [`FOLDER_TIME_STEP_USEC`]
//!   of the tick is read again at the next tick, so such a change is read late, never missed.
//! - **A gate that was killed** changes no folder. So with nothing changed, one more look: each
//!   running check's scope folder, which goes when its last process does (for a run in place, or
//!   one still starting, its process), or, when nothing runs, the first ticket's age, as the queue
//!   passes over a ticket untouched for [`STALE_TICKET_AGE_USEC`].
//! - **The read.** Both folders are listed; a ticket is read when its name is new, and so is the
//!   first one's, whose reason is shown; every run's record is read, there being at most two; and
//!   the journal's new lines. Each ticket's time is looked at, for the order passes over a stale
//!   one.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::checks_hour::{checks_hour, RunSpan};
use super::checks_state::{
    Checks, ChecksHold, RunningCheck, WaitingCheck, CHECKS_WAITING_MOST_LISTED,
};
use super::gate_files::GateFiles;
use super::gate_paths::GatePaths;
use super::gate_run::{is_process_alive, parse_run, run_liveness, GateRun, RunLiveness};
use super::gate_ticket::{admission_order, parse_ticket, ticket_name_parts, GateTicket};
use super::journal_tail::JournalTail;
use crate::ports::ReadFailure;

/// How long a ticket may go untouched before the queue passes over it: its owner is stopped,
/// starved or gone.
pub const STALE_TICKET_AGE_USEC: u64 = 60_000_000;
/// The longest a step of the kernel's coarse clock takes, which file times are set from (a tick of
/// a kernel built for 100 to 1000 a second), twice over.
pub const FOLDER_TIME_STEP_USEC: u64 = 20_000;
/// Nanoseconds in a microsecond.
const NANOSECONDS_PER_MICROSECOND: u64 = 1_000;

/// What a tick did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TickOutcome {
    /// Nothing changed: the checks are as they were.
    Unchanged,
    /// The gate was read again: the checks may differ.
    Read,
}

/// A running check, and what is looked at on a tick with nothing changed to tell it still runs.
#[derive(Debug, Clone, PartialEq, Eq)]
struct LiveRun {
    run: GateRun,
    liveness: RunLiveness,
}

/// The reader, and what it keeps between ticks.
pub struct ChecksGateReader<Files: GateFiles> {
    paths: GatePaths,
    files: Files,
    /// The two folders' times as last read, when neither was within a clock step of its read.
    seen_folder_times: Option<(Option<u64>, Option<u64>)>,
    /// Each ticket read, by its file's name; `None` for one of a format this reader leaves alone.
    tickets: HashMap<String, Option<GateTicket>>,
    /// The name of the first ticket in the order, as last read.
    first_ticket_name: Option<String>,
    /// The checks running, as last read.
    live_runs: Vec<LiveRun>,
    journal: JournalTail,
    checks: Checks,
}

impl<Files: GateFiles> ChecksGateReader<Files> {
    /// A reader of the gate at `paths`, through `files`, that has read nothing yet.
    pub fn new(paths: GatePaths, files: Files) -> ChecksGateReader<Files> {
        ChecksGateReader {
            paths,
            files,
            seen_folder_times: None,
            tickets: HashMap::new(),
            first_ticket_name: None,
            live_runs: Vec::new(),
            journal: JournalTail::new(),
            checks: Checks::without_gate(),
        }
    }

    /// The checks, as last read.
    pub fn checks(&self) -> &Checks {
        &self.checks
    }

    /// Looks at the gate at `now_usec`, wall-clock microseconds since 1970, and reads it again when
    /// something may have changed.
    pub fn tick(&mut self, now_usec: u64) -> TickOutcome {
        let folder_times = (
            self.folder_time_usec(&self.paths.queue_folder),
            self.folder_time_usec(&self.paths.runs_folder),
        );
        let has_folder_changed = self.seen_folder_times != Some(folder_times);
        if !has_folder_changed && !self.has_gone_stale(now_usec) {
            return TickOutcome::Unchanged;
        }
        self.read(now_usec);
        let is_within_clock_step = |time_usec: Option<u64>| {
            time_usec.is_some_and(|time_usec| time_usec + FOLDER_TIME_STEP_USEC > now_usec)
        };
        let is_racy = is_within_clock_step(folder_times.0) || is_within_clock_step(folder_times.1);
        self.seen_folder_times = (!is_racy).then_some(folder_times);
        TickOutcome::Read
    }

    /// A folder's modification time in microseconds; `None` when it cannot be looked at.
    fn folder_time_usec(&self, folder_path: &Path) -> Option<u64> {
        let modified_nsec = self.files.modified_nsec(folder_path).ok()?;
        Some(modified_nsec / NANOSECONDS_PER_MICROSECOND)
    }

    /// The look of a tick with no folder changed: whether a running check has gone, or, when
    /// nothing runs, whether the first ticket has gone stale.
    fn has_gone_stale(&self, now_usec: u64) -> bool {
        if !self.live_runs.is_empty() {
            return self
                .live_runs
                .iter()
                .any(|live_run| self.has_run_ended(live_run));
        }
        let Some(first_ticket_name) = &self.first_ticket_name else {
            return false;
        };
        let ticket_path = self.paths.queue_folder.join(first_ticket_name);
        !self.is_ticket_fresh(&ticket_path, now_usec)
    }

    /// Whether a run read as running has ended: its scope folder is gone, or, for a run without
    /// one or still starting, its process.
    fn has_run_ended(&self, live_run: &LiveRun) -> bool {
        let run = &live_run.run;
        match (live_run.liveness, &run.scope_folder, run.child) {
            (RunLiveness::Alive, Some(scope_folder), _) => {
                let scope_path = self.paths.under_fs_root(scope_folder);
                self.files.modified_nsec(&scope_path) == Err(ReadFailure::NotFound)
            }
            (RunLiveness::Alive, None, Some(child)) => {
                !is_process_alive(&self.files, &self.paths, child)
            }
            _ => !is_process_alive(&self.files, &self.paths, run.outer),
        }
    }

    /// Whether the ticket at `ticket_path` was touched within [`STALE_TICKET_AGE_USEC`] of
    /// `now_usec`. One that cannot be looked at is not.
    fn is_ticket_fresh(&self, ticket_path: &Path, now_usec: u64) -> bool {
        self.files
            .modified_nsec(ticket_path)
            .is_ok_and(|modified_nsec| {
                let modified_usec = modified_nsec / NANOSECONDS_PER_MICROSECOND;
                now_usec.saturating_sub(modified_usec) < STALE_TICKET_AGE_USEC
            })
    }

    /// Reads the gate again, at `now_usec`.
    fn read(&mut self, now_usec: u64) {
        let is_gate_installed = self.files.modified_nsec(&self.paths.runtime_folder).is_ok()
            || self.files.modified_nsec(&self.paths.journal_path).is_ok();
        if !is_gate_installed {
            self.forget_gate();
            return;
        }
        let waiting_tickets = self.read_waiting_tickets(now_usec);
        self.live_runs = self.read_live_runs();
        // A failed read keeps what the journal gave before: it is the best there is to show.
        let _ = self
            .journal
            .read(&self.files, &self.paths.journal_path, now_usec);
        self.checks = self.checks_from(&waiting_tickets, now_usec);
    }

    /// Forgets all that was read: there is no gate.
    fn forget_gate(&mut self) {
        self.tickets.clear();
        self.first_ticket_name = None;
        self.live_runs.clear();
        self.journal = JournalTail::new();
        self.checks = Checks::without_gate();
    }

    /// The tickets of the calls that wait, in the gate's order, each touched within
    /// [`STALE_TICKET_AGE_USEC`]. A ticket is read when its name is new; the first one's is read
    /// again, as its reason may have changed.
    fn read_waiting_tickets(&mut self, now_usec: u64) -> Vec<GateTicket> {
        let queue_folder = self.paths.queue_folder.clone();
        let ticket_names: Vec<String> = self
            .files
            .entry_names(&queue_folder)
            .unwrap_or_default()
            .into_iter()
            .filter(|name| ticket_name_parts(name).is_some())
            .collect();
        self.tickets.retain(|name, _| ticket_names.contains(name));
        let mut waiting: Vec<(String, GateTicket)> = Vec::new();
        let mut newly_read_names: Vec<String> = Vec::new();
        for name in ticket_names {
            let ticket_path = queue_folder.join(&name);
            if !self.is_ticket_fresh(&ticket_path, now_usec) {
                continue;
            }
            if !self.tickets.contains_key(&name) {
                let Some(ticket) = self.read_ticket(&name, &ticket_path) else {
                    continue;
                };
                self.tickets.insert(name.clone(), ticket);
                newly_read_names.push(name.clone());
            }
            if let Some(Some(ticket)) = self.tickets.get(&name) {
                waiting.push((name, ticket.clone()));
            }
        }
        waiting.sort_by(|(_, first), (_, second)| admission_order(first, second));
        self.first_ticket_name = waiting.first().map(|(name, _)| name.clone());
        if let Some((first_name, first_ticket)) = waiting.first_mut() {
            if !newly_read_names.contains(first_name) {
                let first_path = queue_folder.join(&*first_name);
                if let Some(Some(reread_ticket)) = self.read_ticket(first_name, &first_path) {
                    *first_ticket = reread_ticket.clone();
                    self.tickets.insert(first_name.clone(), Some(reread_ticket));
                }
            }
        }
        waiting.into_iter().map(|(_, ticket)| ticket).collect()
    }

    /// Reads the ticket `name` at `ticket_path`: `Some(None)` for one this reader leaves alone,
    /// `None` when it could not be read, as when it went since the folder was listed.
    fn read_ticket(&self, name: &str, ticket_path: &Path) -> Option<Option<GateTicket>> {
        let text = self.files.read_to_text(ticket_path).ok()?;
        Some(parse_ticket(name, &text))
    }

    /// The runs alive or starting, the one that started first first.
    fn read_live_runs(&self) -> Vec<LiveRun> {
        let runs_folder: PathBuf = self.paths.runs_folder.clone();
        let mut live_runs: Vec<LiveRun> = self
            .files
            .entry_names(&runs_folder)
            .unwrap_or_default()
            .iter()
            .filter_map(|name| {
                let text = self.files.read_to_text(&runs_folder.join(name)).ok()?;
                let run = parse_run(name, &text)?;
                let liveness = run_liveness(&self.files, &self.paths, &run);
                (liveness != RunLiveness::Gone).then_some(LiveRun { run, liveness })
            })
            .collect();
        live_runs.sort_by_key(|live_run| (live_run.run.started_at_usec, live_run.run.outer.pid));
        live_runs
    }

    /// The checks of these waiting tickets and the runs and journal as read, at `now_usec`.
    fn checks_from(&self, waiting_tickets: &[GateTicket], now_usec: u64) -> Checks {
        let running: Vec<RunningCheck> = self
            .live_runs
            .iter()
            .map(|LiveRun { run, .. }| RunningCheck {
                label: run.label.clone(),
                is_exclusive: run.is_exclusive,
                started_at_usec: run.started_at_usec,
                needed_memory_bytes: run.needed_memory_bytes,
                pid: run.outer.pid,
            })
            .collect();
        let waiting: Vec<WaitingCheck> = waiting_tickets
            .iter()
            .take(CHECKS_WAITING_MOST_LISTED)
            .map(|ticket| WaitingCheck {
                label: ticket.label.clone(),
                is_exclusive: ticket.is_exclusive,
                arrived_at_usec: ticket.arrival_usec,
                needed_memory_bytes: ticket.needed_memory_bytes,
                pid: ticket.pid,
            })
            .collect();
        let latest = self.journal.latest().cloned();
        let hold = if running.is_empty() {
            hold_of(
                waiting_tickets,
                latest.as_ref().map(|check| check.ended_at_usec),
            )
        } else {
            None
        };
        let live_spans = self.live_runs.iter().filter_map(|live_run| {
            let start_usec = live_run.run.started_at_usec?;
            Some(RunSpan {
                start_usec,
                end_usec: None,
            })
        });
        let run_spans: Vec<RunSpan> = self
            .journal
            .ended_spans()
            .iter()
            .copied()
            .chain(live_spans)
            .collect();
        let (hour, hour_last_minute_usec) = checks_hour(now_usec, &run_spans);
        Checks {
            is_gate_installed: true,
            running,
            waiting,
            waiting_count: waiting_tickets.len(),
            hold,
            latest,
            hour,
            hour_last_minute_usec,
        }
    }
}

/// What holds a queue in which nothing runs: since the later of the last run's end and the
/// earliest arrival still waiting, for what the first ticket says. `None` with nothing waiting.
fn hold_of(waiting_tickets: &[GateTicket], last_end_usec: Option<u64>) -> Option<ChecksHold> {
    let first_ticket = waiting_tickets.first()?;
    let earliest_arrival_usec = waiting_tickets
        .iter()
        .map(|ticket| ticket.arrival_usec)
        .min()?;
    Some(ChecksHold {
        since_usec: earliest_arrival_usec.max(last_end_usec.unwrap_or_default()),
        waits_on: first_ticket.waits_on,
        reason: first_ticket.reason.clone(),
    })
}

#[cfg(test)]
mod tests;
