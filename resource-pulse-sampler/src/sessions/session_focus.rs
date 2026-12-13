//! Bringing a session's herdr pane to the front (`FocusSession`): herdr is asked to focus the
//! session's workspace, then its pane, and the windows that may show herdr are named for the shell
//! to raise one. Ported from `focusSession` in the extension's `service/cockpit.js`.

use std::path::Path;
use std::time::Duration;

use serde::de::{IgnoredAny, MapAccess};
use serde_json::{Map, Value};

use super::herdr_protocol::{HerdrErrorCode, HerdrFailure};
use super::json_fields::ObjectFields;
use super::ports::{HerdrRequester, SessionFileReader};
use super::sessions_source::SessionsSource;
use super::window_candidates::ProcessTree;
use crate::caught_panic::catching_panic;
use crate::constants::HERDR_FOCUS_REQUEST_TIMEOUT_MS;
use crate::json_text::{
    push_array, push_boolean, push_integer, push_null, push_string, ObjectWriter,
};

/// herdr's requests that bring a workspace and a pane to the front, and the parameter each names it
/// by.
const WORKSPACE_FOCUS_METHOD: &str = "workspace.focus";
const WORKSPACE_ID_PARAMETER: &str = "workspace_id";
const PANE_FOCUS_METHOD: &str = "pane.focus";
const PANE_ID_PARAMETER: &str = "pane_id";
/// The template keys of the journal's lines, the cockpit service's; herdr's failures each add their
/// code's name.
const FOCUS_FAILURE_LOG_KEY_PREFIX: &str = "focus failed";
const WINDOW_CANDIDATES_FAILURE_LOG_KEY: &str = "focus window candidates failed";

/// The session to bring to the front, as its row names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FocusTarget {
    /// The row's id, for the journal.
    pub session_id: String,
    /// The herdr workspace its pane is in, when the row has one.
    pub workspace_id: Option<String>,
    /// Its herdr pane.
    pub pane_id: String,
}

impl FocusTarget {
    /// What to ask herdr for, from the latest sample's row of this id, if there is such a sample.
    pub fn of_session(
        latest_source: Option<&SessionsSource>,
        session_id: &str,
    ) -> Result<FocusTarget, FocusError> {
        let mut rows = latest_source.into_iter().flat_map(|source| &source.rows);
        let row = rows
            .find(|row| row.id == session_id)
            .ok_or(FocusError::UnknownSession)?;
        Ok(FocusTarget {
            session_id: row.id.clone(),
            workspace_id: row.workspace_id.clone(),
            pane_id: row.pane_id.clone().ok_or(FocusError::NoPane)?,
        })
    }
}

/// Why a session was not brought to the front (`COCKPIT_FOCUS_ERROR`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FocusError {
    /// No row of the latest sample has the id.
    UnknownSession,
    /// The row names no pane, so there is nothing to focus.
    NoPane,
    /// herdr answered with an error, or with nothing that could be read.
    HerdrRejected,
    /// herdr is not there, or did not answer in time.
    HerdrUnreachable,
    /// A fault in this program.
    Internal,
}

impl FocusError {
    /// The code the reply carries.
    pub fn code(self) -> &'static str {
        match self {
            FocusError::UnknownSession => "unknown-session",
            FocusError::NoPane => "no-pane",
            FocusError::HerdrRejected => "herdr-rejected",
            FocusError::HerdrUnreachable => "herdr-unreachable",
            FocusError::Internal => "internal",
        }
    }

    /// The error of a herdr request that failed this way (`FOCUS_ERROR_BY_HERDR_ERROR_CODE`).
    fn of_herdr(error_code: HerdrErrorCode) -> FocusError {
        match error_code {
            HerdrErrorCode::NoSocket | HerdrErrorCode::ConnectRefused | HerdrErrorCode::Timeout => {
                FocusError::HerdrUnreachable
            }
            HerdrErrorCode::RemoteError | HerdrErrorCode::Malformed | HerdrErrorCode::Closed => {
                FocusError::HerdrRejected
            }
        }
    }
}

/// What came of a focus: the pids of the windows that may show herdr, once it focused the pane.
pub type FocusResult = Result<Vec<u32>, FocusError>;

/// `FocusSession`'s JSON (`buildFocusSessionReply`). `windowPid` is always null: which of the
/// candidates' windows to raise is the shell's to say.
pub fn focus_reply_text(result: &FocusResult) -> String {
    let no_candidates = Vec::new();
    let (error, window_pid_candidates) = match result {
        Ok(window_pid_candidates) => (None, window_pid_candidates),
        Err(error) => (Some(error.code()), &no_candidates),
    };
    let mut text = String::new();
    let mut object = ObjectWriter::open(&mut text);
    object.key("focused");
    push_boolean(object.text, result.is_ok());
    object.key("windowPid");
    push_null(object.text);
    object.key("error");
    match error {
        Some(error_code) => push_string(object.text, error_code),
        None => push_null(object.text),
    }
    object.key("windowPidCandidates");
    push_array(object.text, window_pid_candidates, |text, pid| {
        push_integer(text, u64::from(*pid));
    });
    object.close();
    text
}

/// What a focus request's `result` is read for: that it is there, nothing in it.
#[derive(Default)]
struct NoFields;

impl ObjectFields for NoFields {
    fn read_field<'de, Fields: MapAccess<'de>>(
        &mut self,
        _name: &str,
        map: &mut Fields,
    ) -> Result<(), Fields::Error> {
        map.next_value::<IgnoredAny>().map(|_| ())
    }
}

/// Asks herdr to focus the target's workspace, when it has one, then its pane, and names the
/// windows that may show herdr. A failure to read the process tree leaves the candidates read so
/// far, and a panic none: herdr has focused the pane by then, and nothing may undo that answer.
/// `log` takes a line and its template key.
pub fn focus_session<Herdr: HerdrRequester>(
    herdr: &Herdr,
    files: &dyn SessionFileReader,
    fs_root: &Path,
    target: &FocusTarget,
    log: &mut dyn FnMut(&str, &str),
) -> FocusResult {
    if let Err(failure) = request_focus(herdr, target) {
        // herdr's message is for the journal alone: the bus carries the code.
        let line = format!("focus: {}: {failure}", target.session_id);
        let error_code = failure.code.name();
        log(
            &line,
            &format!("{FOCUS_FAILURE_LOG_KEY_PREFIX}: {error_code}"),
        );
        return Err(FocusError::of_herdr(failure.code));
    }
    let window_pid_candidates =
        read_window_pid_candidates(files, fs_root).unwrap_or_else(|(read_so_far, failure_text)| {
            let line = format!("focus: window candidates: {failure_text}");
            log(&line, WINDOW_CANDIDATES_FAILURE_LOG_KEY);
            read_so_far
        });
    Ok(window_pid_candidates)
}

/// The candidates; or, on a failure, those of the processes read all the same, none after a panic,
/// and what to log of it.
fn read_window_pid_candidates(
    files: &dyn SessionFileReader,
    fs_root: &Path,
) -> Result<Vec<u32>, (Vec<u32>, String)> {
    let (window_pid_candidates, read_failure_text) = catching_panic(|| {
        let process_tree = ProcessTree::read(files, fs_root);
        let window_pid_candidates = process_tree.window_pid_candidates();
        (window_pid_candidates, process_tree.read_failure_text)
    })
    .map_err(|panic_text| (Vec::new(), panic_text))?;
    match read_failure_text {
        None => Ok(window_pid_candidates),
        Some(failure_text) => Err((window_pid_candidates, failure_text)),
    }
}

/// The two requests, each bounded so that a herdr that does not answer is answered for before the
/// client gives up (`FOCUS_SESSION_REPLY_MARGIN_MS` in `constants.rs`).
fn request_focus<Herdr: HerdrRequester>(
    herdr: &Herdr,
    target: &FocusTarget,
) -> Result<(), HerdrFailure> {
    let request = |method: &str, parameter_name: &str, id: &str| {
        let params = Map::from_iter([(parameter_name.to_string(), Value::from(id))]);
        let timeout = Duration::from_millis(HERDR_FOCUS_REQUEST_TIMEOUT_MS);
        herdr
            .request::<NoFields>(method, &params, timeout)
            .map(|_result| ())
    };
    if let Some(workspace_id) = &target.workspace_id {
        request(WORKSPACE_FOCUS_METHOD, WORKSPACE_ID_PARAMETER, workspace_id)?;
    }
    request(PANE_FOCUS_METHOD, PANE_ID_PARAMETER, &target.pane_id)
}

#[cfg(test)]
mod tests;
