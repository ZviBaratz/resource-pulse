//! Whether a session waits on you, since when, and what for. Three things can say so: herdr's state
//! is blocked; its pane's sidebar carries `need_since` (a question in prose waiting for an answer,
//! since that time, its first line in `ask`); or its session file's status is waiting (a permission,
//! a question or a dialog, since that status began, which `waitingFor` names). What a session lacks,
//! a token or its file, is read from the others alone. Ported from the extension's
//! `lib/sessions.js`.

use super::herdr_snapshot::{ClaudeAgent, SidebarTokens};
use super::name_guard::guard_free_text;
use super::session_files::ClaudeSessionFile;
use super::session_times::{seconds_between, MICROSECONDS_PER_SECOND};
use super::state_history::SessionState;
use crate::js_string::has_at_most_chars;
use crate::parsers::is_ascii_digit_run;

/// How many digits a `need_since` read as a time has: whole seconds since the epoch.
const NEED_SINCE_DIGIT_COUNT: usize = 10;
/// How far after now a `need_since` is still read, for a publisher whose clock runs ahead of this one.
const NEED_SINCE_FUTURE_SKEW_SECONDS: f64 = 120.0;
/// Seconds in a day.
const SECONDS_PER_DAY: f64 = 86_400.0;
/// How far before now a `need_since` is still read, 7 days; an older one is not believed, and the
/// reader takes the idle age.
const NEED_SINCE_OLDEST_SECONDS: f64 = 7.0 * SECONDS_PER_DAY;
/// The marker an ask may open with, stripped before it is published.
const ASK_MARKER: &str = "▸ ";
/// The longest ask or `waitingFor` published, in characters (code points); a longer one is cut to
/// fit [`CUT_MARK`].
const SHORT_TEXT_MAX_CHARS: usize = 48;
/// What ends a text cut at [`SHORT_TEXT_MAX_CHARS`].
const CUT_MARK: char = '…';

/// The state a minute of a session's state history records (`historyStateOfAgent`): blocked, the
/// waiting letter's state, when the session waits on you; otherwise herdr's own state for it.
pub fn history_state_of(
    agent: &ClaudeAgent,
    session_file: Option<&ClaudeSessionFile>,
) -> SessionState {
    if is_waiting_on_you(agent, session_file) {
        SessionState::Blocked
    } else {
        agent.state
    }
}

/// Whether a session waits on you, by any of the three (`isAgentWaitingOnYou`).
pub(super) fn is_waiting_on_you(
    agent: &ClaudeAgent,
    session_file: Option<&ClaudeSessionFile>,
) -> bool {
    agent.state == SessionState::Blocked
        || has_need_since(&agent.tokens)
        || session_file.is_some_and(ClaudeSessionFile::is_waiting)
}

/// How long a session has waited on you, in whole seconds (`waitedSecondsOf`): the longer of the
/// two waits that are dated, by its pane's `need_since` and by its session file, when it waits by
/// both; `None` when neither dates a wait, so that a reader takes the idle age.
pub(super) fn waited_seconds_of(
    agent: &ClaudeAgent,
    session_file: Option<&ClaudeSessionFile>,
    now_usec: f64,
) -> Option<f64> {
    let waited_by_tokens = waited_seconds_from_tokens(&agent.tokens, now_usec);
    let waited_by_file = session_file
        .filter(|file| file.is_waiting())
        .and_then(|file| file.status_since_usec)
        .map(|since_usec| seconds_between(since_usec, now_usec));
    [waited_by_tokens, waited_by_file]
        .into_iter()
        .flatten()
        .reduce(f64::max)
}

/// The first line of a session's question, as it is published (`askFromTokens`): its `ask` without
/// a leading [`ASK_MARKER`], guarded and cut. `None` when the ask is absent, or empty once its
/// marker is stripped; and when its pane carries no `need_since`: an ask belongs to the question
/// `need_since` dates, so one left on a pane without it is not published.
pub(super) fn published_ask(tokens: &SidebarTokens) -> Option<String> {
    if !has_need_since(tokens) {
        return None;
    }
    let ask = tokens.ask.as_deref()?;
    let ask_text = ask.strip_prefix(ASK_MARKER).unwrap_or(ask);
    (!ask_text.is_empty()).then(|| guarded_short_text(ask_text))
}

/// A short text of another program's as it is published (`guardedShortText`): through
/// [`guard_free_text`], then cut at [`SHORT_TEXT_MAX_CHARS`] characters.
pub(super) fn guarded_short_text(text: &str) -> String {
    let guarded_text = guard_free_text(text);
    if has_at_most_chars(guarded_text, SHORT_TEXT_MAX_CHARS) {
        return guarded_text.to_string();
    }
    let kept_characters = guarded_text.chars().take(SHORT_TEXT_MAX_CHARS - 1);
    kept_characters.chain([CUT_MARK]).collect()
}

/// Whether the tokens carry a `need_since` that is not empty, whether or not it reads as a time.
fn has_need_since(tokens: &SidebarTokens) -> bool {
    tokens
        .need_since
        .as_deref()
        .is_some_and(|need_since| !need_since.is_empty())
}

/// How long a session's question has waited on you by its pane's `need_since`, in whole seconds
/// (`waitedSecondsFromTokens`); `None` without one, or when it does not read as a time: not ten
/// digits, more than [`NEED_SINCE_FUTURE_SKEW_SECONDS`] after now, or more than
/// [`NEED_SINCE_OLDEST_SECONDS`] before it.
fn waited_seconds_from_tokens(tokens: &SidebarTokens, now_usec: f64) -> Option<f64> {
    let need_since = tokens.need_since.as_deref()?;
    let is_time = need_since.len() == NEED_SINCE_DIGIT_COUNT && is_ascii_digit_run(need_since);
    if !is_time {
        return None;
    }
    let need_since_seconds: f64 = need_since.parse().ok()?;
    let now_seconds = now_usec / MICROSECONDS_PER_SECOND;
    let is_too_far_ahead = need_since_seconds > now_seconds + NEED_SINCE_FUTURE_SKEW_SECONDS;
    let is_too_old = need_since_seconds < now_seconds - NEED_SINCE_OLDEST_SECONDS;
    if is_too_far_ahead || is_too_old {
        return None;
    }
    // One within the skew ahead of now has waited no time yet, never a negative one.
    Some((now_seconds - need_since_seconds).floor().max(0.0))
}

#[cfg(test)]
mod tests;
