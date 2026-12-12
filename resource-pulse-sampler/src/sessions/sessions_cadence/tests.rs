use super::*;

/// The slots of the first turns among ticks that all ran, each turn finding this power.
fn turn_slots(is_watched: bool, is_on_battery: bool, tick_count: u64) -> Vec<u64> {
    let mut cadence = SessionsCadence::new(is_watched);
    (0..tick_count)
        .filter(|&tick_slot| {
            let is_due = cadence.is_turn_due(tick_slot);
            if is_due {
                cadence.start_turn(tick_slot, is_on_battery);
            }
            is_due
        })
        .collect()
}

#[test]
fn a_turn_comes_every_5th_tick_while_watched_and_every_30th_otherwise() {
    assert_eq!(turn_slots(true, false, 16), [0, 5, 10, 15]);
    assert_eq!(turn_slots(false, false, 91), [0, 30, 60, 90]);
}

#[test]
fn on_battery_the_turns_are_three_times_further_apart() {
    assert_eq!(turn_slots(true, true, 31), [0, 15, 30]);
    assert_eq!(turn_slots(false, true, 181), [0, 90, 180]);
}

#[test]
fn a_turn_gives_the_interval_to_the_next_one_in_shipped_seconds() {
    assert_eq!(SessionsCadence::new(true).start_turn(0, false), 10);
    assert_eq!(SessionsCadence::new(true).start_turn(0, true), 30);
    assert_eq!(SessionsCadence::new(false).start_turn(0, false), 60);
    assert_eq!(SessionsCadence::new(false).start_turn(0, true), 180);
}

#[test]
fn a_change_of_power_takes_effect_at_the_turn_that_finds_it() {
    let mut cadence = SessionsCadence::new(true);
    cadence.start_turn(0, true);
    assert!(!cadence.is_turn_due(14));
    cadence.start_turn(15, false);
    assert!(!cadence.is_turn_due(19));
    assert!(cadence.is_turn_due(20));
}

#[test]
fn slots_skipped_in_a_stall_count_and_the_turn_they_missed_comes_once() {
    let mut cadence = SessionsCadence::new(true);
    cadence.start_turn(0, false);
    assert!(cadence.is_turn_due(23));
    cadence.start_turn(23, false);
    assert!(!cadence.is_turn_due(27));
    assert!(cadence.is_turn_due(28));
}

#[test]
fn becoming_watched_makes_the_next_tick_a_turn_and_a_second_watch_does_not() {
    let mut cadence = SessionsCadence::new(false);
    cadence.start_turn(0, false);
    assert!(!cadence.is_turn_due(1));
    cadence.set_watched(true);
    assert!(cadence.is_turn_due(1));
    cadence.start_turn(1, false);
    cadence.set_watched(true);
    assert!(!cadence.is_turn_due(2));
}

#[test]
fn no_longer_being_watched_lengthens_the_wait_from_the_latest_turn() {
    let mut cadence = SessionsCadence::new(true);
    cadence.start_turn(10, false);
    cadence.set_watched(false);
    assert!(!cadence.is_turn_due(39));
    assert!(cadence.is_turn_due(40));
}

#[test]
fn a_skipped_turn_is_passed_over_but_one_owed_to_a_watcher_comes_at_the_next_tick() {
    let mut cadence = SessionsCadence::new(true);
    cadence.start_turn(0, true);
    cadence.skip_turn(15);
    assert!(!cadence.is_turn_due(16));
    assert!(cadence.is_turn_due(30));
    cadence.set_watched(false);
    cadence.set_watched(true);
    cadence.skip_turn(17);
    assert!(cadence.is_turn_due(18));
}
