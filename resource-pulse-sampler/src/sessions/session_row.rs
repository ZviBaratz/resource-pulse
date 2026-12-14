//! One session's row in the sessions source, ported from `buildSessionRow` and what it calls in the
//! extension's `lib/sessions.js`.

use super::herdr_snapshot::{ClaudeAgent, SidebarTokens};
use super::name_guard::guard_display_name;
use super::session_files::ClaudeSessionFile;
use super::session_waits::{
    guarded_short_text, is_waiting_on_you, published_ask, waited_seconds_of,
};
use super::sessions_source::SessionsInputs;
use super::state_history::SessionState;
use crate::constants::COCKPIT_REDACTED_NAME;
use crate::json_text::{push_array, push_optional_string};
use crate::parsers::{is_js_whitespace, take_digit_run};

/// A herdr pane running Claude, as the sessions source publishes it.
#[derive(Debug, Clone, PartialEq)]
pub struct SessionRow {
    /// What names the row (`sessionRowId`); a row whose id is empty or too long is counted and
    /// not published.
    pub id: String,
    /// What the row is called (`displayNameForSession`).
    pub name: String,
    /// herdr's state for the session.
    pub state: SessionState,
    /// How long it has been idle, in whole seconds; `None` when not known.
    pub idle_seconds: Option<f64>,
    /// Whether that is only the age of its process.
    pub is_idle_from_process_age: bool,
    /// The memory its process holds; `None` when not known.
    pub memory_bytes: Option<f64>,
    /// Its herdr workspace.
    pub workspace_id: Option<String>,
    /// Its herdr pane.
    pub pane_id: Option<String>,
    /// The account it bills, guarded.
    pub account: Option<String>,
    /// How much of its context is used, in percent.
    pub context_percent: Option<f64>,
    /// Its last hour, a letter a minute; `None` when none is recorded.
    pub state_history: Option<String>,
    /// Whether it waits on you, by any of the three things that can say so
    /// ([`super::session_waits`]).
    pub is_waiting_on_you: bool,
    /// For how long, in whole seconds; `None` when it does not, or when nothing dates the wait, so
    /// that a reader takes the idle age.
    pub waited_seconds: Option<f64>,
    /// The first line of its question, guarded and cut; `None` while its pane carries no
    /// `need_since`.
    pub ask: Option<String>,
    /// What its session file says it waits for, guarded and cut. Few rows wait at once, so a row
    /// without it leaves the field out of the JSON.
    pub waiting_for: Option<String>,
    /// Its Claude process, when known: what names the session of a check that it started. Never
    /// written into the JSON.
    pub process_id: Option<u32>,
}

impl SessionRow {
    /// The row of one agent of the inputs' snapshot (`buildSessionRow`).
    pub(super) fn of_agent(agent: &ClaudeAgent, inputs: &SessionsInputs) -> Self {
        let now_usec = inputs.now_usec as f64;
        let session_id = agent.session_id.as_deref();
        let pane_id = agent.pane_id.as_deref();
        let workspace_id = agent.workspace_id.as_deref();
        let session_file = session_id.and_then(|id| inputs.session_file_by_session_id.get(id));
        let idle_age = inputs
            .facts
            .activity_of(agent, session_file)
            .idle_age_at(now_usec);
        let workspace_label =
            workspace_id.and_then(|id| inputs.snapshot.workspace_labels_by_id.get(id));
        let is_waiting_on_you = is_waiting_on_you(agent, session_file);
        Self {
            id: session_row_id(workspace_id, pane_id, session_id),
            name: display_name_of_session(
                workspace_label.map(String::as_str),
                agent.cwd.as_deref(),
            )
            .to_string(),
            state: agent.state,
            idle_seconds: idle_age.idle_seconds,
            is_idle_from_process_age: idle_age.is_from_process_age,
            memory_bytes: inputs.facts.memory_bytes_of(agent),
            workspace_id: agent.workspace_id.clone(),
            pane_id: agent.pane_id.clone(),
            account: (agent.tokens.account.as_deref())
                .map(|account| guard_display_name(account).to_string()),
            context_percent: context_percent_of(&agent.tokens),
            state_history: inputs
                .state_history
                .letters_of(&session_key_of(agent))
                .map(str::to_string),
            is_waiting_on_you,
            waited_seconds: is_waiting_on_you
                .then(|| waited_seconds_of(agent, session_file, now_usec))
                .flatten(),
            ask: published_ask(&agent.tokens),
            waiting_for: waiting_for_of(session_file),
            process_id: inputs.facts.process_id_of(agent),
        }
    }
}

/// The key of a session's state history (`sessionKeyOf`): its pane and its Claude session id as one
/// text, a JSON pair, so that no id can collide with another's halves.
///
/// A Claude restarted in the same pane has a new session id, so a new key, while its row's id stays
/// the pane's; one resumed under the same session id keeps its key.
pub fn session_key_of(agent: &ClaudeAgent) -> String {
    let ids = [agent.pane_id.as_deref(), agent.session_id.as_deref()];
    let mut key = String::new();
    push_array(&mut key, &ids, |text, id| push_optional_string(text, *id));
    key
}

/// The name a session's row shows (`displayNameForSession`): the first of its workspace's label
/// and the last segment of its working directory that is not empty, guarded;
/// [`COCKPIT_REDACTED_NAME`] when nothing names the session.
fn display_name_of_session<'a>(workspace_label: Option<&'a str>, cwd: Option<&'a str>) -> &'a str {
    workspace_label
        .filter(|label| !label.is_empty())
        .or_else(|| cwd.and_then(last_path_segment))
        .map_or(COCKPIT_REDACTED_NAME, guard_display_name)
}

/// What a session file says the session waits for, as it is published.
fn waiting_for_of(session_file: Option<&ClaudeSessionFile>) -> Option<String> {
    session_file
        .and_then(|file| file.waiting_for.as_deref())
        .map(guarded_short_text)
}

/// A row's id (`sessionRowId`): `<workspace>:<pane>`; the pane alone without a workspace; the
/// session id without a pane; empty when none is known.
fn session_row_id(
    workspace_id: Option<&str>,
    pane_id: Option<&str>,
    session_id: Option<&str>,
) -> String {
    match (workspace_id, pane_id) {
        (Some(workspace_id), Some(pane_id)) => format!("{workspace_id}:{pane_id}"),
        (None, Some(pane_id)) => pane_id.to_string(),
        (_, None) => session_id.unwrap_or_default().to_string(),
    }
}

/// The last segment of a path that is not empty; `None` when it has none.
fn last_path_segment(path: &str) -> Option<&str> {
    path.rsplit('/').find(|segment| !segment.is_empty())
}

/// The percent in whichever context token holds one, the plentiful one first
/// (`contextPercentFromTokens`); `None` when none does.
fn context_percent_of(tokens: &SidebarTokens) -> Option<f64> {
    [
        &tokens.context_ok,
        &tokens.context_warning,
        &tokens.context_critical,
    ]
    .into_iter()
    .flatten()
    .find_map(|token| first_percent_in(token))
}

/// The first number a percent sign follows (`/(\d+(?:\.\d+)?)\s*%/`), as a token's publisher writes
/// it: a bar, a space and `62%`.
fn first_percent_in(text: &str) -> Option<f64> {
    let mut rest_of_text = text;
    loop {
        let number_onwards =
            rest_of_text.trim_start_matches(|character: char| !character.is_ascii_digit());
        if number_onwards.is_empty() {
            return None;
        }
        let after_whole = take_digit_run(number_onwards).rest;
        let after_number = after_whole
            .strip_prefix('.')
            .map(take_digit_run)
            .filter(|fraction| fraction.digit_count > 0)
            .map_or(after_whole, |fraction| fraction.rest);
        let after_space = after_number.trim_start_matches(is_js_whitespace);
        if after_space.starts_with('%') {
            return number_onwards.strip_suffix(after_number)?.parse().ok();
        }
        // No match starts at a later digit of the same run: it would end where this one did.
        rest_of_text = after_whole;
    }
}

#[cfg(test)]
mod tests;
