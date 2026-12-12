//! The hour of states each row carries, as samples of both kinds record it.

use super::*;

/// Each pane's state history, in the panes' order.
fn histories_of(source: &SessionsSource) -> Vec<(&str, &str)> {
    let mut histories: Vec<(&str, &str)> = source
        .rows
        .iter()
        .map(|row| {
            let pane_id = row.pane_id.as_deref().unwrap();
            (pane_id, row.state_history.as_deref().unwrap())
        })
        .collect();
    histories.sort_unstable();
    histories
}

/// A tick overwrites the minute's cell, and the next minute's sample adds one.
#[test]
fn a_tick_overwrites_the_minutes_cell_and_the_next_minute_adds_one() {
    let desk = Desk::of_panes(&["p1", "p2"]);
    let mut sampler = desk.sampler();
    assert_eq!(
        histories_of(&sample_of(&mut sampler)),
        [("p1", "w"), ("p2", "w")]
    );
    desk.change_agent("p1", json!({"agent_status": "blocked"}));
    desk.pass_seconds(10);
    assert_eq!(
        histories_of(&sample_of(&mut sampler)),
        [("p1", "b"), ("p2", "w")]
    );
    desk.change_agent("p1", json!({"agent_status": "working"}));
    desk.pass_seconds(60);
    assert_eq!(
        histories_of(&sample_of(&mut sampler)),
        [("p1", "bw"), ("p2", "ww")]
    );
}

/// A session idle to herdr whose question waits on you records the waiting letter; once the
/// question goes, the next minute records idle's.
#[test]
fn a_minute_a_session_waited_on_you_records_the_waiting_letter() {
    let desk = Desk::of_panes(&["p1", "p2"]);
    let asked_at_seconds = START_USEC / USEC_PER_SECOND - 30;
    desk.change_agent(
        "p1",
        json!({"agent_status": "idle", "tokens": {"need_since": asked_at_seconds.to_string()}}),
    );
    let mut sampler = desk.sampler();
    let asked_source = sample_of(&mut sampler);
    assert_eq!(histories_of(&asked_source), [("p1", "b"), ("p2", "w")]);
    assert_eq!(asked_source.waiting_count(), 1);
    desk.change_agent("p1", json!({"tokens": {}}));
    desk.pass_seconds(60);
    let answered_source = sample_of(&mut sampler);
    assert_eq!(histories_of(&answered_source), [("p1", "bi"), ("p2", "ww")]);
    assert_eq!(answered_source.waiting_count(), 0);
}

/// A Claude restarted in its pane keeps its row's id, and starts a history of its own.
#[test]
fn a_claude_restarted_in_its_pane_starts_a_new_history() {
    let desk = Desk::of_panes(&["p1"]);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.pass_seconds(60);
    let source_before = sample_of(&mut sampler);
    desk.change_agent("p1", json!({"agent_session": {"value": "sess-p1-second"}}));
    desk.pass_seconds(60);
    let source_after = sample_of(&mut sampler);
    let id_and_history = |source: &SessionsSource| {
        let row = row_of(source, "p1");
        (row.id.clone(), row.state_history.clone().unwrap())
    };
    assert_eq!(
        [&source_before, &source_after].map(id_and_history),
        [("w1:p1", "ww"), ("w1:p1", "w")].map(|(id, history)| (id.into(), history.into()))
    );
}

/// While herdr is not running the histories are kept: a session still there when it answers goes on,
/// its missed minutes repeating its last cell, and one gone is forgotten.
#[test]
fn herdr_not_running_keeps_the_histories() {
    let desk = Desk::of_panes(&["p1", "p2"]);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.herdr
        .snapshot_failure
        .replace(Some(HerdrErrorCode::NoSocket));
    for _ in 0..2 {
        desk.pass_seconds(60);
        assert!(sample_of(&mut sampler).rows.is_empty());
    }
    desk.herdr.snapshot_failure.replace(None);
    let gone_agent = desk.remove_agent("p2");
    desk.change_agent("p1", json!({"agent_status": "idle"}));
    desk.pass_seconds(60);
    assert_eq!(histories_of(&sample_of(&mut sampler)), [("p1", "wwwi")]);
    desk.add_agent(gone_agent);
    desk.change_agent("p2", json!({"agent_status": "done"}));
    desk.pass_seconds(60);
    assert_eq!(
        histories_of(&sample_of(&mut sampler)),
        [("p1", "wwwii"), ("p2", "d")]
    );
}

/// A sample that fails records nothing: the next repeats the cell before for its minute.
#[test]
fn a_sample_that_fails_records_no_cell() {
    let desk = Desk::of_panes(&["p1"]);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.change_agent("p1", json!({"agent_status": "blocked"}));
    desk.herdr
        .process_info_failure
        .replace(Some(HerdrErrorCode::Timeout));
    // Its pid names another process now, so herdr is asked, and does not answer.
    desk.start_process(FIRST_PID, LATER_START_TICKS, PROCESS_MEMORY_KIB);
    desk.pass_seconds(60);
    let failure = sampler.sample(INTERVAL_SECONDS).unwrap_err();
    assert_eq!(failure.code, HerdrErrorCode::Timeout);
    desk.herdr.process_info_failure.replace(None);
    desk.change_agent("p1", json!({"agent_status": "working"}));
    desk.pass_seconds(60);
    assert_eq!(histories_of(&sample_of(&mut sampler)), [("p1", "www")]);
}

/// A tick that starts a minute gives a source one cell longer where nothing else changed.
#[test]
fn a_tick_that_starts_a_minute_gives_a_changed_source() {
    let desk = Desk::of_panes(&["p1"]);
    desk.pass_seconds(50);
    let mut sampler = desk.sampler();
    let mut full_source = sample_of(&mut sampler);
    desk.pass_seconds(15);
    let mut tick_source = sample_of(&mut sampler);
    assert_eq!(histories_of(&full_source), [("p1", "w")]);
    assert_eq!(histories_of(&tick_source), [("p1", "ww")]);
    for source in [&mut full_source, &mut tick_source] {
        source.rows[0].state_history = None;
    }
    assert_eq!(
        without_sample_time(&tick_source),
        without_sample_time(&full_source)
    );
}
