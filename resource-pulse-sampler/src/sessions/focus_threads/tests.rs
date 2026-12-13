use std::sync::mpsc::{self, Receiver};
use std::sync::Mutex;
use std::time::Duration;

use super::*;
use crate::test_support::focus_call;

/// Far longer than any step here takes: a wait this long is a failure, not a slow machine.
const STEP_LIMIT: Duration = Duration::from_secs(20);
const CALLER: &str = ":1.7";
const SESSION_ID: &str = "session-a";
const CANDIDATE_PID: u32 = 3003;

/// Focus threads that do this, and the outcomes they send.
fn threads_that(
    focus_one_session: impl Fn(&FocusTarget, &mut LogFocusLine) -> FocusResult + Send + Sync + 'static,
) -> (FocusThreads, Receiver<FocusOutcome>) {
    let (outcome_sender, outcomes) = mpsc::channel();
    let send_outcome = move |outcome| outcome_sender.send(outcome).unwrap();
    let threads = FocusThreads::new(Arc::new(focus_one_session), Arc::new(send_outcome));
    (threads, outcomes)
}

/// Starts a focus, and gives what that logged with the answer it had at once, if any.
fn start_focus(threads: &mut FocusThreads) -> (Result<(), FocusError>, Vec<String>) {
    let target = FocusTarget {
        session_id: SESSION_ID.to_string(),
        workspace_id: None,
        pane_id: "w1:p1".to_string(),
    };
    let mut logged = Vec::new();
    let started = threads.start(target, focus_call(CALLER, SESSION_ID), &mut |line, _key| {
        logged.push(line.to_string())
    });
    (started, logged)
}

#[test]
fn a_focus_comes_back_with_its_call_its_result_and_what_to_log() {
    let (mut threads, outcomes) = threads_that(|target, log| {
        log(&target.session_id, "a key");
        Ok(vec![CANDIDATE_PID])
    });
    assert_eq!(start_focus(&mut threads), (Ok(()), Vec::new()));
    let outcome = outcomes.recv_timeout(STEP_LIMIT).unwrap();
    assert_eq!(outcome.call.sender, CALLER);
    assert_eq!(outcome.result, Ok(Ok(vec![CANDIDATE_PID])));
    let expected_line = (SESSION_ID.to_string(), "a key".to_string());
    assert_eq!(outcome.log_lines, [expected_line]);
}

/// What it had to log before it panicked is kept too.
#[test]
fn a_focus_that_panics_comes_back_with_its_call_all_the_same() {
    let (mut threads, outcomes) = threads_that(|_target, log| {
        log("said before", "a key");
        panic!("planted")
    });
    start_focus(&mut threads).0.unwrap();
    let outcome = outcomes.recv_timeout(STEP_LIMIT).unwrap();
    assert_eq!(outcome.call.sender, CALLER);
    let panic_text = outcome.result.unwrap_err();
    assert!(panic_text.starts_with("planted"), "{panic_text}");
    assert_eq!(outcome.log_lines.len(), 1);
}

#[test]
fn a_focus_waits_for_no_other_until_so_many_are_under_way_that_one_is_refused() {
    let (started_sender, started) = mpsc::channel();
    let (release_sender, release) = mpsc::channel::<()>();
    let release = Mutex::new(release);
    let (mut threads, outcomes) = threads_that(move |_target, _log| {
        started_sender.send(()).unwrap();
        // Until the row drops the sending end.
        let _ = release.lock().unwrap().recv_timeout(STEP_LIMIT);
        Ok(Vec::new())
    });
    for _ in 0..FOCUSES_UNDER_WAY_MAX {
        start_focus(&mut threads).0.unwrap();
        started.recv_timeout(STEP_LIMIT).unwrap();
    }
    let (refused, logged) = start_focus(&mut threads);
    assert_eq!(refused, Err(FocusError::HerdrUnreachable));
    assert_eq!(logged, ["focus: session-a: 4 are under way already"]);
    drop(release_sender);
    outcomes.recv_timeout(STEP_LIMIT).unwrap();
    threads.count_one_ended();
    assert_eq!(start_focus(&mut threads), (Ok(()), Vec::new()));
}
