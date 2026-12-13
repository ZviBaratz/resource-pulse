//! The sessions source's golden cases.

use std::collections::HashMap;

use resource_pulse_sampler::insertion_ordered_map::InsertionOrderedMap;
use resource_pulse_sampler::sessions::herdr_snapshot::HerdrSnapshot;
use resource_pulse_sampler::sessions::json_fields::parse_json_object;
use resource_pulse_sampler::sessions::process_memory::memory_bytes_from_proc_status;
use resource_pulse_sampler::sessions::session_files::ClaudeSessionFile;
use resource_pulse_sampler::sessions::session_row::session_key_of;
use resource_pulse_sampler::sessions::session_waits::history_state_of;
use resource_pulse_sampler::sessions::sessions_json::sessions_source_text;
use resource_pulse_sampler::sessions::sessions_source::{
    SessionFacts, SessionsInputs, SessionsSource,
};
use resource_pulse_sampler::sessions::state_history::{SessionState, SessionStateHistory};
use resource_pulse_sampler::sessions::transcript_paths::TranscriptPaths;
use serde_json::{Map, Value};

use super::{
    cases, golden, joined_text, optional_number_text, output_text, SESSIONS_SOURCE_GOLDEN,
};

/// The entries of one of a case's inputs by id; none for an input the case leaves out.
fn entries_of<'a>(case: &'a Value, input: &str) -> impl Iterator<Item = (&'a String, &'a Value)> {
    case.get(input)
        .and_then(Value::as_object)
        .into_iter()
        .flat_map(Map::iter)
}

/// One of a case's numbers by id, one that is `null` left out.
fn numbers_by_id(case: &Value, input: &str) -> HashMap<String, f64> {
    entries_of(case, input)
        .filter_map(|(id, number)| Some((id.clone(), number.as_f64()?)))
        .collect()
}

/// The session files of a case. The fields no row reads are made up.
fn session_file_by_session_id(case: &Value) -> HashMap<String, ClaudeSessionFile> {
    entries_of(case, "sessionFileBySessionId")
        .map(|(session_id, reading)| {
            let waiting_for_pieces = &reading["waitingForPieces"];
            let session_file = ClaudeSessionFile {
                session_id: session_id.clone(),
                pid: 1,
                start_time_ticks: 1,
                cwd: None,
                status: reading["status"].as_str().unwrap().to_string(),
                status_since_usec: reading["statusSinceUsec"].as_f64(),
                waiting_for: (!waiting_for_pieces.is_null())
                    .then(|| joined_text(waiting_for_pieces)),
            };
            (session_id.clone(), session_file)
        })
        .collect()
}

/// The state history that holds a case's letters: one sample a minute, each session from the minute
/// its first letter falls in, so that all end together.
fn state_history(case: &Value) -> SessionStateHistory {
    let states_by_session_key: Vec<(&String, Vec<SessionState>)> =
        entries_of(case, "stateHistoryBySessionKey")
            .map(|(session_key, letters)| {
                let states = letters.as_str().unwrap().chars().map(state_of_letter);
                (session_key, states.collect())
            })
            .collect();
    let minute_count = states_by_session_key
        .iter()
        .map(|(_, states)| states.len())
        .max()
        .unwrap_or(0);
    let mut history = SessionStateHistory::new();
    for minute_index in 0..minute_count {
        let mut state_by_session_key = InsertionOrderedMap::new();
        for (session_key, states) in &states_by_session_key {
            let first_minute_index = minute_count - states.len();
            if let Some(letter_index) = minute_index.checked_sub(first_minute_index) {
                state_by_session_key.insert(session_key, states[letter_index]);
            }
        }
        history.record(i64::try_from(minute_index).unwrap(), &state_by_session_key);
    }
    history
}

/// The state a letter stands for.
fn state_of_letter(letter: char) -> SessionState {
    SessionState::ALL
        .into_iter()
        .find(|state| state.letter() == letter)
        .unwrap()
}

/// Each sample gives the source the bus carries, the key of each of its sessions and the state its
/// minute records, as the JavaScript gives them.
#[test]
fn each_sample_gives_the_javascripts_source_keys_and_states() {
    for case in cases(&golden(SESSIONS_SOURCE_GOLDEN), "sources") {
        let snapshot_text = joined_text(&case["snapshotTextPieces"]);
        let parsed_snapshot = parse_json_object::<HerdrSnapshot>(&snapshot_text);
        assert_eq!(
            parsed_snapshot.is_some(),
            case["isSnapshotAnObject"].as_bool().unwrap(),
            "{snapshot_text}"
        );
        let snapshot = parsed_snapshot.unwrap_or_default();
        let session_file_by_session_id = session_file_by_session_id(case);
        let facts = SessionFacts {
            transcript_mtime_usec_by_session_id: numbers_by_id(
                case,
                "transcriptMtimeUsecBySessionId",
            ),
            process_started_at_usec_by_pane_id: numbers_by_id(case, "processStartedAtUsecByPaneId"),
            memory_bytes_by_pane_id: numbers_by_id(case, "memoryBytesByPaneId"),
            // Never published: the golden sources do not depend on it.
            process_id_by_pane_id: HashMap::new(),
        };
        let source = SessionsSource::of_inputs(&SessionsInputs {
            snapshot: &snapshot,
            session_file_by_session_id: &session_file_by_session_id,
            facts: &facts,
            state_history: &state_history(case),
            now_usec: case["nowUsec"].as_u64().unwrap(),
            sampled_at_usec: case["sampledAtUsec"].as_u64().unwrap(),
            interval_seconds: case["intervalSeconds"].as_u64().unwrap(),
        });
        assert_eq!(
            sessions_source_text(&source),
            output_text(case),
            "{snapshot_text}"
        );
        let session_keys: Vec<String> = snapshot.claude_agents.iter().map(session_key_of).collect();
        assert_eq!(
            serde_json::to_string(&session_keys).unwrap(),
            case["sessionKeysText"].as_str().unwrap()
        );
        let history_states: Vec<&str> = snapshot
            .claude_agents
            .iter()
            .map(|agent| {
                let session_id = agent.session_id.as_deref();
                let session_file = session_id.and_then(|id| session_file_by_session_id.get(id));
                history_state_of(agent, session_file).name()
            })
            .collect();
        assert_eq!(
            serde_json::to_string(&history_states).unwrap(),
            case["historyStatesText"].as_str().unwrap(),
            "{snapshot_text}"
        );
    }
}

/// While herdr is not running, the source is the cockpit service's: no session, its total not known.
#[test]
fn the_source_without_herdr_is_the_javascripts() {
    let golden = golden(SESSIONS_SOURCE_GOLDEN);
    let case = &golden["herdrNotRunning"];
    let source = SessionsSource::without_herdr(
        case["sampledAtUsec"].as_u64().unwrap(),
        case["intervalSeconds"].as_u64().unwrap(),
    );
    assert_eq!(sessions_source_text(&source), output_text(case));
}

/// Each session's transcript is looked for where the JavaScript looks, in its order.
#[test]
fn each_transcript_is_looked_for_where_the_javascript_looks() {
    for case in cases(&golden(SESSIONS_SOURCE_GOLDEN), "transcriptPaths") {
        let paths = TranscriptPaths::of_session(
            case["cwd"].as_str(),
            case["sessionId"].as_str(),
            case["homeDirectory"].as_str().unwrap(),
        );
        let path_list = paths.map_or(Vec::new(), |paths| {
            vec![
                paths.exact_path,
                paths.claude_projects_root,
                paths.clauth_profiles_root,
            ]
        });
        assert_eq!(
            serde_json::to_string(&path_list).unwrap(),
            output_text(case),
            "{case}"
        );
    }
}

/// Each process holds the memory the JavaScript reads in its status.
#[test]
fn each_process_holds_the_memory_the_javascript_reads() {
    for case in cases(&golden(SESSIONS_SOURCE_GOLDEN), "procStatusTexts") {
        let status_text = case["text"].as_str().unwrap();
        let rust_text = optional_number_text(memory_bytes_from_proc_status(status_text));
        assert_eq!(rust_text, output_text(case), "{status_text:?}");
    }
}
