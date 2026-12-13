//! The walk from a check to its session: through `status` files alone, bounded, stopping at pid 1
//! or 0 and at a file that cannot be read, each chain walked once while its check is listed, and
//! nothing read with no session known.

use std::cell::RefCell;

use super::*;
use crate::checks::gate_files::{FileSpan, SpanStart};
use crate::ports::ReadFailure;

/// The root the rows' processes are under.
const FS_ROOT: &str = "/fixture-root";
/// A Claude Code session's process, and its row.
const CLAUDE_PID: u32 = 300;
const SESSION_ID: &str = "w1:p2";
const SESSION_NAME: &str = "billing";

/// Processes by pid, each with its parent, and every path read.
#[derive(Default)]
struct FakeProcesses {
    parent_by_pid: HashMap<u32, u32>,
    read_paths: RefCell<Vec<PathBuf>>,
}

impl FakeProcesses {
    /// Processes where each pid of `chain` is the child of the next.
    fn chain(chain: &[u32]) -> FakeProcesses {
        let parent_by_pid = chain.windows(2).map(|pair| (pair[0], pair[1])).collect();
        FakeProcesses {
            parent_by_pid,
            ..FakeProcesses::default()
        }
    }

    /// Every path read, in order.
    fn read_paths(&self) -> Vec<PathBuf> {
        self.read_paths.borrow().clone()
    }
}

impl GateFiles for FakeProcesses {
    fn modified_nsec(&self, _path: &Path) -> Result<u64, ReadFailure> {
        panic!("a walk never stats");
    }

    fn entry_names(&self, _folder_path: &Path) -> Result<Vec<String>, ReadFailure> {
        panic!("a walk never lists");
    }

    /// A status file of a known process, its `PPid:` line among others.
    fn read_to_text(&self, path: &Path) -> Result<String, ReadFailure> {
        self.read_paths.borrow_mut().push(path.to_path_buf());
        let parent_of = |pid: &u32| self.parent_by_pid.get(pid).copied();
        let parent_pid = self
            .parent_by_pid
            .keys()
            .find(|pid| status_path(Path::new(FS_ROOT), **pid) == path)
            .and_then(parent_of)
            .ok_or(ReadFailure::NotFound)?;
        Ok(format!(
            "Name:\tbash\nState:\tS (sleeping)\nPid:\t1\nPPid:\t{parent_pid}\nTracerPid:\t0\n"
        ))
    }

    fn read_span(
        &self,
        _path: &Path,
        _start: SpanStart,
        _most_bytes: u64,
    ) -> Result<FileSpan, ReadFailure> {
        panic!("a walk never reads a span");
    }
}

/// The sessions the rows know: one, whose Claude process is CLAUDE_PID.
fn one_session() -> SessionByProcessId {
    let session = CheckSession {
        id: SESSION_ID.to_string(),
        name: SESSION_NAME.to_string(),
    };
    HashMap::from([(CLAUDE_PID, session)])
}

/// A check started by a session's shell is that session's, read through `status` files alone,
/// once: a second ask, and an ask after another read, read nothing more.
#[test]
fn a_checks_session_is_found_through_status_files_once() {
    let processes = FakeProcesses::chain(&[900, 800, 700, CLAUDE_PID, 200, 1]);
    let mut ancestors = CheckAncestors::default();
    let root = Path::new(FS_ROOT);
    let first = ancestors.session_of(900, &one_session(), &processes, root);
    let read_after_first = processes.read_paths().len();
    let again = ancestors.session_of(900, &one_session(), &processes, root);
    let expected_session = CheckSession {
        id: SESSION_ID.to_string(),
        name: SESSION_NAME.to_string(),
    };
    assert_eq!(
        (first, again, read_after_first, processes.read_paths().len()),
        (Some(expected_session.clone()), Some(expected_session), 5, 5)
    );
    let paths_read = processes.read_paths();
    assert!(
        paths_read
            .iter()
            .all(|path| path.file_name() == Some(STATUS_FILE_NAME.as_ref())),
        "{paths_read:?}"
    );
}

/// The walk stops before init and the kernel, at a file that cannot be read, and after
/// CHECK_ANCESTOR_MAX_DEPTH parents, so a loop of parents cannot hold it.
#[test]
fn the_walk_is_bounded_and_stops_at_init_or_a_missing_file() {
    let root = Path::new(FS_ROOT);
    let to_init = FakeProcesses::chain(&[900, 800, 1]);
    let to_nothing = FakeProcesses::chain(&[900, 800]);
    let looping = FakeProcesses {
        parent_by_pid: HashMap::from([(900, 800), (800, 900)]),
        ..FakeProcesses::default()
    };
    assert_eq!(
        [
            ancestor_chain(900, &to_init, root),
            ancestor_chain(900, &to_nothing, root),
            ancestor_chain(1, &to_init, root),
        ],
        [vec![900, 800], vec![900, 800], vec![1]]
    );
    let looped_chain = ancestor_chain(900, &looping, root);
    assert_eq!(
        (looped_chain.len(), looping.read_paths().len()),
        (CHECK_ANCESTOR_MAX_DEPTH + 1, CHECK_ANCESTOR_MAX_DEPTH)
    );
}

/// With no session known nothing is read at all; a check that leads to no session has none; and
/// a chain is forgotten once its check is no longer listed, so its pid's next check is walked anew.
#[test]
fn nothing_is_read_without_sessions_and_a_chain_lives_as_long_as_its_check() {
    let processes = FakeProcesses::chain(&[900, 800, 1]);
    let root = Path::new(FS_ROOT);
    let mut ancestors = CheckAncestors::default();
    let without_sessions = ancestors.session_of(900, &HashMap::new(), &processes, root);
    let reads_without_sessions = processes.read_paths().len();
    let unmatched = ancestors.session_of(900, &one_session(), &processes, root);
    let kept_before = ancestors.kept_count();
    ancestors.keep_only(&HashSet::from([901]));
    assert_eq!(
        (
            without_sessions,
            reads_without_sessions,
            unmatched,
            kept_before,
            ancestors.kept_count()
        ),
        (None, 0, None, 1, 0)
    );
}
