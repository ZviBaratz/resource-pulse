//! The Claude Code session each check was started from: the chain of parents of its `checks`
//! process, followed through `/proc/<pid>/status`'s `PPid:` line and nothing else of another
//! process (never its command line or its environment), until a pid that is a session's Claude
//! process among the sessions the sampler already sampled.
//!
//! - **Bounded:** at most [`CHECK_ANCESTOR_MAX_DEPTH`] parents, and the walk stops at pid 1 or 0,
//!   or at a file that cannot be read.
//! - **Off the steady state:** each check's chain is kept while its check is listed, so a read of
//!   the gate walks only the new ones; the chains are matched against the sessions of the moment
//!   when the checks are made. Only a whole chain is kept: one that ended at pid 1 or 0, at the
//!   bound, or at a process that is gone. A chain cut by any other failure to read (a process
//!   between `fork` and `exec`, say) is walked once more at the next match, so its check can still
//!   find its session once the processes settle, and then kept as it is: a failure that lasts
//!   (`/proc` mounted with `hidepid=1`, say) costs one walk more, not one at every match.
//! - **No sessions, no walk:** with no session known (the sessions not sampled, or served from a
//!   fixture), nothing is read and every check's session is `None`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use super::gate_files::GateFiles;
use super::published_checks::{CheckSession, SessionByProcessId};
use crate::ports::ReadFailure;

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
    /// The checks whose chain was cut short once by a status that could not be read: the next
    /// walk of each is kept, whole or not.
    cut_once_check_pids: HashSet<u32>,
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
        if let Some(kept_chain) = self.chain_by_check_pid.get(&check_pid) {
            return session_in_chain(kept_chain, sessions);
        }
        let walked = ancestor_chain(check_pid, files, fs_root);
        let session = session_in_chain(&walked.pids, sessions);
        // A cut chain is walked once more; the second walk is kept, whole or not.
        let is_retry_spent = !self.cut_once_check_pids.insert(check_pid);
        if walked.is_whole || is_retry_spent {
            self.cut_once_check_pids.remove(&check_pid);
            self.chain_by_check_pid.insert(check_pid, walked.pids);
        }
        session
    }

    /// Forgets the chains of checks no longer listed.
    pub fn keep_only(&mut self, check_pids: &HashSet<u32>) {
        self.chain_by_check_pid
            .retain(|check_pid, _| check_pids.contains(check_pid));
        self.cut_once_check_pids
            .retain(|check_pid| check_pids.contains(check_pid));
    }

    /// How many chains are kept.
    pub fn kept_count(&self) -> usize {
        self.chain_by_check_pid.len()
    }
}

/// The first session among a chain's pids, the check's own first.
fn session_in_chain(chain: &[u32], sessions: &SessionByProcessId) -> Option<CheckSession> {
    chain.iter().find_map(|pid| sessions.get(pid)).cloned()
}

/// A walked chain of parents, and whether it may be kept for the life of its check.
#[derive(Debug, PartialEq, Eq)]
struct AncestorChain {
    /// The check's pid, then its parent's, and so on.
    pids: Vec<u32>,
    /// Whether the walk ended where a later walk would end too: before pid 1 or 0, at the bound,
    /// or at a process that is gone. A walk cut by any other failure is not whole.
    is_whole: bool,
}

/// What one look at a process's status file says of its parent.
enum ParentOf {
    /// Its parent's pid.
    Parent(u32),
    /// The process is gone, so the chain above it can never be read: the chain ends here for good.
    Gone,
    /// The file could not be read for another reason, or held no parent: a later walk may read it.
    Unread,
}

/// `pid`, then its parent, and so on: at most [`CHECK_ANCESTOR_MAX_DEPTH`] parents, ending before
/// pid 1 or 0, or at the last whose status could be read.
fn ancestor_chain(pid: u32, files: &dyn GateFiles, fs_root: &Path) -> AncestorChain {
    let mut pids = vec![pid];
    let mut current_pid = pid;
    for _ in 0..CHECK_ANCESTOR_MAX_DEPTH {
        if LAST_ANCESTOR_PIDS.contains(&current_pid) {
            break;
        }
        let parent_pid = match parent_of(current_pid, files, fs_root) {
            ParentOf::Parent(parent_pid) => parent_pid,
            ParentOf::Gone => break,
            ParentOf::Unread => {
                return AncestorChain {
                    pids,
                    is_whole: false,
                }
            }
        };
        if LAST_ANCESTOR_PIDS.contains(&parent_pid) {
            break;
        }
        pids.push(parent_pid);
        current_pid = parent_pid;
    }
    AncestorChain {
        pids,
        is_whole: true,
    }
}

/// The parent of `pid`, from its status file's `PPid:` line.
fn parent_of(pid: u32, files: &dyn GateFiles, fs_root: &Path) -> ParentOf {
    let status_text = match files.read_to_text(&status_path(fs_root, pid)) {
        Ok(status_text) => status_text,
        Err(ReadFailure::NotFound) => return ParentOf::Gone,
        Err(_) => return ParentOf::Unread,
    };
    status_text
        .lines()
        .find_map(|line| line.strip_prefix(PARENT_PID_KEY))
        .and_then(|value| value.trim().parse().ok())
        .map_or(ParentOf::Unread, ParentOf::Parent)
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
