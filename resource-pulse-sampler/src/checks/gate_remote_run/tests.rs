use super::*;

/// A remote run's file in the gate's format 1, its run started on the machine.
const REMOTE_RUN_TEXT: &str = "format=1\nkind=heavy\nlabel=npm test\nneed_mib=1536\n\
checkout=/home/me/src/web/\nmachine=build-box\nremote_run=r-17\nouter_pid=4100\nouter_start=912345\n\
phase=running\nphase_since=1765649800\nclaimed_at=1765649700\nstarted_at=1765649750\n\
last_contact_at=1765650000\n";

#[test]
fn a_file_reads_its_machine_its_run_and_its_checks_process() {
    let remote_run = parse_remote_run("4100-912345", REMOTE_RUN_TEXT).unwrap();
    assert_eq!(
        remote_run,
        GateRemoteRun {
            outer: ProcessStart {
                pid: 4100,
                start_time_ticks: 912_345,
            },
            machine: "build-box".to_string(),
            remote_run: "r-17".to_string(),
            label: Some("npm test".to_string()),
            project: Some("web".to_string()),
            started_at_usec: Some(1_765_649_750_000_000),
            phase: Some(RemoteRunPhase::Running),
        }
    );
}

#[test]
fn a_run_not_started_yet_has_no_start_and_a_word_not_known_is_no_phase() {
    let text = REMOTE_RUN_TEXT
        .replace("started_at=1765649750", "started_at=")
        .replace("phase=running", "phase=landing")
        .replace("label=npm test", "label=")
        .replace("checkout=/home/me/src/web/", "checkout=/");
    let remote_run = parse_remote_run("4100-912345", &text).unwrap();
    assert_eq!(
        (
            remote_run.started_at_usec,
            remote_run.phase,
            remote_run.label,
            remote_run.project
        ),
        (None, None, None, None)
    );
}

#[test]
fn a_file_without_its_format_machine_run_or_process_or_with_another_name_is_left_alone() {
    let without = |line: &str| REMOTE_RUN_TEXT.replace(line, "");
    let left_alone = [
        ("4100-912345", without("format=1\n")),
        (
            "4100-912345",
            REMOTE_RUN_TEXT.replace("format=1", "format=2"),
        ),
        ("4100-912345", without("machine=build-box\n")),
        (
            "4100-912345",
            REMOTE_RUN_TEXT.replace("machine=build-box", "machine="),
        ),
        ("4100-912345", without("remote_run=r-17\n")),
        ("4100-912345", without("outer_pid=4100\n")),
        ("4100-912345", without("outer_start=912345\n")),
        (
            "4100-912345",
            REMOTE_RUN_TEXT.replace("outer_pid=4100", "outer_pid=x"),
        ),
        (".tmp-4100", REMOTE_RUN_TEXT.to_string()),
        ("4100-912345.inner", REMOTE_RUN_TEXT.to_string()),
    ];
    for (name, text) in left_alone {
        assert_eq!(parse_remote_run(name, &text), None, "{name}: {text}");
    }
}
