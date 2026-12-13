//! The sessions as the bus serves them, through a bus the row fakes: the ask that starts their
//! sampling, the watches that pace it, who is followed while a caller holds both kinds of watch,
//! which samples are sent, and what a call to focus a session is answered.

use std::io;
use std::sync::{mpsc, Arc};
use std::time::Duration;

use super::*;
use crate::call_routing::FAILED_ERROR_NAME;
use crate::constants::LOG_PREFIX;
use crate::program::calls::{
    answer_call, answer_focus, drop_vanished_caller, end_watch, publish_sessions_outcome,
    start_watch, CallReply,
};
use crate::sessions::focus_threads::{FocusOutcome, FocusThreads, FOCUSES_UNDER_WAY_MAX};
use crate::sessions::sessions_source::SessionsSource;
use crate::sessions::sessions_turns::{SessionsTurns, SessionsTurnsPorts};
use crate::sessions::sessions_worker::SessionsOutcome;
use crate::test_support::{focus_call, sessions_source_of};

const SESSION_ID: &str = "session-a";
const ROOT_NAME: &str = "root-a";
const WATCHED_INTERVAL_TICKS: u64 = 5;
const UNWATCHED_INTERVAL_TICKS: u64 = 30;
const WATCHED_INTERVAL_SECONDS: u64 = 10;
/// Far longer than a focus here takes: a wait this long is a failure, not a slow machine.
const FOCUS_WAIT_LIMIT: Duration = Duration::from_secs(20);

/// A service that starts sampling at the first ask, how often that start was made, and how many
/// turns the sessions have had: their worker never starts, so a turn is its battery read.
struct AskedService {
    test: TestService,
    start_count: Rc<Cell<u32>>,
    turn_count: Rc<Cell<u32>>,
}

impl AskedService {
    /// The service, its grid started.
    fn new() -> AskedService {
        let mut test = TestService::at_fixture(ROOT_NAME, &[]);
        let (start_count, turn_count) = (Rc::new(Cell::new(0)), Rc::new(Cell::new(0)));
        let (counted_starts, counted_turns) = (Rc::clone(&start_count), Rc::clone(&turn_count));
        test.service.sample_sessions_once_asked(Box::new(move || {
            counted_starts.set(counted_starts.get() + 1);
            let ports = SessionsTurnsPorts {
                is_on_battery: Box::new(move || {
                    counted_turns.set(counted_turns.get() + 1);
                    false
                }),
                start_worker: Box::new(|| Err(io::ErrorKind::WouldBlock.into())),
            };
            SessionsTurns::new(false, ports)
        }));
        test.service
            .start_tick_grid(MONOTONIC_START_USEC, INTERVAL_USEC);
        AskedService {
            test,
            start_count,
            turn_count,
        }
    }

    /// Moves on one tick at a time, giving the sessions their turn at each; how many turns they
    /// had.
    fn turns_over(&mut self, tick_count: u64) -> u32 {
        let turns_before = self.turn_count.get();
        for _ in 0..tick_count {
            self.test.advance_clock(INTERVAL_USEC);
            self.test.service.run_sessions_turn();
        }
        self.turn_count.get() - turns_before
    }
}

/// What came of a sample taken then that found herdr not running.
fn outcome_at(sampled_at_usec: u64) -> SessionsOutcome {
    let source = SessionsSource::without_herdr(sampled_at_usec, WATCHED_INTERVAL_SECONDS);
    SessionsOutcome::Sampled(Ok(source))
}

#[test]
fn nothing_is_sampled_until_the_first_ask_and_then_always() {
    let mut asked = AskedService::new();
    assert_eq!(asked.turns_over(UNWATCHED_INTERVAL_TICKS), 0);
    asked.test.service.start_sessions_if_first_ask();
    asked.test.service.start_sessions_if_first_ask();
    assert_eq!(asked.start_count.get(), 1);
    assert_eq!(asked.turns_over(1), 1);
    assert_eq!(asked.turns_over(UNWATCHED_INTERVAL_TICKS - 1), 0);
    assert_eq!(asked.turns_over(1), 1);
}

#[test]
fn an_unwatch_is_no_ask() {
    let mut asked = AskedService::new();
    let bus = FakeWatchBus::default();
    let service = &mut asked.test.service;
    let reply = end_watch(WatchKind::Sessions, &bus, service, FIRST_CALLER);
    assert_eq!((reply, asked.start_count.get()), (CallReply::Empty, 0));
}

/// A watch is an ask too: the next tick samples, then every tenth second does while any caller
/// holds one, and the unwatched pace comes back with the last, a vanished caller's included.
#[test]
fn a_watch_samples_at_the_next_tick_and_paces_the_sampling_until_the_last_one_ends() {
    let mut asked = AskedService::new();
    let bus = FakeWatchBus::default();
    let sessions = WatchKind::Sessions;
    start_watch(sessions, &bus, &mut asked.test.service, FIRST_CALLER);
    start_watch(sessions, &bus, &mut asked.test.service, SECOND_CALLER);
    assert_eq!(asked.start_count.get(), 1);
    assert_eq!(asked.turns_over(1), 1);
    end_watch(sessions, &bus, &mut asked.test.service, FIRST_CALLER);
    assert_eq!(asked.turns_over(2 * WATCHED_INTERVAL_TICKS), 2);
    drop_vanished_caller(&bus, &mut asked.test.service, SECOND_CALLER);
    assert_eq!(asked.turns_over(UNWATCHED_INTERVAL_TICKS - 1), 0);
    assert_eq!(asked.turns_over(1), 1);
    start_watch(sessions, &bus, &mut asked.test.service, THIRD_CALLER);
    assert_eq!(asked.turns_over(1), 1);
}

/// One caller with both kinds of watch is followed once, from its first watch of either kind to its
/// last: were it let go at the last of one kind, its departure would leave the other held for good.
#[test]
fn a_caller_with_both_kinds_of_watch_is_followed_until_it_holds_neither() {
    let mut test = service_ready_to_reveal();
    let bus = FakeWatchBus::default();
    let service = &mut test.service;
    for kind in [WatchKind::Sessions, WatchKind::Detail] {
        start_watch(kind, &bus, service, FIRST_CALLER);
    }
    end_watch(WatchKind::Detail, &bus, service, FIRST_CALLER);
    let follow_event = format!("follow {FIRST_CALLER}");
    let reveal_event = "Sample 3 reveal".to_string();
    assert_eq!(bus.events(), [follow_event.clone(), reveal_event.clone()]);
    end_watch(WatchKind::Sessions, &bus, service, FIRST_CALLER);
    let unfollow_event = format!("unfollow {FIRST_CALLER}");
    assert_eq!(bus.events(), [follow_event, reveal_event, unfollow_event]);
}

#[test]
fn a_caller_that_vanishes_drops_both_kinds_of_watch_and_no_one_elses() {
    let mut test = service_ready_to_reveal();
    let bus = FakeWatchBus::default();
    let service = &mut test.service;
    for (kind, caller) in [
        (WatchKind::Detail, FIRST_CALLER),
        (WatchKind::Sessions, FIRST_CALLER),
        (WatchKind::Sessions, FIRST_CALLER),
        (WatchKind::Sessions, SECOND_CALLER),
    ] {
        start_watch(kind, &bus, service, caller);
    }
    drop_vanished_caller(&bus, service, FIRST_CALLER);
    assert_eq!(service.watches_mut(WatchKind::Detail).total(), 0);
    assert_eq!(service.watches_mut(WatchKind::Sessions).total(), 1);
    assert!(service.is_any_watch_held_by(SECOND_CALLER));
}

#[test]
fn a_sessions_watch_whose_follow_fails_is_refused_and_counts_nothing() {
    let mut asked = AskedService::new();
    let bus = FakeWatchBus::default();
    bus.is_follow_failing.set(true);
    let service = &mut asked.test.service;
    let reply = start_watch(WatchKind::Sessions, &bus, service, FIRST_CALLER);
    let message = format!("WatchSessions from {FIRST_CALLER} failed: {FOLLOW_FAILURE_TEXT}");
    assert_eq!(service.watches_mut(WatchKind::Sessions).total(), 0);
    assert_eq!(asked.test.logged(), [format!("{LOG_PREFIX} {message}")]);
    assert_eq!(asked.start_count.get(), 0);
    let name = FAILED_ERROR_NAME;
    assert_eq!(reply, CallReply::Error { name, message });
}

/// A sample is sent when it changed the sessions, at the real time it is sent. One that cannot be
/// sent is logged, and `GetSessions` has it all the same.
#[test]
fn a_sample_is_sent_when_it_changes_the_sessions_and_one_unsent_is_logged_and_kept() {
    let mut asked = AskedService::new();
    let bus = FakeWatchBus::default();
    let service = &mut asked.test.service;
    service.start_sessions_if_first_ask();
    bus.is_send_failing.set(true);
    publish_sessions_outcome(&bus, service, outcome_at(1));
    let unsent_line = format!("{LOG_PREFIX} cannot send the sessions: {SEND_FAILURE_TEXT}");
    assert_eq!(asked.test.logged(), [unsent_line]);
    let service = &mut asked.test.service;
    let state = parse_json(&service.sessions_face.state_text());
    assert_eq!(state["sessions"]["sampledAtUsec"], 1);
    assert!(state["latestPublishedAtUsec"].is_null(), "{state}");
    bus.is_send_failing.set(false);
    publish_sessions_outcome(&bus, service, outcome_at(2));
    assert_eq!(bus.events(), Vec::<String>::new());
    let mut changed_source = SessionsSource::without_herdr(3, WATCHED_INTERVAL_SECONDS);
    changed_source.is_herdr_running = true;
    let published_at_usec = SERVICE_STARTED_AT_USEC + SECOND_USEC;
    asked.test.real_usec.set(published_at_usec);
    let outcome = SessionsOutcome::Sampled(Ok(changed_source));
    publish_sessions_outcome(&bus, &mut asked.test.service, outcome);
    let sent_event = format!("SessionsChanged at {published_at_usec}");
    assert_eq!(bus.events(), [sent_event]);
    let state = parse_json(&asked.test.service.sessions_face.state_text());
    assert_eq!(state["latestPublishedAtUsec"], published_at_usec);
}

/// A service asked for the sessions once, whose latest sample has one, in a pane, and which focuses
/// with these threads, when it has any.
fn service_with_a_session(bus: &FakeWatchBus, focus_threads: Option<FocusThreads>) -> AskedService {
    let mut asked = AskedService::new();
    let service = &mut asked.test.service;
    service.start_sessions_if_first_ask();
    let source = sessions_source_of(SESSION_ID, Some("w1:p1"));
    publish_sessions_outcome(bus, service, SessionsOutcome::Sampled(Ok(source)));
    if let Some(focus_threads) = focus_threads {
        service.focus_sessions_with(focus_threads);
    }
    asked
}

/// The one reply sent since the last look, which is to this caller, parsed.
fn only_reply_to(bus: &FakeWatchBus, expected_caller: &str) -> Value {
    let replies = bus.replies.take();
    let [(caller, CallReply::Text(reply_text))] = replies.as_slice() else {
        panic!("not one text: {replies:?}");
    };
    assert_eq!(caller, expected_caller);
    parse_json(reply_text)
}

/// What `FocusSession` of this session is answered at once.
fn answer_at_once(bus: &FakeWatchBus, asked: &mut AskedService, session_id: &str) -> Value {
    let call = focus_call(FIRST_CALLER, session_id);
    answer_call(bus, &mut asked.test.service, &call);
    only_reply_to(bus, FIRST_CALLER)
}

#[test]
fn a_focus_that_no_thread_is_started_for_is_answered_at_once_with_its_code() {
    let bus = FakeWatchBus::default();
    let mut unasked = AskedService::new();
    let reply = answer_at_once(&bus, &mut unasked, SESSION_ID);
    assert_eq!(reply["error"], "unknown-session");
    assert_eq!(unasked.start_count.get(), 0);
    let mut asked = service_with_a_session(&bus, None);
    let reply = answer_at_once(&bus, &mut asked, "session-b");
    assert_eq!(reply["error"], "unknown-session");
    let reply = answer_at_once(&bus, &mut asked, SESSION_ID);
    assert_eq!(
        (&reply["focused"], &reply["error"]),
        (&false.into(), &"internal".into())
    );
}

/// One after the other, more of them than may be under way at once: an outcome taken makes room.
#[test]
fn each_focus_is_answered_once_its_thread_is_done_and_sends_no_change() {
    let bus = FakeWatchBus::default();
    let (outcome_sender, outcomes) = mpsc::channel();
    let focus_threads = FocusThreads::new(
        Arc::new(|target, _log| {
            assert_eq!(target.pane_id, "w1:p1");
            Ok(vec![3003, 3002])
        }),
        Arc::new(move |outcome| outcome_sender.send(outcome).unwrap()),
    );
    let mut asked = service_with_a_session(&bus, Some(focus_threads));
    let events_before = bus.events();
    let service = &mut asked.test.service;
    for _ in 0..=FOCUSES_UNDER_WAY_MAX {
        answer_call(&bus, service, &focus_call(SECOND_CALLER, SESSION_ID));
        assert_eq!(bus.replies.take(), []);
        let outcome = outcomes.recv_timeout(FOCUS_WAIT_LIMIT).unwrap();
        answer_focus(&bus, service, outcome);
        let reply = only_reply_to(&bus, SECOND_CALLER);
        assert_eq!(reply["focused"], true);
        assert_eq!(reply["windowPidCandidates"], parse_json("[3003,3002]"));
    }
    assert_eq!(bus.events(), events_before);
}

#[test]
fn a_focus_that_panicked_is_answered_as_a_fault_here_and_what_it_logs_is_logged() {
    let bus = FakeWatchBus::default();
    let mut asked = service_with_a_session(&bus, None);
    let outcome = FocusOutcome {
        call: focus_call(FIRST_CALLER, SESSION_ID),
        result: Err("planted".to_string()),
        log_lines: vec![("focus: said before".to_string(), "a key".to_string())],
    };
    answer_focus(&bus, &mut asked.test.service, outcome);
    assert_eq!(only_reply_to(&bus, FIRST_CALLER)["error"], "internal");
    let expected_lines = ["focus: said before", "FocusSession failed: planted"];
    assert_eq!(
        asked.test.logged(),
        expected_lines.map(|line| format!("{LOG_PREFIX} {line}"))
    );
}
