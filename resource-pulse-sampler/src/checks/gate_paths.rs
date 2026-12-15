//! Where checks-gate keeps what a reader reads: its runtime folder, with one file per waiting call
//! in `queue/`, one per run in `runs/`, one per other machine in `machines/` and one per run sent to
//! another machine in `remote-runs/`, and its journal.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// The gate's folder in the user's runtime directory (`$XDG_RUNTIME_DIR`).
const GATE_RUNTIME_FOLDER_NAME: &str = "checks";
/// Its folder of waiting calls' tickets.
const QUEUE_FOLDER_NAME: &str = "queue";
/// Its folder of runs' records.
const RUNS_FOLDER_NAME: &str = "runs";
/// Its folder of other machines' files, one for each machine its link keeps current.
const MACHINES_FOLDER_NAME: &str = "machines";
/// Its folder of runs sent to another machine.
const REMOTE_RUNS_FOLDER_NAME: &str = "remote-runs";
/// The journal, under the user's state directory.
const JOURNAL_RELATIVE_PATH: &str = "checks/journal.tsv";
/// The user's state directory under the home, without `$XDG_STATE_HOME`.
const DEFAULT_STATE_RELATIVE_PATH: &str = ".local/state";
/// The variables the paths are worked out from.
const RUNTIME_DIRECTORY_VARIABLE: &str = "XDG_RUNTIME_DIR";
const STATE_DIRECTORY_VARIABLE: &str = "XDG_STATE_HOME";
const HOME_VARIABLE: &str = "HOME";

/// The gate's paths, and the root under which `/proc` and a run's cgroup are read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GatePaths {
    /// `$XDG_RUNTIME_DIR/checks`: the gate is installed when it or the journal exists.
    pub runtime_folder: PathBuf,
    /// `$XDG_RUNTIME_DIR/checks/queue`.
    pub queue_folder: PathBuf,
    /// `$XDG_RUNTIME_DIR/checks/runs`.
    pub runs_folder: PathBuf,
    /// `$XDG_RUNTIME_DIR/checks/machines`.
    pub machines_folder: PathBuf,
    /// `$XDG_RUNTIME_DIR/checks/remote-runs`.
    pub remote_runs_folder: PathBuf,
    /// `$XDG_STATE_HOME/checks/journal.tsv`, or under `~/.local/state` without that variable.
    pub journal_path: PathBuf,
    /// The root `/proc` and the cgroups are read under: `/`, but for the rows' fixture roots.
    pub fs_root: PathBuf,
}

impl GatePaths {
    /// The paths of a gate whose runtime directory is `runtime_directory` and whose state directory
    /// is `state_directory`.
    pub fn under(runtime_directory: &Path, state_directory: &Path, fs_root: &Path) -> GatePaths {
        let runtime_folder = runtime_directory.join(GATE_RUNTIME_FOLDER_NAME);
        GatePaths {
            queue_folder: runtime_folder.join(QUEUE_FOLDER_NAME),
            runs_folder: runtime_folder.join(RUNS_FOLDER_NAME),
            machines_folder: runtime_folder.join(MACHINES_FOLDER_NAME),
            remote_runs_folder: runtime_folder.join(REMOTE_RUNS_FOLDER_NAME),
            runtime_folder,
            journal_path: state_directory.join(JOURNAL_RELATIVE_PATH),
            fs_root: fs_root.to_path_buf(),
        }
    }

    /// The paths the gate itself works out from the environment, as `variable` gives it:
    /// `XDG_RUNTIME_DIR`, then `XDG_STATE_HOME`, else `HOME` with `.local/state`. Each must be an
    /// absolute path to count, as the base directory specification has it. `None` without a
    /// runtime directory, or without a state directory and a home: there is no gate to find then.
    pub fn from_environment(
        variable: impl Fn(&str) -> Option<OsString>,
        fs_root: &Path,
    ) -> Option<GatePaths> {
        let absolute_path_of = |name: &str| {
            variable(name)
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
        };
        let runtime_directory = absolute_path_of(RUNTIME_DIRECTORY_VARIABLE)?;
        let state_directory = absolute_path_of(STATE_DIRECTORY_VARIABLE).or_else(|| {
            absolute_path_of(HOME_VARIABLE).map(|home| home.join(DEFAULT_STATE_RELATIVE_PATH))
        })?;
        Some(GatePaths::under(
            &runtime_directory,
            &state_directory,
            fs_root,
        ))
    }

    /// Where a path the gate wrote, such as a run's `scope_dir`, is read: under [`Self::fs_root`].
    pub fn under_fs_root(&self, absolute_path: &Path) -> PathBuf {
        let relative_path = absolute_path.strip_prefix("/").unwrap_or(absolute_path);
        self.fs_root.join(relative_path)
    }
}

#[cfg(test)]
mod tests;
