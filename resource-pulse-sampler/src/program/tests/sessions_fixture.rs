//! The sessions served from a fixture: `GetSessions` has them at once, every `FocusSession` gets the
//! file's reply, and a tick after a rewrite sends one `SessionsChanged`.

use std::path::Path;

use crate::constants::GET_SESSIONS_METHOD_NAME;
use crate::ports::ReadFailure;
use crate::program::calls::answer_call;
use crate::program::tick_loop::TickLoopOutlet;
use crate::sessions::ports::{SessionFileReader, SessionReadFailure};
use crate::sessions::sessions_fixture::SessionsFixture;
use crate::test_support::focus_call;
use crate::watchdog::Notification;

use super::*;

const FIXTURE_PATH: &str = "/run/state/cockpit-fixture.json";
const FIRST_SESSIONS_TEXT: &str = r#"{"sampledAtUsec":1,"herdrRunning":true,"rows":[]}"#;
const SECOND_SESSIONS_TEXT: &str = r#"{"sampledAtUsec":2,"herdrRunning":true,"rows":[]}"#;
const FOCUS_REPLY_TEXT: &str =
    r#"{"focused":true,"windowPid":null,"error":null,"windowPidCandidates":[4242]}"#;

/// One fixture file, whose text and modification time a row changes.
#[derive(Clone, Default)]
struct FixtureFile {
    text: Rc<RefCell<Option<String>>>,
    modified_usec: Rc<Cell<Option<u64>>>,
}

impl FixtureFile {
    /// Writes these sessions and the focus reply, modified then.
    fn write(&self, sessions_text: &str, modified_usec: u64) {
        let fixture_text = format!(
            r#"{{"state":{{"sources":{{"sessions":{sessions_text}}}}},"focusReply":{FOCUS_REPLY_TEXT}}}"#
        );
        self.text.replace(Some(fixture_text));
        self.modified_usec.set(Some(modified_usec));
    }
}

impl SessionFileReader for FixtureFile {
    fn read_to_text(&self, _path: &Path) -> Result<String, SessionReadFailure> {
        let text = self.text.borrow().clone();
        text.ok_or(SessionReadFailure::Unreadable(ReadFailure::NotFound))
    }

    fn entry_names(&self, _directory_path: &Path) -> Result<Vec<String>, ReadFailure> {
        Err(ReadFailure::NotFound)
    }

    fn modified_usec(&self, _path: &Path) -> Option<u64> {
        self.modified_usec.get()
    }
}

/// A service that serves its sessions from this file.
fn service_serving(file: &FixtureFile) -> TestService {
    let mut test = TestService::at_fixture("root-a", &[]);
    let fixture = SessionsFixture::open(Path::new(FIXTURE_PATH), Box::new(file.clone())).unwrap();
    test.service.serve_sessions_fixture(fixture);
    test
}

/// The bus's outlet on a fake bus, whose watchdog is always told.
fn fake_bus_outlet() -> BusOutlet<FakeWatchBus> {
    BusOutlet {
        bus: FakeWatchBus::default(),
        notify_watchdog: Box::new(|| Ok(Notification::Sent)),
    }
}

#[test]
fn get_sessions_has_the_fixtures_sessions_at_once_and_every_focus_gets_its_reply() {
    let file = FixtureFile::default();
    file.write(FIRST_SESSIONS_TEXT, 1);
    let mut test = service_serving(&file);
    let bus = FakeWatchBus::default();
    answer_call(
        &bus,
        &mut test.service,
        &incoming_call_of(GET_SESSIONS_METHOD_NAME),
    );
    for session_id in ["any-id", ""] {
        answer_call(
            &bus,
            &mut test.service,
            &focus_call(FIRST_CALLER, session_id),
        );
    }
    let replies = bus.replies.take();
    let [(_, CallReply::Text(state_text)), (_, CallReply::Text(first_focus)), (_, CallReply::Text(second_focus))] =
        replies.as_slice()
    else {
        panic!("not three texts: {replies:?}");
    };
    let state = parse_json(state_text);
    assert_eq!(state["sessions"], parse_json(FIRST_SESSIONS_TEXT));
    assert!(state["latestPublishedAtUsec"].is_null(), "{state}");
    assert_eq!(
        [first_focus, second_focus],
        [FOCUS_REPLY_TEXT, FOCUS_REPLY_TEXT]
    );
}

#[test]
fn a_tick_after_a_rewrite_sends_one_change_and_a_rewrite_that_stops_serving_is_logged_once() {
    let file = FixtureFile::default();
    file.write(FIRST_SESSIONS_TEXT, 1);
    let mut test = service_serving(&file);
    let mut outlet = fake_bus_outlet();
    let _ = outlet.finish_tick(&mut test.service, None);
    assert_eq!(outlet.bus.events(), Vec::<String>::new());
    let published_at_usec = SERVICE_STARTED_AT_USEC + SECOND_USEC;
    test.real_usec.set(published_at_usec);
    file.write(SECOND_SESSIONS_TEXT, 2);
    let _ = outlet.finish_tick(&mut test.service, None);
    let _ = outlet.finish_tick(&mut test.service, None);
    assert_eq!(
        outlet.bus.events(),
        [format!("SessionsChanged at {published_at_usec}")]
    );
    let state = parse_json(&test.service.sessions_face.state_text());
    assert_eq!(state["sessions"]["sampledAtUsec"], 2);
    assert_eq!(state["latestPublishedAtUsec"], published_at_usec);
    file.text.replace(Some("{".to_string()));
    file.modified_usec.set(Some(3));
    let _ = outlet.finish_tick(&mut test.service, None);
    let _ = outlet.finish_tick(&mut test.service, None);
    let logged = test.logged();
    assert_eq!(logged.len(), 1, "{logged:?}");
    assert!(
        logged[0].contains("the sessions fixture no longer serves, the reading before is kept"),
        "{logged:?}"
    );
    assert_eq!(outlet.bus.events().len(), 1);
    let state = parse_json(&test.service.sessions_face.state_text());
    assert_eq!(state["sessions"]["sampledAtUsec"], 2);
}
