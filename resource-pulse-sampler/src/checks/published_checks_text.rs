//! The JSON text of the published checks, every field in the order `parseChecks` in the extension's
//! `lib/checksProtocol.js` writes it, each number as `JSON.stringify` writes it: the text the tests'
//! double sends for the same checks, byte for byte.

use super::published_checks::{PublishedCheck, PublishedChecks, PublishedHold, PublishedLatest};
use super::published_machines_text::push_published_machines;
use crate::js_number::js_json_number_text;
use crate::json_text::{
    push_array, push_boolean, push_null, push_optional_string, push_string, ObjectWriter,
};

/// The name of the time a running check carries.
const STARTED_AT_FIELD_NAME: &str = "startedAtUsec";
/// The name of the time a waiting check carries.
const ARRIVED_AT_FIELD_NAME: &str = "arrivedAtUsec";

/// Writes the checks, or `null` for checks that could not be read.
pub fn push_published_checks(text: &mut String, checks: Option<&PublishedChecks>) {
    let Some(checks) = checks else {
        push_null(text);
        return;
    };
    let mut object = ObjectWriter::open(text);
    object.key("isGateInstalled");
    push_optional_boolean(object.text, checks.is_gate_installed);
    object.key("running");
    push_array(object.text, &checks.running, push_running_check);
    object.key("waiting");
    push_array(object.text, &checks.waiting, push_waiting_check);
    object.key("waitingCount");
    push_number(object.text, checks.waiting_count);
    object.key("hold");
    push_hold(object.text, checks.hold.as_ref());
    object.key("latest");
    push_latest(object.text, checks.latest.as_ref());
    object.key("hour");
    push_optional_string(object.text, checks.hour.as_deref());
    object.key("hourLastMinuteUsec");
    push_number(object.text, checks.hour_last_minute_usec);
    object.key("machines");
    push_published_machines(object.text, &checks.machines);
    object.close();
}

/// Writes a running check, its time as `startedAtUsec`.
fn push_running_check(text: &mut String, check: &PublishedCheck) {
    push_check(text, check, STARTED_AT_FIELD_NAME);
}

/// Writes a waiting check, its time as `arrivedAtUsec`.
fn push_waiting_check(text: &mut String, check: &PublishedCheck) {
    push_check(text, check, ARRIVED_AT_FIELD_NAME);
}

/// Writes a check, its time under `time_field_name`.
fn push_check(text: &mut String, check: &PublishedCheck, time_field_name: &str) {
    let mut object = ObjectWriter::open(text);
    object.key("label");
    push_string(object.text, &check.label);
    object.key("isExclusive");
    push_boolean(object.text, check.is_exclusive);
    object.key(time_field_name);
    push_number(object.text, check.time_usec);
    object.key("neededMemoryBytes");
    push_number(object.text, check.needed_memory_bytes);
    object.key("sessionId");
    push_optional_string(object.text, check.session_id.as_deref());
    object.key("sessionName");
    push_optional_string(object.text, check.session_name.as_deref());
    object.close();
}

/// Writes what holds the queue, or `null`.
fn push_hold(text: &mut String, hold: Option<&PublishedHold>) {
    let Some(hold) = hold else {
        push_null(text);
        return;
    };
    let mut object = ObjectWriter::open(text);
    object.key("sinceUsec");
    push_number(object.text, hold.since_usec);
    object.key("waitsOn");
    push_optional_string(object.text, hold.waits_on.map(|wait| wait.word()));
    object.key("reason");
    push_optional_string(object.text, hold.reason.as_deref());
    object.close();
}

/// Writes the check that ended last, or `null`.
fn push_latest(text: &mut String, latest: Option<&PublishedLatest>) {
    let Some(latest) = latest else {
        push_null(text);
        return;
    };
    let mut object = ObjectWriter::open(text);
    object.key("label");
    push_string(object.text, &latest.label);
    object.key("endedAtUsec");
    push_number(object.text, latest.ended_at_usec);
    object.close();
}

/// Writes a number as `JSON.stringify` does, or `null` for none.
fn push_number(text: &mut String, number: Option<f64>) {
    match number {
        Some(number) => text.push_str(&js_json_number_text(number)),
        None => push_null(text),
    }
}

/// Writes a boolean, or `null` for none.
fn push_optional_boolean(text: &mut String, value: Option<bool>) {
    match value {
        Some(value) => push_boolean(text, value),
        None => push_null(text),
    }
}
