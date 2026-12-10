use super::*;

/// When the rows' statuses began, in milliseconds since the epoch.
const STATUS_SINCE_MS: f64 = 1_796_200_000_123.0;

/// A session file's text, as Claude Code writes it, with `fields` (a JSON object's inside) after
/// the ones it always has; a field given twice takes its last value.
fn file_text(fields: &str) -> String {
    format!(
        r#"{{"pid":1001,"sessionId":"sess-one","cwd":"/srv/one","procStart":"4000","status":"idle","version":"2.1.337","statusUpdatedAt":1796200000123{fields}}}"#
    )
}

/// Only a pid's `.json` file is a session file, never a key file or a temporary one.
#[test]
fn only_a_pids_json_file_is_a_session_file() {
    let names = [
        "1001.json",
        "1001.0a1b2c.key",
        "1001.json.tmp",
        ".1001.json",
        "abc.json",
        "0.json",
        "01.json",
        "json",
        ".json",
        "１.json",
    ];
    let session_file_names: Vec<&str> = names
        .into_iter()
        .filter(|name| is_session_file_name(name))
        .collect();
    assert_eq!(session_file_names, ["1001.json"]);
}

/// A session file gives its session, process, status and the time its status began.
#[test]
fn a_session_file_gives_what_it_says() {
    let file = parse_session_file(&file_text(
        r#","status":"waiting","waitingFor":"permission prompt""#,
    ));
    assert_eq!(
        file,
        Some(ClaudeSessionFile {
            session_id: "sess-one".to_string(),
            pid: 1001,
            start_time_ticks: 4000,
            cwd: Some("/srv/one".to_string()),
            status: "waiting".to_string(),
            status_since_usec: Some(STATUS_SINCE_MS * 1000.0),
            waiting_for: Some("permission prompt".to_string()),
        })
    );
    let file = file.unwrap();
    assert_eq!(
        (file.is_waiting(), file.resting_since_usec()),
        (true, Some(STATUS_SINCE_MS * 1000.0))
    );
}

/// A pid written with a fraction of zero is the same whole number, as `JSON.parse` reads it.
#[test]
fn a_pid_with_a_zero_fraction_is_whole() {
    assert_eq!(
        parse_session_file(&file_text(r#","pid":1001.0"#)).map(|file| file.pid),
        Some(1001)
    );
}

/// A pid no process can have, and a start time of more digits than a `u64` holds, say nothing.
#[test]
fn a_pid_or_start_time_no_process_can_have_says_nothing() {
    assert_eq!(parse_session_file(&file_text(r#","pid":4294967296"#)), None);
    assert_eq!(
        parse_session_file(&file_text(r#","pid":4294967295"#)).map(|file| file.pid),
        Some(u32::MAX)
    );
    assert_eq!(
        parse_session_file(&file_text(r#","procStart":"18446744073709551616""#)),
        None
    );
}

/// A busy session, or one in a status not known here, does not rest; one with no time known
/// rests since no known time.
#[test]
fn only_a_resting_status_rests() {
    let resting_since_of = |status: &str| {
        parse_session_file(&file_text(&format!(r#","status":"{status}""#)))
            .unwrap()
            .resting_since_usec()
    };
    assert_eq!(
        ["idle", "shell", "waiting", "busy", "compacting"].map(resting_since_of),
        [
            Some(STATUS_SINCE_MS * 1000.0),
            Some(STATUS_SINCE_MS * 1000.0),
            Some(STATUS_SINCE_MS * 1000.0),
            None,
            None
        ]
    );
    let undated = parse_session_file(&file_text(r#","statusUpdatedAt":null"#)).unwrap();
    assert_eq!(
        (undated.status_since_usec, undated.resting_since_usec()),
        (None, None)
    );
}

/// A pid is a positive whole number.
#[test]
fn a_pid_is_a_positive_whole_number() {
    assert_eq!(
        [1.0, 1001.0, 0.0, -1.0, 1.5, f64::NAN, f64::INFINITY].map(is_pid),
        [true, true, false, false, false, false, false]
    );
}
