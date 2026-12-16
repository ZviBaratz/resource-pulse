use std::cell::RefCell;
use std::fs;
use std::rc::Rc;

use super::super::checks_state::ChecksWait;
use super::super::gate_files::{FileSpan, RealGateFiles, SpanStart};
use super::super::test_support::{file_name, set_modified_usec, LoggedFiles, TestRoot};
use super::*;

/// 2025-12-13T18:20:30Z: the first tick of these rows.
const NOW_USEC: u64 = 1_765_650_030_000_000;
/// The sampler's pace: two seconds a tick.
const TICK_USEC: u64 = 2_000_000;
/// A time well before the first tick, for a folder that did not just change.
const EARLIER_USEC: u64 = NOW_USEC - 30_000_000;
/// The looks of a tick at which nothing changed and nothing runs: the times of the queue's two
/// folders and of the other machines' two.
const NO_CHANGE_LOOKS: [&str; 4] = [
    "time queue",
    "time runs",
    "time machines",
    "time remote-runs",
];
/// Another machine's file, as its link writes it, and where under a fixture root.
const MACHINE_FILE_RELATIVE_PATH: &str = "run/checks/machines/build-box";
const MACHINE_FILE_TEXT: &str =
    r#"{"format":1,"checked_at":1765650020,"reachable":true,"jobs":[]}"#;
/// A running check's scope, as its record names it and under a fixture root.
const SCOPE_DIR: &str = "/sys/fs/cgroup/checks.slice/checks-4100-912345.scope";

/// Paths whose looks fail, and how: each look at one, or at a path under it, fails so.
type PathFailures = Rc<RefCell<Vec<(PathBuf, ReadFailure)>>>;

/// The logged files, but that a look at a path the row made fail fails, and is not logged: a
/// folder whose mode refuses the reader, or a file that went.
struct FailingFiles {
    files: LoggedFiles,
    failures: PathFailures,
}

impl FailingFiles {
    /// How a look at `path` fails; `None` when it is looked at.
    fn failure_at(&self, path: &Path) -> Option<ReadFailure> {
        self.failures
            .borrow()
            .iter()
            .find(|(failing_path, _)| path.starts_with(failing_path))
            .map(|(_, failure)| failure.clone())
    }
}

impl GateFiles for FailingFiles {
    fn modified_nsec(&self, path: &Path) -> Result<u64, ReadFailure> {
        self.failure_at(path)
            .map_or_else(|| self.files.modified_nsec(path), Err)
    }
    fn entry_names(&self, folder_path: &Path) -> Result<Vec<String>, ReadFailure> {
        self.failure_at(folder_path)
            .map_or_else(|| self.files.entry_names(folder_path), Err)
    }
    fn read_to_text(&self, path: &Path) -> Result<String, ReadFailure> {
        self.failure_at(path)
            .map_or_else(|| self.files.read_to_text(path), Err)
    }
    fn read_span(
        &self,
        path: &Path,
        start: SpanStart,
        most_bytes: u64,
    ) -> Result<FileSpan, ReadFailure> {
        self.failure_at(path)
            .map_or_else(|| self.files.read_span(path, start, most_bytes), Err)
    }
}

/// A gate under a fixture root, its reader, the reader's log, and the paths whose looks fail.
struct Gate {
    root: TestRoot,
    reader: ChecksGateReader<FailingFiles>,
    log: Rc<RefCell<Vec<String>>>,
    failures: PathFailures,
}

impl Gate {
    /// An empty gate, its folders dated well before the first tick.
    fn new() -> Gate {
        let gate = Gate::with_no_folders();
        gate.root.make_gate_folders();
        gate.date_folders(EARLIER_USEC);
        gate
    }

    /// A root with no gate's folder in it yet, and its reader.
    fn with_no_folders() -> Gate {
        let root = TestRoot::new();
        let log = Rc::new(RefCell::new(Vec::new()));
        let failures = PathFailures::default();
        let files = FailingFiles {
            files: LoggedFiles {
                log: Rc::clone(&log),
            },
            failures: Rc::clone(&failures),
        };
        let reader = ChecksGateReader::new(root.gate_paths(), files);
        Gate {
            root,
            reader,
            log,
            failures,
        }
    }

    /// Sets both folders' times.
    fn date_folders(&self, usec: u64) {
        let paths = self.root.gate_paths();
        set_modified_usec(&paths.queue_folder, usec);
        set_modified_usec(&paths.runs_folder, usec);
    }

    /// Writes a heavy ticket that arrived `arrival_usec`, touched at `touched_usec`.
    fn write_ticket(&self, arrival_usec: u64, pid: u32, reason: &str, touched_usec: u64) -> String {
        let name = format!("{arrival_usec}-{pid}");
        let text = format!(
            "format=1\npid={pid}\nstart_time=1\nkind=heavy\nlabel=check {pid}\nneed_mib=1536\n\
             reason={reason}\nwaits_on=memory\nsince=1\nhead_waits_since=\n"
        );
        let relative_path = format!("run/checks/queue/{name}");
        self.root.write(&relative_path, &text);
        set_modified_usec(&self.root.path.join(&relative_path), touched_usec);
        name
    }

    /// Writes a running check's record, its process alive and its scope there.
    fn write_running_check(&self) {
        let text = format!(
            "format=1\nkind=heavy\nlabel=npm test\nneed_mib=1536\nouter_pid=4100\nstarted_at={}\n\
             scope_dir={SCOPE_DIR}\nchild_pid=4200\nchild_start=912400\n",
            EARLIER_USEC / 1_000_000
        );
        self.root.write("run/checks/runs/4100-912345", &text);
        self.root.write_process(4200, 912_400);
        self.root.write(
            &format!("{}/cgroup.events", SCOPE_DIR.trim_start_matches('/')),
            "populated 1\n",
        );
    }

    /// Makes each look at `relative_path`, and under it, fail as the real files fail for a folder
    /// whose mode refuses the reader.
    fn refuse(&self, relative_path: &str) {
        let path = self.root.path.join(relative_path);
        let failure_line = format!("{}: Permission denied (os error 13)", path.display());
        self.fail_looks_at(relative_path, ReadFailure::Other(failure_line));
    }

    /// Makes each look at `relative_path`, and under it, fail with `failure`.
    fn fail_looks_at(&self, relative_path: &str, failure: ReadFailure) {
        let path = self.root.path.join(relative_path);
        self.failures.borrow_mut().push((path, failure));
    }

    /// Lets every path be looked at again.
    fn allow_all(&self) {
        self.failures.borrow_mut().clear();
    }

    /// Ticks at `now_usec`, and gives what it did and what it read.
    fn tick(&mut self, now_usec: u64) -> (TickOutcome, Vec<String>) {
        self.log.borrow_mut().clear();
        let outcome = self.reader.tick(now_usec);
        (outcome, self.log.borrow().clone())
    }
}

#[test]
fn a_heartbeat_touch_costs_no_read() {
    let mut gate = Gate::new();
    let name = gate.write_ticket(EARLIER_USEC, 11, "", EARLIER_USEC + 1);
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    set_modified_usec(
        &gate.root.path.join(format!("run/checks/queue/{name}")),
        NOW_USEC + 1,
    );
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    // The four folders' times, and not the ticket's: its time as last seen is 32 s old, so it is
    // fresh still.
    assert_eq!(looks, NO_CHANGE_LOOKS);
}

#[test]
fn a_folder_changed_again_within_the_same_clock_step_is_read_again() {
    let mut gate = Gate::new();
    gate.date_folders(NOW_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().waiting_count, 0);
    // A ticket made in the same clock step leaves the folder's time as it was.
    gate.write_ticket(NOW_USEC, 11, "", NOW_USEC);
    gate.date_folders(NOW_USEC);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().waiting_count, 1);
    assert_eq!(
        gate.tick(NOW_USEC + 2 * TICK_USEC).0,
        TickOutcome::Unchanged
    );
}

#[test]
fn a_folder_that_changed_earlier_than_a_clock_step_is_not_read_again() {
    let mut gate = Gate::new();
    gate.date_folders(NOW_USEC - FOLDER_TIME_STEP_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Unchanged);
}

/// The looks of a tick that are reads: listings, files and spans, and no times.
fn reads_of(looks: &[String]) -> Vec<&String> {
    looks
        .iter()
        .filter(|look| !look.starts_with("time "))
        .collect()
}

#[test]
fn a_running_check_is_told_alive_by_its_scope_folder_alone_while_it_is_there() {
    let mut gate = Gate::new();
    gate.write_running_check();
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().running.len(), 1);
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    let scope_name = file_name(Path::new(SCOPE_DIR));
    assert_eq!(
        looks,
        [
            "time queue",
            "time runs",
            &format!("time {scope_name}"),
            "time machines",
            "time remote-runs"
        ]
    );
    // The scope goes and the process lives on: read again, and the run still runs.
    fs::remove_dir_all(gate.root.path.join("sys")).unwrap();
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().running.len(), 1);
}

#[test]
fn a_running_check_with_no_scope_folder_is_told_alive_by_its_process() {
    let mut gate = Gate::new();
    gate.write_running_check();
    fs::remove_dir_all(gate.root.path.join("sys")).unwrap();
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().running.len(), 1);
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert_eq!(reads_of(&looks), ["read stat"]);
    // Its checks was killed: the record stays, and the process goes with no folder changed.
    fs::remove_dir_all(gate.root.path.join("proc")).unwrap();
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert!(gate.reader.checks().running.is_empty());
}

#[test]
fn a_ticket_gone_stale_while_a_check_runs_is_passed_over() {
    let mut gate = Gate::new();
    gate.write_running_check();
    gate.write_ticket(
        EARLIER_USEC,
        11,
        "",
        NOW_USEC - STALE_TICKET_AGE_USEC + TICK_USEC / 2,
    );
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(gate.reader.checks().waiting_count, 1);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().waiting_count, 0);
}

#[test]
fn a_stale_ticket_touched_again_waits_again() {
    let mut gate = Gate::new();
    let name = gate.write_ticket(EARLIER_USEC, 11, "", NOW_USEC - STALE_TICKET_AGE_USEC - 1);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(gate.reader.checks().waiting_count, 0);
    assert_eq!(gate.reader.checks().hold, None);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Unchanged);
    // Its call was stopped, or the machine slept; it touches its ticket again.
    set_modified_usec(
        &gate.root.path.join(format!("run/checks/queue/{name}")),
        NOW_USEC + TICK_USEC,
    );
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().waiting_count, 1);
    assert!(gate.reader.checks().hold.is_some());
}

#[test]
fn a_folder_time_ahead_of_the_tick_is_not_read_again_at_every_tick() {
    let mut gate = Gate::new();
    gate.date_folders(NOW_USEC + 3_600_000_000);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Unchanged);
}

#[test]
fn only_files_named_as_runs_are_read() {
    let mut gate = Gate::new();
    gate.write_running_check();
    gate.root
        .write("run/checks/runs/4100-912345.inner", "started=1\n");
    gate.root.write("run/checks/runs/.tmp-4100", "format=1\n");
    gate.date_folders(EARLIER_USEC);
    let (_, looks) = gate.tick(NOW_USEC);
    let run_reads: Vec<&String> = looks
        .iter()
        .filter(|look| look.starts_with("read 4100"))
        .collect();
    assert_eq!(run_reads, ["read 4100-912345"]);
    assert!(
        !looks.iter().any(|look| look.contains(".tmp-")),
        "{looks:?}"
    );
}

#[test]
fn a_run_that_does_not_say_when_it_started_is_listed_last() {
    let mut gate = Gate::new();
    gate.write_running_check();
    gate.root.write(
        "run/checks/runs/4300-912500",
        "format=1\nkind=heavy\nlabel=no start\nouter_pid=4300\nchild_pid=4310\nchild_start=912510\n",
    );
    gate.root.write_process(4310, 912_510);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    let pids: Vec<u32> = gate
        .reader
        .checks()
        .running
        .iter()
        .map(|check| check.pid)
        .collect();
    assert_eq!(pids, [4100, 4300]);
}

#[test]
fn with_nothing_running_a_first_ticket_gone_stale_is_passed_over() {
    let mut gate = Gate::new();
    gate.write_ticket(
        EARLIER_USEC,
        11,
        "",
        NOW_USEC - STALE_TICKET_AGE_USEC + TICK_USEC / 2,
    );
    gate.write_ticket(EARLIER_USEC + 1, 12, "", NOW_USEC);
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.reader.checks().waiting.first().unwrap().pid, 11);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    let checks = gate.reader.checks();
    assert_eq!(checks.waiting_count, 1);
    assert_eq!(checks.waiting.first().unwrap().pid, 12);
}

#[test]
fn a_new_reason_is_read_from_the_first_ticket_alone() {
    let mut gate = Gate::new();
    gate.write_ticket(EARLIER_USEC, 11, "turn", NOW_USEC);
    gate.write_ticket(EARLIER_USEC + 1, 12, "turn", NOW_USEC);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    // The gate replaces both tickets for a new reason.
    gate.write_ticket(EARLIER_USEC, 11, "memory: needs 1536 MiB", NOW_USEC);
    gate.write_ticket(EARLIER_USEC + 1, 12, "memory too", NOW_USEC);
    gate.date_folders(EARLIER_USEC + 1);
    let (outcome, reads) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Read);
    let ticket_reads: Vec<&String> = reads
        .iter()
        .filter(|read| read.starts_with("read "))
        .collect();
    assert_eq!(ticket_reads, [&format!("read {EARLIER_USEC}-11")]);
    let hold = gate.reader.checks().hold.clone().unwrap();
    assert_eq!(hold.reason.as_deref(), Some("memory: needs 1536 MiB"));
    assert_eq!(hold.waits_on, Some(ChecksWait::Memory));
}

#[test]
fn a_gate_installed_later_is_read_once_its_folders_appear() {
    let root = TestRoot::new();
    let mut reader = ChecksGateReader::new(root.gate_paths(), RealGateFiles);
    assert_eq!(reader.tick(NOW_USEC), TickOutcome::Read);
    assert!(!reader.checks().is_gate_installed);
    assert_eq!(reader.read_failure(), None);
    assert_eq!(reader.tick(NOW_USEC + TICK_USEC), TickOutcome::Unchanged);
    root.make_gate_folders();
    assert_eq!(reader.tick(NOW_USEC + 2 * TICK_USEC), TickOutcome::Read);
    assert!(reader.checks().is_gate_installed);
    assert_eq!(reader.read_failure(), None);
}

/// A machine's link makes `machines/`, and the runtime folder with it, before any `checks` call
/// has made the queue's folders: the machine is listed at the next tick, and the gate read as
/// there; once the runtime folder goes, the gate is read as gone.
#[test]
fn a_machine_whose_folder_comes_before_the_queues_is_listed_and_the_gate_is_there() {
    let root = TestRoot::new();
    let mut reader = ChecksGateReader::new(root.gate_paths(), RealGateFiles);
    assert_eq!(reader.tick(NOW_USEC), TickOutcome::Read);
    assert!(!reader.checks().is_gate_installed);
    root.write(MACHINE_FILE_RELATIVE_PATH, MACHINE_FILE_TEXT);
    set_modified_usec(&root.gate_paths().machines_folder, EARLIER_USEC);
    assert_eq!(reader.tick(NOW_USEC + TICK_USEC), TickOutcome::Read);
    let machine_names: Vec<&str> = reader
        .checks()
        .machines
        .iter()
        .map(|machine| machine.name.as_str())
        .collect();
    assert_eq!(
        (reader.checks().is_gate_installed, machine_names),
        (true, vec!["build-box"])
    );
    assert_eq!(
        reader.tick(NOW_USEC + 2 * TICK_USEC),
        TickOutcome::Unchanged
    );
    // The runtime folder goes with only `machines/` in it, as at a logout, and no journal: the
    // gate is no longer there.
    fs::remove_dir_all(root.path.join("run/checks")).unwrap();
    assert_eq!(reader.tick(NOW_USEC + 3 * TICK_USEC), TickOutcome::Read);
    assert_eq!(
        (
            reader.checks().is_gate_installed,
            reader.checks().machines.len()
        ),
        (false, 0)
    );
}

#[test]
fn the_first_forty_waiting_are_listed_and_all_are_counted() {
    let mut gate = Gate::new();
    for pid in 1..=45 {
        gate.write_ticket(EARLIER_USEC + u64::from(pid), pid, "turn", NOW_USEC);
    }
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    let checks = gate.reader.checks();
    assert_eq!(checks.waiting_count, 45);
    assert_eq!(checks.waiting.len(), CHECKS_WAITING_MOST_LISTED);
    assert_eq!(checks.waiting.first().unwrap().pid, 1);
    assert_eq!(checks.waiting.last().unwrap().pid, 40);
    let hold = checks.hold.as_ref().unwrap();
    assert_eq!(hold.since_usec, EARLIER_USEC + 1);
}

#[test]
fn nothing_holds_the_queue_while_a_check_runs() {
    let mut gate = Gate::new();
    gate.write_running_check();
    gate.write_ticket(EARLIER_USEC, 11, "run: npm test", NOW_USEC);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    let checks = gate.reader.checks();
    assert_eq!(checks.running.len(), 1);
    assert_eq!(checks.waiting_count, 1);
    assert_eq!(checks.hold, None);
}

#[test]
fn a_fresh_tickets_time_is_looked_at_again_only_once_it_may_have_gone_stale() {
    let mut gate = Gate::new();
    let name = gate.write_ticket(EARLIER_USEC, 11, "", NOW_USEC - 50_000_000);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    set_modified_usec(
        &gate.root.path.join(format!("run/checks/queue/{name}")),
        NOW_USEC + 5_000_000,
    );
    // Its time as last seen is 62 s old: looked at, and found touched since.
    let (outcome, looks) = gate.tick(NOW_USEC + 12_000_000);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert!(looks.contains(&format!("time {name}")), "{looks:?}");
    // The time looked at is kept: 9 s old, it is not looked at again.
    let (outcome, looks) = gate.tick(NOW_USEC + 14_000_000);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert_eq!(looks, NO_CHANGE_LOOKS);
}

#[test]
fn after_the_clock_was_set_back_a_tickets_time_ahead_of_the_tick_is_looked_at() {
    let mut gate = Gate::new();
    gate.write_running_check();
    let name = gate.write_ticket(EARLIER_USEC, 11, "", NOW_USEC + 3_600_000_000);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(gate.reader.checks().waiting_count, 1);
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert!(looks.contains(&format!("time {name}")), "{looks:?}");
    // Its call was killed: its time stays where it was, and it goes stale a minute after the tick.
    set_modified_usec(
        &gate.root.path.join(format!("run/checks/queue/{name}")),
        NOW_USEC,
    );
    assert_eq!(
        gate.tick(NOW_USEC + 2 * TICK_USEC).0,
        TickOutcome::Unchanged
    );
    assert_eq!(
        gate.tick(NOW_USEC + STALE_TICKET_AGE_USEC + TICK_USEC).0,
        TickOutcome::Read
    );
    assert_eq!(gate.reader.checks().waiting_count, 0);
}

/// Whether the read's failure names `relative_path`.
fn is_failure_of(gate: &Gate, relative_path: &str) -> bool {
    gate.reader
        .read_failure()
        .is_some_and(|failure_line| failure_line.contains(relative_path))
}

/// A queue folder that refuses the reader leaves the read unmade, never an empty queue; the gate is
/// read again at each tick, as a mode changed back leaves the folder's time as it was; and once it
/// can be listed, the next tick reads the queue whole again.
#[test]
fn a_queue_folder_that_refuses_the_reader_is_read_again_at_each_tick_until_it_can_be() {
    let mut gate = Gate::new();
    gate.write_ticket(EARLIER_USEC, 11, "", NOW_USEC);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(
        (
            gate.reader.checks().waiting_count,
            gate.reader.read_failure()
        ),
        (1, None)
    );
    gate.refuse("run/checks/queue");
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    assert!(
        is_failure_of(&gate, "run/checks/queue"),
        "{:?}",
        gate.reader.read_failure()
    );
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert!(is_failure_of(&gate, "run/checks/queue"));
    gate.allow_all();
    assert_eq!(gate.tick(NOW_USEC + 3 * TICK_USEC).0, TickOutcome::Read);
    assert_eq!(
        (
            gate.reader.checks().waiting_count,
            gate.reader.read_failure()
        ),
        (1, None)
    );
    assert_eq!(
        gate.tick(NOW_USEC + 4 * TICK_USEC).0,
        TickOutcome::Unchanged
    );
}

/// A runs folder that refuses the reader leaves the read unmade, never a queue with nothing
/// running.
#[test]
fn a_runs_folder_that_refuses_the_reader_leaves_the_read_unmade() {
    let mut gate = Gate::new();
    gate.write_running_check();
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(gate.reader.checks().running.len(), 1);
    gate.refuse("run/checks/runs");
    gate.tick(NOW_USEC + TICK_USEC);
    assert!(
        is_failure_of(&gate, "run/checks/runs"),
        "{:?}",
        gate.reader.read_failure()
    );
}

/// A ticket the folder lists but that refuses the reader leaves the read unmade; one that went
/// between the listing and its read is no failure, and is not listed.
#[test]
fn a_ticket_that_refuses_the_reader_leaves_the_read_unmade_and_one_gone_does_not() {
    let mut gate = Gate::new();
    let refused_name = gate.write_ticket(EARLIER_USEC, 11, "", NOW_USEC);
    gate.fail_looks_at(
        &format!("run/checks/queue/{refused_name}"),
        ReadFailure::NotFound,
    );
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(
        (
            gate.reader.checks().waiting_count,
            gate.reader.read_failure()
        ),
        (0, None)
    );
    gate.allow_all();
    gate.refuse(&format!("run/checks/queue/{refused_name}"));
    gate.date_folders(EARLIER_USEC + 1);
    gate.tick(NOW_USEC + TICK_USEC);
    assert!(
        is_failure_of(&gate, &refused_name),
        "{:?}",
        gate.reader.read_failure()
    );
    // Let be read again, with no folder's time changed: the next tick reads it.
    gate.allow_all();
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert_eq!(
        (
            gate.reader.checks().waiting_count,
            gate.reader.read_failure()
        ),
        (1, None)
    );
}

/// A ticket read before whose time can no longer be looked at, as when the queue folder's mode
/// lets it be listed but no file in it be opened, leaves the read unmade at the tick that looks.
#[test]
fn a_kept_ticket_whose_time_refuses_the_reader_leaves_the_read_unmade() {
    let mut gate = Gate::new();
    let name = gate.write_ticket(EARLIER_USEC, 11, "", EARLIER_USEC);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(gate.reader.checks().waiting_count, 1);
    gate.refuse(&format!("run/checks/queue/{name}"));
    // Its time as last seen is 30 s old: it is looked at again once it may have gone stale.
    let (outcome, _) = gate.tick(NOW_USEC + STALE_TICKET_AGE_USEC);
    assert_eq!(outcome, TickOutcome::Read);
    assert!(
        is_failure_of(&gate, &name),
        "{:?}",
        gate.reader.read_failure()
    );
}

/// A runtime folder that cannot be looked at, for a reason other than its not being there, is a
/// gate that could not be read: not no gate, which would take the tile away. With the journal not
/// there either, the runtime folder's failure is the one said.
#[test]
fn a_runtime_folder_that_refuses_the_reader_is_a_gate_that_could_not_be_read_not_none() {
    let mut gate = Gate::new();
    gate.refuse("run/checks");
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert!(
        is_failure_of(&gate, "run/checks"),
        "{:?}",
        gate.reader.read_failure()
    );
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    gate.allow_all();
    gate.tick(NOW_USEC + 2 * TICK_USEC);
    assert!(gate.reader.checks().is_gate_installed);
    assert_eq!(gate.reader.read_failure(), None);
}

/// A journal that refuses the reader leaves the read unmade; one that is not there is no failure.
#[test]
fn a_journal_that_refuses_the_reader_leaves_the_read_unmade() {
    let mut gate = Gate::new();
    gate.tick(NOW_USEC);
    assert_eq!(gate.reader.read_failure(), None);
    gate.root.write("state/checks/journal.tsv", "");
    gate.refuse("state");
    gate.date_folders(EARLIER_USEC + 1);
    gate.tick(NOW_USEC + TICK_USEC);
    assert!(
        is_failure_of(&gate, "state"),
        "{:?}",
        gate.reader.read_failure()
    );
}

/// A gate that goes, after one that could not be read, is no gate, with no failure.
#[test]
fn a_gate_that_went_after_it_could_not_be_read_is_no_gate() {
    let mut gate = Gate::new();
    gate.refuse("run/checks/queue");
    gate.tick(NOW_USEC);
    assert!(gate.reader.read_failure().is_some());
    gate.allow_all();
    fs::remove_dir_all(gate.root.path.join("run")).unwrap();
    gate.tick(NOW_USEC + TICK_USEC);
    assert!(!gate.reader.checks().is_gate_installed);
    assert_eq!(gate.reader.read_failure(), None);
}

/// A read that a change of machines alone started, and that failed, keeps no folder times either:
/// once the journal can be read again, the next tick reads the gate whole.
#[test]
fn a_read_that_failed_at_a_change_of_machines_alone_is_read_again_at_the_next_tick() {
    let mut gate = Gate::with_no_folders();
    gate.tick(NOW_USEC);
    assert!(!gate.reader.checks().is_gate_installed);
    gate.root
        .write(MACHINE_FILE_RELATIVE_PATH, MACHINE_FILE_TEXT);
    set_modified_usec(&gate.root.gate_paths().machines_folder, EARLIER_USEC);
    gate.root.write("state/checks/journal.tsv", "");
    gate.refuse("state/checks/journal.tsv");
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    assert!(
        is_failure_of(&gate, "journal.tsv"),
        "{:?}",
        gate.reader.read_failure()
    );
    gate.allow_all();
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert_eq!(
        (
            gate.reader.checks().is_gate_installed,
            gate.reader.read_failure()
        ),
        (true, None)
    );
}

/// A file where the gate's state folder would be is no gate, as before: a path under a file is not
/// there, and no failure of the read.
#[test]
fn a_file_where_the_gates_folder_would_be_is_no_gate() {
    let root = TestRoot::new();
    root.write("state/checks", "");
    let mut reader = ChecksGateReader::new(root.gate_paths(), RealGateFiles);
    reader.tick(NOW_USEC);
    assert_eq!(
        (reader.checks().is_gate_installed, reader.read_failure()),
        (false, None)
    );
}

mod machines_refusals;
