//! The sessions' face: what `GetSessions` and `SessionsChanged` carry, and which samples send one.

use super::*;
use crate::sessions::sessions_json::sessions_source_text;
use crate::sessions::sessions_source::SessionsSource;

const SERVICE_STARTED_AT_USEC: u64 = 1_794_000_000_000_000;
const FIRST_SAMPLE_USEC: u64 = SERVICE_STARTED_AT_USEC + 1_000_000;
const SECOND_SAMPLE_USEC: u64 = FIRST_SAMPLE_USEC + 10_000_000;
const THIRD_SAMPLE_USEC: u64 = SECOND_SAMPLE_USEC + 10_000_000;
const WATCHED_INTERVAL_SECONDS: u64 = 10;
const UNWATCHED_INTERVAL_SECONDS: u64 = 60;

/// The text of a source without sessions, sampled then.
fn source_text_at(sampled_at_usec: u64, interval_seconds: u64) -> String {
    sessions_source_text(&SessionsSource::without_herdr(
        sampled_at_usec,
        interval_seconds,
    ))
}

#[test]
fn the_state_before_any_sample_has_null_sessions_and_its_numbers_first() {
    let face = SessionsFace::new(SERVICE_STARTED_AT_USEC);
    assert_eq!(
        face.state_text(),
        format!(
            "{{\"protocol\":1,\"serviceStartedAtUsec\":{SERVICE_STARTED_AT_USEC},\
             \"latestPublishedAtUsec\":null,\"sessions\":null}}"
        )
    );
}

#[test]
fn the_first_sample_is_a_change_and_the_state_then_carries_it() {
    let mut face = SessionsFace::new(SERVICE_STARTED_AT_USEC);
    let source_text = source_text_at(FIRST_SAMPLE_USEC, WATCHED_INTERVAL_SECONDS);
    let published_at_usec = FIRST_SAMPLE_USEC + 7;
    let change = face.take_source_text(source_text.clone(), published_at_usec);
    let payload_text =
        format!("{{\"publishedAtUsec\":{published_at_usec},\"sessions\":{source_text}}}");
    let expected_change = SessionsChange {
        payload_text,
        published_at_usec,
    };
    assert_eq!(change, Some(expected_change));
    face.record_published(published_at_usec);
    assert_eq!(
        face.state_text(),
        format!(
            "{{\"protocol\":1,\"serviceStartedAtUsec\":{SERVICE_STARTED_AT_USEC},\
             \"latestPublishedAtUsec\":{published_at_usec},\"sessions\":{source_text}}}"
        )
    );
}

#[test]
fn a_sample_that_changes_its_time_alone_is_no_change_yet_the_state_carries_that_time() {
    let mut face = SessionsFace::new(SERVICE_STARTED_AT_USEC);
    let first_text = source_text_at(FIRST_SAMPLE_USEC, WATCHED_INTERVAL_SECONDS);
    face.take_source_text(first_text, FIRST_SAMPLE_USEC);
    face.record_published(FIRST_SAMPLE_USEC);
    let second_text = source_text_at(SECOND_SAMPLE_USEC, WATCHED_INTERVAL_SECONDS);
    assert_eq!(
        face.take_source_text(second_text.clone(), SECOND_SAMPLE_USEC),
        None
    );
    let state_text = face.state_text();
    assert!(state_text.contains(&second_text), "{state_text}");
    let latest_publish = format!("\"latestPublishedAtUsec\":{FIRST_SAMPLE_USEC},");
    assert!(state_text.contains(&latest_publish), "{state_text}");
}

#[test]
fn a_sample_at_another_interval_is_a_change() {
    let mut face = SessionsFace::new(SERVICE_STARTED_AT_USEC);
    for (sampled_at_usec, interval_seconds, is_change) in [
        (FIRST_SAMPLE_USEC, WATCHED_INTERVAL_SECONDS, true),
        (SECOND_SAMPLE_USEC, UNWATCHED_INTERVAL_SECONDS, true),
        (THIRD_SAMPLE_USEC, UNWATCHED_INTERVAL_SECONDS, false),
    ] {
        let source_text = source_text_at(sampled_at_usec, interval_seconds);
        let change = face.take_source_text(source_text, sampled_at_usec);
        assert_eq!(change.is_some(), is_change, "at {sampled_at_usec}");
    }
}
