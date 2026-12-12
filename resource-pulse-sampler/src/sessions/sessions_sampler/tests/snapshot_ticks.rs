//! When a sample is a snapshot tick, what it reads, and what it takes from the last full sample.

use super::*;
use crate::sessions::test_fakes::FileWork;

/// The seconds between two samples at the watched pace.
const WATCHED_PACE_SECONDS: u64 = 10;

/// A desk and a sampler that has taken one full sample of it, what that did forgotten.
fn sampled_desk(pane_ids: &[&str]) -> (Desk, SessionsSampler<Rc<FakeHerdr>>, SessionsSource) {
    let desk = Desk::of_panes(pane_ids);
    let mut sampler = desk.sampler();
    let source = sample_of(&mut sampler);
    desk.forget_work();
    (desk, sampler, source)
}

/// While the facts are young, a sample asks herdr for the snapshot and lists the session files: it
/// reads and stats nothing.
#[test]
fn a_sample_while_the_facts_are_young_takes_the_snapshot_and_lists_the_session_files_alone() {
    assert_eq!(SESSION_FACTS_MAX_AGE_SECONDS, 25);
    let (desk, mut sampler, _) = sampled_desk(&["p1", "p2"]);
    desk.age_facts_by(SESSION_FACTS_MAX_AGE_SECONDS - 1);
    sample_of(&mut sampler);
    assert_eq!(
        desk.files.take_work(),
        FileWork {
            listed: vec![FAKE_SESSIONS_FOLDER.to_string()],
            ..FileWork::default()
        }
    );
    assert_eq!(
        desk.herdr.take_requests(),
        [("session.snapshot".to_string(), None)]
    );
}

/// A tick takes the state, the account and the context from the snapshot, and the idle age and the
/// memory from the last full sample.
#[test]
fn a_tick_takes_the_snapshots_fields_and_keeps_the_facts() {
    let (desk, mut sampler, full_source) = sampled_desk(&["p1"]);
    desk.change_agent(
        "p1",
        json!({"agent_status": "blocked", "tokens": {"acct": "account-b", "ctx_warn": "▆ 81%"}}),
    );
    desk.files
        .write(status_path(FIRST_PID), status_text(4096, 0));
    desk.pass_seconds(WATCHED_PACE_SECONDS);
    let tick_source = sample_of(&mut sampler);
    let [full_row, tick_row] = [&full_source, &tick_source].map(|source| row_of(source, "p1"));
    assert_eq!(
        (full_row.state, &full_row.account, full_row.context_percent),
        (SessionState::Working, &None, None)
    );
    assert_eq!(
        (
            tick_row.state,
            tick_row.account.as_deref(),
            tick_row.context_percent
        ),
        (SessionState::Blocked, Some("account-b"), Some(81.0))
    );
    let facts = [full_row, tick_row].map(|row| (row.idle_seconds, row.memory_bytes));
    let memory_bytes = PROCESS_MEMORY_KIB as f64 * BYTES_PER_KIB;
    assert_eq!(facts, [(Some(PROCESS_AGE_SECONDS), Some(memory_bytes)); 2]);
}

/// Once the facts reach their age they are all read again, and idle ages count to now.
#[test]
fn facts_of_their_full_age_are_read_again() {
    let (desk, mut sampler, _) = sampled_desk(&["p1"]);
    desk.files
        .write(status_path(FIRST_PID), status_text(4096, 0));
    desk.pass_seconds(SESSION_FACTS_MAX_AGE_SECONDS);
    let source = sample_of(&mut sampler);
    let row = row_of(&source, "p1");
    let expected_age = PROCESS_AGE_SECONDS + SESSION_FACTS_MAX_AGE_SECONDS as f64;
    assert_eq!(
        (row.memory_bytes, row.idle_seconds),
        (Some(4096.0 * BYTES_PER_KIB), Some(expected_age))
    );
}

/// A session the facts do not hold has every session's read at once.
#[test]
fn a_session_with_no_facts_yet_has_them_read_at_once() {
    let (desk, mut sampler, _) = sampled_desk(&["p1"]);
    desk.add_agent(claude_agent("p2", "sess-p2", "working"));
    desk.run_claude("p2", 2001, START_TICKS, 2048);
    desk.pass_seconds(WATCHED_PACE_SECONDS);
    let source = sample_of(&mut sampler);
    assert_eq!(desk.panes_asked(), ["p2"]);
    let memory_bytes = row_of(&source, "p2").memory_bytes;
    assert_eq!(memory_bytes, Some(2048.0 * BYTES_PER_KIB));
    assert!(desk
        .files
        .take_work()
        .read
        .contains(&status_path(FIRST_PID)));
}

/// A Claude restarted in its pane is another session, which the facts do not hold.
#[test]
fn a_pane_whose_session_changed_has_its_facts_read_at_once() {
    let (desk, mut sampler, _) = sampled_desk(&["p1"]);
    desk.change_agent("p1", json!({"agent_session": {"value": "sess-p1-second"}}));
    desk.pass_seconds(WATCHED_PACE_SECONDS);
    sample_of(&mut sampler);
    assert!(!desk.files.take_work().read.is_empty());
}

/// A pane gone from the snapshot leaves the rows at the next tick, which reads no facts for it.
#[test]
fn a_pane_gone_from_the_snapshot_leaves_the_rows_at_the_next_tick() {
    let (desk, mut sampler, _) = sampled_desk(&["p1", "p2"]);
    desk.remove_agent("p1");
    desk.pass_seconds(WATCHED_PACE_SECONDS);
    let source = sample_of(&mut sampler);
    assert_eq!(panes_of(&source), ["p2"]);
    assert!(desk.files.take_work().read.is_empty());
}

/// A tick that changes nothing drawn gives the same source but for the time it was sampled at, so
/// that nothing is sent.
#[test]
fn a_tick_that_changes_nothing_gives_the_same_source() {
    let (desk, mut sampler, full_source) = sampled_desk(&["p1", "p2"]);
    desk.pass_seconds(WATCHED_PACE_SECONDS);
    let tick_source = sample_of(&mut sampler);
    assert_eq!(
        tick_source.sampled_at_usec - full_source.sampled_at_usec,
        WATCHED_PACE_SECONDS * USEC_PER_SECOND
    );
    assert_eq!(
        without_sample_time(&tick_source),
        without_sample_time(&full_source)
    );
}

/// A herdr that was gone may come back with other panes, so the facts are read again at once.
#[test]
fn herdr_not_running_forgets_the_facts() {
    for failure_code in [HerdrErrorCode::NoSocket, HerdrErrorCode::ConnectRefused] {
        let (desk, mut sampler, _) = sampled_desk(&["p1"]);
        desk.herdr.snapshot_failure.replace(Some(failure_code));
        assert!(!sample_of(&mut sampler).is_herdr_running);
        desk.herdr.snapshot_failure.replace(None);
        desk.pass_seconds(1);
        assert!(sample_of(&mut sampler).is_herdr_running);
        assert!(!desk.files.take_work().read.is_empty());
    }
}

/// A monotonic clock that went back, which none does, leaves no facts to lean on.
#[test]
fn facts_from_the_future_are_read_again() {
    let (desk, mut sampler, _) = sampled_desk(&["p1"]);
    desk.monotonic_usec.set(START_MONOTONIC_USEC - 1);
    sample_of(&mut sampler);
    assert!(!desk.files.take_work().read.is_empty());
}
