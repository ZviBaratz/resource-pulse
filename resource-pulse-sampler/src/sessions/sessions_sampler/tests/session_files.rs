//! Sessions read from their Claude Code session file, and those that cannot be.

use super::*;
use crate::sessions::kept_session_files::PROCESS_CONFIRMATION_MAX_AGE_SECONDS;
use crate::sessions::test_fakes::FileWork;

/// How long before the desk's start the files' statuses began.
const FILE_STATUS_AGE_SECONDS: u64 = 250_000;
/// How long before it the transcripts were written.
const TRANSCRIPT_AGE_SECONDS: u64 = 600;
/// Those ages as rows give them.
const FILE_STATUS_AGE: Option<f64> = Some(FILE_STATUS_AGE_SECONDS as f64);
const TRANSCRIPT_AGE: Option<f64> = Some(TRANSCRIPT_AGE_SECONDS as f64);

/// A pane's transcript, in the project named after its working directory.
fn transcript_path(pane_id: &str) -> String {
    format!("{CLAUDE_PROJECTS_ROOT}/-srv-{pane_id}/sess-{pane_id}.jsonl")
}

/// The pid of the process of a pane of [`Desk::of_panes`], `p1`'s the first.
fn pid_of(pane_id: &str) -> u32 {
    let pane_number: u32 = pane_id.strip_prefix('p').unwrap().parse().unwrap();
    FIRST_PID + pane_number - 1
}

/// The time now in milliseconds, as a session file dates its status.
fn now_ms(desk: &Desk) -> u64 {
    desk.wall_clock_usec.get() / 1000
}

/// Writes a pane's session file with these fields, later than any written before.
fn write_session_file(desk: &Desk, pane_id: &str, fields: Value) {
    let pid = pid_of(pane_id);
    let status_since_ms = now_ms(desk) - FILE_STATUS_AGE_SECONDS * 1000;
    let mut file_fields = json!({
        "cwd": format!("/srv/{pane_id}"), "statusUpdatedAt": status_since_ms,
    });
    let all_fields = file_fields.as_object_mut().unwrap();
    all_fields.extend(fields.as_object().unwrap().clone());
    let text = session_file_text(pid, &format!("sess-{pane_id}"), START_TICKS, file_fields);
    put_session_file(desk, pid, text);
}

/// Puts a text in a process's session file, later than any written before.
fn put_session_file(desk: &Desk, pid: u32, text: String) {
    let written_usec = desk.last_written_usec.get() + 1;
    desk.last_written_usec.set(written_usec);
    desk.files.write(session_file_path(pid), text);
    desk.files
        .set_modified(session_file_path(pid), written_usec);
    desk.files
        .add_entry(FAKE_SESSIONS_FOLDER, format!("{pid}.json"));
}

/// A desk whose panes each have a transcript and, where a status is given, a session file that says
/// it.
fn desk_with_files(status_by_pane_id: &[(&str, Option<&str>)]) -> Desk {
    let pane_ids: Vec<&str> = status_by_pane_id
        .iter()
        .map(|(pane_id, _)| *pane_id)
        .collect();
    let desk = Desk::of_panes(&pane_ids);
    for (pane_id, status) in status_by_pane_id {
        desk.files.set_modified(
            transcript_path(pane_id),
            START_USEC - TRANSCRIPT_AGE_SECONDS * USEC_PER_SECOND,
        );
        if let Some(status) = status {
            write_session_file(&desk, pane_id, json!({"status": status}));
        }
    }
    desk
}

/// How many of these paths are the one.
fn count_of(paths: &[String], path: &str) -> usize {
    paths
        .iter()
        .filter(|other_path| *other_path == path)
        .count()
}

/// A pane's idle age.
fn idle_seconds_of(source: &SessionsSource, pane_id: &str) -> Option<f64> {
    row_of(source, pane_id).idle_seconds
}

/// A session at rest is read from its file: its process without asking herdr, its idle age without
/// its transcript.
#[test]
fn a_session_at_rest_is_read_from_its_file() {
    let desk = desk_with_files(&[("p1", Some("idle"))]);
    let source = sample_of(&mut desk.sampler());
    assert_eq!(idle_seconds_of(&source, "p1"), FILE_STATUS_AGE);
    let memory_bytes = row_of(&source, "p1").memory_bytes;
    assert_eq!(
        memory_bytes,
        Some(PROCESS_MEMORY_KIB as f64 * BYTES_PER_KIB)
    );
    assert_eq!(
        desk.files.take_work(),
        FileWork {
            read: vec![
                session_file_path(FIRST_PID),
                stat_path(FIRST_PID),
                status_path(FIRST_PID)
            ],
            stat: vec![session_file_path(FIRST_PID)],
            listed: vec![FAKE_SESSIONS_FOLDER.to_string()],
        }
    );
    assert!(desk.panes_asked().is_empty());
}

/// A full sample that finds nothing changed lists and stats the session files and reads each
/// process's memory, and nothing else.
#[test]
fn a_full_sample_that_finds_nothing_changed_reads_each_processs_memory_alone() {
    let desk = desk_with_files(&[("p1", Some("idle")), ("p2", Some("shell"))]);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.forget_work();
    desk.age_facts();
    sample_of(&mut sampler);
    let pids = [FIRST_PID, FIRST_PID + 1];
    assert_eq!(
        desk.files.take_work(),
        FileWork {
            read: pids.map(status_path).to_vec(),
            stat: pids.map(session_file_path).to_vec(),
            listed: vec![FAKE_SESSIONS_FOLDER.to_string()],
        }
    );
    assert!(desk.panes_asked().is_empty());
}

/// A busy session's idle age is its transcript's, found by its file's directory and not by the one
/// herdr gives its pane.
#[test]
fn a_busy_sessions_idle_age_is_its_transcripts() {
    let desk = desk_with_files(&[("p1", Some("busy"))]);
    desk.change_agent("p1", json!({"cwd": "/srv/elsewhere"}));
    let source = sample_of(&mut desk.sampler());
    assert_eq!(idle_seconds_of(&source, "p1"), TRANSCRIPT_AGE);
    assert_eq!(desk.files.take_work().listed, [FAKE_SESSIONS_FOLDER]);
}

/// A session that begins to wait by its file alone waits on you at the next tick, which reads that
/// one file.
#[test]
fn a_session_that_begins_to_wait_by_its_file_waits_at_the_next_tick() {
    let desk = desk_with_files(&[("p1", Some("busy")), ("p2", Some("idle"))]);
    let mut sampler = desk.sampler();
    let full_source = sample_of(&mut sampler);
    desk.forget_work();
    write_session_file(
        &desk,
        "p1",
        json!({"status": "waiting", "waitingFor": "permission prompt",
            "statusUpdatedAt": now_ms(&desk)}),
    );
    let tick_source = sample_of(&mut sampler);
    let wait_of = |source: &SessionsSource, pane_id: &str| {
        let row = row_of(source, pane_id);
        assert_eq!(row.state, SessionState::Working);
        (
            row.is_waiting_on_you,
            row.waited_seconds,
            row.waiting_for.clone(),
            row.state_history.clone().unwrap(),
        )
    };
    let no_wait = (false, None, None, "w".to_string());
    assert_eq!(wait_of(&full_source, "p1"), no_wait);
    assert_eq!(wait_of(&tick_source, "p2"), no_wait);
    assert_eq!(
        wait_of(&tick_source, "p1"),
        (
            true,
            Some(0.0),
            Some("permission prompt".into()),
            "b".into()
        )
    );
    assert_eq!(desk.files.take_work().read, [session_file_path(FIRST_PID)]);
    assert!(desk.panes_asked().is_empty());
}

/// A session that goes back to work between full samples is idle since then, not since its file was
/// last at rest.
#[test]
fn a_session_back_at_work_between_full_samples_is_idle_since_then() {
    let desk = desk_with_files(&[("p1", Some("idle"))]);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    write_session_file(
        &desk,
        "p1",
        json!({"status": "busy", "statusUpdatedAt": now_ms(&desk)}),
    );
    assert_eq!(idle_seconds_of(&sample_of(&mut sampler), "p1"), Some(0.0));
}

/// A session without a file, beside others that have one, is read as if there were none: herdr is
/// asked for its process, and its transcript stat'ed.
#[test]
fn a_session_without_a_file_is_read_without_it_beside_others_that_have_one() {
    let desk = desk_with_files(&[("p1", Some("idle")), ("p2", None), ("p3", Some("idle"))]);
    let source = sample_of(&mut desk.sampler());
    assert_eq!(
        ["p1", "p2", "p3"].map(|pane_id| idle_seconds_of(&source, pane_id)),
        [FILE_STATUS_AGE, TRANSCRIPT_AGE, FILE_STATUS_AGE]
    );
    assert!(source.rows.iter().all(|row| row.memory_bytes.is_some()));
    assert_eq!(desk.panes_asked(), ["p2"]);
}

/// A file whose process has exited is not believed: its session is read without it in the same
/// sample, and at the ticks after it.
#[test]
fn a_file_whose_process_exited_is_not_believed() {
    let desk = desk_with_files(&[("p1", Some("waiting"))]);
    let mut sampler = desk.sampler();
    assert!(row_of(&sample_of(&mut sampler), "p1").is_waiting_on_you);
    desk.end_process(FIRST_PID);
    desk.age_facts();
    let source_after_exit = sample_of(&mut sampler);
    let row = row_of(&source_after_exit, "p1");
    assert_eq!(
        (row.is_waiting_on_you, row.idle_seconds, row.memory_bytes),
        (false, TRANSCRIPT_AGE, None)
    );
    assert!(!row_of(&sample_of(&mut sampler), "p1").is_waiting_on_you);
    assert_eq!(desk.panes_asked(), ["p1"]);
}

/// Nor is one whose pid names another process now.
#[test]
fn a_file_whose_pid_names_another_process_is_not_believed() {
    let desk = desk_with_files(&[("p1", Some("waiting"))]);
    desk.start_process(FIRST_PID, LATER_START_TICKS, PROCESS_MEMORY_KIB);
    let source = sample_of(&mut desk.sampler());
    let row = row_of(&source, "p1");
    assert_eq!(
        (row.is_waiting_on_you, row.idle_seconds),
        (false, TRANSCRIPT_AGE)
    );
    assert_eq!(desk.panes_asked(), ["p1"]);
}

/// A session resumed after a crash, before a full sample finds the crashed process gone, is read
/// from its new file at once.
#[test]
fn a_session_resumed_after_a_crash_is_read_from_its_new_file_at_once() {
    const RESUMED_PID: u32 = 2001;
    let desk = desk_with_files(&[("p1", Some("idle"))]);
    let mut sampler = desk.sampler();
    assert!(!row_of(&sample_of(&mut sampler), "p1").is_waiting_on_you);
    desk.end_process(FIRST_PID);
    desk.start_process(RESUMED_PID, LATER_START_TICKS, PROCESS_MEMORY_KIB);
    let resumed_fields = json!({"status": "waiting", "statusUpdatedAt": now_ms(&desk)});
    let resumed_text = session_file_text(RESUMED_PID, "sess-p1", LATER_START_TICKS, resumed_fields);
    put_session_file(&desk, RESUMED_PID, resumed_text);
    assert!(row_of(&sample_of(&mut sampler), "p1").is_waiting_on_you);
}

/// A process that exited and is not reaped yet is gone too, at the full sample and the ticks after.
#[test]
fn a_file_whose_process_is_not_reaped_yet_is_not_believed() {
    let desk = desk_with_files(&[("p1", Some("waiting"))]);
    let mut sampler = desk.sampler();
    let mut is_waiting_by_sample = vec![row_of(&sample_of(&mut sampler), "p1").is_waiting_on_you];
    desk.files.write(
        stat_path(FIRST_PID),
        stat_text(FIRST_PID, START_TICKS, ProcessCondition::Zombie),
    );
    desk.files.write(
        status_path(FIRST_PID),
        "Name:\tclaude\nState:\tZ (zombie)\n",
    );
    desk.age_facts();
    for _ in 0..3 {
        is_waiting_by_sample.push(row_of(&sample_of(&mut sampler), "p1").is_waiting_on_you);
    }
    assert_eq!(is_waiting_by_sample, [true, false, false, false]);
}

/// Two panes of one session, as when it is resumed while it still runs, are each read from their
/// own process and not from the session's files, whether the second one's file is there or not.
#[test]
fn two_panes_of_one_session_are_each_read_from_their_own_process() {
    let desk = desk_with_files(&[("p1", Some("idle")), ("p2", Some("waiting"))]);
    let second_pid = FIRST_PID + 1;
    desk.files
        .write(status_path(second_pid), status_text(5000, 0));
    desk.change_agent("p2", json!({"agent_session": {"value": "sess-p1"}}));
    write_session_file(
        &desk,
        "p2",
        json!({"status": "waiting", "sessionId": "sess-p1"}),
    );
    let first_file_alone = format!("{FIRST_PID}.json");
    for is_second_file_there in [true, false] {
        if !is_second_file_there {
            desk.files
                .set_entries(FAKE_SESSIONS_FOLDER, &[&first_file_alone]);
        }
        let source = sample_of(&mut desk.sampler());
        let facts = ["p1", "p2"]
            .map(|pane_id| row_of(&source, pane_id))
            .map(|row| (row.memory_bytes, row.is_waiting_on_you));
        assert_eq!(
            facts,
            [1024.0, 5000.0].map(|kib| (Some(kib * BYTES_PER_KIB), false)),
            "{is_second_file_there}"
        );
    }
}

/// A session whose file goes between full samples has its facts read again at once, so that its age
/// is never unknown; the sample after that is a tick again.
#[test]
fn a_session_whose_file_goes_has_its_facts_read_again_at_once() {
    let desk = desk_with_files(&[("p1", Some("idle"))]);
    let mut sampler = desk.sampler();
    assert_eq!(
        idle_seconds_of(&sample_of(&mut sampler), "p1"),
        FILE_STATUS_AGE
    );
    desk.files.set_entries(FAKE_SESSIONS_FOLDER, &[]);
    assert_eq!(
        idle_seconds_of(&sample_of(&mut sampler), "p1"),
        TRANSCRIPT_AGE
    );
    desk.forget_work();
    assert_eq!(
        idle_seconds_of(&sample_of(&mut sampler), "p1"),
        TRANSCRIPT_AGE
    );
    assert!(desk.files.take_work().read.is_empty());
}

/// A session whose file dates no status, and which has no transcript, is as old as its process, and
/// flagged so.
#[test]
fn a_session_nothing_else_dates_is_as_old_as_its_process() {
    let desk = desk_with_files(&[("p1", None)]);
    write_session_file(
        &desk,
        "p1",
        json!({"status": "idle", "statusUpdatedAt": null}),
    );
    desk.files.remove(&transcript_path("p1"));
    let source = sample_of(&mut desk.sampler());
    let row = row_of(&source, "p1");
    assert_eq!(
        (row.idle_seconds, row.is_idle_from_process_age),
        (Some(PROCESS_AGE_SECONDS), true)
    );
}

/// The boot time is read once a full sample, however many ages need it, and whether the kernel's
/// file says it or not.
#[test]
fn the_boot_time_is_read_once_a_full_sample() {
    for is_boot_time_known in [true, false] {
        let desk = Desk::of_panes(&["p1", "p2", "p3"]);
        if !is_boot_time_known {
            desk.files.remove(PROC_STAT_PATH);
        }
        let source = sample_of(&mut desk.sampler());
        let is_age_known = |row: &SessionRow| row.idle_seconds.is_some();
        assert!(source
            .rows
            .iter()
            .all(|row| is_age_known(row) == is_boot_time_known));
        let read_paths = desk.files.take_work().read;
        assert_eq!(count_of(&read_paths, PROC_STAT_PATH), 1);
    }
}

/// Files this version cannot read log one line in the journal between them, not one each, and
/// their sessions are read without them.
#[test]
fn files_this_version_cannot_read_log_one_line_between_them() {
    let desk = desk_with_files(&[("p1", Some("waiting")), ("p2", Some("waiting"))]);
    for pane_id in ["p1", "p2"] {
        put_session_file(
            &desk,
            pid_of(pane_id),
            r#"{"format":"another"}"#.to_string(),
        );
    }
    let mut sampler = desk.sampler();
    for _ in 0..3 {
        let source = sample_of(&mut sampler);
        assert!(source.rows.iter().all(|row| !row.is_waiting_on_you));
    }
    let logged_lines = desk.logged_lines.borrow();
    let unreadable_file = session_file_path(FIRST_PID);
    assert_eq!(
        *logged_lines,
        [format!(
            "resource-pulse: sessions: a Claude Code session file says nothing this version reads: \
             {unreadable_file}"
        )]
    );
}

/// Reading a process's memory at each full sample stands for a check of its identity, which is read
/// once however long the session lives.
#[test]
fn a_process_whose_memory_goes_on_being_read_is_checked_once() {
    let desk = desk_with_files(&[("p1", Some("idle"))]);
    let mut sampler = desk.sampler();
    let full_sample_count =
        2 * PROCESS_CONFIRMATION_MAX_AGE_SECONDS / SESSION_FACTS_MAX_AGE_SECONDS;
    for _ in 0..full_sample_count {
        sample_of(&mut sampler);
        desk.age_facts();
    }
    let read_paths = desk.files.take_work().read;
    let memory_read_count = count_of(&read_paths, &status_path(FIRST_PID));
    assert_eq!(memory_read_count as u64, full_sample_count);
    assert_eq!(count_of(&read_paths, &stat_path(FIRST_PID)), 1);
}

/// A first full sample herdr fails midway leaves no facts behind: the next reads them all.
#[test]
fn a_full_sample_herdr_fails_midway_leaves_no_facts() {
    let desk = desk_with_files(&[("p1", Some("idle")), ("p2", None)]);
    let mut sampler = desk.sampler();
    desk.herdr
        .process_info_failure
        .replace(Some(HerdrErrorCode::Timeout));
    assert!(sampler.sample(INTERVAL_SECONDS).is_err());
    desk.herdr.process_info_failure.replace(None);
    let source = sample_of(&mut sampler);
    let facts = ["p1", "p2"]
        .map(|pane_id| row_of(&source, pane_id))
        .map(|row| (row.idle_seconds, row.memory_bytes));
    let memory_bytes = Some(PROCESS_MEMORY_KIB as f64 * BYTES_PER_KIB);
    assert_eq!(
        facts,
        [
            (FILE_STATUS_AGE, memory_bytes),
            (TRANSCRIPT_AGE, memory_bytes)
        ]
    );
}

/// A later full sample that fails leaves the facts before it as they were: once the pane it could
/// not read is gone again, the sample is a tick on them.
#[test]
fn a_full_sample_that_fails_leaves_the_last_ones_facts() {
    let desk = desk_with_files(&[("p1", Some("idle"))]);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.add_agent(claude_agent("p2", "sess-p2", "working"));
    desk.herdr
        .process_info_failure
        .replace(Some(HerdrErrorCode::Timeout));
    assert!(sampler.sample(INTERVAL_SECONDS).is_err());
    desk.remove_agent("p2");
    desk.forget_work();
    sample_of(&mut sampler);
    assert!(desk.files.take_work().read.is_empty());
}

/// With no Claude pane in the snapshot, the session files are not looked at.
#[test]
fn with_no_claude_pane_the_session_files_are_not_looked_at() {
    let desk = desk_with_files(&[("p1", Some("idle"))]);
    desk.remove_agent("p1");
    sample_of(&mut desk.sampler());
    assert_eq!(desk.files.take_work(), FileWork::default());
}

/// A transcript outside its own path is searched for once, and then found where it was; one that
/// moved again is searched for again, and so is one whose session left the snapshot and came back.
#[test]
fn a_transcript_elsewhere_is_searched_for_once() {
    let desk = desk_with_files(&[("p1", Some("busy"))]);
    let path_in = |project: &str| format!("{CLAUDE_PROJECTS_ROOT}/{project}/sess-p1.jsonl");
    desk.files.set_entries(
        CLAUDE_PROJECTS_ROOT,
        &["-a", "-moved", "-moved-again", "-srv-p1"],
    );
    desk.files
        .move_modified(&transcript_path("p1"), &path_in("-moved"));
    let mut sampler = desk.sampler();
    let mut is_search_in_next_sample = || {
        let source = sample_of(&mut sampler);
        let has_session = !source.rows.is_empty();
        assert!(!has_session || idle_seconds_of(&source, "p1") == TRANSCRIPT_AGE);
        desk.age_facts();
        let listed = desk.files.take_work().listed;
        listed.iter().any(|path| path == CLAUDE_PROJECTS_ROOT)
    };
    assert!(is_search_in_next_sample());
    assert!(!is_search_in_next_sample());
    desk.files
        .move_modified(&path_in("-moved"), &path_in("-moved-again"));
    assert!(is_search_in_next_sample());
    assert!(!is_search_in_next_sample());
    let agent = desk.remove_agent("p1");
    assert!(!is_search_in_next_sample());
    desk.add_agent(agent);
    assert!(is_search_in_next_sample());
}

/// Once a transcript is nowhere any more, the place it was last found is forgotten: the first
/// sample looks there and then searches, and the next ones only search.
#[test]
fn the_place_a_transcript_left_is_forgotten() {
    let desk = desk_with_files(&[("p1", Some("busy"))]);
    let found_path = format!("{CLAUDE_PROJECTS_ROOT}/-moved/sess-p1.jsonl");
    desk.files.set_entries(CLAUDE_PROJECTS_ROOT, &["-moved"]);
    desk.files
        .move_modified(&transcript_path("p1"), &found_path);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.files.remove(&found_path);
    let look_counts = [(); 2].map(|()| {
        desk.forget_work();
        desk.age_facts();
        sample_of(&mut sampler);
        count_of(&desk.files.take_work().stat, &found_path)
    });
    assert_eq!(look_counts, [2, 1]);
}

/// Where several project directories hold a session's transcript, the first in JavaScript's name
/// order stands, which is not that of the code points: Claude's projects before any clauth
/// profile's, and a profile's entries only where they are its runtime directories.
#[test]
fn the_first_transcript_in_name_order_stands() {
    let desk = desk_with_files(&[("p1", Some("busy"))]);
    desk.files.remove(&transcript_path("p1"));
    let profile_directory = format!("{CLAUTH_PROFILES_ROOT}/a");
    let runtime_projects = format!("{profile_directory}/runtime-1/projects");
    let other_projects = format!("{profile_directory}/other/projects");
    desk.files.set_entries(
        CLAUDE_PROJECTS_ROOT,
        &["-\u{ff5e}", "-\u{1f600}", "-a", "-b"],
    );
    desk.files.set_entries(CLAUTH_PROFILES_ROOT, &["a"]);
    desk.files
        .set_entries(&profile_directory, &["other", "runtime-1"]);
    desk.files.set_entries(&runtime_projects, &["-d"]);
    desk.files.set_entries(&other_projects, &["-d"]);
    let mut directories_in_order = vec![
        (format!("{CLAUDE_PROJECTS_ROOT}/-b"), Some(1.0)),
        (format!("{CLAUDE_PROJECTS_ROOT}/-\u{1f600}"), Some(2.0)),
        (format!("{CLAUDE_PROJECTS_ROOT}/-\u{ff5e}"), Some(3.0)),
        (format!("{runtime_projects}/-d"), Some(4.0)),
        // Never looked in: the status's own age is what is left.
        (format!("{other_projects}/-d"), FILE_STATUS_AGE),
    ];
    for (age_seconds, (directory, _)) in (1..).zip(&directories_in_order) {
        desk.files.set_modified(
            format!("{directory}/sess-p1.jsonl"),
            START_USEC - age_seconds * USEC_PER_SECOND,
        );
    }
    while !directories_in_order.is_empty() {
        let (directory, expected_age) = directories_in_order.remove(0);
        let source = sample_of(&mut desk.sampler());
        assert_eq!(idle_seconds_of(&source, "p1"), expected_age, "{directory}");
        desk.files.remove(&format!("{directory}/sess-p1.jsonl"));
    }
}

/// Of two panes of one session, the last one's facts stand for what the session's id names, and not
/// knowing is one: a transcript found for the first pane alone dates neither.
#[test]
fn of_two_panes_of_one_session_the_last_ones_transcript_stands() {
    let desk = Desk::of_panes(&["p1", "p2"]);
    desk.change_agent("p2", json!({"agent_session": {"value": "sess-p1"}}));
    desk.files.set_modified(transcript_path("p1"), START_USEC);
    let source = sample_of(&mut desk.sampler());
    assert!(source.rows.iter().all(|row| row.idle_seconds != Some(0.0)));
}
