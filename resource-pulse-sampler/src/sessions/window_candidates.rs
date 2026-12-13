//! The windows that may show herdr, named by pid: herdr's API lists no clients, so they are found
//! in the process tree. A herdr process with a controlling terminal is a client attached in one,
//! while the server, started by systemd, has none; and a client's terminal emulator is among its
//! parents, so the shell can raise the topmost window whose pid is a candidate. Ported from
//! `lib/processTree.js`, and its reading of `/proc` from `service/cockpit.js`.

use std::collections::BTreeMap;
use std::iter;
use std::path::Path;

use super::ports::{SessionFileReader, SessionReadFailure};
use super::process_files::{process_list_path, process_stat_path};
use crate::constants::{FOCUS_WINDOW_PID_CANDIDATES_MAX, PROCESS_ANCESTOR_MAX_DEPTH};
use crate::parsers::{parse_all_digits, split_into_fields};

/// herdr's command name: the server's and every client's alike.
const HERDR_COMMAND: &str = "herdr";
/// The init process: every chain ends there, and it never shows a window.
const INIT_PID: u32 = 1;
/// What stands around the command in a stat line. It can hold spaces and parentheses itself, so it
/// runs from the first to the last.
const COMMAND_START: char = '(';
const COMMAND_END: char = ')';
/// Where the parent's pid (field 4) and the controlling terminal's number (field 7) are among the
/// fields after the command, which start at field 3 of proc_pid_stat(5).
const PARENT_PID_INDEX_AFTER_COMMAND: usize = 1;
const TERMINAL_NUMBER_INDEX_AFTER_COMMAND: usize = 4;
/// The terminal's number of a process without one.
const NO_TERMINAL_NUMBER: u64 = 0;

/// What of a process tells its place in the tree.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TreeProcess {
    /// Its parent; 0 for pid 1 and the kernel's threads.
    pub parent_pid: u32,
    /// Whether it is a herdr client: herdr, with a controlling terminal.
    pub is_herdr_client: bool,
}

/// Every process read, by pid, and the first failure met that was not a process exiting.
#[derive(Debug, Default)]
pub struct ProcessTree {
    process_by_pid: BTreeMap<u32, TreeProcess>,
    /// What to log of that failure; the candidates are then those of the processes read.
    pub read_failure_text: Option<String>,
}

impl ProcessTree {
    /// Reads the stat line of every process under `fs_root`. A process that exits between the
    /// listing and its read is skipped, as is a line that does not parse.
    pub fn read(files: &dyn SessionFileReader, fs_root: &Path) -> ProcessTree {
        let mut tree = ProcessTree::default();
        let process_list_path = process_list_path(fs_root);
        let entry_names = match files.entry_names(&process_list_path) {
            Ok(entry_names) => entry_names,
            Err(failure) => {
                tree.read_failure_text = Some(failure.directory_failure_text(&process_list_path));
                return tree;
            }
        };
        for pid in entry_names.iter().filter_map(|name| pid_named(name)) {
            let stat_path = process_stat_path(fs_root, pid);
            match files.read_to_text(&stat_path) {
                Ok(stat_text) => {
                    if let Some(process) = tree_process_from(&stat_text) {
                        tree.process_by_pid.insert(pid, process);
                    }
                }
                Err(SessionReadFailure::Unreadable(failure)) if failure.is_vanished() => {}
                Err(failure) => {
                    tree.read_failure_text
                        .get_or_insert_with(|| failure.text(&stat_path));
                }
            }
        }
        tree
    }

    /// The pids of the windows that may show herdr (`focusWindowPidCandidates`): each client's
    /// chain of parents, client by client in ascending order, each pid once, pid 1 left out, and at
    /// most [`FOCUS_WINDOW_PID_CANDIDATES_MAX`].
    pub fn window_pid_candidates(&self) -> Vec<u32> {
        let client_pids = self
            .process_by_pid
            .iter()
            .filter(|(_pid, process)| process.is_herdr_client)
            .map(|(pid, _process)| *pid);
        let mut candidate_pids = Vec::new();
        for pid in client_pids.flat_map(|client_pid| self.ancestor_chain(client_pid)) {
            if pid != INIT_PID && !candidate_pids.contains(&pid) {
                candidate_pids.push(pid);
            }
        }
        candidate_pids.truncate(FOCUS_WINDOW_PID_CANDIDATES_MAX);
        candidate_pids
    }

    /// A process and its parents, nearest first (`ancestorChain`): it ends at pid 1, before the
    /// first pid not read, and after [`PROCESS_ANCESTOR_MAX_DEPTH`] of them.
    fn ancestor_chain(&self, pid: u32) -> impl Iterator<Item = u32> + '_ {
        let parent_of = |pid: &u32| {
            let process = self.process_by_pid.get(pid)?;
            (*pid != INIT_PID).then_some(process.parent_pid)
        };
        iter::successors(Some(pid), parent_of)
            .take_while(|pid| self.process_by_pid.contains_key(pid))
            .take(PROCESS_ANCESTOR_MAX_DEPTH)
    }
}

/// The pid an entry of `/proc` is named by, if it is a process's: digits alone.
fn pid_named(entry_name: &str) -> Option<u32> {
    parse_all_digits(entry_name).and_then(|pid| u32::try_from(pid).ok())
}

/// A process's place in the tree, from the text of its `/proc/<pid>/stat` (`parseProcStat`); `None`
/// when the text is not that shape.
fn tree_process_from(stat_text: &str) -> Option<TreeProcess> {
    let (_pid, text_from_command) = stat_text.split_once(COMMAND_START)?;
    let (command, text_after_command) = text_from_command.rsplit_once(COMMAND_END)?;
    let fields = split_into_fields(text_after_command);
    let number_at = |index: usize| fields.get(index).copied().and_then(parse_all_digits);
    let parent_pid = u32::try_from(number_at(PARENT_PID_INDEX_AFTER_COMMAND)?).ok()?;
    let terminal_number = number_at(TERMINAL_NUMBER_INDEX_AFTER_COMMAND)?;
    Some(TreeProcess {
        parent_pid,
        is_herdr_client: command == HERDR_COMMAND && terminal_number != NO_TERMINAL_NUMBER,
    })
}

#[cfg(test)]
mod tests;
