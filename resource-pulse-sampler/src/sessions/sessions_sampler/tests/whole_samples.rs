//! What one full sample gives, and what herdr's failures make of it.

use super::*;

/// When a process whose start is `start_time_ticks` started, seen from [`START_USEC`], in seconds.
fn age_seconds_at_start(start_time_ticks: u64) -> f64 {
    let started_at_seconds = BOOT_TIME_SECONDS + start_time_ticks / 100;
    (START_USEC / USEC_PER_SECOND - started_at_seconds) as f64
}

/// Three Claude panes, and one of another agent. `p1`'s transcript is at its own path; `p2`'s only
/// in a clauth profile's runtime projects; `p3` has none. Each one's process is Claude by one of the
/// rules only: its name, the basename of its first argument, the path of its versioned binary.
fn three_pane_desk() -> Desk {
    let desk = Desk::empty();
    let with_fields = |mut agent: Value, fields: Value| {
        let agent_fields = agent.as_object_mut().unwrap();
        agent_fields.extend(fields.as_object().unwrap().clone());
        agent
    };
    desk.workspaces.borrow_mut().extend([
        json!({"workspace_id": "w1", "label": "Home sync"}),
        json!({"workspace_id": "w2", "label": "Reports"}),
    ]);
    desk.add_agent(with_fields(
        claude_agent("p1", "sess-one", "working"),
        json!({"cwd": "/home/tester/dev/home-sync",
            "tokens": {"acct": "account-a", "ctx_ok": "▅ 62%"}}),
    ));
    desk.add_agent(with_fields(
        claude_agent("p2", "sess-two", "idle"),
        json!({"workspace_id": "w2"}),
    ));
    desk.add_agent(with_fields(
        claude_agent("p3", "sess-three", "blocked"),
        json!({"workspace_id": "w2"}),
    ));
    desk.add_agent(with_fields(
        claude_agent("p4", "sess-codex", "working"),
        json!({"agent": "codex"}),
    ));
    let processes = [
        (
            "p1",
            json!({"pid": 1001, "name": "claude", "argv": ["node", "/opt/claude-code/cli.js"]}),
        ),
        (
            "p2",
            json!({"pid": 1002, "name": "node", "argv": ["/usr/local/bin/claude"]}),
        ),
        (
            "p3",
            json!({"pid": 1003, "name": "2.1.251",
            "argv": ["/home/tester/.local/share/claude/versions/2.1.251"]}),
        ),
    ];
    let working_directories = [
        "/home/tester/dev/home-sync",
        "/srv/reports",
        "/srv/teammate",
    ];
    for ((pane_id, process), working_directory) in processes.into_iter().zip(working_directories) {
        desk.run_in_pane(pane_id, process, working_directory);
    }
    desk.start_process(1001, START_TICKS, 3 * KIB_PER_GIB);
    desk.start_process(1003, LATER_START_TICKS, KIB_PER_GIB / 2);
    // Half of p2's memory is swapped out.
    desk.start_process(1002, START_TICKS, KIB_PER_GIB);
    desk.files
        .write(status_path(1002), status_text(KIB_PER_GIB, KIB_PER_GIB));
    desk.files.set_modified(
        format!("{CLAUDE_PROJECTS_ROOT}/-home-tester-dev-home-sync/sess-one.jsonl"),
        START_USEC - 30 * USEC_PER_SECOND,
    );
    let runtime_projects = format!("{CLAUTH_PROFILES_ROOT}/account-b/runtime-ab12/projects");
    desk.files.set_modified(
        format!("{runtime_projects}/-elsewhere/sess-two.jsonl"),
        START_USEC - 600 * USEC_PER_SECOND,
    );
    let directories: [(&str, &[&str]); 5] = [
        (
            CLAUDE_PROJECTS_ROOT,
            &["-other", "-home-tester-dev-home-sync"],
        ),
        (CLAUTH_PROFILES_ROOT, &["account-b", "account-a"]),
        (
            "/home/tester/.clauth/profiles/account-a",
            &["settings.json"],
        ),
        (
            "/home/tester/.clauth/profiles/account-b",
            &["runtime-ab12", "settings.json"],
        ),
        (&runtime_projects, &["-elsewhere"]),
    ];
    for (directory, entry_names) in directories {
        desk.files.set_entries(directory, entry_names);
    }
    desk
}

/// The rows come from the snapshot, the transcripts and the processes, each named by its workspace;
/// herdr is asked for the snapshot, then for each Claude pane's process, in order.
#[test]
fn a_sample_builds_the_rows_from_the_snapshot_the_transcripts_and_the_processes() {
    let desk = three_pane_desk();
    let source = sample_of(&mut desk.sampler());
    let rows: Vec<_> = source
        .rows
        .iter()
        .map(|row| {
            (
                row.id.as_str(),
                row.name.as_str(),
                row.state.name(),
                row.memory_bytes,
                row.idle_seconds,
                row.is_idle_from_process_age,
            )
        })
        .collect();
    let gib = |count: f64| Some(count * BYTES_PER_GIB);
    let teammate_age = age_seconds_at_start(LATER_START_TICKS);
    assert_eq!(
        rows,
        [
            ("w1:p1", "Home sync", "working", gib(3.0), Some(30.0), false),
            ("w2:p2", "Reports", "idle", gib(2.0), Some(600.0), false),
            (
                "w2:p3",
                "Reports",
                "blocked",
                gib(0.5),
                Some(teammate_age),
                true
            ),
        ]
    );
    assert_eq!(row_of(&source, "p1").account.as_deref(), Some("account-a"));
    assert_eq!(source.total_memory_bytes, gib(5.5));
    assert_eq!(
        (source.sampled_at_usec, source.interval_seconds),
        (START_USEC, INTERVAL_SECONDS)
    );
    let asked_of_pane =
        |pane_id: &str| ("pane.process_info".to_string(), Some(pane_id.to_string()));
    assert_eq!(
        desk.herdr.take_requests(),
        [
            ("session.snapshot".to_string(), None),
            asked_of_pane("p1"),
            asked_of_pane("p2"),
            asked_of_pane("p3"),
        ]
    );
}

/// No directory is listed twice in a sample, and none is remembered for the next.
#[test]
fn each_directory_is_listed_at_most_once_a_full_sample_and_again_by_the_next() {
    let desk = three_pane_desk();
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    let first_listed = desk.files.take_work().listed;
    let distinct_directories: HashSet<&String> = first_listed.iter().collect();
    assert_eq!(
        first_listed.len(),
        distinct_directories.len(),
        "{first_listed:?}"
    );
    assert!(first_listed.iter().any(|path| path == CLAUDE_PROJECTS_ROOT));
    desk.age_facts();
    sample_of(&mut sampler);
    assert_eq!(desk.files.take_work().listed, first_listed);
}

/// The process's own directory, not the pane's, names the transcript's project: found there, it
/// needs no search.
#[test]
fn a_transcript_at_its_own_path_needs_no_search() {
    let desk = Desk::of_panes(&["p1"]);
    desk.change_agent("p1", json!({"cwd": "/srv/p1/subdirectory"}));
    desk.files.set_modified(
        format!("{CLAUDE_PROJECTS_ROOT}/-srv-p1/sess-p1.jsonl"),
        START_USEC - 30 * USEC_PER_SECOND,
    );
    let source = sample_of(&mut desk.sampler());
    assert_eq!(row_of(&source, "p1").idle_seconds, Some(30.0));
    assert_eq!(desk.files.take_work().listed, [FAKE_SESSIONS_FOLDER]);
}

/// Where herdr names no directory of a Claude process, the pane's own names the project.
#[test]
fn without_a_processs_directory_the_panes_names_the_project() {
    let desk = Desk::of_panes(&["p1"]);
    let shell = json!({"pid": 10, "name": "zsh", "argv": ["-zsh"]});
    desk.run_in_pane("p1", shell, "/srv/of-the-shell");
    desk.files.set_modified(
        format!("{CLAUDE_PROJECTS_ROOT}/-srv-p1/sess-p1.jsonl"),
        START_USEC - 30 * USEC_PER_SECOND,
    );
    let source = sample_of(&mut desk.sampler());
    assert_eq!(row_of(&source, "p1").idle_seconds, Some(30.0));
    assert_eq!(desk.files.take_work().listed, [FAKE_SESSIONS_FOLDER]);
}

/// Without its socket herdr is not running: no session, nothing read, and nothing to log.
#[test]
fn no_socket_is_herdr_not_running_and_no_error() {
    let desk = Desk::of_panes(&["p1"]);
    desk.herdr
        .snapshot_failure
        .replace(Some(HerdrErrorCode::NoSocket));
    let source = sample_of(&mut desk.sampler());
    assert_eq!(
        source,
        SessionsSource::without_herdr(START_USEC, INTERVAL_SECONDS)
    );
    assert_eq!(desk.files.take_work(), Default::default());
    assert!(desk.logged_lines.borrow().is_empty());
}

/// A refused connection is herdr not running too, and is logged once, not at every sample, whatever
/// the failure says.
#[test]
fn a_refused_connection_is_herdr_not_running_and_is_logged_once() {
    let desk = Desk::of_panes(&["p1"]);
    desk.herdr
        .snapshot_failure
        .replace(Some(HerdrErrorCode::ConnectRefused));
    let mut sampler = desk.sampler();
    for failure_message in ["made to fail", "made to fail otherwise"] {
        desk.herdr.failure_message.replace(failure_message.into());
        assert!(!sample_of(&mut sampler).is_herdr_running);
    }
    assert_eq!(
        *desk.logged_lines.borrow(),
        ["resource-pulse: sessions: herdr: connect-refused, read as not running: herdr: made to fail"]
    );
}

/// Any other failure of herdr's is the sample's, for its caller to log.
#[test]
fn any_other_failure_of_herdrs_fails_the_sample() {
    for failure_code in [
        HerdrErrorCode::Timeout,
        HerdrErrorCode::Malformed,
        HerdrErrorCode::RemoteError,
        HerdrErrorCode::Closed,
    ] {
        let desk = Desk::of_panes(&["p1"]);
        desk.herdr.snapshot_failure.replace(Some(failure_code));
        let failure = desk.sampler().sample(INTERVAL_SECONDS).unwrap_err();
        assert_eq!(failure.code, failure_code);
        assert!(desk.logged_lines.borrow().is_empty());
    }
}

/// So it is when herdr fails to say what a pane holds, but for its own error about that pane.
#[test]
fn a_failure_to_ask_about_a_pane_fails_the_sample() {
    for failure_code in [
        HerdrErrorCode::NoSocket,
        HerdrErrorCode::ConnectRefused,
        HerdrErrorCode::Timeout,
        HerdrErrorCode::Malformed,
        HerdrErrorCode::Closed,
    ] {
        let desk = Desk::of_panes(&["p1"]);
        desk.herdr.process_info_failure.replace(Some(failure_code));
        let failure = desk.sampler().sample(INTERVAL_SECONDS).unwrap_err();
        assert_eq!(failure.code, failure_code);
    }
}

/// A pane holding only its shell, one whose Claude has exited, and one herdr no longer knows each
/// keep their row, with nothing known of their process; the shell is never read as the session.
#[test]
fn a_pane_without_a_claude_process_keeps_its_row() {
    let desk = Desk::of_panes(&["p1", "p2", "p3"]);
    let shell = json!({"pid": 10, "name": "zsh", "argv": ["-zsh"]});
    desk.run_in_pane("p1", shell, "/srv/p1");
    desk.start_process(10, START_TICKS, PROCESS_MEMORY_KIB);
    desk.end_process(FIRST_PID + 1);
    desk.herdr.process_info_by_pane_id.borrow_mut().remove("p3");
    let source = sample_of(&mut desk.sampler());
    let facts: Vec<_> = ["p1", "p2", "p3"]
        .map(|pane_id| row_of(&source, pane_id))
        .map(|row| (row.memory_bytes, row.idle_seconds))
        .into();
    assert_eq!(facts, [(None, None); 3]);
    let shell_files = [stat_path(10), status_path(10)];
    let read_paths = desk.files.take_work().read;
    assert!(read_paths.iter().all(|path| !shell_files.contains(path)));
}

/// With no session file, only the kernel's files are opened: transcripts are dated, never read.
#[test]
fn without_session_files_only_the_kernels_files_are_opened() {
    let desk = three_pane_desk();
    sample_of(&mut desk.sampler());
    let read_paths = desk.files.take_work().read;
    assert!(!read_paths.is_empty());
    assert!(
        read_paths.iter().all(|path| path.starts_with("/proc/")),
        "{read_paths:?}"
    );
}

/// A snapshot that is not an object, or whose agents are not a list, holds no session.
#[test]
fn a_snapshot_of_another_shape_holds_no_session() {
    for snapshot_text in ["null", "[]", "7", r#"{"agents":"none"}"#] {
        let desk = Desk::of_panes(&["p1"]);
        desk.herdr.snapshot_text.replace(snapshot_text.to_string());
        let source = sample_of(&mut desk.sampler());
        assert!(source.is_herdr_running, "{snapshot_text}");
        assert!(source.rows.is_empty(), "{snapshot_text}");
    }
}
