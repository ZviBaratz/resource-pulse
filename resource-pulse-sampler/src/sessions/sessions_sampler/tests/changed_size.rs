//! The size of `SessionsChanged` on a desk in use: the sampler sampling a desk of 42 Claude Code
//! sessions once a minute for over an hour, every session with its session file, on fakes and a
//! hand-driven clock, then written as the program writes it (`sessions_source_text`, then
//! [`SessionsFace::take_source_text`]). Every full sample that changes something sends one, and the
//! shell parses it, so a field added to each session is paid for that many times a minute. Nothing
//! in the row depends on the host, so the size is held exactly: a change that moves it states the
//! new figure here and in the guide.
//!
//! The desk is the one the extension's tests draw: 42 agents over 31 labelled workspaces, each with
//! an account token and a context token, every seventh waiting on you by `need_since` and `ask`.
//! herdr's snapshot also carries tabs, panes and layouts, which the sampler does not read, so they
//! are left out here.

use super::*;
use crate::constants::{SESSIONS_WATCHED_INTERVAL_SECONDS, SESSION_STATE_HISTORY_CELLS};
use crate::sessions::sessions_json::sessions_source_text;
use crate::sessions_face::{SessionsChange, SessionsFace};

/// The bytes of a `SessionsChanged` that carries the desk's sessions, each with a full hour of
/// states.
const SESSIONS_CHANGED_BYTES: usize = 14_769;
/// How many Claude Code sessions the desk holds.
const DESK_SESSION_COUNT: usize = 42;
const DESK_WORKSPACE_COUNT: usize = 31;
const PROJECT_DIRECTORY_COUNT: usize = 12;
const NEED_SINCE_EVERY_NTH_AGENT: usize = 7;
const PERCENT_RANGE: usize = 100;
/// Each agent's context percent is its place times this, so the desk spreads over the range.
const CONTEXT_PERCENT_STEP: usize = 7;
/// The statuses an agent goes through, in order; its place plus its `state_change_seq` is its
/// place in the cycle.
const STATUS_CYCLE: [&str; 6] = ["working", "idle", "blocked", "idle", "done", "working"];
/// Each agent's `state_change_seq`: its first status, never changed.
const STATE_CHANGE_SEQ: usize = 1;
/// A worktree's path up to its branch, and a repository's up to its number: as long as they run on
/// a desk in use.
const WORKTREE_PATH_PREFIX: &str = "/home/someone/.worktrees/a-repository-name";
const REPOSITORY_PATH_PREFIX: &str = "/home/someone/Projects/a-repository-name";
const ACCOUNT_NAMES: [&str; 3] = ["account-a", "account-b", "account-c"];
const CONTEXT_TOKEN_NAMES: [&str; 3] = ["ctx_ok", "ctx_warn", "ctx_crit"];
/// What a waiting session's file says it waits for.
const WAITING_FOR: &str = "permission prompt";
const SECONDS_PER_MINUTE: u64 = 60;
const MS_PER_SECOND: u64 = 1000;
/// The first sample's time, in seconds since the epoch: ten digits, as every real one has.
const FIRST_SAMPLE_SECONDS: u64 = START_USEC / USEC_PER_SECOND;
/// Enough samples, a minute apart, to fill every session's history.
const SAMPLE_COUNT: u64 = SESSION_STATE_HISTORY_CELLS as u64 + 1;
/// The last sample's time, in seconds since the epoch.
const LAST_SAMPLE_SECONDS: u64 = FIRST_SAMPLE_SECONDS + (SAMPLE_COUNT - 1) * SECONDS_PER_MINUTE;
/// How much longer before the last sample each session was last active than the one before it.
const IDLE_STEP_SECONDS: u64 = 137;
/// Each session's claude process holds about this much memory, as one in use does.
const SESSION_MEMORY_KIB: u64 = 412_345;
const FIRST_CLAUDE_PID: u32 = 100_000;
/// When every claude process started, in clock ticks after boot.
const PROCESS_START_TICKS: u64 = 5000;

/// What makes the size the real one, and the size.
#[derive(Debug, PartialEq, Eq)]
struct ChangedSize {
    row_count: usize,
    /// The rows with a full history, their memory and their idle age.
    complete_row_count: usize,
    changed_bytes: usize,
}

/// The status of the agent at this place on the desk.
fn desk_status_of(agent_index: usize) -> &'static str {
    STATUS_CYCLE[(agent_index + STATE_CHANGE_SEQ) % STATUS_CYCLE.len()]
}

/// What the session file of an agent of this status says its status is.
fn session_file_status_of(agent_status: &str) -> &'static str {
    match agent_status {
        "working" => "busy",
        "blocked" => "waiting",
        "done" => "shell",
        _ => "idle",
    }
}

/// The id of the agent's workspace.
fn workspace_id_of(agent_index: usize) -> String {
    format!("w{}", agent_index % DESK_WORKSPACE_COUNT + 1)
}

/// The id of the agent's session.
fn session_id_of(agent_index: usize) -> String {
    format!("00000000-0000-4000-8000-{:012}", agent_index + 1)
}

/// The agent's working directory.
fn cwd_of(agent_index: usize) -> String {
    let project_number = agent_index % PROJECT_DIRECTORY_COUNT;
    format!("{WORKTREE_PATH_PREFIX}/project-{project_number}/tree-{agent_index}")
}

/// When the agent was last active, in seconds since the epoch.
fn active_at_seconds(agent_index: usize) -> u64 {
    LAST_SAMPLE_SECONDS - agent_index as u64 * IDLE_STEP_SECONDS
}

/// The claude agent at this place on the desk, in herdr's snapshot shape; its pane and session are
/// numbered after its place.
fn desk_agent(agent_index: usize) -> Value {
    let workspace_id = workspace_id_of(agent_index);
    let pane_number = agent_index + 1;
    let terminal_title = format!("Rework the parser of part {pane_number}");
    let cwd = cwd_of(agent_index);
    let context_token_name = CONTEXT_TOKEN_NAMES[agent_index % CONTEXT_TOKEN_NAMES.len()];
    let context_percent = agent_index * CONTEXT_PERCENT_STEP % PERCENT_RANGE;
    let mut tokens = json!({
        "acct": ACCOUNT_NAMES[agent_index % ACCOUNT_NAMES.len()],
        context_token_name: format!("▅ {context_percent}%"),
    });
    if agent_index.is_multiple_of(NEED_SINCE_EVERY_NTH_AGENT) {
        tokens["need_since"] = FIRST_SAMPLE_SECONDS.to_string().into();
        tokens["ask"] = format!("Which of the two layouts for part {agent_index}?").into();
    }
    json!({
        "agent": "claude",
        "agent_session": {
            "agent": "claude", "kind": "session", "source": "hook",
            "value": session_id_of(agent_index),
        },
        "agent_status": desk_status_of(agent_index),
        "cwd": cwd, "focused": false, "foreground_cwd": cwd,
        "pane_id": format!("{workspace_id}:p{pane_number}"), "revision": 1,
        "state_change_seq": STATE_CHANGE_SEQ, "tab_id": format!("{workspace_id}:t1"),
        "terminal_id": format!("term-{pane_number}"),
        "terminal_title": format!("✳ {terminal_title}"),
        "terminal_title_stripped": terminal_title, "tokens": tokens,
        "workspace_id": workspace_id,
    })
}

/// The desk's workspace at this place, in herdr's snapshot shape.
fn desk_workspace(workspace_index: usize) -> Value {
    let workspace_number = workspace_index + 1;
    let repository_root = format!("{REPOSITORY_PATH_PREFIX}-{workspace_index}");
    json!({
        "workspace_id": format!("w{workspace_number}"), "number": workspace_number,
        "label": format!("desk-{workspace_number}"), "focused": workspace_index == 0,
        "pane_count": 2, "tab_count": 1, "active_tab_id": format!("w{workspace_number}:t1"),
        "agent_status": "idle",
        "worktree": {
            "repo_key": format!("{repository_root}/.git"),
            "repo_name": format!("a-repository-name-{workspace_index}"),
            "repo_root": repository_root, "is_linked_worktree": true,
            "checkout_path": format!("{WORKTREE_PATH_PREFIX}/branch-{workspace_index}"),
        },
    })
}

/// Gives the agent at this place its claude process, its session file as Claude Code writes it, and
/// its transcript, last written when it was last active.
fn open_desk_session(desk: &Desk, agent_index: usize, agent: &Value) {
    let pid = FIRST_CLAUDE_PID + agent_index as u32;
    desk.start_process(pid, PROCESS_START_TICKS, SESSION_MEMORY_KIB);
    let status = session_file_status_of(agent["agent_status"].as_str().unwrap());
    let status_since_ms = active_at_seconds(agent_index) * MS_PER_SECOND;
    let cwd = cwd_of(agent_index);
    let mut fields = json!({
        "cwd": cwd, "entrypoint": "cli", "nameSource": "derived", "status": status,
        "updatedAt": status_since_ms, "statusUpdatedAt": status_since_ms,
    });
    if status == "waiting" {
        fields["waitingFor"] = WAITING_FOR.into();
    }
    let session_id = session_id_of(agent_index);
    let file_text = session_file_text(pid, &session_id, PROCESS_START_TICKS, fields);
    desk.files.write(session_file_path(pid), file_text);
    // No session file changes, so any one time will do.
    desk.files.set_modified(session_file_path(pid), START_USEC);
    desk.files
        .add_entry(FAKE_SESSIONS_FOLDER, format!("{pid}.json"));
    let project_directory_name = cwd.replace(['/', '.'], "-");
    let transcript_path =
        format!("{CLAUDE_PROJECTS_ROOT}/{project_directory_name}/{session_id}.jsonl");
    let active_at_usec = active_at_seconds(agent_index) * USEC_PER_SECOND;
    desk.files.set_modified(transcript_path, active_at_usec);
}

/// The desk of the module's documentation, at its first sample's time.
fn desk_of_42_sessions() -> Desk {
    let desk = Desk::empty();
    desk.workspaces
        .replace((0..DESK_WORKSPACE_COUNT).map(desk_workspace).collect());
    for agent_index in 0..DESK_SESSION_COUNT {
        let agent = desk_agent(agent_index);
        open_desk_session(&desk, agent_index, &agent);
        desk.add_agent(agent);
    }
    desk
}

/// Samples the desk once a minute until every history is full, at the watched pace, and gives the
/// `SessionsChanged` the last sample sends.
fn sessions_change_after_an_hour(desk: &Desk) -> SessionsChange {
    let mut sampler = desk.sampler();
    let mut face = SessionsFace::new(START_USEC);
    let mut latest_change = None;
    for sample_number in 0..SAMPLE_COUNT {
        if sample_number > 0 {
            desk.pass_seconds(SECONDS_PER_MINUTE);
        }
        let source = sampler.sample(SESSIONS_WATCHED_INTERVAL_SECONDS).unwrap();
        latest_change =
            face.take_source_text(sessions_source_text(&source), source.sampled_at_usec);
    }
    latest_change.unwrap()
}

/// The size of the change, and what makes it the real one: every session has a row, with its memory,
/// its idle age and a full history.
fn size_of(change: &SessionsChange) -> ChangedSize {
    let payload: Value = serde_json::from_str(&change.payload_text).unwrap();
    let rows = payload["sessions"]["rows"].as_array().unwrap();
    let is_complete = |row: &&Value| {
        let history_cells = row["stateHistory"].as_str().unwrap().chars().count();
        history_cells == SESSION_STATE_HISTORY_CELLS
            && !row["memoryBytes"].is_null()
            && !row["idleSeconds"].is_null()
    };
    ChangedSize {
        row_count: rows.len(),
        complete_row_count: rows.iter().filter(is_complete).count(),
        changed_bytes: change.payload_text.len(),
    }
}

#[test]
fn a_sessions_changed_of_42_sessions_each_with_an_hour_of_states_has_its_size() {
    let desk = desk_of_42_sessions();
    let change = sessions_change_after_an_hour(&desk);
    assert_eq!(
        size_of(&change),
        ChangedSize {
            row_count: DESK_SESSION_COUNT,
            complete_row_count: DESK_SESSION_COUNT,
            changed_bytes: SESSIONS_CHANGED_BYTES,
        }
    );
    // Every session is read from its file: herdr is asked for no pane's process, and nothing fails.
    assert!(desk.panes_asked().is_empty());
    assert!(desk.logged_lines.borrow().is_empty());
}
