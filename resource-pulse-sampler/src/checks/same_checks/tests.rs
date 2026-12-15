//! `checksHourAt` and `isSameChecks`, ported: the cases of `gnome-shell/tests/checksHour.test.js`
//! and the ones the program meets, each an answer the gjs functions give; and the cases both
//! languages read from one file, `gnome-shell/tests/fixtures/checks/same-checks-cases.json`.

use serde_json::Value;

use super::*;
use crate::checks::checks_state::ChecksWait;
use crate::checks::published_checks::{PublishedCheck, PublishedHold};
use crate::checks::published_checks_reading::published_checks_of_value;

/// The cases of `isSameChecks` the gjs rows of `checksHour.test.js` read too.
const SAME_CHECKS_CASES_PATH: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../gnome-shell/tests/fixtures/checks/same-checks-cases.json"
);

/// A whole minute of the wall clock, the minute the checks below were read in.
const READ_MINUTE_USEC: f64 = 29_900_000.0 * MICROSECONDS_PER_MINUTE_AS_DOUBLE;

/// A check, running or waiting, of this label.
fn check(label: &str) -> PublishedCheck {
    PublishedCheck {
        label: label.to_string(),
        is_exclusive: false,
        time_usec: Some(READ_MINUTE_USEC - MICROSECONDS_PER_MINUTE_AS_DOUBLE),
        needed_memory_bytes: None,
        session_id: None,
        session_name: None,
    }
}

/// Checks read in READ_MINUTE_USEC's minute, with this hour, one running check or none, and two
/// waiting.
fn checks_with(hour: &str, is_running: bool) -> PublishedChecks {
    PublishedChecks {
        is_gate_installed: Some(true),
        running: if is_running {
            vec![check("npm test")]
        } else {
            Vec::new()
        },
        waiting: vec![check("pre-commit"), check("cargo test")],
        waiting_count: Some(2.0),
        hold: None,
        latest: None,
        hour: Some(hour.to_string()),
        hour_last_minute_usec: Some(READ_MINUTE_USEC),
        machines: Vec::new(),
    }
}

/// The same checks read `minutes` later: the hour moved on by that many letters of `letter`.
fn read_later(checks: &PublishedChecks, minutes: usize, letter: char) -> PublishedChecks {
    let hour = checks.hour.as_deref().unwrap();
    let moved_hour: String = hour
        .chars()
        .skip(minutes)
        .chain(std::iter::repeat_n(letter, minutes))
        .collect();
    PublishedChecks {
        hour: Some(moved_hour),
        hour_last_minute_usec: Some(
            READ_MINUTE_USEC + minutes as f64 * MICROSECONDS_PER_MINUTE_AS_DOUBLE,
        ),
        ..checks.clone()
    }
}

/// The hour carried on: a running check's minutes are ran ones, none's quiet ones, at most an
/// hour of them; a time before the hour's minute leaves it as it was; a short hour is padded.
#[test]
fn the_hour_is_carried_on_to_a_later_minute() {
    let hour = format!("{}e", ".".repeat(59));
    let running = checks_with(&hour, true);
    let idle = checks_with(&hour, false);
    let two_minutes_later = READ_MINUTE_USEC + 2.5 * MICROSECONDS_PER_MINUTE_AS_DOUBLE;
    let short = PublishedChecks {
        hour: Some("re".to_string()),
        ..idle.clone()
    };
    assert_eq!(
        [
            checks_hour_at(&running, two_minutes_later),
            checks_hour_at(&idle, two_minutes_later),
            checks_hour_at(
                &running,
                READ_MINUTE_USEC + 90.0 * MICROSECONDS_PER_MINUTE_AS_DOUBLE
            ),
            checks_hour_at(
                &running,
                READ_MINUTE_USEC - MICROSECONDS_PER_MINUTE_AS_DOUBLE
            ),
            checks_hour_at(&short, READ_MINUTE_USEC),
            checks_hour_at(
                &PublishedChecks {
                    hour: None,
                    ..idle.clone()
                },
                READ_MINUTE_USEC
            ),
        ],
        [
            Some(format!("{}err", ".".repeat(57))),
            Some(format!("{}e..", ".".repeat(57))),
            Some("r".repeat(60)),
            Some(hour.clone()),
            Some(format!("{}re", ".".repeat(58))),
            None,
        ]
    );
}

/// Only time passed: the same checks read minutes later, the hour carried on, are the same;
/// equal checks are the same; checks that could not be read are the same only as each other.
#[test]
fn checks_that_only_aged_are_the_same() {
    let checks = checks_with(&format!("{}r", ".".repeat(59)), true);
    let idle_checks = checks_with(&".".repeat(60), false);
    assert_eq!(
        [
            is_same_checks(Some(&checks), Some(&checks.clone())),
            is_same_checks(Some(&checks), Some(&read_later(&checks, 3, 'r'))),
            is_same_checks(Some(&idle_checks), Some(&read_later(&idle_checks, 3, '.'))),
            is_same_checks(None, None),
            is_same_checks(None, Some(&checks)),
            is_same_checks(Some(&checks), None),
        ],
        [true, true, true, true, false, false]
    );
}

/// What a drawing shows changed: a minute in which a check ended, a count, the head's reason, or a
/// label. (Readings that differ only in a field the reader drops are a shared case below.)
#[test]
fn checks_that_differ_in_anything_drawn_are_not_the_same() {
    let checks = PublishedChecks {
        hold: Some(PublishedHold {
            since_usec: Some(READ_MINUTE_USEC),
            waits_on: Some(ChecksWait::Turn),
            reason: Some("waiting for its turn".to_string()),
        }),
        ..checks_with(&".".repeat(60), false)
    };
    let ended_since = read_later(&checks, 1, 'e');
    let counted_again = PublishedChecks {
        waiting_count: Some(3.0),
        ..checks.clone()
    };
    let head_reason_changed = PublishedChecks {
        hold: Some(PublishedHold {
            reason: Some("waiting for memory".to_string()),
            ..checks.hold.clone().unwrap()
        }),
        ..checks.clone()
    };
    let relabelled = PublishedChecks {
        waiting: vec![check("pre-commit"), check("cargo test --all")],
        ..checks.clone()
    };
    assert_eq!(
        [
            is_same_checks(Some(&checks), Some(&ended_since)),
            is_same_checks(Some(&checks), Some(&counted_again)),
            is_same_checks(Some(&checks), Some(&head_reason_changed)),
            is_same_checks(Some(&checks), Some(&relabelled)),
        ],
        [false; 4]
    );
}

/// Every shared case, each side read as the fixture reader reads a checks object (`parseChecks`),
/// gives the `isSame` the gjs `isSameChecks` gives for it: the later minute not said, more than an
/// hour gone by, the wall clock set back, an hour on one side only, a short hour, the carry letter
/// of a running check or of none, and a field the reader drops.
#[test]
fn every_shared_case_gives_the_javascripts_answer() {
    let cases_text = std::fs::read_to_string(SAME_CHECKS_CASES_PATH).unwrap();
    let document: Value = serde_json::from_str(&cases_text).unwrap();
    let cases = document["cases"].as_array().unwrap();
    let answer_of = |case: &Value| {
        let earlier = published_checks_of_value(&case["earlier"]);
        let later = published_checks_of_value(&case["later"]);
        is_same_checks(earlier.as_ref(), later.as_ref())
    };
    let name_of = |case: &Value| case["name"].as_str().unwrap().to_string();
    let answers: Vec<(String, bool)> = cases
        .iter()
        .map(|case| (name_of(case), answer_of(case)))
        .collect();
    let expected: Vec<(String, bool)> = cases
        .iter()
        .map(|case| (name_of(case), case["isSame"].as_bool().unwrap()))
        .collect();
    assert_eq!((answers.len(), answers), (22, expected));
}
