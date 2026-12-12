//! The sessions model against its golden files. Each file under
//! `gnome-shell/tests/golden/sessions/` holds cases: the inputs, and the text the extension's
//! JavaScript gives for them, which `gnome-shell/tests/write-sessions-goldens.js` wrote. For each
//! case the Rust model must give the same text, byte for byte: the same keys in the same order, and
//! every number spelt as JavaScript spells it. `gnome-shell/tests/golden/README.md` says what each
//! file holds. If a golden file and the Rust model ever disagree, find which side differs: the
//! files are written by the JavaScript, never by hand.

// A failing test should say so loudly: it may unwrap, index a JSON value and panic.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    clippy::panic
)]

use resource_pulse_sampler::insertion_ordered_map::InsertionOrderedMap;
use resource_pulse_sampler::js_number::js_json_number_text;
use resource_pulse_sampler::sessions::process_files::{process_identity_from, ProcessIdentity};
use resource_pulse_sampler::sessions::session_files::{
    is_session_file_name, parse_session_file, ClaudeSessionFile,
};
use resource_pulse_sampler::sessions::stat_only_paths::is_stat_only_path;
use resource_pulse_sampler::sessions::state_history::{
    minute_index_of_usec, SessionState, SessionStateHistory,
};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

// By path, since a module beside this file would be a test target of its own.
#[path = "sessions_golden/name_guard.rs"]
mod name_guard;
#[path = "sessions_golden/sessions_source.rs"]
mod sessions_source;

/// The golden file of the session files' cases.
const CLAUDE_SESSION_FILES_GOLDEN: &str = "claude-session-files.json";
/// The golden file of the stat lines' cases.
const PROCESS_IDENTITY_GOLDEN: &str = "process-identity.json";
/// The golden file of the state history's cases.
const SESSION_STATE_HISTORY_GOLDEN: &str = "session-state-history.json";
/// The golden file of the name guard's cases.
const NAME_GUARD_GOLDEN: &str = "name-guard.json";
/// The golden file of the sessions source's cases.
const SESSIONS_SOURCE_GOLDEN: &str = "sessions-source.json";
/// The golden file of the paths' cases.
const STAT_ONLY_PATHS_GOLDEN: &str = "stat-only-paths.json";

/// `gnome-shell/tests/golden/sessions`, from the crate.
fn golden_directory() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../gnome-shell/tests/golden/sessions")
}

/// A golden file, parsed.
fn golden(file_name: &str) -> Value {
    let path = golden_directory().join(file_name);
    let text = fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path:?}: {error}"));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{path:?}: {error}"))
}

/// The cases of `list` in a golden file: at least one.
fn cases<'a>(golden: &'a Value, list: &str) -> &'a [Value] {
    let cases = golden[list]
        .as_array()
        .unwrap_or_else(|| panic!("{list} is not a list"));
    assert!(!cases.is_empty(), "{list} has no case");
    cases
}

/// A case's `outputText`.
fn output_text(case: &Value) -> &str {
    case["outputText"].as_str().unwrap()
}

/// A text a golden file holds in pieces, so that the file holds no credential's shape: the pieces
/// joined.
fn joined_text(pieces: &Value) -> String {
    let pieces = pieces.as_array().unwrap();
    pieces.iter().map(|piece| piece.as_str().unwrap()).collect()
}

/// `JSON.stringify` of a string.
fn json_text(text: &str) -> String {
    serde_json::to_string(text).unwrap()
}

/// `JSON.stringify` of a string or `null`.
fn optional_json_text(text: Option<&str>) -> String {
    text.map_or_else(|| "null".to_string(), json_text)
}

/// `JSON.stringify` of a number or `null`.
fn optional_number_text(number: Option<f64>) -> String {
    number.map_or_else(|| "null".to_string(), js_json_number_text)
}

/// `JSON.stringify` of a session file's reading, its fields in `parseSessionFile`'s order.
fn reading_text(reading: &ClaudeSessionFile) -> String {
    format!(
        r#"{{"sessionId":{},"pid":{},"startTimeTicks":{},"cwd":{},"status":{},"statusSinceUsec":{},"waitingFor":{}}}"#,
        json_text(&reading.session_id),
        reading.pid,
        reading.start_time_ticks,
        optional_json_text(reading.cwd.as_deref()),
        json_text(&reading.status),
        optional_number_text(reading.status_since_usec),
        optional_json_text(reading.waiting_for.as_deref()),
    )
}

/// Each folder entry is, or is not, a session file, as the JavaScript says.
#[test]
fn each_folder_entry_is_a_session_file_as_the_javascript_says() {
    for case in cases(&golden(CLAUDE_SESSION_FILES_GOLDEN), "fileNames") {
        let name = case["name"].as_str().unwrap();
        let rust_text = is_session_file_name(name).to_string();
        assert_eq!(rust_text, output_text(case), "{name:?}");
    }
}

/// Each session file says what the JavaScript reads in it, and waits and rests as it says.
#[test]
fn each_session_file_reads_as_the_javascript_reads_it() {
    for case in cases(&golden(CLAUDE_SESSION_FILES_GOLDEN), "files") {
        let file_text = case["text"].as_str().unwrap();
        let reading = parse_session_file(file_text);
        let rust_text = format!(
            r#"{{"reading":{},"isWaiting":{},"restingSinceUsec":{}}}"#,
            reading
                .as_ref()
                .map_or_else(|| "null".to_string(), reading_text),
            reading.as_ref().is_some_and(ClaudeSessionFile::is_waiting),
            optional_number_text(
                reading
                    .as_ref()
                    .and_then(ClaudeSessionFile::resting_since_usec)
            ),
        );
        assert_eq!(rust_text, output_text(case), "{file_text:?}");
    }
}

/// Each run of samples leaves the letters the JavaScript leaves, in its order.
#[test]
fn each_run_of_samples_leaves_the_javascripts_letters() {
    for case in cases(&golden(SESSION_STATE_HISTORY_GOLDEN), "histories") {
        let mut history = SessionStateHistory::new();
        for sample in case["samples"].as_array().unwrap() {
            let minute_index = sample[0].as_i64().unwrap();
            let mut state_by_session_key = InsertionOrderedMap::new();
            for entry in sample[1].as_array().unwrap() {
                let state = SessionState::from_name(entry[1].as_str());
                state_by_session_key.insert(entry[0].as_str().unwrap(), state);
            }
            history.record(minute_index, &state_by_session_key);
        }
        let pairs: Vec<String> = history
            .letters_by_session_key()
            .map(|(session_key, letters)| {
                format!("[{},{}]", json_text(session_key), json_text(letters))
            })
            .collect();
        let rust_text = format!("[{}]", pairs.join(","));
        assert_eq!(rust_text, output_text(case), "{}", case["samples"]);
    }
}

/// Each time falls in the minute the JavaScript gives it.
#[test]
fn each_time_falls_in_the_javascripts_minute() {
    for case in cases(&golden(SESSION_STATE_HISTORY_GOLDEN), "minutes") {
        let usec = case["usec"].as_f64().unwrap();
        assert_eq!(
            minute_index_of_usec(usec).to_string(),
            output_text(case),
            "{usec}"
        );
    }
}

/// `JSON.stringify` of a process's identity, its fields in `processIdentityFrom`'s order.
fn identity_text(identity: ProcessIdentity) -> String {
    format!(
        r#"{{"startTimeTicks":{},"isInTerminalForeground":{}}}"#,
        identity.start_time_ticks, identity.is_in_terminal_foreground
    )
}

/// Each stat line names the process the JavaScript reads in it.
#[test]
fn each_stat_line_names_the_javascripts_process() {
    for case in cases(&golden(PROCESS_IDENTITY_GOLDEN), "statTexts") {
        let stat_text = case["statText"].as_str().unwrap();
        let rust_text =
            process_identity_from(stat_text).map_or_else(|| "null".to_string(), identity_text);
        assert_eq!(rust_text, output_text(case), "{stat_text:?}");
    }
}

/// Each path is stat-only, or is not, as the JavaScript's reader refuses it or does not.
#[test]
fn each_path_is_stat_only_as_the_javascript_says() {
    for case in cases(&golden(STAT_ONLY_PATHS_GOLDEN), "paths") {
        let path = case["path"].as_str().unwrap();
        let rust_text = is_stat_only_path(Path::new(path)).to_string();
        assert_eq!(rust_text, output_text(case), "{path:?}");
    }
}

/// The golden directory holds exactly the files these tests read, so a new file needs its test.
#[test]
fn the_golden_directory_holds_the_files_read_here() {
    let mut file_names: Vec<String> = fs::read_dir(golden_directory())
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    file_names.sort();
    assert_eq!(
        file_names,
        [
            CLAUDE_SESSION_FILES_GOLDEN,
            NAME_GUARD_GOLDEN,
            PROCESS_IDENTITY_GOLDEN,
            SESSION_STATE_HISTORY_GOLDEN,
            SESSIONS_SOURCE_GOLDEN,
            STAT_ONLY_PATHS_GOLDEN
        ]
    );
}
