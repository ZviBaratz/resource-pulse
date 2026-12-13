//! The sessions fixture: what it serves, when it reads its file again, and what it keeps when that
//! file stops serving.

use std::rc::Rc;

use super::*;
use crate::sessions::test_fakes::FakeFiles;

const FIXTURE_PATH: &str = "/run/state/cockpit-fixture.json";
const FIRST_MODIFIED_USEC: u64 = 1_000;
const SECOND_MODIFIED_USEC: u64 = 2_000;
const THIRD_MODIFIED_USEC: u64 = 3_000;
const SESSIONS_TEXT: &str = r#"{"sampledAtUsec":1,"herdrRunning":true,"rows":[]}"#;
const FOCUS_REPLY_TEXT: &str =
    r#"{"focused":true,"windowPid":null,"error":null,"windowPidCandidates":[4242]}"#;

/// A fixture file's text with these two objects, and a layout the sampler does not read.
fn fixture_text(sessions_text: &str, focus_reply_text: &str) -> String {
    format!(
        r#"{{"state":{{"layout":null,"sources":{{"network":{{}},"sessions":{sessions_text}}}}},"focusReply":{focus_reply_text}}}"#
    )
}

/// Files holding the fixture with this text, modified then.
fn files_with_fixture(text: &str, modified_usec: u64) -> Rc<FakeFiles> {
    let files = Rc::new(FakeFiles::default());
    files.write(FIXTURE_PATH, text);
    files.set_modified(FIXTURE_PATH, modified_usec);
    files
}

/// The fixture opened from these files.
fn opened(files: &Rc<FakeFiles>) -> Result<SessionsFixture, String> {
    SessionsFixture::open(Path::new(FIXTURE_PATH), Box::new(Rc::clone(files)))
}

#[test]
fn it_serves_both_objects_as_the_file_spells_them() {
    let spelt_sessions = "{ \"sampledAtUsec\": 1,\n  \"rows\": [] }";
    let files = files_with_fixture(
        &fixture_text(spelt_sessions, FOCUS_REPLY_TEXT),
        FIRST_MODIFIED_USEC,
    );
    let fixture = opened(&files).unwrap();
    assert_eq!(
        (fixture.sessions_text(), fixture.focus_reply_text()),
        (spelt_sessions, FOCUS_REPLY_TEXT)
    );
}

#[test]
fn a_file_that_cannot_be_served_is_refused_with_why() {
    let missing = Rc::new(FakeFiles::default());
    let without_sessions = files_with_fixture(
        r#"{"state":{"sources":{"network":{}}},"focusReply":{}}"#,
        FIRST_MODIFIED_USEC,
    );
    let sessions_not_an_object =
        files_with_fixture(&fixture_text("[]", FOCUS_REPLY_TEXT), FIRST_MODIFIED_USEC);
    let focus_reply_not_an_object =
        files_with_fixture(&fixture_text(SESSIONS_TEXT, "null"), FIRST_MODIFIED_USEC);
    let not_json = files_with_fixture("{", FIRST_MODIFIED_USEC);
    let state_an_array = files_with_fixture(r#"{"state":[],"focusReply":{}}"#, FIRST_MODIFIED_USEC);
    let malformed_line = format!(
        "cannot serve the sessions fixture: {FIXTURE_PATH}: not a JSON object with a \
         state.sources.sessions object and a focusReply object"
    );
    let refusals: Vec<String> = [
        without_sessions,
        sessions_not_an_object,
        focus_reply_not_an_object,
        not_json,
        state_an_array,
    ]
    .iter()
    .map(|files| opened(files).err().unwrap())
    .collect();
    assert_eq!(refusals, vec![malformed_line; 5]);
    let missing_line = opened(&missing).err().unwrap();
    assert!(
        missing_line.starts_with("cannot serve the sessions fixture: ")
            && missing_line.contains(FIXTURE_PATH),
        "{missing_line}"
    );
}

#[test]
fn it_is_read_again_only_when_its_time_moves_and_a_change_of_its_sessions_alone_is_one() {
    let files = files_with_fixture(
        &fixture_text(SESSIONS_TEXT, FOCUS_REPLY_TEXT),
        FIRST_MODIFIED_USEC,
    );
    let mut fixture = opened(&files).unwrap();
    files.take_work();
    assert_eq!(fixture.look(), Ok(None));
    assert_eq!(files.take_work().read, Vec::<String>::new());
    // The same sessions, spelt otherwise, and a new focus reply: no change, and the reply is taken.
    let respelt_sessions = r#"{"rows":[], "herdrRunning":true, "sampledAtUsec":1}"#;
    let new_focus_reply = r#"{"focused":false}"#;
    files.write(
        FIXTURE_PATH,
        fixture_text(respelt_sessions, new_focus_reply),
    );
    files.set_modified(FIXTURE_PATH, SECOND_MODIFIED_USEC);
    assert_eq!(fixture.look(), Ok(None));
    assert_eq!(fixture.focus_reply_text(), new_focus_reply);
    let resampled_sessions = r#"{"sampledAtUsec":2,"herdrRunning":true,"rows":[]}"#;
    files.write(
        FIXTURE_PATH,
        fixture_text(resampled_sessions, new_focus_reply),
    );
    files.set_modified(FIXTURE_PATH, THIRD_MODIFIED_USEC);
    assert_eq!(fixture.look(), Ok(Some(resampled_sessions)));
    assert_eq!(fixture.look(), Ok(None));
    assert_eq!(fixture.sessions_text(), resampled_sessions);
}

#[test]
fn a_rewrite_that_no_longer_serves_keeps_the_reading_before_and_is_read_again_until_it_serves() {
    let files = files_with_fixture(
        &fixture_text(SESSIONS_TEXT, FOCUS_REPLY_TEXT),
        FIRST_MODIFIED_USEC,
    );
    let mut fixture = opened(&files).unwrap();
    files.write(FIXTURE_PATH, "{\"state\":");
    files.set_modified(FIXTURE_PATH, SECOND_MODIFIED_USEC);
    let failure_line = fixture.look().err().unwrap();
    assert!(
        failure_line
            .starts_with("the sessions fixture no longer serves, the reading before is kept: "),
        "{failure_line}"
    );
    assert!(fixture.look().is_err());
    assert_eq!(
        (fixture.sessions_text(), fixture.focus_reply_text()),
        (SESSIONS_TEXT, FOCUS_REPLY_TEXT)
    );
    files.remove(FIXTURE_PATH);
    assert!(fixture.look().is_err());
    let rewritten_sessions = r#"{"sampledAtUsec":3,"herdrRunning":false,"rows":[]}"#;
    files.write(
        FIXTURE_PATH,
        fixture_text(rewritten_sessions, FOCUS_REPLY_TEXT),
    );
    files.set_modified(FIXTURE_PATH, SECOND_MODIFIED_USEC);
    assert_eq!(fixture.look(), Ok(Some(rewritten_sessions)));
    assert_eq!(fixture.look(), Ok(None));
}
