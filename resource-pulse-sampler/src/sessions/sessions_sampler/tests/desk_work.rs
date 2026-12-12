//! The work one sample does on a desk in use, counted at the ports, as
//! `scripts/test-resource-pulse-cockpit-work.sh` counts the cockpit service's at the kernel: 42
//! sessions, each with a session file but one, 14 of them at work, in a home of a thousand projects
//! where one session's transcript is in another project's directory. The counts differ in two things:
//! that table takes off its counts the session files written since the sample before and the
//! transcripts of the sessions at work, where here each is a read or a stat; and the service tests
//! whether a transcript exists and then stats it, where one stat here does both.

use super::*;
use crate::sessions::test_fakes::FileWork;

const SESSION_COUNT: usize = 42;
/// One session, the last, has no file, as a teammate of an agent team's has none.
const SESSION_FILE_COUNT: usize = SESSION_COUNT - 1;
/// How many of the sessions with a file are at work: the first ones.
const BUSY_SESSION_COUNT: usize = 14;
const PROJECT_COUNT: usize = 1000;
/// Where, in name order, the project is that holds the first session's transcript.
const MOVED_TRANSCRIPT_PLACE: usize = 700;

/// What one sample asked for, counted.
#[derive(Debug, PartialEq, Eq)]
struct WorkCounts {
    requests: usize,
    process_infos: usize,
    read: usize,
    listed: usize,
    stat: usize,
}

/// The name of an idle project, so that name order is the order of the numbers.
fn project_name(project_number: usize) -> String {
    format!("-project-{project_number:04}")
}

/// The id of a session, and of its pane.
fn session_name(session_number: usize) -> String {
    format!("s{session_number}")
}

/// Opens a session in a pane of the desk, with its process and, with a status, its session file.
fn open_session(desk: &Desk, pane_id: &str, session_id: &str, pid: u32, status: Option<&str>) {
    desk.start_process(pid, START_TICKS, PROCESS_MEMORY_KIB);
    let Some(status) = status else {
        return;
    };
    let fields = json!({
        "cwd": format!("/srv/{pane_id}"), "status": status,
        "statusUpdatedAt": START_USEC / 1000,
    });
    desk.files.write(
        session_file_path(pid),
        session_file_text(pid, session_id, START_TICKS, fields),
    );
    desk.files.set_modified(session_file_path(pid), START_USEC);
    desk.files
        .add_entry(FAKE_SESSIONS_FOLDER, format!("{pid}.json"));
}

/// The desk of the module's documentation.
fn desk_in_use() -> Desk {
    let pane_ids: Vec<String> = (0..SESSION_COUNT).map(session_name).collect();
    let pane_ids: Vec<&str> = pane_ids.iter().map(String::as_str).collect();
    let desk = Desk::of_panes(&pane_ids);
    let project_names: Vec<String> = (1..=PROJECT_COUNT).map(project_name).collect();
    let project_names: Vec<&str> = project_names.iter().map(String::as_str).collect();
    desk.files.set_entries(CLAUDE_PROJECTS_ROOT, &project_names);
    for (session_number, (pane_id, pid)) in pane_ids.iter().zip(FIRST_PID..).enumerate() {
        let status = match session_number {
            0..BUSY_SESSION_COUNT => Some("busy"),
            BUSY_SESSION_COUNT..SESSION_FILE_COUNT => Some("idle"),
            _ => None,
        };
        let session_id = format!("sess-{pane_id}");
        open_session(&desk, pane_id, &session_id, pid, status);
        let project = match session_number {
            0 => project_name(MOVED_TRANSCRIPT_PLACE),
            _ => format!("-srv-{pane_id}"),
        };
        desk.files.set_modified(
            format!("{CLAUDE_PROJECTS_ROOT}/{project}/{session_id}.jsonl"),
            START_USEC,
        );
    }
    desk
}

/// Takes a sample, and counts what it did.
fn work_of_sample(desk: &Desk, sampler: &mut SessionsSampler<Rc<FakeHerdr>>) -> WorkCounts {
    desk.forget_work();
    let source = sample_of(sampler);
    assert_eq!(source.rows.len(), SESSION_COUNT);
    let requests = desk.herdr.take_requests();
    let FileWork { read, stat, listed } = desk.files.take_work();
    WorkCounts {
        requests: requests.len(),
        process_infos: requests
            .iter()
            .filter(|(_, pane_id)| pane_id.is_some())
            .count(),
        read: read.len(),
        listed: listed.len(),
        stat: stat.len(),
    }
}

/// The counts of the cockpit service's work table, but for the two things the module's documentation
/// names.
#[test]
fn each_kind_of_sample_does_the_cockpit_services_work() {
    let desk = desk_in_use();
    let mut sampler = desk.sampler();
    // Each session's memory and, for the one without a file, its process's identity.
    let full_sample_reads = SESSION_COUNT + 1;
    // The session files, the transcripts of the sessions at work and the one without a file's; and a
    // second look for the one that moved, where it was found.
    let full_sample_stats = SESSION_FILE_COUNT + BUSY_SESSION_COUNT + 2;
    let tick = WorkCounts {
        requests: 1,
        process_infos: 0,
        read: 0,
        listed: 1,
        stat: SESSION_FILE_COUNT,
    };
    // The first also reads each session file and the identity of its process, searches the projects
    // in order for the moved transcript, and asks for the process of the session without a file.
    assert_eq!(
        work_of_sample(&desk, &mut sampler),
        WorkCounts {
            requests: 2,
            process_infos: 1,
            read: full_sample_reads + 2 * SESSION_FILE_COUNT,
            listed: 2,
            stat: full_sample_stats - 1 + MOVED_TRANSCRIPT_PLACE,
        }
    );
    desk.pass_seconds(INTERVAL_SECONDS);
    assert_eq!(work_of_sample(&desk, &mut sampler), tick);
    desk.pass_seconds(INTERVAL_SECONDS);
    assert_eq!(work_of_sample(&desk, &mut sampler), tick);
    desk.pass_seconds(INTERVAL_SECONDS);
    assert_eq!(
        work_of_sample(&desk, &mut sampler),
        WorkCounts {
            requests: 1,
            process_infos: 0,
            read: full_sample_reads,
            listed: 1,
            stat: full_sample_stats,
        }
    );
    // A session opened in place of another, at rest, has its file and its process's identity read,
    // and makes the next sample a full one though the facts are young.
    let replaced_number = SESSION_FILE_COUNT - 1;
    let pane_id = session_name(replaced_number);
    let opened_pid = FIRST_PID + SESSION_COUNT as u32;
    let replaced_pid = FIRST_PID + replaced_number as u32;
    desk.files.remove(&session_file_path(replaced_pid));
    let file_names: Vec<String> = (FIRST_PID..=opened_pid)
        .filter(|pid| ![replaced_pid, opened_pid - 1].contains(pid))
        .map(|pid| format!("{pid}.json"))
        .collect();
    let file_names: Vec<&str> = file_names.iter().map(String::as_str).collect();
    desk.change_agent(&pane_id, json!({"agent_session": {"value": "sess-opened"}}));
    open_session(&desk, &pane_id, "sess-opened", opened_pid, Some("idle"));
    desk.files.set_entries(FAKE_SESSIONS_FOLDER, &file_names);
    desk.pass_seconds(INTERVAL_SECONDS);
    assert_eq!(
        work_of_sample(&desk, &mut sampler),
        WorkCounts {
            requests: 1,
            process_infos: 0,
            read: full_sample_reads + 2,
            listed: 1,
            stat: full_sample_stats,
        }
    );
}
