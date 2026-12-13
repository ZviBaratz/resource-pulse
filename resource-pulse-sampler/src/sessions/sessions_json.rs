//! The JSON text of the sessions source, as the cockpit service writes it under
//! `sources.sessions`: `JSON.stringify` of `parseSessionsSource` (`lib/cockpitProtocol.js`) over the
//! source. The same keys in the same order, every number spelt as JavaScript spells it, and the
//! reader's bounds applied here, since the source keeps what they would change: a row whose id is
//! empty or too long is counted and not written, and a workspace or pane id too long is `null`.

use super::session_row::SessionRow;
use super::sessions_source::SessionsSource;
use super::state_history::SessionState;
use crate::constants::{COCKPIT_ID_MAX_CHARS, COCKPIT_SESSION_ID_MAX_CHARS};
use crate::js_number::js_json_number_text;
use crate::js_string::has_at_most_chars;
use crate::json_text::{
    push_array, push_boolean, push_integer, push_null, push_optional_string, push_string,
    ObjectWriter,
};

/// The largest whole number a double holds with every smaller one (`Number.MAX_SAFE_INTEGER`): the
/// reader takes no larger count.
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

/// The separator after the source's first field, its sample time, a whole number, which holds none.
const FIELD_SEPARATOR: char = ',';

/// The text of a source after its first field, the time of its sample: what tells a sample that
/// changed something from one that did not.
pub fn text_without_sample_time(source_text: &str) -> &str {
    source_text
        .split_once(FIELD_SEPARATOR)
        .map_or(source_text, |(_sample_time, remaining_text)| remaining_text)
}

/// The JSON text of the source.
pub fn sessions_source_text(source: &SessionsSource) -> String {
    let mut text = String::new();
    let mut object = ObjectWriter::open(&mut text);
    object.key("sampledAtUsec");
    push_integer(object.text, source.sampled_at_usec);
    object.key("intervalSeconds");
    push_integer(object.text, source.interval_seconds);
    object.key("herdrRunning");
    push_boolean(object.text, source.is_herdr_running);
    object.key("totalMemoryBytes");
    push_js_number(object.text, source.total_memory_bytes);
    object.key("counts");
    push_counts(object.text, source);
    object.key("waitingCount");
    push_session_count(object.text, source.waiting_count());
    object.key("rows");
    let published_rows: Vec<&SessionRow> = source
        .rows
        .iter()
        .filter(|row| is_publishable_id(&row.id))
        .collect();
    push_array(object.text, &published_rows, |text, row| {
        push_row(text, row);
    });
    object.close();
    text
}

/// Whether a row of this id is published (`parseSessionRow`): the id is what opens the session's
/// pane, so a row without one, or with one too long, is no use.
fn is_publishable_id(id: &str) -> bool {
    !id.is_empty() && has_at_most_chars(id, COCKPIT_SESSION_ID_MAX_CHARS)
}

/// Writes how many sessions are in each state, in the order `SESSION_STATES` lists them.
fn push_counts(text: &mut String, source: &SessionsSource) {
    let mut object = ObjectWriter::open(text);
    for state in SessionState::ALL {
        object.key(state.name());
        push_session_count(object.text, source.count_of(state));
    }
    object.close();
}

/// Writes one row, its fields in `parseSessionRow`'s order.
fn push_row(text: &mut String, row: &SessionRow) {
    let mut object = ObjectWriter::open(text);
    object.key("id");
    push_string(object.text, &row.id);
    object.key("name");
    push_string(object.text, &row.name);
    object.key("state");
    push_string(object.text, row.state.name());
    object.key("idleSeconds");
    push_count(object.text, row.idle_seconds);
    object.key("idleFromProcessAge");
    push_boolean(object.text, row.is_idle_from_process_age);
    object.key("memoryBytes");
    push_js_number(object.text, row.memory_bytes);
    object.key("workspaceId");
    push_bounded_id(object.text, row.workspace_id.as_deref());
    object.key("paneId");
    push_bounded_id(object.text, row.pane_id.as_deref());
    object.key("account");
    push_optional_string(object.text, row.account.as_deref());
    object.key("contextPercent");
    push_js_number(object.text, row.context_percent);
    object.key("stateHistory");
    push_optional_string(object.text, row.state_history.as_deref());
    object.key("isWaitingOnYou");
    push_boolean(object.text, row.is_waiting_on_you);
    object.key("waitedSeconds");
    push_count(object.text, row.waited_seconds);
    object.key("ask");
    push_optional_string(object.text, row.ask.as_deref());
    if let Some(waiting_for) = &row.waiting_for {
        object.key("waitingFor");
        push_string(object.text, waiting_for);
    }
    object.close();
}

/// Writes a herdr id, or `null` for none or one longer than [`COCKPIT_ID_MAX_CHARS`], so that
/// another program's runaway text cannot ride an id onto the bus.
fn push_bounded_id(text: &mut String, id: Option<&str>) {
    let bounded_id = id.filter(|id| has_at_most_chars(id, COCKPIT_ID_MAX_CHARS));
    push_optional_string(text, bounded_id);
}

/// Writes a number as JavaScript spells it, or `null` for none or one that is not finite.
fn push_js_number(text: &mut String, number: Option<f64>) {
    match number {
        Some(number) => text.push_str(&js_json_number_text(number)),
        None => push_null(text),
    }
}

/// Writes a whole number of zero or more, or `null` for none or one above [`MAX_SAFE_INTEGER`]
/// (`countOrNull`).
fn push_count(text: &mut String, count: Option<f64>) {
    push_js_number(text, count.filter(|&count| count <= MAX_SAFE_INTEGER));
}

/// Writes a count of sessions.
fn push_session_count(text: &mut String, session_count: usize) {
    text.push_str(&session_count.to_string());
}

#[cfg(test)]
mod tests;
