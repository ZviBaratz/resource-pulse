//! The other machines' part of the reader, ticked through the whole reader over a gate laid out
//! under a fixture root, its every look logged: what a tick with nothing changed costs, what a
//! machine's heartbeat costs and changes, and what is seen with no folder changed.

use std::cell::RefCell;
use std::fs;
use std::rc::Rc;

use super::super::gate_reader::{ChecksGateReader, TickOutcome};
use super::super::machines_state::RemoteRunPhase;
use super::super::test_support::{set_modified_usec, LoggedFiles, TestRoot};
use super::*;

/// 2025-12-13T18:20:30Z: the first tick of these rows, in microseconds.
const NOW_USEC: u64 = 1_765_650_030_000_000;
/// The same first tick, in seconds.
const NOW_SECONDS: u64 = 1_765_650_030;
/// The sampler's pace: two seconds a tick.
const TICK_USEC: u64 = 2_000_000;
/// A time well before the first tick, for a folder that did not just change.
const EARLIER_USEC: u64 = NOW_USEC - 30_000_000;
/// Microseconds in a second.
const MICROSECONDS_PER_SECOND: u64 = 1_000_000;
/// The looks of a tick at which nothing changed and nothing runs here: the times of the queue's
/// two folders, then of the other machines' two.
const NO_CHANGE_LOOKS: [&str; 4] = [
    "time queue",
    "time runs",
    "time machines",
    "time remote-runs",
];
/// The machine's file under the root.
const MACHINE_RELATIVE_PATH: &str = "run/checks/machines/build-box";
/// A second machine's file under the root, listed after the first.
const SECOND_MACHINE_RELATIVE_PATH: &str = "run/checks/machines/test-box";
/// A machine's file under the root, listed before the first.
const EARLIER_MACHINE_RELATIVE_PATH: &str = "run/checks/machines/alpha-box";
/// How long before a tick a rewrite of a machine's file dates its folder: more than a step of the
/// coarse clock, so that the tick after it does not read it again.
const REWRITE_BEFORE_TICK_USEC: u64 = 3 * MICROSECONDS_PER_SECOND;
/// A remote run's file under the root.
const REMOTE_RUN_RELATIVE_PATH: &str = "run/checks/remote-runs/4100-912345";
/// A job a `checks` call sent, as the machine's file lists it.
const SENT_JOB: &str = r#"{"label":"npm test","project":"web","started_at":1765649700,"source":"checks","remote_run":"r-17"}"#;

/// A machine's file as its link writes it, heard from at `checked_at_seconds`, its load `load1`.
fn machine_text(checked_at_seconds: u64, load1: &str, jobs: &str) -> String {
    format!(
        r#"{{"format":1,"machine":"build-box","checked_at":{checked_at_seconds},"reachable":true,"state_at":{checked_at_seconds},"accepting":true,"refuses_because":null,"load1":{load1},"load_limit":14,"cpus":16,"mem_available_mib":21504,"slots_total":2,"waiting":0,"jobs":[{jobs}]}}"#
    )
}

/// The remote run `r-17` to the machine, sent by `checks` process 4100, in its phase `phase`.
fn remote_run_text(phase: &str) -> String {
    format!(
        "format=1\nkind=heavy\nlabel=npm test\nneed_mib=1536\ncheckout=/home/me/web\nmachine=build-box\n\
         remote_run=r-17\nouter_pid=4100\nouter_start=912345\nphase={phase}\nstarted_at=1765649700\n"
    )
}

/// The looks of a tick whose machines changed: `looks`, then the look at the runtime folder that
/// decides again whether the gate is there.
fn looks_with_gate_decided(looks: &[impl AsRef<str>]) -> Vec<String> {
    looks
        .iter()
        .map(|look| look.as_ref().to_string())
        .chain(["time checks".to_string()])
        .collect()
}

/// A gate under a fixture root with the other machines' folders, its reader, and the reader's log.
struct Gate {
    root: TestRoot,
    reader: ChecksGateReader<LoggedFiles>,
    log: Rc<RefCell<Vec<String>>>,
}

impl Gate {
    /// An empty gate with both folders of other machines, `with_machine_folders` aside.
    fn new(with_machine_folders: bool) -> Gate {
        let root = TestRoot::new();
        root.make_gate_folders();
        let paths = root.gate_paths();
        if with_machine_folders {
            fs::create_dir_all(&paths.machines_folder).unwrap();
            fs::create_dir_all(&paths.remote_runs_folder).unwrap();
        }
        let log = Rc::new(RefCell::new(Vec::new()));
        let reader = ChecksGateReader::new(
            paths,
            LoggedFiles {
                log: Rc::clone(&log),
            },
        );
        Gate { root, reader, log }
    }

    /// Sets the times of every folder there is.
    fn date_folders(&self, usec: u64) {
        let paths = self.root.gate_paths();
        let folders = [
            paths.queue_folder,
            paths.runs_folder,
            paths.machines_folder,
            paths.remote_runs_folder,
        ];
        for folder in folders.iter().filter(|folder| folder.exists()) {
            set_modified_usec(folder, usec);
        }
    }

    /// Writes the remote run, its `checks` process alive.
    fn write_remote_run(&self, phase: &str) {
        self.root
            .write(REMOTE_RUN_RELATIVE_PATH, &remote_run_text(phase));
        self.root.write_process(4100, 912_345);
    }

    /// Ticks at `now_usec`, and gives what it did and what it looked at.
    fn tick(&mut self, now_usec: u64) -> (TickOutcome, Vec<String>) {
        self.log.borrow_mut().clear();
        let outcome = self.reader.tick(now_usec);
        (outcome, self.log.borrow().clone())
    }

    /// The machines as last read.
    fn machines(&self) -> &[Machine] {
        &self.reader.checks().machines
    }

    /// Rewrites the machine's file at `relative_path` as its link's next line, heard from at the
    /// tick `tick_usec` with the load `load1`, and ticks then: what it did, and the loads shown.
    fn tick_after_line(
        &mut self,
        relative_path: &str,
        tick_usec: u64,
        load1: &str,
    ) -> (TickOutcome, Vec<Option<u64>>) {
        let heard_at_seconds = tick_usec / MICROSECONDS_PER_SECOND;
        self.root
            .write(relative_path, &machine_text(heard_at_seconds, load1, ""));
        set_modified_usec(
            &self.root.gate_paths().machines_folder,
            tick_usec - REWRITE_BEFORE_TICK_USEC,
        );
        let (outcome, _) = self.tick(tick_usec);
        let loads_shown = self.machines().iter().map(|machine| machine.load).collect();
        (outcome, loads_shown)
    }
}

#[test]
fn a_tick_with_nothing_changed_costs_two_looks_more_than_the_queue_alone_and_no_read() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.2", ""),
    );
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.machines().len(), 1);
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert_eq!(looks, NO_CHANGE_LOOKS);
}

#[test]
fn with_no_folders_of_other_machines_the_two_looks_find_nothing_and_nothing_is_listed() {
    let mut gate = Gate::new(false);
    gate.date_folders(EARLIER_USEC);
    let (outcome, looks) = gate.tick(NOW_USEC);
    assert_eq!(outcome, TickOutcome::Read);
    assert!(gate.machines().is_empty());
    assert!(
        !looks
            .iter()
            .any(|look| look == "list machines" || look == "list remote-runs"),
        "{looks:?}"
    );
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert_eq!(looks, NO_CHANGE_LOOKS);
}

#[test]
fn a_heartbeat_rewrite_is_read_once_and_reads_the_same_until_a_figure_published_moves() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.2", ""),
    );
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    let machines_before = gate.machines().to_vec();
    // The link's next line: its times and the load moved, by less than a whole number.
    gate.root
        .write(MACHINE_RELATIVE_PATH, &machine_text(NOW_SECONDS, "6.3", ""));
    set_modified_usec(
        &gate.root.gate_paths().machines_folder,
        NOW_USEC - MICROSECONDS_PER_SECOND,
    );
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert_eq!(gate.machines(), machines_before.as_slice());
    let reads: Vec<&String> = looks
        .iter()
        .filter(|look| !look.starts_with("time "))
        .collect();
    assert_eq!(
        reads,
        ["list machines", "span build-box", "list remote-runs"]
    );
    // A load of 6.7, 0.2 past the half, is published as 7: that changes the checks.
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS + 10, "6.7", ""),
    );
    set_modified_usec(&gate.root.gate_paths().machines_folder, NOW_USEC);
    assert_eq!(
        gate.tick(NOW_USEC + 10 * MICROSECONDS_PER_SECOND).0,
        TickOutcome::Read
    );
    assert_eq!(gate.machines()[0].load, Some(7));
}

#[test]
fn a_load_that_alternates_across_a_half_is_read_at_each_line_and_changes_nothing() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.49", ""),
    );
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.machines()[0].load, Some(6));
    let lines_across_the_half = ["6.51", "6.49", "6.51", "6.5", "6.69", "6.49", "6.51"];
    for (line_index, load1) in lines_across_the_half.into_iter().enumerate() {
        let tick_usec = NOW_USEC + (line_index as u64 + 1) * 10 * MICROSECONDS_PER_SECOND;
        let shown = gate.tick_after_line(MACHINE_RELATIVE_PATH, tick_usec, load1);
        assert_eq!(
            shown,
            (TickOutcome::Unchanged, vec![Some(6)]),
            "load {load1}"
        );
    }
}

#[test]
fn the_number_moves_at_0_2_past_the_half_both_ways_and_a_load_that_moves_on_is_shown_at_once() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.2", ""),
    );
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert_eq!(gate.machines()[0].load, Some(6));
    let lines_and_shown = [
        ("7.0", TickOutcome::Read, Some(7)),
        ("6.49", TickOutcome::Unchanged, Some(7)),
        ("6.31", TickOutcome::Unchanged, Some(7)),
        ("6.3", TickOutcome::Read, Some(6)),
        ("6.69", TickOutcome::Unchanged, Some(6)),
        ("6.7", TickOutcome::Read, Some(7)),
        ("9.2", TickOutcome::Read, Some(9)),
        ("2.4", TickOutcome::Read, Some(2)),
    ];
    for (line_index, (load1, outcome, load_shown)) in lines_and_shown.into_iter().enumerate() {
        let tick_usec = NOW_USEC + (line_index as u64 + 1) * 10 * MICROSECONDS_PER_SECOND;
        let shown = gate.tick_after_line(MACHINE_RELATIVE_PATH, tick_usec, load1);
        assert_eq!(shown, (outcome, vec![load_shown]), "load {load1}");
    }
}

#[test]
fn each_machine_holds_the_number_it_showed_itself() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.49", ""),
    );
    gate.root.write(
        SECOND_MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.51", ""),
    );
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    let loads_shown: Vec<Option<u64>> =
        gate.machines().iter().map(|machine| machine.load).collect();
    assert_eq!(loads_shown, [Some(6), Some(7)]);
    // Each crosses the half the other way, and keeps its own number.
    let first_tick_usec = NOW_USEC + 10 * MICROSECONDS_PER_SECOND;
    let shown = gate.tick_after_line(MACHINE_RELATIVE_PATH, first_tick_usec, "6.51");
    assert_eq!(shown, (TickOutcome::Unchanged, vec![Some(6), Some(7)]));
    let second_tick_usec = first_tick_usec + 10 * MICROSECONDS_PER_SECOND;
    let shown = gate.tick_after_line(SECOND_MACHINE_RELATIVE_PATH, second_tick_usec, "6.49");
    assert_eq!(shown, (TickOutcome::Unchanged, vec![Some(6), Some(7)]));
}

#[test]
fn a_machine_listed_before_a_held_one_takes_nothing_of_its_number() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.49", ""),
    );
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    // A machine whose name sorts first arrives at the read of the held one's next line: the held
    // one is second in the list now, and each number stays with its own machine.
    let tick_usec = NOW_USEC + 10 * MICROSECONDS_PER_SECOND;
    gate.root.write(
        EARLIER_MACHINE_RELATIVE_PATH,
        &machine_text(tick_usec / MICROSECONDS_PER_SECOND, "6.51", ""),
    );
    let shown = gate.tick_after_line(MACHINE_RELATIVE_PATH, tick_usec, "6.51");
    assert_eq!(shown, (TickOutcome::Read, vec![Some(7), Some(6)]));
}

#[test]
fn silence_by_age_turns_with_no_file_changed_and_no_look_more_answering_at_exactly_150_s() {
    let mut gate = Gate::new(true);
    let checked_at_seconds = NOW_SECONDS - 140;
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(checked_at_seconds, "6.2", ""),
    );
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    assert!(gate.machines()[0].is_answering);
    assert_eq!(gate.machines()[0].last_answer_at_usec, None);
    let (outcome, looks) = gate.tick(NOW_USEC + 10 * MICROSECONDS_PER_SECOND);
    assert_eq!(
        (outcome, looks),
        (
            TickOutcome::Unchanged,
            NO_CHANGE_LOOKS.map(String::from).to_vec()
        )
    );
    assert!(gate.machines()[0].is_answering);
    let (outcome, looks) = gate.tick(NOW_USEC + 12 * MICROSECONDS_PER_SECOND);
    assert_eq!(outcome, TickOutcome::Read);
    assert_eq!(looks, looks_with_gate_decided(&NO_CHANGE_LOOKS));
    assert!(!gate.machines()[0].is_answering);
    assert_eq!(
        gate.machines()[0].last_answer_at_usec,
        Some(checked_at_seconds * MICROSECONDS_PER_SECOND)
    );
}

#[test]
fn a_remote_runs_end_is_seen_with_no_folder_changed_by_its_process_alone() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.2", SENT_JOB),
    );
    gate.write_remote_run("reconnecting");
    gate.date_folders(EARLIER_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    let job = &gate.machines()[0].jobs[0];
    assert_eq!(
        (job.phase, job.pid),
        (Some(RemoteRunPhase::Reconnecting), Some(4100))
    );
    let looks_with_run: Vec<String> = NO_CHANGE_LOOKS
        .iter()
        .map(|look| (*look).to_string())
        .chain(["read stat".to_string()])
        .collect();
    let (outcome, looks) = gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(
        (outcome, looks),
        (TickOutcome::Unchanged, looks_with_run.clone())
    );
    // Its `checks` was killed: the file stays, and the folders are as they were.
    fs::remove_dir_all(gate.root.path.join("proc")).unwrap();
    let (outcome, looks) = gate.tick(NOW_USEC + 2 * TICK_USEC);
    assert_eq!(
        (outcome, looks),
        (TickOutcome::Read, looks_with_gate_decided(&looks_with_run))
    );
    let job = &gate.machines()[0].jobs[0];
    assert_eq!((job.phase, job.pid), (None, None));
    let (outcome, looks) = gate.tick(NOW_USEC + 3 * TICK_USEC);
    assert_eq!(
        (outcome, looks),
        (
            TickOutcome::Unchanged,
            NO_CHANGE_LOOKS.map(String::from).to_vec()
        )
    );
}

#[test]
fn a_folder_of_other_machines_changed_within_the_same_clock_step_is_read_again() {
    let mut gate = Gate::new(true);
    gate.date_folders(EARLIER_USEC);
    set_modified_usec(&gate.root.gate_paths().machines_folder, NOW_USEC);
    assert_eq!(gate.tick(NOW_USEC).0, TickOutcome::Read);
    // A file made in the same clock step leaves the folder's time as it was.
    gate.root
        .write(MACHINE_RELATIVE_PATH, &machine_text(NOW_SECONDS, "6.2", ""));
    set_modified_usec(&gate.root.gate_paths().machines_folder, NOW_USEC);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    assert_eq!(gate.machines().len(), 1);
    assert_eq!(
        gate.tick(NOW_USEC + 2 * TICK_USEC).0,
        TickOutcome::Unchanged
    );
}

#[test]
fn a_file_longer_than_the_bound_is_left_alone() {
    let mut gate = Gate::new(true);
    let padding = " ".repeat(usize::try_from(MACHINE_FILE_MOST_BYTES).unwrap());
    let long_text = format!("{}{padding}", machine_text(NOW_SECONDS, "6.2", ""));
    gate.root.write(MACHINE_RELATIVE_PATH, &long_text);
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert!(gate.machines().is_empty());
}

/// With more machine files than are published, the first by name that can be read are listed,
/// and the rest cost not even a read.
#[test]
fn only_the_first_machine_files_by_name_are_read() {
    let mut gate = Gate::new(true);
    let file_count = CHECKS_MACHINES_MOST_LISTED + 1;
    for index in 0..file_count {
        gate.root.write(
            &format!("run/checks/machines/box-{index:02}"),
            &machine_text(NOW_SECONDS - 10, "6.2", ""),
        );
    }
    gate.date_folders(EARLIER_USEC);
    let (outcome, looks) = gate.tick(NOW_USEC);
    let expected_spans: Vec<String> = (0..CHECKS_MACHINES_MOST_LISTED)
        .map(|index| format!("span box-{index:02}"))
        .collect();
    assert_eq!(outcome, TickOutcome::Read);
    assert_eq!(machine_spans_of(&looks), expected_spans);
    assert_eq!(gate.machines().len(), CHECKS_MACHINES_MOST_LISTED);
}

/// Files left alone that come first by name hide no good file after them, up to the most tried.
#[test]
fn files_left_alone_first_by_name_do_not_hide_good_ones() {
    let mut gate = Gate::new(true);
    let other_format =
        machine_text(NOW_SECONDS - 10, "6.2", "").replace(r#""format":1"#, r#""format":2"#);
    for index in 0..CHECKS_MACHINES_MOST_LISTED {
        gate.root.write(
            &format!("run/checks/machines/a-old-{index:02}"),
            &other_format,
        );
    }
    for index in 0..=CHECKS_MACHINES_MOST_LISTED {
        gate.root.write(
            &format!("run/checks/machines/box-{index:02}"),
            &machine_text(NOW_SECONDS - 10, "6.2", ""),
        );
    }
    gate.date_folders(EARLIER_USEC);
    let (outcome, looks) = gate.tick(NOW_USEC);
    let names: Vec<&str> = gate
        .machines()
        .iter()
        .map(|machine| machine.name.as_str())
        .collect();
    let expected_names: Vec<String> = (0..CHECKS_MACHINES_MOST_LISTED)
        .map(|index| format!("box-{index:02}"))
        .collect();
    assert_eq!(outcome, TickOutcome::Read);
    assert_eq!(names, expected_names);
    assert_eq!(machine_spans_of(&looks).len(), MACHINE_FILES_MOST_READ);
}

/// The machine files a tick read, as its looks log them.
fn machine_spans_of(looks: &[String]) -> Vec<String> {
    looks
        .iter()
        .filter(|look| look.starts_with("span box-") || look.starts_with("span a-old-"))
        .cloned()
        .collect()
}

/// A remote run's file longer than its bound is left alone: its job is the machine's own, with no
/// phase and no process.
#[test]
fn a_remote_run_file_longer_than_the_bound_is_left_alone() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.2", SENT_JOB),
    );
    let padding = "#".repeat(usize::try_from(REMOTE_RUN_FILE_MOST_BYTES).unwrap());
    let long_text = format!("{}note={padding}\n", remote_run_text("running"));
    gate.root.write(REMOTE_RUN_RELATIVE_PATH, &long_text);
    gate.root.write_process(4100, 912_345);
    gate.date_folders(EARLIER_USEC);
    let (outcome, looks) = gate.tick(NOW_USEC);
    let job = &gate.machines()[0].jobs[0];
    assert_eq!(outcome, TickOutcome::Read);
    assert!(
        looks.iter().any(|look| look == "span 4100-912345"),
        "{looks:?}"
    );
    assert_eq!((job.phase, job.pid), (None, None));
}

/// A link's half-written `.tmp-<pid>` beside a machine's file, and one of that form beside a remote
/// run's, is never read, so never served: a link writes its file whole under that name, then
/// renames it into place.
#[test]
fn a_half_written_file_beside_a_machines_or_a_remote_runs_is_never_read() {
    let mut gate = Gate::new(true);
    gate.root.write(
        MACHINE_RELATIVE_PATH,
        &machine_text(NOW_SECONDS - 10, "6.2", SENT_JOB),
    );
    gate.root.write(
        "run/checks/machines/.tmp-4200",
        &machine_text(NOW_SECONDS - 5, "6.3", SENT_JOB),
    );
    gate.write_remote_run("running");
    gate.root.write(
        "run/checks/remote-runs/.tmp-4100",
        &remote_run_text("preparing"),
    );
    gate.date_folders(EARLIER_USEC);
    let (outcome, looks) = gate.tick(NOW_USEC);
    let names: Vec<&str> = gate
        .machines()
        .iter()
        .map(|machine| machine.name.as_str())
        .collect();
    assert_eq!(outcome, TickOutcome::Read);
    assert!(
        !looks.iter().any(|look| look.contains(".tmp-")),
        "{looks:?}"
    );
    assert_eq!(names, ["build-box"]);
    assert_eq!(
        gate.machines()[0].jobs[0].phase,
        Some(RemoteRunPhase::Running)
    );
}

/// Only a name a link gives a machine's file is read: an ssh name of ASCII letters, digits, `.`,
/// `_` and `-`, starting with a letter or digit, at most 64 bytes.
#[test]
fn only_names_a_link_gives_a_machines_file_are_read() {
    let mut gate = Gate::new(true);
    let longest_name = "b".repeat(MACHINE_NAME_MOST_BYTES);
    let too_long_name = "c".repeat(MACHINE_NAME_MOST_BYTES + 1);
    let read_names = ["box.local", "Box_2", longest_name.as_str()];
    let unread_names = [
        "_box",
        "-box",
        "box~",
        "box local",
        "bóx",
        too_long_name.as_str(),
    ];
    for name in read_names.iter().chain(&unread_names) {
        gate.root.write(
            &format!("run/checks/machines/{name}"),
            &machine_text(NOW_SECONDS - 10, "6.2", ""),
        );
    }
    gate.date_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    let mut names: Vec<&str> = gate
        .machines()
        .iter()
        .map(|machine| machine.name.as_str())
        .collect();
    names.sort_unstable();
    let mut expected_names = read_names.to_vec();
    expected_names.sort_unstable();
    assert_eq!(names, expected_names);
}
