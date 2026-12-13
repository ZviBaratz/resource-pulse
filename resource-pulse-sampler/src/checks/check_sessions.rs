//! The Claude Code session each check was started from: the chain of parents of its `checks`
//! process, followed through `/proc/<pid>/status`'s `PPid:` line and nothing else of another
//! process (never its command line or its environment), until a pid that is a session's Claude
//! process among the sessions the sampler already sampled.
//!
//! - **Bounded:** at most [`CHECK_ANCESTOR_MAX_DEPTH`] parents, and the walk stops at pid 1 or 0,
//!   or at a file that cannot be read.
//! - **Off the steady state:** each check's chain is kept while its check is listed, so a read of
//!   the gate walks only the new ones; the chains are matched against the sessions of the moment
//!   when the checks are made.
//! - **No sessions, no walk:** with no session known (the sessions not sampled, or served from a
//!   fixture), nothing is read and every check's session is `None`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use super::gate_files::GateFiles;
use super::published_checks::{CheckSession, SessionByProcessId};

/// The most parents followed up from a check's `checks` process: a session's shell, a `timeout`,
/// a `bash -c` and a few wrappers stand between them at most.
pub const CHECK_ANCESTOR_MAX_DEPTH: usize = 16;
/// The folder of the processes, under the root.
const PROC_FOLDER_NAME: &str = "proc";
/// A process's file whose `PPid:` line names its parent.
const STATUS_FILE_NAME: &str = "status";
/// The key of that line.
const PARENT_PID_KEY: &str = "PPid:";
/// The pids a chain never goes past: the kernel's, and init's.
const LAST_ANCESTOR_PIDS: [u32; 2] = [0, 1];

/// The chains of parents of the checks listed, kept between reads.
#[derive(Debug, Default)]
pub struct CheckAncestors {
    /// Each check's pid, then its parent's, and so on, by the check's pid.
    chain_by_check_pid: HashMap<u32, Vec<u32>>,
}

impl CheckAncestors {
    /// The session of the check whose `checks` process is `check_pid`, from `sessions`; its chain
    /// is walked under `fs_root` through `files` when it is not kept yet. `None` when no pid of its
    /// chain is a session's, and at once, reading nothing, when no session is known.
    pub fn session_of(
        &mut self,
        check_pid: u32,
        sessions: &SessionByProcessId,
        files: &dyn GateFiles,
        fs_root: &Path,
    ) -> Option<CheckSession> {
        if sessions.is_empty() {
            return None;
        }
        let chain = self
            .chain_by_check_pid
            .entry(check_pid)
            .or_insert_with(|| ancestor_chain(check_pid, files, fs_root));
        chain.iter().find_map(|pid| sessions.get(pid)).cloned()
    }

    /// Forgets the chains of checks no longer listed.
    pub fn keep_only(&mut self, check_pids: &HashSet<u32>) {
        self.chain_by_check_pid
            .retain(|check_pid, _| check_pids.contains(check_pid));
    }

    /// How many chains are kept.
    pub fn kept_count(&self) -> usize {
        self.chain_by_check_pid.len()
    }
}

/// `pid`, then its parent, and so on: at most [`CHECK_ANCESTOR_MAX_DEPTH`] parents, ending before
/// pid 1 or 0, or at the last whose status could be read.
fn ancestor_chain(pid: u32, files: &dyn GateFiles, fs_root: &Path) -> Vec<u32> {
    let mut chain = vec![pid];
    let mut current_pid = pid;
    for _ in 0..CHECK_ANCESTOR_MAX_DEPTH {
        if LAST_ANCESTOR_PIDS.contains(&current_pid) {
            break;
        }
        let Some(parent_pid) = parent_pid_of(current_pid, files, fs_root) else {
            break;
        };
        if LAST_ANCESTOR_PIDS.contains(&parent_pid) {
            break;
        }
        chain.push(parent_pid);
        current_pid = parent_pid;
    }
    chain
}

/// The parent of `pid`, from its status file's `PPid:` line; `None` when it cannot be read or says
/// none.
fn parent_pid_of(pid: u32, files: &dyn GateFiles, fs_root: &Path) -> Option<u32> {
    let status_text = files.read_to_text(&status_path(fs_root, pid)).ok()?;
    status_text
        .lines()
        .find_map(|line| line.strip_prefix(PARENT_PID_KEY))
        .and_then(|value| value.trim().parse().ok())
}

/// `<fs_root>/proc/<pid>/status`.
pub fn status_path(fs_root: &Path, pid: u32) -> PathBuf {
    fs_root
        .join(PROC_FOLDER_NAME)
        .join(pid.to_string())
        .join(STATUS_FILE_NAME)
}

#[cfg(test)]
mod tests;
