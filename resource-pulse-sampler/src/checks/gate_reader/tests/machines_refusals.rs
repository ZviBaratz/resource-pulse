//! The other machines' folders and files that refuse the reader: each leaves the whole read
//! unmade, never a gate with no other machine linked, and is read again at each tick until a read
//! is whole again. Folders not there are no failure, as before.

use std::os::unix::fs::PermissionsExt;

use super::*;

/// The other machines' folder under the root.
const MACHINES_FOLDER_RELATIVE_PATH: &str = "run/checks/machines";
/// The folder of checks sent to other machines under the root.
const REMOTE_RUNS_FOLDER_RELATIVE_PATH: &str = "run/checks/remote-runs";
/// The queue's folder under the root.
const QUEUE_FOLDER_RELATIVE_PATH: &str = "run/checks/queue";
/// A remote run's file name: its `checks` process and that process's start.
const REMOTE_RUN_NAME: &str = "4100-912345";
/// A remote run's file under the root.
const REMOTE_RUN_FILE_RELATIVE_PATH: &str = "run/checks/remote-runs/4100-912345";
/// The remote run `r-17` to the machine, sent by `checks` process 4100.
const REMOTE_RUN_FILE_TEXT: &str = "format=1\nkind=heavy\nlabel=npm test\nneed_mib=1536\n\
    checkout=/home/me/web\nmachine=build-box\nremote_run=r-17\nouter_pid=4100\n\
    outer_start=912345\nphase=running\nstarted_at=1765649700\n";
/// A load that rounds to 3, shown first.
const LOAD_SHOWN_AS_THREE: &str = "2.6";
/// A load that rounds to 2, but is less than the hold's margin from 3.
const LOAD_HELD_AT_THREE: &str = "2.4";
/// The mode of a folder that shuts everybody but root out.
const SHUT_FOLDER_MODE: u32 = 0o000;
/// The mode a test's folder is given back, so that its root can be removed.
const OPEN_FOLDER_MODE: u32 = 0o755;

impl Gate {
    /// A gate with one machine's file, read whole at the first tick: its folders, the machines'
    /// among them, dated well before it.
    fn with_one_machine() -> Gate {
        let mut gate = Gate::new();
        gate.root
            .write(MACHINE_FILE_RELATIVE_PATH, MACHINE_FILE_TEXT);
        gate.date_machine_folders(EARLIER_USEC);
        gate.tick(NOW_USEC);
        assert_eq!(
            (
                gate.reader.checks().machines.len(),
                gate.reader.read_failure()
            ),
            (1, None)
        );
        gate
    }

    /// Sets the times of the other machines' folders that are there.
    fn date_machine_folders(&self, usec: u64) {
        let paths = self.root.gate_paths();
        let folders = [paths.machines_folder, paths.remote_runs_folder];
        for folder in folders.iter().filter(|folder| folder.exists()) {
            set_modified_usec(folder, usec);
        }
    }
}

/// A `machines/` folder that refuses the reader, with the queue as it was, leaves the read unmade,
/// never a gate with no other machine; it is read again at each tick, and once it can be, the next
/// tick reads the machine again and the tick after reads nothing.
#[test]
fn a_machines_folder_that_refuses_the_reader_leaves_the_read_unmade_until_it_can_be_read() {
    let mut gate = Gate::with_one_machine();
    gate.refuse(MACHINES_FOLDER_RELATIVE_PATH);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Read);
    assert!(
        is_failure_of(&gate, MACHINES_FOLDER_RELATIVE_PATH),
        "{:?}",
        gate.reader.read_failure()
    );
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert!(is_failure_of(&gate, MACHINES_FOLDER_RELATIVE_PATH));
    gate.allow_all();
    assert_eq!(gate.tick(NOW_USEC + 3 * TICK_USEC).0, TickOutcome::Read);
    assert_eq!(
        (
            gate.reader.checks().machines.len(),
            gate.reader.read_failure()
        ),
        (1, None)
    );
    // Settled: the tick after looks at the four folders' times alone, and lists none.
    let (outcome, looks) = gate.tick(NOW_USEC + 4 * TICK_USEC);
    assert_eq!(outcome, TickOutcome::Unchanged);
    assert_eq!(looks, NO_CHANGE_LOOKS);
}

/// The machine's file as its link writes it, its load `load1`.
fn machine_text_with_load(load1: &str) -> String {
    format!(
        r#"{{"format":1,"machine":"build-box","checked_at":1765650020,"reachable":true,"state_at":1765650020,"accepting":true,"refuses_because":null,"load1":{load1},"load_limit":14,"cpus":16,"mem_available_mib":21504,"slots_total":2,"waiting":0,"jobs":[]}}"#
    )
}

/// A machine's load is held against the number it showed before a read that could not be made
/// whole: the machines stay as last read whole until a read is whole again.
#[test]
fn a_load_near_a_half_is_held_across_a_read_that_could_not_be_made_whole() {
    let mut gate = Gate::new();
    gate.root.write(
        MACHINE_FILE_RELATIVE_PATH,
        &machine_text_with_load(LOAD_SHOWN_AS_THREE),
    );
    gate.date_machine_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(loads_shown(&gate), vec![Some(3)]);
    gate.refuse(MACHINES_FOLDER_RELATIVE_PATH);
    gate.tick(NOW_USEC + TICK_USEC);
    assert!(gate.reader.read_failure().is_some());
    gate.root.write(
        MACHINE_FILE_RELATIVE_PATH,
        &machine_text_with_load(LOAD_HELD_AT_THREE),
    );
    gate.allow_all();
    gate.tick(NOW_USEC + 2 * TICK_USEC);
    assert_eq!(
        (loads_shown(&gate), gate.reader.read_failure()),
        (vec![Some(3)], None)
    );
}

/// The load each machine shows, as last read.
fn loads_shown(gate: &Gate) -> Vec<Option<u64>> {
    gate.reader
        .checks()
        .machines
        .iter()
        .map(|machine| machine.load)
        .collect()
}

/// A `machines/` folder that held no machine and then refuses the reader is a change, though the
/// machines worked out are none both times: a refusal is never read as an empty folder.
#[test]
fn an_empty_machines_folder_that_then_refuses_the_reader_is_a_change() {
    let mut gate = Gate::new();
    fs::create_dir_all(gate.root.gate_paths().machines_folder).unwrap();
    gate.date_machine_folders(EARLIER_USEC);
    gate.tick(NOW_USEC);
    assert_eq!(gate.tick(NOW_USEC + TICK_USEC).0, TickOutcome::Unchanged);
    gate.refuse(MACHINES_FOLDER_RELATIVE_PATH);
    assert_eq!(gate.tick(NOW_USEC + 2 * TICK_USEC).0, TickOutcome::Read);
    assert!(
        is_failure_of(&gate, MACHINES_FOLDER_RELATIVE_PATH),
        "{:?}",
        gate.reader.read_failure()
    );
}

/// A `remote-runs/` folder, or a run's file in it, that refuses the reader leaves the read unmade.
#[test]
fn a_remote_runs_folder_or_file_that_refuses_the_reader_leaves_the_read_unmade() {
    let mut gate = Gate::with_one_machine();
    gate.root
        .write(REMOTE_RUN_FILE_RELATIVE_PATH, REMOTE_RUN_FILE_TEXT);
    gate.date_machine_folders(EARLIER_USEC + 1);
    gate.refuse(REMOTE_RUN_FILE_RELATIVE_PATH);
    gate.tick(NOW_USEC + TICK_USEC);
    assert!(
        is_failure_of(&gate, REMOTE_RUN_NAME),
        "{:?}",
        gate.reader.read_failure()
    );
    gate.allow_all();
    gate.refuse(REMOTE_RUNS_FOLDER_RELATIVE_PATH);
    gate.tick(NOW_USEC + 2 * TICK_USEC);
    assert!(
        is_failure_of(&gate, REMOTE_RUNS_FOLDER_RELATIVE_PATH)
            && !is_failure_of(&gate, REMOTE_RUN_NAME),
        "{:?}",
        gate.reader.read_failure()
    );
}

/// A machine's file that refuses the reader leaves the read unmade; one that went between the
/// listing and its read does not.
#[test]
fn a_machines_file_that_refuses_the_reader_leaves_the_read_unmade_and_one_gone_does_not() {
    let mut gate = Gate::new();
    gate.root
        .write(MACHINE_FILE_RELATIVE_PATH, MACHINE_FILE_TEXT);
    gate.date_machine_folders(EARLIER_USEC);
    gate.refuse(MACHINE_FILE_RELATIVE_PATH);
    gate.tick(NOW_USEC);
    assert!(
        is_failure_of(&gate, "machines/build-box"),
        "{:?}",
        gate.reader.read_failure()
    );
    gate.allow_all();
    gate.fail_looks_at(MACHINE_FILE_RELATIVE_PATH, ReadFailure::NotFound);
    gate.tick(NOW_USEC + TICK_USEC);
    assert_eq!(
        (
            gate.reader.checks().is_gate_installed,
            gate.reader.checks().machines.len(),
            gate.reader.read_failure()
        ),
        (true, 0, None)
    );
}

/// With the queue's own folder refusing the reader too, the queue's failure is the one kept.
#[test]
fn the_queues_own_failure_is_kept_before_the_machines() {
    let mut gate = Gate::with_one_machine();
    gate.refuse(MACHINES_FOLDER_RELATIVE_PATH);
    gate.refuse(QUEUE_FOLDER_RELATIVE_PATH);
    gate.tick(NOW_USEC + TICK_USEC);
    assert!(
        is_failure_of(&gate, QUEUE_FOLDER_RELATIVE_PATH),
        "{:?}",
        gate.reader.read_failure()
    );
}

/// The other machines' folders not there are no failure: the gate is read whole, with no machine.
#[test]
fn the_other_machines_folders_not_there_are_no_failure() {
    let mut gate = Gate::new();
    gate.tick(NOW_USEC);
    assert_eq!(
        (
            gate.reader.checks().is_gate_installed,
            gate.reader.checks().machines.len(),
            gate.reader.read_failure()
        ),
        (true, 0, None)
    );
}

/// A real `machines/` folder whose mode shuts the reader out, its time still looked at, leaves the
/// read unmade: its listing fails. Root reads any folder, so the row has nothing to show there.
#[test]
fn a_machines_folder_whose_mode_shuts_the_reader_out_leaves_the_read_unmade() {
    let root = TestRoot::new();
    root.make_gate_folders();
    root.write(MACHINE_FILE_RELATIVE_PATH, MACHINE_FILE_TEXT);
    let machines_folder = root.gate_paths().machines_folder;
    let set_mode = |mode: u32| {
        fs::set_permissions(&machines_folder, fs::Permissions::from_mode(mode)).unwrap();
    };
    set_mode(SHUT_FOLDER_MODE);
    // Run as root, the folder is read whatever its mode: nothing to show.
    if fs::read_dir(&machines_folder).is_ok() {
        set_mode(OPEN_FOLDER_MODE);
        return;
    }
    let mut reader = ChecksGateReader::new(root.gate_paths(), RealGateFiles);
    reader.tick(NOW_USEC);
    let failure_while_shut = reader.read_failure().map(str::to_owned);
    set_mode(OPEN_FOLDER_MODE);
    reader.tick(NOW_USEC + TICK_USEC);
    assert!(
        failure_while_shut
            .as_deref()
            .is_some_and(|failure_line| failure_line.contains(MACHINES_FOLDER_RELATIVE_PATH)),
        "{failure_while_shut:?}"
    );
    assert_eq!(
        (reader.checks().machines.len(), reader.read_failure()),
        (1, None)
    );
}
