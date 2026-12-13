//! What the kernel's files say of a process and of the boot: who a process is, by its stat line
//! (`lib/procPid.js`), and when the machine booted (`service/sources/sessions.js`).
//!
//! A number is digits alone here, of any value a `u64` holds. On texts the kernel never writes that
//! is not quite the JavaScript's reading: it takes `1e3` for a number, knows no start time above
//! 2^53, and finds a boot time on the line after its key.

use std::path::{Path, PathBuf};

use crate::parsers::{
    is_blank, is_js_line_terminator, parse_all_digits, skip_whitespace_run, split_into_fields,
    take_digit_run,
};

/// Where the kernel lists its processes, under the filesystem's root.
const PROC_DIRECTORY: &str = "proc";
/// A process's stat line, under its directory.
const PROCESS_STAT_FILE_NAME: &str = "stat";
/// A process's status, under its directory.
const PROCESS_STATUS_FILE_NAME: &str = "status";
/// What ends the command in a stat line. The command can hold spaces and parentheses, so the
/// fields after it start at the last one.
const COMMAND_END: char = ')';
// The fields after the command start at field 3 of proc_pid_stat(5), the state.
/// Where the state is among the fields after the command.
const STATE_INDEX_AFTER_COMMAND: usize = 0;
/// Where the process group is (field 5).
const PROCESS_GROUP_INDEX_AFTER_COMMAND: usize = 2;
/// Where the foreground process group of the controlling terminal is (field 8).
const TERMINAL_FOREGROUND_GROUP_INDEX_AFTER_COMMAND: usize = 5;
/// Where the start time is (field 22).
const START_TIME_INDEX_AFTER_COMMAND: usize = 19;
/// The state of a process that exited and that its parent has not reaped: `/proc` keeps its stat
/// line until then.
const ZOMBIE_STATE: &str = "Z";
/// The kernel's statistics, under [`PROC_DIRECTORY`]: they hold the boot time.
const KERNEL_STATISTICS_FILE_NAME: &str = "stat";
/// The key of the boot time's line in `/proc/stat`.
const BOOT_TIME_KEY: &str = "btime";

/// Who a process is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcessIdentity {
    /// When it started, in clock ticks after boot: with the pid, this tells it from a later
    /// process given the same pid.
    pub start_time_ticks: u64,
    /// Whether its process group is its terminal's foreground group, which is the group herdr's
    /// `foreground_processes` lists.
    pub is_in_terminal_foreground: bool,
}

/// A number another program gives as a pid: a positive whole number (`isPid`), of a value a `u32`
/// holds. The JavaScript keeps a larger one too, and then finds no process of that pid.
pub(super) fn pid_from_number(number: f64) -> Option<u32> {
    let is_pid = number.fract() == 0.0 && number > 0.0 && number <= f64::from(u32::MAX);
    is_pid.then_some(number as u32)
}

/// The path of the kernel's statistics, which say when the machine booted
/// ([`boot_time_seconds_from`]), under the root `fs_root`.
pub fn kernel_statistics_path(fs_root: &Path) -> PathBuf {
    fs_root
        .join(PROC_DIRECTORY)
        .join(KERNEL_STATISTICS_FILE_NAME)
}

/// Where the kernel lists its processes, a directory each, named by pid, under the root `fs_root`.
pub fn process_list_path(fs_root: &Path) -> PathBuf {
    fs_root.join(PROC_DIRECTORY)
}

/// The directory of a process's files, under the root `fs_root`.
fn process_directory(fs_root: &Path, pid: u32) -> PathBuf {
    process_list_path(fs_root).join(pid.to_string())
}

/// The path of a process's stat line, which says who it is ([`process_identity_from`]).
pub fn process_stat_path(fs_root: &Path, pid: u32) -> PathBuf {
    process_directory(fs_root, pid).join(PROCESS_STAT_FILE_NAME)
}

/// The path of a process's status, which holds its memory.
pub fn process_status_path(fs_root: &Path, pid: u32) -> PathBuf {
    process_directory(fs_root, pid).join(PROCESS_STATUS_FILE_NAME)
}

/// Who a process is, from the text of its `/proc/<pid>/stat` (`processIdentityFrom`); `None` when
/// the text is not that shape, or the process has exited.
pub fn process_identity_from(stat_text: &str) -> Option<ProcessIdentity> {
    let (_, text_after_command) = stat_text.rsplit_once(COMMAND_END)?;
    let fields = split_into_fields(text_after_command);
    let field_at = |index: usize| fields.get(index).copied();
    if field_at(STATE_INDEX_AFTER_COMMAND) == Some(ZOMBIE_STATE) {
        return None;
    }
    let start_time_ticks = parse_all_digits(field_at(START_TIME_INDEX_AFTER_COMMAND)?)?;
    let process_group_id = field_at(PROCESS_GROUP_INDEX_AFTER_COMMAND)
        .and_then(parse_all_digits)
        .filter(|&group_id| group_id > 0);
    // A process with no controlling terminal has -1 here, which is no group.
    let terminal_foreground_group_id =
        field_at(TERMINAL_FOREGROUND_GROUP_INDEX_AFTER_COMMAND).and_then(parse_all_digits);
    Some(ProcessIdentity {
        start_time_ticks,
        is_in_terminal_foreground: process_group_id.is_some()
            && process_group_id == terminal_foreground_group_id,
    })
}

/// When the machine booted, in seconds since the epoch, from the text of `/proc/stat`
/// (`bootTimeSecondsFrom`): its first `btime` line that holds one number; `None` without one.
pub fn boot_time_seconds_from(proc_stat_text: &str) -> Option<u64> {
    proc_stat_text
        .split(is_js_line_terminator)
        .find_map(boot_time_of_line)
}

/// `/^btime\s+(\d+)\s*$/` on one line.
fn boot_time_of_line(line: &str) -> Option<u64> {
    let seconds_run = take_digit_run(skip_whitespace_run(line.strip_prefix(BOOT_TIME_KEY)?)?);
    if seconds_run.digit_count == 0 || !is_blank(seconds_run.rest) {
        return None;
    }
    seconds_run.value
}

#[cfg(test)]
mod tests;
