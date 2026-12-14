//! The checks' face: `GetChecks`' and `ChecksChanged`'s texts, byte for byte the ones
//! `lib/checksProtocol.js`'s builders write for the same state; a reading kept without a signal;
//! and a change only when the checks differ by `isSameChecks`.

use super::*;
use crate::checks::checks_state::Checks;

const SERVICE_STARTED_AT_USEC: u64 = 1_794_000_000_000_000;
const PUBLISHED_AT_USEC: u64 = 1_794_000_002_000_000;
/// The text of the checks of a machine without the gate, as `JSON.stringify` writes them.
const WITHOUT_GATE_TEXT: &str = r#"{"isGateInstalled":false,"running":[],"waiting":[],"waitingCount":0,"hold":null,"latest":null,"hour":null,"hourLastMinuteUsec":null,"machines":[]}"#;

/// The checks of a machine without the gate, as published.
fn without_gate() -> PublishedChecks {
    PublishedChecks::of_gate(&Checks::without_gate(), |_| None)
}

/// Before any read, `GetChecks` has null checks and no publish; a reading kept is served, still
/// with no publish; a sent change is recorded.
#[test]
fn the_state_text_is_the_builders_and_a_kept_reading_sends_nothing() {
    let mut face = ChecksFace::new(SERVICE_STARTED_AT_USEC);
    let before_any_read = face.state_text();
    face.keep_reading(Some(without_gate()));
    let after_keeping = face.state_text();
    face.record_published(PUBLISHED_AT_USEC);
    assert_eq!(
        [before_any_read, after_keeping, face.state_text()],
        [
            format!(
                r#"{{"protocol":1,"serviceStartedAtUsec":{SERVICE_STARTED_AT_USEC},"latestPublishedAtUsec":null,"checks":null}}"#
            ),
            format!(
                r#"{{"protocol":1,"serviceStartedAtUsec":{SERVICE_STARTED_AT_USEC},"latestPublishedAtUsec":null,"checks":{WITHOUT_GATE_TEXT}}}"#
            ),
            format!(
                r#"{{"protocol":1,"serviceStartedAtUsec":{SERVICE_STARTED_AT_USEC},"latestPublishedAtUsec":{PUBLISHED_AT_USEC},"checks":{WITHOUT_GATE_TEXT}}}"#
            ),
        ]
    );
}

/// A reading that differs is one change, carrying the time and the checks; the same reading again
/// is none; checks that could not be read are a change to null, once.
#[test]
fn a_reading_is_a_change_only_when_the_checks_differ() {
    let mut face = ChecksFace::new(SERVICE_STARTED_AT_USEC);
    let first = face.take_reading(Some(without_gate()), PUBLISHED_AT_USEC);
    let same_again = face.take_reading(Some(without_gate()), PUBLISHED_AT_USEC + 1);
    let unreadable = face.take_reading(None, PUBLISHED_AT_USEC + 2);
    let unreadable_again = face.take_reading(None, PUBLISHED_AT_USEC + 3);
    assert_eq!(
        [first, same_again, unreadable, unreadable_again],
        [
            Some(ChecksChange {
                payload_text: format!(
                    r#"{{"publishedAtUsec":{PUBLISHED_AT_USEC},"checks":{WITHOUT_GATE_TEXT}}}"#
                ),
                published_at_usec: PUBLISHED_AT_USEC,
            }),
            None,
            Some(ChecksChange {
                payload_text: format!(
                    r#"{{"publishedAtUsec":{},"checks":null}}"#,
                    PUBLISHED_AT_USEC + 2
                ),
                published_at_usec: PUBLISHED_AT_USEC + 2,
            }),
            None,
        ]
    );
}
