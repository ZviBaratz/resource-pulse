//! The walk from a check to its session: through `status` files alone, bounded, stopping at pid 1
//! or 0 and at a file that cannot be read, each chain walked once while its check is listed (twice
//! when the first walk was cut by a file that could not be read), and nothing read with no session
//! known.

use std::cell::RefCell;

use super::*;
use crate::checks::gate_files::{FileSpan, SpanStart};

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
    /// How many more reads of a pid's status fail as unreadable (not gone), by pid.
    unreadable_reads_left_by_pid: RefCell<HashMap<u32, usize>>,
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
        let pid = self
            .parent_by_pid
            .keys()
            .copied()
            .find(|pid| status_path(Path::new(FS_ROOT), *pid) == path)
            .ok_or(ReadFailure::NotFound)?;
        if let Some(reads_left) = self.unreadable_reads_left_by_pid.borrow_mut().get_mut(&pid) {
            if *reads_left > 0 {
                *reads_left -= 1;
                return Err(ReadFailure::Other("permission denied".to_string()));
            }
        }
        let parent_pid = self.parent_by_pid[&pid];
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
    let whole_chain = |pids: Vec<u32>| AncestorChain {
        pids,
        is_whole: true,
    };
    assert_eq!(
        [
            ancestor_chain(900, &to_init, root),
            ancestor_chain(900, &to_nothing, root),
            ancestor_chain(1, &to_init, root),
        ],
        [
            whole_chain(vec![900, 800]),
            whole_chain(vec![900, 800]),
            whole_chain(vec![1])
        ]
    );
    let looped_chain = ancestor_chain(900, &looping, root);
    assert_eq!(
        (
            looped_chain.pids.len(),
            looped_chain.is_whole,
            looping.read_paths().len()
        ),
        (CHECK_ANCESTOR_MAX_DEPTH + 1, true, CHECK_ANCESTOR_MAX_DEPTH)
    );
}

/// A chain cut by a status that could not be read for another reason than the process being gone
/// is not kept: the next match walks it again, and finds the session once the file reads.
#[test]
fn a_chain_cut_by_an_unreadable_status_is_walked_again() {
    let processes = FakeProcesses::chain(&[900, 800, CLAUDE_PID, 1]);
    processes
        .unreadable_reads_left_by_pid
        .borrow_mut()
        .insert(800, 1);
    let root = Path::new(FS_ROOT);
    let mut ancestors = CheckAncestors::default();
    let cut_short = ancestors.session_of(900, &one_session(), &processes, root);
    let kept_after_cut = ancestors.kept_count();
    let walked_again = ancestors.session_of(900, &one_session(), &processes, root);
    assert_eq!(
        (
            cut_short,
            kept_after_cut,
            walked_again.map(|session| session.name),
            ancestors.kept_count()
        ),
        (None, 0, Some(SESSION_NAME.to_string()), 1)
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

/// A status that stays unreadable costs one walk more, not one at every match: the second walk is
/// kept as it is, and later matches read nothing.
#[test]
fn a_chain_cut_twice_is_kept_and_read_no_more() {
    let processes = FakeProcesses::chain(&[900, 800, CLAUDE_PID, 1]);
    processes
        .unreadable_reads_left_by_pid
        .borrow_mut()
        .insert(800, usize::MAX);
    let root = Path::new(FS_ROOT);
    let mut ancestors = CheckAncestors::default();
    let sessions_found: Vec<Option<CheckSession>> = (0..4)
        .map(|_| ancestors.session_of(900, &one_session(), &processes, root))
        .collect();
    assert_eq!(
        (
            sessions_found,
            ancestors.kept_count(),
            processes.read_paths().len()
        ),
        (vec![None, None, None, None], 1, 4)
    );
}
