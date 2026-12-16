//! The reader: on each tick it is given, it looks at the gate, and reads it again only when
//! something a reader shows may have changed.
//!
//! - **The look.** The modification times of `queue/` and `runs/`. A folder's time changes when a
//!   file in it is made, removed or replaced, and not when a ticket is touched, which is how a
//!   waiting call says it is still there, about every 10 s. So that touch costs no read.
//! - **A folder changed again within the same clock step** keeps the time it had, as file times
//!   step with the kernel's coarse clock. A folder whose time is within [`FOLDER_TIME_STEP_USEC`]
//!   before the tick is read again at the next tick, so such a change is read late, never missed.
//! - **Two changes leave both folders as they were,** so with no folder changed there are more
//!   looks. A running check ends with no change when its `checks` was killed: each running check's
//!   scope folder is looked at, which goes when its last process does, or, for a run without one
//!   or still starting, its process. And a ticket goes stale, or fresh again, by its time alone:
//!   the queue passes over a ticket untouched for [`STALE_TICKET_AGE_USEC`]. So a ticket's time is
//!   looked at again once it is old enough to have gone stale, and at every tick while it is
//!   stale or ahead of the tick, as after the wall clock was set back; a fresh one touched every
//!   10 s is looked at about once in 50 s.
//! - **Other machines** are looked at on every tick too, by their own two folders
//!   ([`super::machines_reader`]): a change there makes the checks again with the queue as it
//!   was read, and reads nothing of the queue, unless the machines' read could not be made whole.
//! - **The read.** Both folders are listed; a ticket is read when its name is new, and so is the
//!   first one's, whose reason is shown; each record whose name is a run's, as a record can
//!   outlive its run; and the journal's new lines. Each ticket's time is looked at, for the order
//!   passes over a stale one.
//! - **A gate that cannot be read** is not a quiet one. A look at a folder or file of the read that
//!   fails for any reason but the path not being there (a folder whose mode refuses the reader,
//!   say) leaves the read unmade: [`ChecksGateReader::read_failure`] says why, and the checks are
//!   published as checks that could not be read. A path not there is not a failure, as a file can
//!   go between a listing and its read, and a gate with no folders is no gate. The gate is read
//!   again at each tick until a read is whole again, as a folder's mode changed back leaves its
//!   time as it was. So it is with the other machines' two folders and their files
//!   ([`MachinesReader::read_failure`]): one that refuses the reader leaves the whole read unmade,
//!   never a gate with no other machine linked, as the checks carry no word for machines alone
//!   that could not be read.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use super::checks_hour::{checks_hour, RunSpan};
use super::checks_state::{
    Checks, ChecksHold, RunningCheck, WaitingCheck, CHECKS_WAITING_MOST_LISTED,
};
use super::gate_files::GateFiles;
use super::gate_paths::GatePaths;
use super::gate_run::{
    is_process_alive, parse_run, run_liveness, run_name_parts, GateRun, ProcessStart, RunLiveness,
};
use super::gate_ticket::{admission_order, parse_ticket, ticket_name_parts, GateTicket};
use super::journal_tail::JournalTail;
use super::machines_reader::MachinesReader;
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

/// What is looked at, on a tick with no folder changed, to tell that a check still runs: what
/// showed it alive at the read.
#[derive(Debug, Clone, PartialEq, Eq)]
enum RunGuard {
    /// Its scope folder, under the root, which goes when its last process does.
    ScopeFolder(PathBuf),
    /// A process: the run's own, for a run without a scope folder; its `checks`, for one starting.
    Process(ProcessStart),
}

/// A running check, and its guard.
#[derive(Debug, Clone, PartialEq, Eq)]
struct LiveRun {
    run: GateRun,
    guard: RunGuard,
}

/// A ticket read, and what its time said when it was last looked at.
#[derive(Debug, Clone, PartialEq, Eq)]
struct KeptTicket {
    /// What it says; `None` for one of a format this reader leaves alone.
    ticket: Option<GateTicket>,
    /// Its modification time when last looked at; `None` when it could not be.
    modified_usec: Option<u64>,
    /// Whether it was fresh at the last read: whether the checks as read count it.
    was_fresh_at_read: bool,
}

/// The reader, and what it keeps between ticks.
pub struct ChecksGateReader<Files: GateFiles> {
    paths: GatePaths,
    files: Files,
    /// The two folders' times as last read, when neither was within a clock step of its read and
    /// the read was whole.
    seen_folder_times: Option<(Option<u64>, Option<u64>)>,
    /// Each ticket listed and read, by its file's name.
    tickets: HashMap<String, KeptTicket>,
    /// The checks running, as last read.
    live_runs: Vec<LiveRun>,
    journal: JournalTail,
    /// The other machines' part, which looks at `machines/` and `remote-runs/`.
    machines: MachinesReader,
    checks: Checks,
    /// Why the last read could not be made, as [`ChecksGateReader::read_failure`] says it.
    read_failure: Option<String>,
}

/// Whether the gate is there, as its runtime folder and its journal say.
#[derive(Debug, Clone, PartialEq, Eq)]
enum GatePresence {
    /// One of the two is there.
    Installed,
    /// Neither is there: no gate.
    NotThere,
    /// Neither could be looked at, and one for a reason other than not being there: this line says
    /// which, and why.
    Unreadable(String),
}

impl<Files: GateFiles> ChecksGateReader<Files> {
    /// A reader of the gate at `paths`, through `files`, that has read nothing yet.
    pub fn new(paths: GatePaths, files: Files) -> ChecksGateReader<Files> {
        ChecksGateReader {
            paths,
            files,
            seen_folder_times: None,
            tickets: HashMap::new(),
            live_runs: Vec::new(),
            journal: JournalTail::new(),
            machines: MachinesReader::new(),
            checks: Checks::without_gate(),
            read_failure: None,
        }
    }

    /// The checks, as last read. While [`ChecksGateReader::read_failure`] says the last read could
    /// not be made, they are not the gate's and are not to be shown.
    pub fn checks(&self) -> &Checks {
        &self.checks
    }

    /// Why the last read could not be made: the first look at a folder or file of the gate that
    /// failed for a reason other than the path not being there, as the line to log. `None` when the
    /// read was whole, or there is no gate.
    pub fn read_failure(&self) -> Option<&str> {
        self.read_failure.as_deref()
    }

    /// Looks at the gate at `now_usec`, wall-clock microseconds since 1970, and reads it again when
    /// something may have changed.
    pub fn tick(&mut self, now_usec: u64) -> TickOutcome {
        let folder_times = (
            modified_usec_of(&self.files, &self.paths.queue_folder),
            modified_usec_of(&self.files, &self.paths.runs_folder),
        );
        let has_folder_changed = self.seen_folder_times != Some(folder_times);
        let has_queue_changed = has_folder_changed || self.has_changed_unseen(now_usec);
        let have_machines_changed = self.machines.tick(&self.files, &self.paths, now_usec);
        if !has_queue_changed {
            if !have_machines_changed {
                return TickOutcome::Unchanged;
            }
            // A change of machines decides again whether the gate is there: a machine's link
            // makes `machines/`, and the runtime folder with it, before any `checks` call makes
            // the queue's folders, and the runtime folder can go with only `machines/` in it. A
            // read of the machines that could not be made whole is the read's failure, which only
            // a read of the gate keeps.
            let can_take_machines_alone = self.checks.is_gate_installed
                && self.machines.read_failure().is_none()
                && self.gate_presence_now() == GatePresence::Installed;
            if can_take_machines_alone {
                self.checks.machines = self.machines.machines().to_vec();
            } else {
                self.read(now_usec);
            }
            return TickOutcome::Read;
        }
        self.read(now_usec);
        let is_racy = is_within_clock_step(folder_times.0, now_usec)
            || is_within_clock_step(folder_times.1, now_usec);
        // A read that could not be made keeps no folder times, so the next tick reads again.
        let is_read_whole = self.read_failure.is_none();
        self.seen_folder_times = (!is_racy && is_read_whole).then_some(folder_times);
        TickOutcome::Read
    }

    /// The looks of a tick with no folder changed: whether a running check has ended, or a
    /// ticket has gone stale or fresh again.
    fn has_changed_unseen(&mut self, now_usec: u64) -> bool {
        let has_run_ended = self
            .live_runs
            .iter()
            .any(|live_run| self.has_run_ended(live_run));
        has_run_ended || self.has_ticket_freshness_changed(now_usec)
    }

    /// Whether a run read as running has ended, by its guard.
    fn has_run_ended(&self, live_run: &LiveRun) -> bool {
        match &live_run.guard {
            RunGuard::ScopeFolder(scope_path) => {
                self.files.modified_nsec(scope_path) == Err(ReadFailure::NotFound)
            }
            RunGuard::Process(process) => !is_process_alive(&self.files, &self.paths, *process),
        }
    }

    /// Whether a ticket has gone stale, or fresh again, since the last read. A ticket fresh at the
    /// read whose time as last looked at is within [`STALE_TICKET_AGE_USEC`] before `now_usec` is
    /// fresh still, as a touch only moves its time on, so its time is not looked at again. Any
    /// other's is, and kept: so is one whose time is ahead of the tick, as after the wall clock was
    /// set back, when the gate's touches write earlier times.
    fn has_ticket_freshness_changed(&mut self, now_usec: u64) -> bool {
        let files = &self.files;
        let queue_folder = &self.paths.queue_folder;
        for (name, kept) in &mut self.tickets {
            if kept.ticket.is_none() {
                continue;
            }
            let is_surely_fresh = kept.was_fresh_at_read
                && kept.modified_usec <= Some(now_usec)
                && is_fresh_at(kept.modified_usec, now_usec);
            if is_surely_fresh {
                continue;
            }
            kept.modified_usec = modified_usec_of(files, &queue_folder.join(name));
            if is_fresh_at(kept.modified_usec, now_usec) != kept.was_fresh_at_read {
                return true;
            }
        }
        false
    }

    /// Reads the gate again, at `now_usec`. A look that failed for a reason other than the path
    /// not being there is kept as the read's failure, the first one only: the queue's own first,
    /// then the other machines' read at this tick.
    fn read(&mut self, now_usec: u64) {
        match self.gate_presence_now() {
            GatePresence::NotThere => {
                self.forget_gate();
                return;
            }
            GatePresence::Unreadable(failure_line) => {
                self.read_failure = Some(failure_line);
                self.forget_folder_times_unless_read_whole();
                return;
            }
            GatePresence::Installed => {}
        }
        let mut first_failure: Option<String> = None;
        let waiting_tickets = self.read_waiting_tickets(now_usec, &mut first_failure);
        self.live_runs = self.read_live_runs(&mut first_failure);
        // A read of the journal that failed keeps what it gave before, but leaves the read unmade
        // unless the journal is not there.
        let journal_read = self
            .journal
            .read(&self.files, &self.paths.journal_path, now_usec);
        if let Err(failure) = journal_read {
            note_failure(&mut first_failure, failure);
        }
        // The machines' folders that refuse the reader must not look like no machine linked.
        if let Some(machines_failure) = self.machines.read_failure() {
            first_failure.get_or_insert_with(|| machines_failure.to_owned());
        }
        self.checks = self.checks_from(&waiting_tickets, now_usec);
        self.read_failure = first_failure;
        self.forget_folder_times_unless_read_whole();
    }

    /// After a read that could not be made, keeps no folder times, so the next tick reads the gate
    /// again: a mode changed back leaves the folders' times as they were. A read that a change of
    /// machines alone started sets no folder times at the tick, so the read itself forgets them.
    fn forget_folder_times_unless_read_whole(&mut self) {
        if self.read_failure.is_some() {
            self.seen_folder_times = None;
        }
    }

    /// Whether the gate is there: its runtime folder or its journal. The journal is looked at only
    /// when the runtime folder could not be.
    fn gate_presence_now(&self) -> GatePresence {
        let runtime_failure = match self.files.modified_nsec(&self.paths.runtime_folder) {
            Ok(_) => return GatePresence::Installed,
            Err(failure) => failure,
        };
        let journal_failure = match self.files.modified_nsec(&self.paths.journal_path) {
            Ok(_) => return GatePresence::Installed,
            Err(failure) => failure,
        };
        let mut first_failure: Option<String> = None;
        note_failure(&mut first_failure, runtime_failure);
        note_failure(&mut first_failure, journal_failure);
        match first_failure {
            Some(failure_line) => GatePresence::Unreadable(failure_line),
            None => GatePresence::NotThere,
        }
    }

    /// Forgets all that was read: there is no gate.
    fn forget_gate(&mut self) {
        self.tickets.clear();
        self.live_runs.clear();
        self.journal = JournalTail::new();
        self.checks = Checks::without_gate();
        self.read_failure = None;
    }

    /// The tickets of the calls that wait, in the gate's order, each touched within
    /// [`STALE_TICKET_AGE_USEC`]. A ticket is read when its name is new; the first one's is read
    /// again, as its reason may have changed. Every ticket's time is looked at and kept. A look that
    /// failed for a reason other than the path not being there is noted in `first_failure`.
    fn read_waiting_tickets(
        &mut self,
        now_usec: u64,
        first_failure: &mut Option<String>,
    ) -> Vec<GateTicket> {
        let queue_folder = self.paths.queue_folder.clone();
        let ticket_names: HashSet<String> = listed_names(&self.files, &queue_folder, first_failure)
            .into_iter()
            .filter(|name| ticket_name_parts(name).is_some())
            .collect();
        self.tickets.retain(|name, _| ticket_names.contains(name));
        let mut waiting: Vec<(String, GateTicket)> = Vec::new();
        let mut newly_read_names: HashSet<String> = HashSet::new();
        for name in ticket_names {
            let ticket_path = queue_folder.join(&name);
            let modified_usec = match self.files.modified_nsec(&ticket_path) {
                Ok(modified_nsec) => Some(modified_nsec / NANOSECONDS_PER_MICROSECOND),
                Err(failure) => {
                    note_failure(first_failure, failure);
                    None
                }
            };
            if !self.tickets.contains_key(&name) {
                let Some(ticket) = self.read_ticket(&name, &ticket_path, first_failure) else {
                    continue;
                };
                newly_read_names.insert(name.clone());
                let kept = KeptTicket {
                    ticket,
                    modified_usec,
                    was_fresh_at_read: false,
                };
                self.tickets.insert(name.clone(), kept);
            }
            let Some(kept) = self.tickets.get_mut(&name) else {
                continue;
            };
            kept.modified_usec = modified_usec;
            kept.was_fresh_at_read = is_fresh_at(modified_usec, now_usec);
            if let (true, Some(ticket)) = (kept.was_fresh_at_read, &kept.ticket) {
                waiting.push((name, ticket.clone()));
            }
        }
        waiting.sort_by(|(_, first), (_, second)| admission_order(first, second));
        if let Some((first_name, first_ticket)) = waiting.first_mut() {
            if !newly_read_names.contains(first_name.as_str()) {
                let first_path = queue_folder.join(&*first_name);
                let reread = self.read_ticket(first_name, &first_path, first_failure);
                if let Some(Some(reread_ticket)) = reread {
                    *first_ticket = reread_ticket.clone();
                    if let Some(kept) = self.tickets.get_mut(first_name.as_str()) {
                        kept.ticket = Some(reread_ticket);
                    }
                }
            }
        }
        waiting.into_iter().map(|(_, ticket)| ticket).collect()
    }

    /// Reads the ticket `name` at `ticket_path`: `Some(None)` for one this reader leaves alone,
    /// `None` when it could not be read, as when it went since the folder was listed. A failure
    /// other than that is noted in `first_failure`.
    fn read_ticket(
        &self,
        name: &str,
        ticket_path: &Path,
        first_failure: &mut Option<String>,
    ) -> Option<Option<GateTicket>> {
        let text = read_text_noting_failure(&self.files, ticket_path, first_failure)?;
        Some(parse_ticket(name, &text))
    }

    /// The runs alive or starting, the one that started first first, and one whose record does not
    /// say when it started last. Only a file whose name is a run's is read. A look that failed for a
    /// reason other than the path not being there is noted in `first_failure`.
    fn read_live_runs(&self, first_failure: &mut Option<String>) -> Vec<LiveRun> {
        let runs_folder: PathBuf = self.paths.runs_folder.clone();
        let mut live_runs: Vec<LiveRun> = listed_names(&self.files, &runs_folder, first_failure)
            .iter()
            .filter(|name| run_name_parts(name).is_some())
            .filter_map(|name| {
                let run_path = runs_folder.join(name);
                let text = read_text_noting_failure(&self.files, &run_path, first_failure)?;
                let run = parse_run(name, &text)?;
                let guard = self.guard_of(&run, run_liveness(&self.files, &self.paths, &run))?;
                Some(LiveRun { run, guard })
            })
            .collect();
        live_runs.sort_by_key(|live_run| {
            let started_at_usec = live_run.run.started_at_usec;
            (
                started_at_usec.is_none(),
                started_at_usec,
                live_run.run.outer.pid,
            )
        });
        live_runs
    }

    /// What tells, with no folder changed, that `run` still runs: its scope folder when it is
    /// there, else its own process; for a run starting, its `checks`. `None` for a run gone.
    fn guard_of(&self, run: &GateRun, liveness: RunLiveness) -> Option<RunGuard> {
        match liveness {
            RunLiveness::Gone => None,
            RunLiveness::Starting => Some(RunGuard::Process(run.outer)),
            RunLiveness::Alive => {
                let scope_path = run
                    .scope_folder
                    .as_deref()
                    .map(|scope_folder| self.paths.under_fs_root(scope_folder))
                    .filter(|scope_path| self.files.modified_nsec(scope_path).is_ok());
                match (scope_path, run.child) {
                    (Some(scope_path), _) => Some(RunGuard::ScopeFolder(scope_path)),
                    (None, Some(child)) => Some(RunGuard::Process(child)),
                    (None, None) => Some(RunGuard::Process(run.outer)),
                }
            }
        }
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
        let (hour, hour_last_minute_usec) = (Some(hour), Some(hour_last_minute_usec));
        Checks {
            is_gate_installed: true,
            running,
            waiting,
            waiting_count: waiting_tickets.len(),
            hold,
            latest,
            hour,
            hour_last_minute_usec,
            machines: self.machines.machines().to_vec(),
        }
    }
}

/// Whether a folder whose time is `time_usec` may have changed again since, within the same step
/// of the coarse clock as `now_usec`: its time is within [`FOLDER_TIME_STEP_USEC`] before it. A
/// time ahead of the tick, as after the wall clock was set back, is no sign of a change in this
/// clock step.
pub(super) fn is_within_clock_step(time_usec: Option<u64>, now_usec: u64) -> bool {
    time_usec.is_some_and(|time_usec| {
        now_usec >= time_usec && now_usec - time_usec < FOLDER_TIME_STEP_USEC
    })
}

/// The modification time of the file at `path`, in microseconds; `None` when it cannot be looked
/// at.
fn modified_usec_of(files: &impl GateFiles, path: &Path) -> Option<u64> {
    modified_usec_or_failure(files, path).ok()
}

/// The modification time of the file at `path`, in microseconds, or why it could not be looked at.
pub(super) fn modified_usec_or_failure(
    files: &impl GateFiles,
    path: &Path,
) -> Result<u64, ReadFailure> {
    let modified_nsec = files.modified_nsec(path)?;
    Ok(modified_nsec / NANOSECONDS_PER_MICROSECOND)
}

/// Notes a failed look at the gate in `first_failure`, unless one is noted already: a path not
/// there is no failure of the read, as a file can go between a listing and its read.
pub(super) fn note_failure(first_failure: &mut Option<String>, failure: ReadFailure) {
    if let ReadFailure::Other(failure_line) = failure {
        first_failure.get_or_insert(failure_line);
    }
}

/// The names in the folder at `folder_path`; none when it could not be listed, a failure other
/// than its not being there noted in `first_failure`.
pub(super) fn listed_names(
    files: &impl GateFiles,
    folder_path: &Path,
    first_failure: &mut Option<String>,
) -> Vec<String> {
    files.entry_names(folder_path).unwrap_or_else(|failure| {
        note_failure(first_failure, failure);
        Vec::new()
    })
}

/// The whole file at `path`; `None` when it could not be read, a failure other than its not being
/// there noted in `first_failure`.
fn read_text_noting_failure(
    files: &impl GateFiles,
    path: &Path,
    first_failure: &mut Option<String>,
) -> Option<String> {
    files
        .read_to_text(path)
        .map_err(|failure| note_failure(first_failure, failure))
        .ok()
}

/// Whether a ticket last touched at `modified_usec` is fresh at `now_usec`: touched within
/// [`STALE_TICKET_AGE_USEC`]. One whose time is not known is not.
fn is_fresh_at(modified_usec: Option<u64>, now_usec: u64) -> bool {
    modified_usec
        .is_some_and(|modified_usec| now_usec.saturating_sub(modified_usec) < STALE_TICKET_AGE_USEC)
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
