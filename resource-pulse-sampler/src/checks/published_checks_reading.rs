//! The published checks read from a JSON value, as `parseChecks` in the extension's
//! `lib/checksProtocol.js` reads one: for the checks fixture (`--checks-fixture`), whose file holds
//! a checks object as a sampler publishes it. A field that is missing, or not of its type, is
//! `None` for that field alone; a list that is missing is empty, and an entry of one that is not an
//! object is left out; a value that is not an object is no checks at all. Every text passes the
//! same guard as a read of the gate.

use serde_json::{Map, Value};

use super::checks_state::{ChecksWait, CHECKS_WAITING_MOST_LISTED};
use super::published_checks::{
    count_or_null, published_hour, published_label, published_reason, published_session_id,
    PublishedCheck, PublishedChecks, PublishedHold, PublishedLatest,
};
use super::published_machines_reading::published_machines_of_value;
use crate::sessions::name_guard::guard_display_name;

/// The words a hold's `waitsOn` may hold (`ChecksWait`).
const WAIT_WORDS: [ChecksWait; 5] = [
    ChecksWait::Turn,
    ChecksWait::Run,
    ChecksWait::Memory,
    ChecksWait::Window,
    ChecksWait::Unknown,
];
/// The name of the time a running check carries, and a waiting one's.
const STARTED_AT_FIELD_NAME: &str = "startedAtUsec";
const ARRIVED_AT_FIELD_NAME: &str = "arrivedAtUsec";

/// The checks a JSON value holds (`parseChecks`); `None` for a value that is not an object.
pub fn published_checks_of_value(value: &Value) -> Option<PublishedChecks> {
    let checks = value.as_object()?;
    let mut waiting = check_list_of(checks.get("waiting"), ARRIVED_AT_FIELD_NAME);
    waiting.truncate(CHECKS_WAITING_MOST_LISTED);
    Some(PublishedChecks {
        is_gate_installed: checks.get("isGateInstalled").and_then(Value::as_bool),
        running: check_list_of(checks.get("running"), STARTED_AT_FIELD_NAME),
        waiting,
        waiting_count: finite_number_of(checks.get("waitingCount")).and_then(count_or_null),
        hold: checks.get("hold").and_then(Value::as_object).map(hold_of),
        latest: checks
            .get("latest")
            .and_then(Value::as_object)
            .map(latest_of),
        hour: checks
            .get("hour")
            .and_then(Value::as_str)
            .map(published_hour),
        hour_last_minute_usec: finite_number_of(checks.get("hourLastMinuteUsec")),
        machines: published_machines_of_value(checks.get("machines")),
    })
}

/// A list of checks (`readCheckList`), each with its time under `time_field_name`.
fn check_list_of(check_list: Option<&Value>, time_field_name: &str) -> Vec<PublishedCheck> {
    let Some(check_list) = check_list.and_then(Value::as_array) else {
        return Vec::new();
    };
    check_list
        .iter()
        .filter_map(Value::as_object)
        .map(|check| PublishedCheck {
            label: published_label(check.get("label").and_then(Value::as_str)),
            is_exclusive: check
                .get("isExclusive")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            time_usec: finite_number_of(check.get(time_field_name)),
            needed_memory_bytes: non_negative_number_of(check.get("neededMemoryBytes")),
            session_id: check
                .get("sessionId")
                .and_then(Value::as_str)
                .and_then(published_session_id),
            session_name: check
                .get("sessionName")
                .and_then(Value::as_str)
                .map(|name| guard_display_name(name).to_string()),
        })
        .collect()
}

/// What holds the queue (`readHold`).
fn hold_of(hold: &Map<String, Value>) -> PublishedHold {
    let waits_on_word = hold.get("waitsOn").and_then(Value::as_str);
    PublishedHold {
        since_usec: finite_number_of(hold.get("sinceUsec")),
        waits_on: waits_on_word
            .and_then(|word| WAIT_WORDS.into_iter().find(|wait| wait.word() == word)),
        reason: hold
            .get("reason")
            .and_then(Value::as_str)
            .map(published_reason),
    }
}

/// The check that ended last (`readLatestCheck`).
fn latest_of(latest: &Map<String, Value>) -> PublishedLatest {
    PublishedLatest {
        label: published_label(latest.get("label").and_then(Value::as_str)),
        ended_at_usec: finite_number_of(latest.get("endedAtUsec")),
    }
}

/// A number that is finite (`finiteNumberOrNull`).
fn finite_number_of(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|number| number.is_finite())
}

/// A finite number of zero or more (`nonNegativeNumberOrNull`).
fn non_negative_number_of(value: Option<&Value>) -> Option<f64> {
    finite_number_of(value).filter(|&number| number >= 0.0)
}
