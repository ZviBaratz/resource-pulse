//! The golden cases of `gnome-shell/tests/golden/sessions/sessions-source.json` taken as desks: the
//! files and replies that make one full sample gather a case's inputs, whose JSON must then be the
//! case's. `tests/sessions_golden.rs` holds the rows' model to every case; this holds what the
//! sampler gathers and joins to those that one sample can give.

use std::fs;
use std::path::Path;

use super::*;
use crate::sessions::sessions_json::sessions_source_text;

/// The golden file, under the crate's directory.
const GOLDEN_RELATIVE_PATH: &str = "../gnome-shell/tests/golden/sessions/sessions-source.json";
/// How many of its cases a sample can give: all but those [`is_one_sample`] names.
const SAMPLED_CASE_COUNT: usize = 176;
/// The pid of a case's first process; each next Claude pane's is one more.
const FIRST_CASE_PID: u32 = 5001;
/// The clock ticks in a second.
const TICKS_PER_SECOND: u64 = 100;
/// Microseconds in a clock tick.
const USEC_PER_TICK: u64 = USEC_PER_SECOND / TICKS_PER_SECOND;

/// The golden file, parsed.
fn golden() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(GOLDEN_RELATIVE_PATH);
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

/// The numbers one of a case's inputs gives by id; one that is `null` is left out.
fn numbers_by_id(case: &Value, input: &str) -> Vec<(String, f64)> {
    let entries = case.get(input).and_then(Value::as_object);
    entries
        .into_iter()
        .flatten()
        .filter_map(|(id, number)| Some((id.clone(), number.as_f64()?)))
        .collect()
}

/// The text a case holds in pieces.
fn joined_text(pieces: &Value) -> String {
    let pieces = pieces.as_array().unwrap().iter();
    pieces.map(|piece| piece.as_str().unwrap()).collect()
}

/// Whether one full sample can gather a case's inputs. It cannot when the snapshot is not an object
/// herdr can reply with; when the ages count to another time than the sample's, which makes it a
/// tick; when two agents share an id, as a fact is then of neither alone; when a session has a file
/// and no memory, as a file is believed only of a process whose memory reads; or when a fact is a
/// number no file can give: a memory of part of a kibibyte, a start between two clock ticks, a
/// modification time that is not a whole microsecond since the epoch.
fn is_one_sample(case: &Value, snapshot: &HerdrSnapshot) -> bool {
    let is_distinct = |ids: Vec<&String>| ids.iter().collect::<HashSet<_>>().len() == ids.len();
    let agents = &snapshot.claude_agents;
    let memory_by_pane_id = HashMap::<_, _>::from_iter(numbers_by_id(case, "memoryBytesByPaneId"));
    let has_file_and_no_memory = |agent: &ClaudeAgent| {
        let has_file = (agent.session_id.as_ref())
            .is_some_and(|id| !case["sessionFileBySessionId"][id].is_null());
        let has_memory =
            (agent.pane_id.as_ref()).is_some_and(|id| memory_by_pane_id.contains_key(id));
        has_file && !has_memory
    };
    case["isSnapshotAnObject"].as_bool().unwrap()
        && case["nowUsec"] == case["sampledAtUsec"]
        && is_distinct(
            agents
                .iter()
                .filter_map(|agent| agent.pane_id.as_ref())
                .collect(),
        )
        && is_distinct(
            agents
                .iter()
                .filter_map(|agent| agent.session_id.as_ref())
                .collect(),
        )
        && !agents.iter().any(has_file_and_no_memory)
        && memory_by_pane_id
            .values()
            .all(|bytes| *bytes >= 0.0 && bytes % BYTES_PER_KIB == 0.0)
        && numbers_by_id(case, "processStartedAtUsecByPaneId")
            .iter()
            .all(|(_, usec)| usec % USEC_PER_TICK as f64 == 0.0)
        && numbers_by_id(case, "transcriptMtimeUsecBySessionId")
            .iter()
            .all(|(_, usec)| *usec >= 0.0 && usec.fract() == 0.0)
}

/// A process's status, whose memory is not told when it is `None`.
fn status_of_memory(memory_bytes: Option<f64>) -> String {
    match memory_bytes {
        Some(bytes) => status_text((bytes / BYTES_PER_KIB) as u64, 0),
        None => "Name:\tclaude\n".to_string(),
    }
}

/// The desk of a case: for each Claude pane a process holding its memory since its start, known to
/// herdr and, where the session has a file, to that file; and each session's transcript.
fn desk_of_case(case: &Value, snapshot_text: String, snapshot: &HerdrSnapshot) -> Desk {
    let desk = Desk::empty();
    desk.herdr.snapshot_text.replace(snapshot_text);
    desk.wall_clock_usec.set(case["nowUsec"].as_u64().unwrap());
    desk.files.write(PROC_STAT_PATH, "btime 0\n");
    let memory_by_pane_id = HashMap::<_, _>::from_iter(numbers_by_id(case, "memoryBytesByPaneId"));
    let start_by_pane_id =
        HashMap::<_, _>::from_iter(numbers_by_id(case, "processStartedAtUsecByPaneId"));
    let transcript_by_session_id =
        HashMap::<_, _>::from_iter(numbers_by_id(case, "transcriptMtimeUsecBySessionId"));
    for (agent, pid) in snapshot.claude_agents.iter().zip(FIRST_CASE_PID..) {
        let memory_bytes = (agent.pane_id.as_ref()).and_then(|id| memory_by_pane_id.get(id));
        let started_at_usec = (agent.pane_id.as_ref()).and_then(|id| start_by_pane_id.get(id));
        let start_ticks = started_at_usec.map(|usec| *usec as u64 / USEC_PER_TICK);
        desk.files
            .write(status_path(pid), status_of_memory(memory_bytes.copied()));
        if let Some(start_ticks) = start_ticks {
            let stat = stat_text(pid, start_ticks, ProcessCondition::Foreground);
            desk.files.write(stat_path(pid), stat);
        }
        if let Some(pane_id) = &agent.pane_id {
            let process = json!({"pid": pid, "name": "claude", "argv": ["claude"]});
            desk.run_in_pane(pane_id, process, "/srv/of-the-case");
        }
        let Some(session_id) = &agent.session_id else {
            continue;
        };
        if let Some(modified_usec) = transcript_by_session_id.get(session_id) {
            desk.files.set_modified(
                format!("{CLAUDE_PROJECTS_ROOT}/-srv-of-the-case/{session_id}.jsonl"),
                *modified_usec as u64,
            );
        }
        let reading = &case["sessionFileBySessionId"][session_id];
        if reading.is_null() {
            continue;
        }
        let waiting_for = &reading["waitingForPieces"];
        let start_ticks = start_ticks.unwrap_or(START_TICKS);
        let fields = json!({
            "cwd": "/srv/of-the-case", "status": reading["status"],
            "statusUpdatedAt": reading["statusSinceUsec"].as_f64().map(|usec| usec / 1000.0),
            "waitingFor": (!waiting_for.is_null()).then(|| joined_text(waiting_for)),
        });
        desk.files.write(
            stat_path(pid),
            stat_text(pid, start_ticks, ProcessCondition::Foreground),
        );
        desk.files.write(
            session_file_path(pid),
            session_file_text(pid, session_id, start_ticks, fields),
        );
        desk.files.set_modified(session_file_path(pid), 1);
        desk.files
            .add_entry(FAKE_SESSIONS_FOLDER, format!("{pid}.json"));
    }
    desk
}

/// The text of a source with every history of states left out: a sample holds only the one letter of
/// its own minute, where a case has none or an hour of them.
fn text_without_histories(source_text: &str) -> String {
    const HISTORY_KEY: &str = r#""stateHistory":"#;
    let mut parts = source_text.split(HISTORY_KEY);
    let mut text = parts.next().unwrap().to_string();
    for part in parts {
        let (_, after_history) = part.split_once(',').unwrap();
        text.push_str(after_history);
    }
    text
}

/// A sample of each case's desk gives the case's JSON, its histories apart.
#[test]
fn a_sample_of_each_cases_desk_gives_the_cases_json() {
    let golden = golden();
    let mut sampled_case_count = 0;
    for case in golden["sources"].as_array().unwrap() {
        let snapshot_text = joined_text(&case["snapshotTextPieces"]);
        let snapshot = crate::sessions::json_fields::parse_json_object(&snapshot_text);
        let snapshot: HerdrSnapshot = snapshot.unwrap_or_default();
        if !is_one_sample(case, &snapshot) {
            continue;
        }
        sampled_case_count += 1;
        let desk = desk_of_case(case, snapshot_text.clone(), &snapshot);
        let interval_seconds = case["intervalSeconds"].as_u64().unwrap();
        let source = desk.sampler().sample(interval_seconds).unwrap();
        assert_eq!(
            text_without_histories(&sessions_source_text(&source)),
            text_without_histories(case["outputText"].as_str().unwrap()),
            "{snapshot_text}"
        );
    }
    assert_eq!(sampled_case_count, SAMPLED_CASE_COUNT);
}

/// A sample while herdr is not running gives the golden's JSON.
#[test]
fn a_sample_without_herdr_gives_the_goldens_json() {
    let case = &golden()["herdrNotRunning"];
    let desk = Desk::empty();
    desk.wall_clock_usec
        .set(case["sampledAtUsec"].as_u64().unwrap());
    desk.herdr
        .snapshot_failure
        .replace(Some(HerdrErrorCode::NoSocket));
    let interval_seconds = case["intervalSeconds"].as_u64().unwrap();
    let source = desk.sampler().sample(interval_seconds).unwrap();
    assert_eq!(
        sessions_source_text(&source),
        case["outputText"].as_str().unwrap()
    );
}
