use super::*;

const SHIPPED_TICK_INTERVAL_USEC: u64 = 2_000_000;

#[test]
fn the_shipped_pace_gives_the_shipped_ages() {
    let ages = SessionsAges::at_tick_interval(SHIPPED_TICK_INTERVAL_USEC);
    assert_eq!(ages.facts_usec, 25_000_000);
    assert_eq!(ages.process_info_usec, 600_000_000);
    assert_eq!(ages.process_confirmation_usec, 600_000_000);
}

#[test]
fn a_program_that_ticks_a_hundred_times_faster_ages_a_hundred_times_faster() {
    let ages = SessionsAges::at_tick_interval(SHIPPED_TICK_INTERVAL_USEC / 100);
    assert_eq!(ages.facts_usec, 250_000);
    assert_eq!(ages.process_info_usec, 6_000_000);
    assert_eq!(ages.process_confirmation_usec, 6_000_000);
}
