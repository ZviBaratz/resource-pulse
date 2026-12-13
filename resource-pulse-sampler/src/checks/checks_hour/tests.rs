use super::*;

/// A minute-aligned time: 2025-12-13T18:20:00Z.
const MINUTE_USEC: u64 = 1_765_650_000_000_000;
/// Thirty seconds into that minute: now, in these rows.
const NOW_USEC: u64 = MINUTE_USEC + 30_000_000;

/// A time `minutes` before the minute of now starts.
fn minutes_before(minutes: f64) -> u64 {
    MINUTE_USEC - (minutes * MICROSECONDS_PER_MINUTE as f64) as u64
}

#[test]
fn a_quiet_hour_is_sixty_quiet_minutes_ending_in_the_minute_of_now() {
    let (hour, last_minute_usec) = checks_hour(NOW_USEC, &[]);
    assert_eq!(hour, ".".repeat(60));
    assert_eq!(last_minute_usec, MINUTE_USEC);
}

#[test]
fn a_run_marks_every_minute_it_ran_in_and_its_end_minute_ended() {
    let span = RunSpan {
        start_usec: minutes_before(3.5),
        end_usec: Some(minutes_before(0.5)),
    };
    let (hour, _) = checks_hour(NOW_USEC, &[span]);
    assert_eq!(&hour[54..], ".rrre.");
    assert_eq!(hour.len(), 60);
}

#[test]
fn a_run_that_still_runs_marks_every_minute_up_to_now() {
    let span = RunSpan {
        start_usec: minutes_before(2.0),
        end_usec: None,
    };
    let (hour, _) = checks_hour(NOW_USEC, &[span]);
    assert_eq!(&hour[56..], ".rrr");
}

#[test]
fn an_end_wins_over_a_run_in_the_same_minute() {
    let ended = RunSpan {
        start_usec: minutes_before(5.0),
        end_usec: Some(MINUTE_USEC + 1),
    };
    let running = RunSpan {
        start_usec: minutes_before(10.0),
        end_usec: None,
    };
    let (hour, _) = checks_hour(NOW_USEC, &[running, ended]);
    assert!(hour.ends_with("rrrrre"), "{hour}");
}

#[test]
fn a_run_that_ended_over_an_hour_ago_leaves_no_mark() {
    let span = RunSpan {
        start_usec: minutes_before(90.0),
        end_usec: Some(minutes_before(61.0)),
    };
    let (hour, _) = checks_hour(NOW_USEC, &[span]);
    assert_eq!(hour, ".".repeat(60));
}

#[test]
fn a_run_that_started_over_an_hour_ago_marks_the_whole_hour() {
    let span = RunSpan {
        start_usec: minutes_before(90.0),
        end_usec: None,
    };
    let (hour, _) = checks_hour(NOW_USEC, &[span]);
    assert_eq!(hour, "r".repeat(60));
}
