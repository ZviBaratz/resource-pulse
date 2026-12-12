use super::super::session_files::parse_session_file;
use super::*;

/// When the rows' session files began their status.
const STATUS_SINCE_USEC: f64 = 1.7962e15;
/// The rows' now: 100 s later.
const NOW_USEC: f64 = STATUS_SINCE_USEC + 100e6;

/// The idle age of a session with a file of this status and a transcript written 5 s ago.
fn idle_seconds_in_status(status: &str) -> Option<f64> {
    let file_text = format!(
        r#"{{"pid":1,"sessionId":"s","procStart":"1","status":"{status}","statusUpdatedAt":1796200000000}}"#
    );
    let session_file = parse_session_file(&file_text).unwrap();
    let activity = SessionActivity {
        session_file: Some(&session_file),
        transcript_mtime_usec: Some(NOW_USEC - 5e6),
        process_started_at_usec: None,
    };
    activity.idle_age_at(NOW_USEC).idle_seconds
}

/// A session at rest is idle since its status began, whatever wrote its transcript since; a busy
/// one since its last output.
#[test]
fn rest_is_dated_by_the_status_and_work_by_the_last_output() {
    assert_eq!(idle_seconds_in_status("idle"), Some(100.0));
    assert_eq!(idle_seconds_in_status("busy"), Some(5.0));
}

/// The process's age stands in for an activity not known, and is flagged; with neither there is no
/// age.
#[test]
fn the_process_age_stands_in_and_is_flagged() {
    let idle_age_of = |process_started_at_usec| {
        let activity = SessionActivity {
            session_file: None,
            transcript_mtime_usec: None,
            process_started_at_usec,
        };
        activity.idle_age_at(NOW_USEC)
    };
    assert_eq!(
        idle_age_of(Some(NOW_USEC - 1.9e6)),
        IdleAge {
            idle_seconds: Some(1.0),
            is_from_process_age: true
        }
    );
    assert_eq!(
        idle_age_of(None),
        IdleAge {
            idle_seconds: None,
            is_from_process_age: false
        }
    );
}
