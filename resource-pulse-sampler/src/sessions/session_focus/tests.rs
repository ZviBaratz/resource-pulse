use std::cell::RefCell;
use std::rc::Rc;

use super::*;
use crate::ports::ReadFailure;
use crate::sessions::herdr_protocol::result_from_reply_line;
use crate::sessions::ports::SessionReadFailure;
use crate::sessions::test_fakes::{stat_path, FakeFiles};
use crate::test_support::sessions_source_of;

const REQUEST_ID: &str = "1";
const CLIENT_PID: u32 = 3003;
const WORKSPACE_REQUEST: &str = r#"workspace.focus {"workspace_id":"w1"}"#;
const PANE_REQUEST: &str = r#"pane.focus {"pane_id":"w1:p2"}"#;

/// A herdr that focuses what it is asked to, but for one method it fails, when it has one.
#[derive(Default)]
struct FocusingHerdr {
    failure: Option<(&'static str, HerdrErrorCode)>,
    requests: RefCell<Vec<String>>,
}

impl HerdrRequester for FocusingHerdr {
    fn request<Reply: ObjectFields>(
        &self,
        method: &str,
        params: &Map<String, Value>,
        timeout: Duration,
    ) -> Result<Reply, HerdrFailure> {
        assert_eq!(timeout, Duration::from_millis(750), "{method}");
        let params_text = serde_json::to_string(params).unwrap();
        self.requests
            .borrow_mut()
            .push(format!("{method} {params_text}"));
        match self.failure {
            Some((failing_method, error_code)) if failing_method == method => {
                Err(HerdrFailure::new(error_code, "made to fail"))
            }
            _ => result_from_reply_line(
                format!(r#"{{"id":"{REQUEST_ID}","result":{{"type":"ok","pane":{{}}}}}}"#)
                    .as_bytes(),
                REQUEST_ID,
            ),
        }
    }
}

/// A focus, what it asked of herdr, and what it logged: each line and its template key.
struct Focused {
    result: FocusResult,
    requests: Vec<String>,
    logged: Vec<(String, String)>,
}

/// Focuses a session in the pane `w1:p2`.
fn focus(
    herdr: FocusingHerdr,
    files: &dyn SessionFileReader,
    workspace_id: Option<&str>,
) -> Focused {
    let target = FocusTarget {
        session_id: "session-a".to_string(),
        workspace_id: workspace_id.map(str::to_string),
        pane_id: "w1:p2".to_string(),
    };
    let mut logged = Vec::new();
    let mut log = |line: &str, key: &str| logged.push((line.to_string(), key.to_string()));
    let result = focus_session(&herdr, files, Path::new("/"), &target, &mut log);
    Focused {
        result,
        requests: herdr.requests.take(),
        logged,
    }
}

#[test]
fn the_target_is_the_latest_samples_row_of_the_id_and_a_row_without_a_pane_is_none() {
    let target_in = |source: &SessionsSource, id| FocusTarget::of_session(Some(source), id);
    let in_a_pane = sessions_source_of("session-a", Some("w1:p2"));
    let expected_target = FocusTarget {
        session_id: "session-a".to_string(),
        workspace_id: Some("w1".to_string()),
        pane_id: "w1:p2".to_string(),
    };
    assert_eq!(target_in(&in_a_pane, "session-a"), Ok(expected_target));
    let unknown = Err(FocusError::UnknownSession);
    assert_eq!(target_in(&in_a_pane, "session-b"), unknown);
    assert_eq!(FocusTarget::of_session(None, "session-a"), unknown);
    let in_no_pane = sessions_source_of("session-a", None);
    assert_eq!(target_in(&in_no_pane, "session-a"), Err(FocusError::NoPane));
}

/// A `/proc` of one herdr client, whose parent was not read.
fn one_client() -> Rc<FakeFiles> {
    let files = Rc::new(FakeFiles::default());
    files.write(
        stat_path(CLIENT_PID),
        "3003 (herdr) S 3002 3003 3002 34816 3003\n",
    );
    files.set_entries("/proc", &["3003"]);
    files
}

#[test]
fn the_workspace_is_focused_then_the_pane_and_the_windows_are_named() {
    let focused = focus(FocusingHerdr::default(), &one_client(), Some("w1"));
    assert_eq!(focused.requests, [WORKSPACE_REQUEST, PANE_REQUEST]);
    assert_eq!(focused.result, Ok(vec![CLIENT_PID]));
    assert_eq!(focused.logged, []);
}

#[test]
fn a_row_without_a_workspace_has_its_pane_alone_focused() {
    let focused = focus(FocusingHerdr::default(), &one_client(), None);
    assert_eq!(focused.requests, [PANE_REQUEST]);
    assert_eq!(focused.result, Ok(vec![CLIENT_PID]));
}

#[test]
fn each_failure_of_herdrs_is_unreachable_or_rejected_and_is_logged_under_its_own_key() {
    let (unreachable, rejected) = (FocusError::HerdrUnreachable, FocusError::HerdrRejected);
    for (error_code, expected_error) in [
        (HerdrErrorCode::NoSocket, unreachable),
        (HerdrErrorCode::ConnectRefused, unreachable),
        (HerdrErrorCode::Timeout, unreachable),
        (HerdrErrorCode::RemoteError, rejected),
        (HerdrErrorCode::Malformed, rejected),
        (HerdrErrorCode::Closed, rejected),
    ] {
        let herdr = FocusingHerdr {
            failure: Some((PANE_FOCUS_METHOD, error_code)),
            ..FocusingHerdr::default()
        };
        let files = one_client();
        let focused = focus(herdr, &files, Some("w1"));
        assert_eq!(focused.result, Err(expected_error));
        let expected_line = "focus: session-a: herdr: made to fail".to_string();
        let expected_key = format!("focus failed: {}", error_code.name());
        assert_eq!(focused.logged, [(expected_line, expected_key)]);
        assert!(
            files.take_work().listed.is_empty(),
            "the windows were looked for"
        );
    }
}

#[test]
fn a_workspace_herdr_does_not_focus_leaves_the_pane_alone() {
    let herdr = FocusingHerdr {
        failure: Some((WORKSPACE_FOCUS_METHOD, HerdrErrorCode::RemoteError)),
        ..FocusingHerdr::default()
    };
    let focused = focus(herdr, &one_client(), Some("w1"));
    assert_eq!(focused.requests, [WORKSPACE_REQUEST]);
    assert_eq!(focused.result, Err(FocusError::HerdrRejected));
}

/// The pane is in front by the time the windows are looked for, so the answer stays that it is.
#[test]
fn a_proc_that_cannot_be_read_still_answers_focused_and_is_logged() {
    let files = one_client();
    files.refuse_listing("/proc", "permission denied");
    let focused = focus(FocusingHerdr::default(), &files, Some("w1"));
    assert_eq!(focused.result, Ok(Vec::new()));
    let expected_line = "focus: window candidates: permission denied".to_string();
    assert_eq!(
        focused.logged,
        [(expected_line, "focus window candidates failed".to_string())]
    );
}

/// A `/proc` whose listing panics.
struct PanickingFiles;

impl SessionFileReader for PanickingFiles {
    fn read_to_text(&self, _path: &Path) -> Result<String, SessionReadFailure> {
        unreachable!("nothing is listed")
    }

    fn entry_names(&self, _directory_path: &Path) -> Result<Vec<String>, ReadFailure> {
        panic!("planted in the listing")
    }

    fn modified_usec(&self, _path: &Path) -> Option<u64> {
        unreachable!("nothing is dated")
    }
}

#[test]
fn a_panic_while_the_windows_are_looked_for_still_answers_focused_and_is_logged() {
    let focused = focus(FocusingHerdr::default(), &PanickingFiles, Some("w1"));
    assert_eq!(focused.result, Ok(Vec::new()));
    let [(line, _key)] = focused.logged.as_slice() else {
        panic!("not one line: {:?}", focused.logged);
    };
    assert!(
        line.starts_with("focus: window candidates: planted in the listing"),
        "{line}"
    );
}

#[test]
fn the_reply_is_the_cockpit_services() {
    assert_eq!(
        focus_reply_text(&Ok(vec![3003, 3002])),
        r#"{"focused":true,"windowPid":null,"error":null,"windowPidCandidates":[3003,3002]}"#
    );
    for (error, code) in [
        (FocusError::UnknownSession, "unknown-session"),
        (FocusError::NoPane, "no-pane"),
        (FocusError::HerdrRejected, "herdr-rejected"),
        (FocusError::HerdrUnreachable, "herdr-unreachable"),
        (FocusError::Internal, "internal"),
    ] {
        let reply_text = focus_reply_text(&Err(error));
        let expected_text = format!(
            r#"{{"focused":false,"windowPid":null,"error":"{code}","windowPidCandidates":[]}}"#
        );
        assert_eq!(reply_text, expected_text);
    }
}
