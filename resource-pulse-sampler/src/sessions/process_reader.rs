//! What a sample reads of a process in the kernel's files, through the sessions' file reader
//! ([`super::process_files`] says what the texts mean). A process that exited has nothing left to
//! read, which is an answer and not a failure.

use std::path::Path;

use super::ports::SessionFileReader;
use super::process_files::{
    boot_time_seconds_from, kernel_statistics_path, process_identity_from, process_stat_path,
    process_status_path, ProcessIdentity,
};
use super::process_memory::memory_bytes_from_proc_status;
use super::session_times::MICROSECONDS_PER_SECOND;

/// The clock ticks in a second of a process's start time: USER_HZ, 100 on every Linux this runs on.
const CLOCK_TICKS_PER_SECOND: f64 = 100.0;

/// Reads processes under one root.
#[derive(Clone, Copy)]
pub(super) struct ProcessReader<'a> {
    /// What the files are read through.
    pub files: &'a dyn SessionFileReader,
    /// The root `/proc` is under.
    pub fs_root: &'a Path,
}

impl ProcessReader<'_> {
    /// Who a process is (`_readProcessIdentity`); `None` when it has exited.
    pub fn identity_of(&self, pid: u32) -> Option<ProcessIdentity> {
        let stat_path = process_stat_path(self.fs_root, pid);
        process_identity_from(&self.files.read_to_text(&stat_path).ok()?)
    }

    /// The memory a process holds, in bytes (`_processMemoryBytes`); `None` when it has exited.
    pub fn memory_bytes_of(&self, pid: u32) -> Option<f64> {
        let status_path = process_status_path(self.fs_root, pid);
        memory_bytes_from_proc_status(&self.files.read_to_text(&status_path).ok()?)
    }

    /// When the machine booted, in seconds since the epoch; `None` when the kernel's statistics do
    /// not say.
    pub fn boot_time_seconds(&self) -> Option<u64> {
        let statistics_path = kernel_statistics_path(self.fs_root);
        boot_time_seconds_from(&self.files.read_to_text(&statistics_path).ok()?)
    }
}

/// When a process started, in microseconds since the epoch (`_processStartedAtUsec`), from the time
/// the machine booted and the process's start in clock ticks after that. Computed in doubles, as the
/// JavaScript computes it.
pub(super) fn started_at_usec(boot_time_seconds: u64, start_time_ticks: u64) -> f64 {
    let seconds_after_boot = start_time_ticks as f64 / CLOCK_TICKS_PER_SECOND;
    (boot_time_seconds as f64 + seconds_after_boot) * MICROSECONDS_PER_SECOND
}
