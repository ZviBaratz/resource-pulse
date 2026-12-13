use super::super::gate_files::RealGateFiles;
use super::super::test_support::TestRoot;
use super::*;

/// A run's record as the gate writes it today, its process started.
const RUN_TEXT: &str = "format=1\nkind=heavy\nlabel=npm test\nneed_mib=1536\nouter_pid=4100\n\
outer_start=912345\nstarted_at=1765649000\nunit=checks-4100-912345.scope\n\
scope_dir=/sys/fs/cgroup/checks.slice/checks-4100-912345.scope\nchild_pid=4200\nchild_start=912400\n";
/// The same run before its process has started.
const STARTING_RUN_TEXT: &str =
    "format=1\nkind=exclusive\nlabel=perf\nneed_mib=1536\nouter_pid=4100\n\
started_at=1765649000\nscope_dir=/sys/fs/cgroup/app.slice/checks-4100-912345.scope\n";
/// Where that scope's events are, under a fixture root.
const SCOPE_EVENTS_PATH: &str = "sys/fs/cgroup/checks.slice/checks-4100-912345.scope/cgroup.events";

#[test]
fn a_record_reads_its_checks_process_from_its_name_and_its_own_from_child_pid() {
    let run = parse_run("4100-912345", RUN_TEXT).unwrap();
    assert_eq!(
        run.outer,
        ProcessStart {
            pid: 4100,
            start_time_ticks: 912_345
        }
    );
    assert_eq!(
        run.child,
        Some(ProcessStart {
            pid: 4200,
            start_time_ticks: 912_400
        })
    );
    assert!(!run.is_exclusive);
    assert_eq!(run.label, "npm test");
    assert_eq!(run.needed_memory_bytes, Some(1536 * 1_048_576));
    assert_eq!(run.started_at_usec, Some(1_765_649_000_000_000));
    assert_eq!(
        run.scope_folder.as_deref(),
        Some(Path::new(
            "/sys/fs/cgroup/checks.slice/checks-4100-912345.scope"
        ))
    );
}

#[test]
fn a_run_in_place_has_no_scope_folder() {
    let run = parse_run("4100-912345", &format!("{RUN_TEXT}in_place=1\n")).unwrap();
    assert_eq!(run.scope_folder, None);
}

#[test]
fn a_record_of_another_format_or_name_is_left_alone() {
    assert_eq!(parse_run("4100-912345", "format=2\nkind=heavy\n"), None);
    assert_eq!(parse_run("4100-912345.inner", RUN_TEXT), None);
}

#[test]
fn a_run_is_alive_while_its_process_lives_with_its_start_time() {
    let root = TestRoot::new();
    let run = parse_run("4100-912345", RUN_TEXT).unwrap();
    root.write_process(4200, 912_400);
    assert_eq!(
        run_liveness(&RealGateFiles, &root.gate_paths(), &run),
        RunLiveness::Alive
    );
}

#[test]
fn a_later_process_with_the_same_pid_is_not_the_run() {
    let root = TestRoot::new();
    let run = parse_run("4100-912345", RUN_TEXT).unwrap();
    root.write_process(4200, 999_999);
    assert_eq!(
        run_liveness(&RealGateFiles, &root.gate_paths(), &run),
        RunLiveness::Gone
    );
}

#[test]
fn a_run_whose_process_is_gone_is_alive_while_its_scope_is_populated() {
    let root = TestRoot::new();
    let run = parse_run("4100-912345", RUN_TEXT).unwrap();
    root.write(SCOPE_EVENTS_PATH, "populated 1\nfrozen 0\n");
    assert_eq!(
        run_liveness(&RealGateFiles, &root.gate_paths(), &run),
        RunLiveness::Alive
    );
    root.write(SCOPE_EVENTS_PATH, "populated 0\nfrozen 0\n");
    assert_eq!(
        run_liveness(&RealGateFiles, &root.gate_paths(), &run),
        RunLiveness::Gone
    );
}

#[test]
fn a_run_with_no_process_yet_is_starting_while_its_checks_lives() {
    let root = TestRoot::new();
    let run = parse_run("4100-912345", STARTING_RUN_TEXT).unwrap();
    assert!(run.is_exclusive);
    assert_eq!(
        run_liveness(&RealGateFiles, &root.gate_paths(), &run),
        RunLiveness::Gone
    );
    root.write_process(4100, 912_345);
    assert_eq!(
        run_liveness(&RealGateFiles, &root.gate_paths(), &run),
        RunLiveness::Starting
    );
}
