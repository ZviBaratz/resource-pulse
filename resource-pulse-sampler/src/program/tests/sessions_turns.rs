//! The sessions' turns in the tick loop's service: which ticks are turns on its grid, and a turn
//! that panics.

use std::io;

use super::*;
use crate::sessions::sessions_turns::{SessionsTurns, SessionsTurnsPorts};

const ROOT_NAME: &str = "root-a";
const TURN_PANIC_MESSAGE: &str = "power supplies exploded";

/// Turns whose worker never starts, which count the turns by the battery reads each makes; the one
/// of this number (from 1) panics.
fn counted_turns(turn_count: &Rc<Cell<u32>>, panicking_turn: Option<u32>) -> SessionsTurns {
    let turn_count = Rc::clone(turn_count);
    let ports = SessionsTurnsPorts {
        is_on_battery: Box::new(move || {
            turn_count.set(turn_count.get() + 1);
            assert!(
                Some(turn_count.get()) != panicking_turn,
                "{TURN_PANIC_MESSAGE}"
            );
            false
        }),
        start_worker: Box::new(|| Err(io::ErrorKind::WouldBlock.into())),
    };
    SessionsTurns::new(true, ports)
}

#[test]
fn the_turns_follow_the_tick_grid_and_a_stall_passes_for_them_too() {
    let mut test = TestService::at_fixture(ROOT_NAME, &[]);
    let turn_count = Rc::new(Cell::new(0));
    test.service.run_sessions_turn();
    test.service
        .sample_sessions(counted_turns(&turn_count, None));
    test.service
        .start_tick_grid(MONOTONIC_START_USEC, INTERVAL_USEC);
    let mut turns_after = |ticks: u64| {
        test.advance_clock(ticks * INTERVAL_USEC);
        test.service.run_sessions_turn();
        turn_count.get()
    };
    assert_eq!(turns_after(0), 1);
    assert_eq!(turns_after(4), 1);
    assert_eq!(turns_after(1), 2);
    assert_eq!(turns_after(12), 3);
    assert_eq!(turns_after(4), 3);
}

#[test]
fn a_turn_that_panics_is_logged_and_the_next_one_runs() {
    let mut test = TestService::at_fixture(ROOT_NAME, &[]);
    let turn_count = Rc::new(Cell::new(0));
    test.service
        .sample_sessions(counted_turns(&turn_count, Some(1)));
    test.service
        .start_tick_grid(MONOTONIC_START_USEC, INTERVAL_USEC);
    test.service.run_sessions_turn();
    let logged = test.logged().join("\n");
    assert!(logged.contains("sessions turn failed: "), "{logged}");
    assert!(logged.contains(TURN_PANIC_MESSAGE), "{logged}");
    test.advance_clock(INTERVAL_USEC);
    test.service.run_sessions_turn();
    assert_eq!(turn_count.get(), 2);
}
