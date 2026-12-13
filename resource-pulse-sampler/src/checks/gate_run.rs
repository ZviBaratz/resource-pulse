//! One run's record, `runs/<pid>-<start>`, and whether the run is still alive. A record can
//! outlive its run when its `checks` was killed, until a later call removes it, so a record alone
//! is not a run.

use std::path::{Path, PathBuf};

use super::gate_files::GateFiles;
use super::gate_paths::GatePaths;
use super::gate_ticket::{needed_memory_bytes_of, EXCLUSIVE_KIND};
use super::key_value_text::{is_known_format, two_numbers_of_name, value_of, whole_number};
use crate::sessions::process_files::{process_identity_from, process_stat_path};

/// The file in a cgroup's folder that says whether any process is in it.
const CGROUP_EVENTS_FILE_NAME: &str = "cgroup.events";
/// Its line while one is.
const POPULATED_LINE: &str = "populated 1";
/// The value of `in_place` for a run outside any scope.
const IN_PLACE_VALUE: &str = "1";
/// Microseconds in a second.
const MICROSECONDS_PER_SECOND: u64 = 1_000_000;

/// A process, told from a later one with the same pid by its start time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcessStart {
    /// Its pid.
    pub pid: u32,
    /// Its start time, field 22 of `/proc/<pid>/stat`.
    pub start_time_ticks: u64,
}

/// What a run's record says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateRun {
    /// The `checks` process, from the file's name.
    pub outer: ProcessStart,
    /// Whether it runs alone.
    pub is_exclusive: bool,
    /// Its label.
    pub label: String,
    /// The memory it was admitted with, in bytes.
    pub needed_memory_bytes: Option<u64>,
    /// When it was admitted, in microseconds since 1970.
    pub started_at_usec: Option<u64>,
    /// The process `checks` started for it; `None` for a moment, until it has.
    pub child: Option<ProcessStart>,
    /// The cgroup folder of its scope, as the gate wrote it; `None` for a run in place.
    pub scope_folder: Option<PathBuf>,
}

/// Whether a run is alive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunLiveness {
    /// Its process lives, or its scope still holds one.
    Alive,
    /// It has no process yet, and its `checks` lives.
    Starting,
    /// Nothing of it is left: the record outlived it.
    Gone,
}

/// The `checks` process a run's file name holds; `None` for a name that is not a run's.
pub fn run_name_parts(name: &str) -> Option<ProcessStart> {
    let (pid, start_time_ticks) = two_numbers_of_name(name)?;
    Some(ProcessStart {
        pid: u32::try_from(pid).ok()?,
        start_time_ticks,
    })
}

/// The run of the file `name` whose text is `text`; `None` for a name that is not a run's, or a
/// file of a format this reader does not know.
pub fn parse_run(name: &str, text: &str) -> Option<GateRun> {
    let outer = run_name_parts(name)?;
    if !is_known_format(text) {
        return None;
    }
    let is_in_place = value_of(text, "in_place") == Some(IN_PLACE_VALUE);
    let scope_folder = value_of(text, "scope_dir")
        .filter(|scope_dir| !is_in_place && scope_dir.starts_with('/'))
        .map(PathBuf::from);
    Some(GateRun {
        outer,
        is_exclusive: value_of(text, "kind") == Some(EXCLUSIVE_KIND),
        label: value_of(text, "label").unwrap_or_default().to_string(),
        needed_memory_bytes: needed_memory_bytes_of(text),
        started_at_usec: whole_seconds_as_usec(text, "started_at"),
        child: child_of(text),
        scope_folder,
    })
}

/// A key's whole seconds since 1970, in microseconds.
fn whole_seconds_as_usec(text: &str, key: &str) -> Option<u64> {
    whole_number(value_of(text, key)?)?.checked_mul(MICROSECONDS_PER_SECOND)
}

/// The run's own process, once `checks` has started it: `child_pid` with `child_start`.
fn child_of(text: &str) -> Option<ProcessStart> {
    let pid = u32::try_from(whole_number(value_of(text, "child_pid")?)?).ok()?;
    let start_time_ticks = whole_number(value_of(text, "child_start")?)?;
    Some(ProcessStart {
        pid,
        start_time_ticks,
    })
}

/// Whether `process` is alive: a process has its pid and its start time.
pub fn is_process_alive(files: &impl GateFiles, paths: &GatePaths, process: ProcessStart) -> bool {
    let stat_path = process_stat_path(&paths.fs_root, process.pid);
    files
        .read_to_text(&stat_path)
        .ok()
        .and_then(|stat_text| process_identity_from(&stat_text))
        .is_some_and(|identity| identity.start_time_ticks == process.start_time_ticks)
}

/// Whether the cgroup folder `scope_folder` holds a process, by its `cgroup.events`.
fn is_scope_populated(files: &impl GateFiles, paths: &GatePaths, scope_folder: &Path) -> bool {
    let events_path = paths
        .under_fs_root(scope_folder)
        .join(CGROUP_EVENTS_FILE_NAME);
    files
        .read_to_text(&events_path)
        .is_ok_and(|events| events.lines().any(|line| line == POPULATED_LINE))
}

/// Whether `run` is alive: its process lives, or its scope says it holds one; with no process yet,
/// it is starting while its `checks` lives.
pub fn run_liveness(files: &impl GateFiles, paths: &GatePaths, run: &GateRun) -> RunLiveness {
    let Some(child) = run.child else {
        return if is_process_alive(files, paths, run.outer) {
            RunLiveness::Starting
        } else {
            RunLiveness::Gone
        };
    };
    let is_scope_alive = || {
        run.scope_folder
            .as_deref()
            .is_some_and(|scope_folder| is_scope_populated(files, paths, scope_folder))
    };
    if is_process_alive(files, paths, child) || is_scope_alive() {
        RunLiveness::Alive
    } else {
        RunLiveness::Gone
    }
}

#[cfg(test)]
mod tests;
