//! The rows of the extension's `gnome-shell/tests/processTree.test.js`, then those of reading
//! `/proc`.

use std::path::PathBuf;
use std::rc::Rc;

use super::*;
use crate::ports::ReadFailure;
use crate::sessions::test_fakes::{stat_path, FakeFiles};

const SERVER_PID: u32 = 2001;
const TERMINAL_PID: u32 = 3001;
const SHELL_PID: u32 = 3002;
const CLIENT_PID: u32 = 3003;
const SECOND_SHELL_PID: u32 = 3004;
const SECOND_CLIENT_PID: u32 = 3005;
/// The controlling terminal of the shells and the clients: `/dev/pts/0`.
const FIRST_TERMINAL_NUMBER: u32 = 34816;
const NO_TERMINAL: u32 = 0;
/// A process as a row writes it: its pid, command, parent and controlling terminal.
type ProcessParts = (u32, &'static str, u32, u32);
/// A server, and a client in a shell in a terminal whose command holds a space and parentheses.
const ONE_CLIENT: [ProcessParts; 5] = [
    (INIT_PID, "systemd", 0, NO_TERMINAL),
    (SERVER_PID, "herdr", INIT_PID, NO_TERMINAL),
    (TERMINAL_PID, "alacritty (1)", INIT_PID, NO_TERMINAL),
    (SHELL_PID, "zsh", TERMINAL_PID, FIRST_TERMINAL_NUMBER),
    (CLIENT_PID, "herdr", SHELL_PID, FIRST_TERMINAL_NUMBER),
];
/// A second client, in a second shell of the same terminal.
const SECOND_CLIENT: [ProcessParts; 2] = [
    (SECOND_SHELL_PID, "zsh", TERMINAL_PID, FIRST_TERMINAL_NUMBER),
    (
        SECOND_CLIENT_PID,
        "herdr",
        SECOND_SHELL_PID,
        FIRST_TERMINAL_NUMBER,
    ),
];
const PROC_PATH: &str = "/proc";

/// A `/proc` of these processes, listed last first, so that no row passes on the listing's order.
fn proc_of(processes: &[ProcessParts]) -> Rc<FakeFiles> {
    let files = Rc::new(FakeFiles::default());
    for (pid, command, parent_pid, terminal_number) in processes {
        let line = format!("{pid} ({command}) S {parent_pid} {pid} {pid} {terminal_number} -1 0\n");
        files.write(stat_path(*pid), line);
    }
    let entry_names: Vec<String> = processes
        .iter()
        .rev()
        .map(|parts| parts.0.to_string())
        .collect();
    let entry_names: Vec<&str> = entry_names.iter().map(String::as_str).collect();
    files.set_entries(PROC_PATH, &entry_names);
    files
}

/// The tree of the processes these files hold.
fn tree_of(files: &Rc<FakeFiles>) -> ProcessTree {
    ProcessTree::read(files, &PathBuf::from("/"))
}

/// The candidates on a machine of these processes.
fn candidates_of(processes: &[ProcessParts]) -> Vec<u32> {
    tree_of(&proc_of(processes)).window_pid_candidates()
}

#[test]
fn the_candidates_are_each_clients_chain_in_turn_without_repeats_the_server_or_pid_1() {
    assert_eq!(
        candidates_of(&ONE_CLIENT),
        [CLIENT_PID, SHELL_PID, TERMINAL_PID]
    );
    let both_clients = [ONE_CLIENT.as_slice(), &SECOND_CLIENT].concat();
    assert_eq!(
        candidates_of(&both_clients),
        [
            CLIENT_PID,
            SHELL_PID,
            TERMINAL_PID,
            SECOND_CLIENT_PID,
            SECOND_SHELL_PID
        ]
    );
    assert_eq!(candidates_of(&ONE_CLIENT[..4]), Vec::<u32>::new());
}

#[test]
fn a_chain_stops_at_a_parent_that_was_not_read() {
    let without_the_shell = [ONE_CLIENT[0], ONE_CLIENT[2], ONE_CLIENT[4]];
    assert_eq!(candidates_of(&without_the_shell), [CLIENT_PID]);
}

#[test]
fn a_chain_and_the_whole_list_are_bounded() {
    const FIRST_PID: u32 = 100;
    let chain_length = PROCESS_ANCESTOR_MAX_DEPTH as u32 + 4;
    let deep_chain: Vec<ProcessParts> = (FIRST_PID..FIRST_PID + chain_length)
        .map(|pid| match pid {
            FIRST_PID => (pid, "herdr", pid + 1, FIRST_TERMINAL_NUMBER),
            _ => (pid, "sh", pid + 1, NO_TERMINAL),
        })
        .collect();
    let deepest_pid = FIRST_PID + PROCESS_ANCESTOR_MAX_DEPTH as u32;
    assert_eq!(
        candidates_of(&deep_chain),
        Vec::from_iter(FIRST_PID..deepest_pid)
    );

    let client_count = FOCUS_WINDOW_PID_CANDIDATES_MAX as u32 + 6;
    let many_clients: Vec<ProcessParts> = (FIRST_PID..FIRST_PID + client_count)
        .map(|pid| (pid, "herdr", INIT_PID, FIRST_TERMINAL_NUMBER))
        .collect();
    let last_pid = FIRST_PID + FOCUS_WINDOW_PID_CANDIDATES_MAX as u32;
    assert_eq!(
        candidates_of(&many_clients),
        Vec::from_iter(FIRST_PID..last_pid)
    );
}

#[test]
fn processes_that_are_each_others_parents_end_the_chain_at_its_bound() {
    let each_others_parents = [
        (CLIENT_PID, "herdr", SHELL_PID, FIRST_TERMINAL_NUMBER),
        (SHELL_PID, "zsh", CLIENT_PID, FIRST_TERMINAL_NUMBER),
    ];
    assert_eq!(candidates_of(&each_others_parents), [CLIENT_PID, SHELL_PID]);
}

/// Each text differs from a stat line in one way.
#[test]
fn a_text_that_is_not_a_stat_line_is_no_process() {
    let good_line = "3003 (herdr) S 3002 3003 3002 34816 3003";
    let client = TreeProcess {
        parent_pid: SHELL_PID,
        is_herdr_client: true,
    };
    assert_eq!(tree_process_from(good_line), Some(client));
    for text in [
        "",
        "3003 herdr S 3002 3003 3002 34816 3003",
        "3003 herdr) S 3002 3003 3002 34816 3003",
        "3003 (herdr S 3002 3003 3002 34816 3003",
        "3003 (herdr) S 3002 3003 3002",
        "3003 (herdr) S zsh 3003 3002 34816 3003",
        "3003 (herdr) S 3002 3003 3002 pts0 3003",
    ] {
        assert_eq!(tree_process_from(text), None, "{text:?}");
    }
}

#[test]
fn only_the_entries_a_pid_names_are_read() {
    let files = proc_of(&ONE_CLIENT);
    let client_entry = CLIENT_PID.to_string();
    files.set_entries(
        PROC_PATH,
        &["self", &client_entry, "3003x", "+7", "sys", "99999999999"],
    );
    tree_of(&files);
    assert_eq!(files.take_work().read, [stat_path(CLIENT_PID)]);
}

#[test]
fn a_process_that_exits_before_its_read_is_skipped_and_is_no_failure() {
    let files = proc_of(&ONE_CLIENT);
    files.remove(&stat_path(SERVER_PID));
    let tree = tree_of(&files);
    assert_eq!(tree.read_failure_text, None);
    assert_eq!(
        tree.window_pid_candidates(),
        [CLIENT_PID, SHELL_PID, TERMINAL_PID]
    );
}

/// Files whose stat lines of these pids cannot be read, for a reason that is no exit.
struct FilesRefusing {
    files: Rc<FakeFiles>,
    refused_pids: Vec<u32>,
}

impl SessionFileReader for FilesRefusing {
    fn read_to_text(&self, path: &Path) -> Result<String, SessionReadFailure> {
        let refused_pid = self
            .refused_pids
            .iter()
            .find(|pid| Path::new(&stat_path(**pid)) == path);
        match refused_pid {
            Some(pid) => {
                let failure = ReadFailure::Other(format!("cannot read {pid}"));
                Err(SessionReadFailure::Unreadable(failure))
            }
            None => self.files.read_to_text(path),
        }
    }

    fn entry_names(&self, directory_path: &Path) -> Result<Vec<String>, ReadFailure> {
        self.files.entry_names(directory_path)
    }

    fn modified_usec(&self, path: &Path) -> Option<u64> {
        self.files.modified_usec(path)
    }
}

#[test]
fn the_first_stat_line_that_cannot_be_read_is_kept_to_log_and_the_rest_are_read() {
    let files = FilesRefusing {
        files: proc_of(&ONE_CLIENT),
        refused_pids: vec![SERVER_PID, TERMINAL_PID],
    };
    let tree = ProcessTree::read(&files, &PathBuf::from("/"));
    // The entries are listed last first, so the terminal's line is the first refused.
    assert_eq!(
        tree.read_failure_text,
        Some(format!("cannot read {TERMINAL_PID}"))
    );
    assert_eq!(tree.window_pid_candidates(), [CLIENT_PID, SHELL_PID]);
}

#[test]
fn a_proc_that_cannot_be_listed_names_no_window_and_says_why() {
    let files = proc_of(&ONE_CLIENT);
    files.refuse_listing(PROC_PATH, "permission denied");
    let tree = tree_of(&files);
    assert_eq!(tree.read_failure_text.as_deref(), Some("permission denied"));
    assert_eq!(tree.window_pid_candidates(), Vec::<u32>::new());
}
