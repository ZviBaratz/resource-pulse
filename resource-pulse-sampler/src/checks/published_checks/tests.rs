//! The checks as published: each text guarded, then cut; a session's id kept only within its
//! bounds; and the whole object written in the reader's order, as `lib/checksProtocol.js`'s
//! builders write the same checks.

use super::*;
use crate::checks::checks_state::{RunningCheck, WaitingCheck};
use crate::checks::published_checks_reading::published_checks_of_value;
use crate::checks::published_checks_text::push_published_checks;

/// A credential's shape the guard refuses (`nameGuard.test.js`'s GitHub token).
fn token() -> String {
    format!("ghp_{}", "A1".repeat(18))
}

/// The JSON text of these checks.
fn text_of(checks: Option<&PublishedChecks>) -> String {
    let mut text = String::new();
    push_published_checks(&mut text, checks);
    text
}

/// A label is guarded whole and only then cut: a credential that starts past the 64th character
/// still redacts the whole label, where cutting first would have published the start of it.
#[test]
fn a_credential_past_the_cut_still_redacts_the_whole_label() {
    let label = format!("{} {}", "a".repeat(CHECKS_LABEL_MAX_CHARS), token());
    assert_eq!(published_label(Some(&label)), COCKPIT_REDACTED_NAME);
    let reason = format!("{} {}", "b".repeat(CHECKS_REASON_MAX_CHARS), token());
    assert_eq!(published_reason(&reason), COCKPIT_REDACTED_NAME);
}

/// A clean label longer than the limit keeps 63 characters, counted in code points, and the cut
/// mark; one at the limit is kept whole; an empty one, or none, is the redacted name.
#[test]
fn a_long_label_is_cut_to_its_limit_in_code_points_and_an_empty_one_is_redacted() {
    let wide_label = "é😀".repeat(40);
    let cut_label = published_label(Some(&wide_label));
    let kept: String = wide_label
        .chars()
        .take(CHECKS_LABEL_MAX_CHARS - 1)
        .collect();
    let at_limit = "x".repeat(CHECKS_LABEL_MAX_CHARS);
    assert_eq!(
        (
            cut_label.chars().count(),
            cut_label,
            published_label(Some(&at_limit)),
            published_label(Some("")),
            published_label(None),
        ),
        (
            CHECKS_LABEL_MAX_CHARS,
            format!("{kept}…"),
            at_limit.clone(),
            COCKPIT_REDACTED_NAME.to_string(),
            COCKPIT_REDACTED_NAME.to_string(),
        )
    );
}

/// A session's id is published when it is 1 to `COCKPIT_SESSION_ID_MAX_CHARS` code points long.
#[test]
fn a_session_id_is_kept_only_within_its_bounds() {
    let longest = "é".repeat(COCKPIT_SESSION_ID_MAX_CHARS);
    let too_long = "é".repeat(COCKPIT_SESSION_ID_MAX_CHARS + 1);
    assert_eq!(
        [
            published_session_id("w1:p2"),
            published_session_id(&longest),
            published_session_id(&too_long),
            published_session_id(""),
        ],
        [Some("w1:p2".to_string()), Some(longest.clone()), None, None]
    );
}

/// What a read of the gate gave, a running check from a known session, a waiting one from none,
/// and a hold, written field for field in the reader's order.
#[test]
fn the_checks_of_a_read_are_written_in_the_readers_order() {
    let checks = Checks {
        is_gate_installed: true,
        running: vec![RunningCheck {
            label: "npm test".to_string(),
            is_exclusive: false,
            started_at_usec: Some(1_794_000_000_000_000),
            needed_memory_bytes: Some(1_073_741_824),
            pid: 4242,
        }],
        waiting: vec![WaitingCheck {
            label: String::new(),
            is_exclusive: true,
            arrived_at_usec: 1_794_000_060_000_000,
            needed_memory_bytes: None,
            pid: 4343,
        }],
        waiting_count: 1,
        hold: Some(ChecksHold {
            since_usec: 1_794_000_060_000_000,
            waits_on: Some(ChecksWait::Memory),
            reason: Some("waiting for 2 GiB".to_string()),
        }),
        latest: Some(LatestCheck {
            label: "cargo test".to_string(),
            ended_at_usec: 1_793_999_000_000_000,
        }),
        hour: Some(".".repeat(59) + "r"),
        hour_last_minute_usec: Some(1_794_000_000_000_000),
        machines: Vec::new(),
    };
    let session_of_pid = |pid: u32| {
        (pid == 4242).then(|| CheckSession {
            id: "wT:p1".to_string(),
            name: "web-checkout-flow".to_string(),
        })
    };
    let published = PublishedChecks::of_gate(&checks, session_of_pid);
    let hour = ".".repeat(59) + "r";
    let latest_and_hour = format!(
        r#""latest":{{"label":"cargo test","endedAtUsec":1793999000000000}},"hour":"{hour}","hourLastMinuteUsec":1794000000000000,"machines":[]}}"#
    );
    let expected_text = [
        r#"{"isGateInstalled":true,"running":[{"label":"npm test","isExclusive":false,"#,
        r#""startedAtUsec":1794000000000000,"neededMemoryBytes":1073741824,"sessionId":"wT:p1","#,
        r#""sessionName":"web-checkout-flow"}],"waiting":[{"label":"—","isExclusive":true,"#,
        r#""arrivedAtUsec":1794000060000000,"neededMemoryBytes":null,"sessionId":null,"sessionName":null}],"#,
        r#""waitingCount":1,"hold":{"sinceUsec":1794000060000000,"waitsOn":"memory","reason":"waiting for 2 GiB"},"#,
        &latest_and_hour,
    ]
    .concat();
    assert_eq!(text_of(Some(&published)), expected_text);
    assert_eq!(text_of(None), "null");
}

/// A session's name passes the name guard, and a session whose id is too long publishes its name
/// alone, as the reader reads each field alone.
#[test]
fn a_sessions_name_is_guarded_and_its_id_read_alone() {
    let checks = Checks {
        running: vec![RunningCheck {
            label: "lint".to_string(),
            is_exclusive: false,
            started_at_usec: None,
            needed_memory_bytes: None,
            pid: 7,
        }],
        ..Checks::without_gate()
    };
    let too_long_id = "w".repeat(COCKPIT_SESSION_ID_MAX_CHARS + 1);
    let published = PublishedChecks::of_gate(&checks, |_| {
        Some(CheckSession {
            id: too_long_id.clone(),
            name: token(),
        })
    });
    let running_check = published.running.first().unwrap();
    assert_eq!(
        (
            &running_check.session_id,
            running_check.session_name.as_deref()
        ),
        (&None, Some(COCKPIT_REDACTED_NAME))
    );
}

/// A fixture's checks object is read as the reader reads one: an unknown field is left out, a
/// field of the wrong type is null alone, an entry that is not an object is dropped, the hour's
/// unknown letters are quiet ones, its labels guarded, and a value that is not an object is none.
#[test]
fn a_checks_object_is_read_as_the_reader_reads_one() {
    let value = serde_json::json!({
        "unknownField": 1,
        "isGateInstalled": "yes",
        "running": [7, {"label": token(), "startedAtUsec": -1.5, "neededMemoryBytes": -1,
            "sessionId": "", "sessionName": 3}],
        "waiting": "none",
        "waitingCount": 2.5,
        "hold": {"sinceUsec": 10, "waitsOn": "nap", "reason": 4},
        "latest": {"label": 5},
        "hour": format!("{}x", "r".repeat(61)),
        "hourLastMinuteUsec": "late",
    });
    let published = published_checks_of_value(&value).unwrap();
    let hold_latest_and_hour = format!(
        r#""hold":{{"sinceUsec":10,"waitsOn":null,"reason":null}},"latest":{{"label":"—","endedAtUsec":null}},"hour":"{}.","hourLastMinuteUsec":null,"machines":[]}}"#,
        "r".repeat(59)
    );
    let expected_text = [
        r#"{"isGateInstalled":null,"running":[{"label":"—","isExclusive":false,"startedAtUsec":-1.5,"#,
        r#""neededMemoryBytes":null,"sessionId":null,"sessionName":null}],"waiting":[],"waitingCount":null,"#,
        &hold_latest_and_hour,
    ]
    .concat();
    assert_eq!(text_of(Some(&published)), expected_text);
    assert_eq!(published_checks_of_value(&serde_json::json!([1])), None);
}
