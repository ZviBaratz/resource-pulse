//! The other machines' part of the reader: on each tick it is given, it looks at the gate's
//! `machines/` and `remote-runs/` folders, and reads them again only when one changed.
//!
//! - **The look.** The two folders' modification times, with the gate reader's rule for a change
//!   within one step of the coarse clock ([`super::gate_reader::FOLDER_TIME_STEP_USEC`]). A
//!   machine's link replaces its file whole on every good line, about every 10 s, so a machine that
//!   answers changes its folder that often: the file is read again then, and the machines worked
//!   out from it are as coarse as they are published, so a line with nothing new in it reads the
//!   same. A machine's load is kept as the file gives it, and shown as a whole number held near a
//!   half ([`super::shown_load`]): each machine's is worked out from the number it showed at the
//!   last whole read, found by its name, so a load that sits at a half does not change the checks
//!   at every line.
//! - **With neither folder changed** a machine can still go silent, by its age alone, and a run
//!   sent to a machine can still end, when its `checks` is killed. So each live remote run's
//!   process is looked at, and each machine's silence is worked out from the `checked_at` kept at
//!   the read, with no call.
//! - **The read.** Both folders are listed; in `machines/` the names a link gives a machine's file
//!   (`is_machine_file_name`) are read in name order, at most [`MACHINE_FILE_MOST_BYTES`] of
//!   each, until [`CHECKS_MACHINES_MOST_LISTED`] could be read or [`MACHINE_FILES_MOST_READ`]
//!   were tried; in `remote-runs/` each name that is a run's, at most
//!   [`REMOTE_RUN_FILE_MOST_BYTES`] of it, with its process's `stat` line. A folder that is not
//!   there holds nothing, and is not listed.
//! - **A folder that cannot be read** is never read as holding fewer machines. A look at either
//!   folder, or at a file the read reads, that fails for any reason but the path not being there
//!   (a folder whose mode refuses the reader, say) is kept as [`MachinesReader::read_failure`],
//!   which leaves the gate reader's read unmade, never a gate with no other machine linked. The
//!   machines stay as last read whole, so each one's load is held as before once a read is whole
//!   again. The two folders are read again at each tick until it is, as a folder's mode changed
//!   back leaves its time as it was.
//! - **The join.** A live remote run naming machine M and run R is the job of M's file whose
//!   `remote_run` is R, which then gains the run's phase and its `checks` process. With no such
//!   job the run is one more job of M's, made from the run. A run whose machine has no file is not
//!   shown: the tile draws one part for each file.

use std::path::Path;

use super::gate_files::{GateFiles, SpanStart};
use super::gate_machine::{parse_machine, GateMachine};
use super::gate_paths::GatePaths;
use super::gate_reader::{
    is_within_clock_step, listed_names, modified_usec_or_failure, note_failure,
};
use super::gate_remote_run::{parse_remote_run, GateRemoteRun};
use super::gate_run::{is_process_alive, run_name_parts};
use super::machines_state::{Machine, MachineJob, CHECKS_MACHINES_MOST_LISTED};
use super::shown_load::shown_whole_load;
use crate::ports::ReadFailure;

/// How long a machine may go unheard before it is silent: its link hears from it at least once a
/// minute while it answers, so 150 s is two lines missed and some.
pub const MACHINE_SILENCE_AGE_USEC: u64 = 150_000_000;
/// The most bytes of a machine's file read: twice the 8192 bytes at which the link drops a line it
/// is sent. A longer file is left alone.
pub const MACHINE_FILE_MOST_BYTES: u64 = 16_384;
/// The most machine files tried at a read, the first by name: twice as many as are published, so a
/// file left alone does not hide a good one after it, and a folder of many files costs a bounded
/// read.
pub const MACHINE_FILES_MOST_READ: usize = 2 * CHECKS_MACHINES_MOST_LISTED;
/// The most bytes of a remote run's file read: a dozen short lines and a checkout's path, with
/// room to spare. A longer file is left alone.
pub const REMOTE_RUN_FILE_MOST_BYTES: u64 = 8_192;
/// The longest name a link gives a machine's file, in bytes: its machine's ssh name.
const MACHINE_NAME_MOST_BYTES: usize = 64;
/// The bytes a machine's name may hold after its first, beside ASCII letters and digits.
const MACHINE_NAME_PUNCTUATION: &[u8] = b"._-";

/// The other machines' part of the reader, and what it keeps between ticks.
#[derive(Debug, Default)]
pub struct MachinesReader {
    /// The two folders' times as last read, when neither was within a clock step of its read and
    /// the read was whole.
    seen_folder_times: Option<(Option<u64>, Option<u64>)>,
    /// Each machine's file as last read, by name.
    machine_files: Vec<GateMachine>,
    /// The remote runs whose `checks` lived at the last look, by their process.
    live_remote_runs: Vec<GateRemoteRun>,
    /// The machines, as last worked out from a whole read: one for each of
    /// [`Self::machine_files`], in its order, while the last read was whole. Each one's load is the
    /// number the next whole read holds that machine's load against.
    machines: Vec<Machine>,
    /// Why the last read could not be made whole, as [`MachinesReader::read_failure`] says it.
    read_failure: Option<String>,
}

impl MachinesReader {
    /// A reader that has read nothing yet.
    pub fn new() -> MachinesReader {
        MachinesReader::default()
    }

    /// The machines, as last worked out from a whole read. While [`MachinesReader::read_failure`]
    /// says the last read could not be made whole, they are not the gate's now and are not to be
    /// shown.
    pub fn machines(&self) -> &[Machine] {
        &self.machines
    }

    /// Why the last read could not be made whole: the first look at either folder, or at a file
    /// the read reads, that failed for a reason other than the path not being there, as the line to
    /// log. `None` when the read was whole.
    pub fn read_failure(&self) -> Option<&str> {
        self.read_failure.as_deref()
    }

    /// Looks at the gate at `paths` through `files` at `now_usec`, wall-clock microseconds since
    /// 1970, and reads its two folders again when one changed, or when the last read could not be
    /// made whole. Returns whether the machines differ from those worked out before, or the read's
    /// failure from the last one.
    pub fn tick(&mut self, files: &impl GateFiles, paths: &GatePaths, now_usec: u64) -> bool {
        let folder_looks = (
            modified_usec_or_failure(files, &paths.machines_folder),
            modified_usec_or_failure(files, &paths.remote_runs_folder),
        );
        let folder_times = (
            folder_looks.0.as_ref().ok().copied(),
            folder_looks.1.as_ref().ok().copied(),
        );
        let mut has_read_failure_changed = false;
        if self.seen_folder_times == Some(folder_times) {
            let has_remote_run_ended = self.drop_ended_remote_runs(files, paths);
            if !has_remote_run_ended && !self.has_silence_flipped(now_usec) {
                return false;
            }
        } else {
            let read_failure_before = self.read_failure.take();
            self.read(files, paths, folder_looks);
            has_read_failure_changed = self.read_failure != read_failure_before;
            let is_racy = is_within_clock_step(folder_times.0, now_usec)
                || is_within_clock_step(folder_times.1, now_usec);
            // A read that could not be made whole keeps no folder times, so the next tick reads
            // again.
            let is_read_whole = self.read_failure.is_none();
            self.seen_folder_times = (!is_racy && is_read_whole).then_some(folder_times);
            if !is_read_whole {
                // The machines stay as last read whole, each one's load the number the next whole
                // read holds it against.
                return has_read_failure_changed;
            }
        }
        let machines = joined_machines(
            &self.machine_files,
            &self.live_remote_runs,
            &self.machines,
            now_usec,
        );
        if machines == self.machines {
            return has_read_failure_changed;
        }
        self.machines = machines;
        true
    }

    /// Reads both folders again, as `folder_looks` found them: one that is not there holds
    /// nothing. A look that failed for a reason other than the path not being there is kept as the
    /// read's failure, the first one only.
    fn read(
        &mut self,
        files: &impl GateFiles,
        paths: &GatePaths,
        folder_looks: (Result<u64, ReadFailure>, Result<u64, ReadFailure>),
    ) {
        let mut first_failure: Option<String> = None;
        self.machine_files = match folder_looks.0 {
            Ok(_) => read_machine_files(files, &paths.machines_folder, &mut first_failure),
            Err(failure) => {
                note_failure(&mut first_failure, failure);
                Vec::new()
            }
        };
        self.live_remote_runs = match folder_looks.1 {
            Ok(_) => read_live_remote_runs(files, paths, &mut first_failure),
            Err(failure) => {
                note_failure(&mut first_failure, failure);
                Vec::new()
            }
        };
        self.read_failure = first_failure;
    }

    /// Passes over the remote runs whose `checks` has gone since the last look. Returns whether
    /// one had.
    fn drop_ended_remote_runs(&mut self, files: &impl GateFiles, paths: &GatePaths) -> bool {
        let live_count_before = self.live_remote_runs.len();
        self.live_remote_runs
            .retain(|remote_run| is_process_alive(files, paths, remote_run.outer));
        self.live_remote_runs.len() != live_count_before
    }

    /// Whether a machine has gone silent, or answers again, by its kept `checked_at` alone. Called
    /// only with the folders' times kept, so after a whole read, when the machines are one for
    /// each machine's file.
    fn has_silence_flipped(&self, now_usec: u64) -> bool {
        self.machine_files
            .iter()
            .zip(&self.machines)
            .any(|(machine_file, machine)| {
                is_answering_at(machine_file, now_usec) != machine.is_answering
            })
    }
}

/// Each machine's file in `machines_folder` that this reader reads, by name. A look that failed for
/// a reason other than the path not being there is noted in `first_failure`.
fn read_machine_files(
    files: &impl GateFiles,
    machines_folder: &Path,
    first_failure: &mut Option<String>,
) -> Vec<GateMachine> {
    let mut names: Vec<String> = listed_names(files, machines_folder, first_failure)
        .into_iter()
        .filter(|name| is_machine_file_name(name))
        .collect();
    names.sort_unstable();
    names
        .iter()
        .take(MACHINE_FILES_MOST_READ)
        .filter_map(|name| {
            let path = machines_folder.join(name);
            let text = read_bounded_text(files, &path, MACHINE_FILE_MOST_BYTES, first_failure)?;
            parse_machine(name, &text)
        })
        // Lazily: no file is read once as many as are published could be.
        .take(CHECKS_MACHINES_MOST_LISTED)
        .collect()
}

/// Whether `name` is one a link gives a machine's file: its ssh name, an ASCII letter or digit then
/// at most 63 more of those or `.`, `_` and `-`, the only names a link takes. What else a link
/// leaves in the folder is its half-written `.tmp-<pid>`, which is not one, nor is anything another
/// program left there.
fn is_machine_file_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    let Some((first, rest)) = bytes.split_first() else {
        return false;
    };
    bytes.len() <= MACHINE_NAME_MOST_BYTES
        && first.is_ascii_alphanumeric()
        && rest
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || MACHINE_NAME_PUNCTUATION.contains(byte))
}

/// A whole file as text, every byte that is not UTF-8 replaced; `None` when it is longer than
/// `most_bytes`, or cannot be read, a failure other than its not being there noted in
/// `first_failure`.
fn read_bounded_text(
    files: &impl GateFiles,
    path: &Path,
    most_bytes: u64,
    first_failure: &mut Option<String>,
) -> Option<String> {
    let span = files
        .read_span(path, SpanStart::At(0), most_bytes)
        .map_err(|failure| note_failure(first_failure, failure))
        .ok()?;
    if span.file_length > most_bytes {
        return None;
    }
    Some(String::from_utf8_lossy(&span.bytes).into_owned())
}

/// The remote runs in the gate's `remote-runs/` folder whose `checks` lives, by their process. A
/// look that failed for a reason other than the path not being there is noted in `first_failure`.
fn read_live_remote_runs(
    files: &impl GateFiles,
    paths: &GatePaths,
    first_failure: &mut Option<String>,
) -> Vec<GateRemoteRun> {
    let remote_runs_folder = &paths.remote_runs_folder;
    let mut live_remote_runs: Vec<GateRemoteRun> =
        listed_names(files, remote_runs_folder, first_failure)
            .iter()
            .filter(|name| run_name_parts(name).is_some())
            .filter_map(|name| {
                let path = remote_runs_folder.join(name);
                let text =
                    read_bounded_text(files, &path, REMOTE_RUN_FILE_MOST_BYTES, first_failure)?;
                parse_remote_run(name, &text)
            })
            .filter(|remote_run| is_process_alive(files, paths, remote_run.outer))
            .collect();
    // A folder lists its names in an order of its own: this one keeps the join's the same.
    live_remote_runs
        .sort_by_key(|remote_run| (remote_run.outer.pid, remote_run.outer.start_time_ticks));
    live_remote_runs
}

/// Whether a machine whose file is `machine_file` answers at `now_usec`: its link holds a
/// connection, and heard from it within [`MACHINE_SILENCE_AGE_USEC`]. A `checked_at` ahead of the
/// tick, as after the wall clock was set back, is no age.
fn is_answering_at(machine_file: &GateMachine, now_usec: u64) -> bool {
    let unheard_usec = now_usec.saturating_sub(machine_file.checked_at_usec);
    machine_file.is_reachable && unheard_usec <= MACHINE_SILENCE_AGE_USEC
}

/// The machines of these files, each joined to the live remote runs that name it, at `now_usec`,
/// each one's load held against the number it showed among `machines_before`, the machines as last
/// worked out.
fn joined_machines(
    machine_files: &[GateMachine],
    live_remote_runs: &[GateRemoteRun],
    machines_before: &[Machine],
    now_usec: u64,
) -> Vec<Machine> {
    machine_files
        .iter()
        .map(|machine_file| {
            let load_shown_before = machines_before
                .iter()
                .find(|machine_before| machine_before.name == machine_file.name)
                .and_then(|machine_before| machine_before.load);
            machine_of(machine_file, live_remote_runs, load_shown_before, now_usec)
        })
        .collect()
}

/// One machine, its jobs joined to the live remote runs that name it, the earliest started first,
/// its load held against `load_shown_before`, the number it showed at the last whole read.
fn machine_of(
    machine_file: &GateMachine,
    live_remote_runs: &[GateRemoteRun],
    load_shown_before: Option<u64>,
    now_usec: u64,
) -> Machine {
    let is_answering = is_answering_at(machine_file, now_usec);
    let load = machine_file
        .load_over_last_minute
        .map(|load_over_last_minute| shown_whole_load(load_over_last_minute, load_shown_before));
    let mut jobs: Vec<MachineJob> = machine_file
        .jobs
        .iter()
        .map(|job| MachineJob {
            label: job.label.clone(),
            project: job.project.clone(),
            started_at_usec: job.started_at_usec,
            is_sent_by_checks: job.is_sent_by_checks,
            phase: None,
            pid: None,
        })
        .collect();
    let remote_runs_of_machine = live_remote_runs
        .iter()
        .filter(|remote_run| remote_run.machine == machine_file.name);
    for remote_run in remote_runs_of_machine {
        let joined_index = machine_file
            .jobs
            .iter()
            .position(|job| job.remote_run.as_deref() == Some(remote_run.remote_run.as_str()));
        match joined_index.and_then(|index| jobs.get_mut(index)) {
            Some(joined_job) => {
                joined_job.phase = remote_run.phase;
                joined_job.pid = Some(remote_run.outer.pid);
            }
            None => jobs.push(job_of_remote_run(remote_run)),
        }
    }
    // A stable sort: jobs that started together, or whose start is not known, keep their order.
    jobs.sort_by_key(|job| (job.started_at_usec.is_none(), job.started_at_usec));
    Machine {
        name: machine_file.name.clone(),
        is_answering,
        last_answer_at_usec: if is_answering {
            None
        } else {
            machine_file.state_at_usec
        },
        is_accepting: machine_file.is_accepting,
        refuses_because: machine_file.refuses_because,
        load,
        load_limit: machine_file.load_limit,
        cpu_count: machine_file.cpu_count,
        available_memory_gib: machine_file.available_memory_gib,
        slot_count: machine_file.slot_count,
        waiting_count: machine_file.waiting_count,
        jobs,
    }
}

/// The job of a remote run its machine's file does not list yet, as one sent through `checks`.
fn job_of_remote_run(remote_run: &GateRemoteRun) -> MachineJob {
    MachineJob {
        label: remote_run.label.clone(),
        project: remote_run.project.clone(),
        started_at_usec: remote_run.started_at_usec,
        is_sent_by_checks: Some(true),
        phase: remote_run.phase,
        pid: Some(remote_run.outer.pid),
    }
}

#[cfg(test)]
mod tests;
