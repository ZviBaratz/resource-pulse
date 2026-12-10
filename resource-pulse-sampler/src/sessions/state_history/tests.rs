use super::*;

/// A minute well after the epoch, so that minutes before it are still positive.
const FIRST_MINUTE: i64 = 29_000_000;
const KEY_A: &str = r#"["p1","s1"]"#;
const KEY_B: &str = r#"["p2","s2"]"#;

/// Records each sample in turn into a new history; returns the letters by session key after the
/// last, in the history's order.
fn letters_after(samples: &[(i64, &[(&str, SessionState)])]) -> Vec<(String, String)> {
    let mut history = SessionStateHistory::new();
    for (minute_index, states) in samples {
        let mut state_by_session_key = InsertionOrderedMap::new();
        for (session_key, state) in *states {
            state_by_session_key.insert(session_key, *state);
        }
        history.record(*minute_index, &state_by_session_key);
    }
    history
        .letters_by_session_key()
        .map(|(session_key, letters)| (session_key.to_string(), letters.to_string()))
        .collect()
}

/// The letters of `KEY_A` alone after `samples`.
fn letters_of_a(samples: &[(i64, &[(&str, SessionState)])]) -> String {
    letters_after(samples)
        .into_iter()
        .find(|(session_key, _)| session_key == KEY_A)
        .map(|(_, letters)| letters)
        .unwrap()
}

use SessionState::{Blocked, Done, Idle, Working};

/// Two samples in one minute make one cell; a sample in the next minute adds one; a minute with
/// no sample repeats the cell before it.
#[test]
fn a_minute_is_one_cell_and_a_minute_missed_repeats_the_last() {
    assert_eq!(
        letters_of_a(&[
            (FIRST_MINUTE, &[(KEY_A, Working)]),
            (FIRST_MINUTE, &[(KEY_A, Blocked)])
        ]),
        "b"
    );
    assert_eq!(
        letters_of_a(&[
            (FIRST_MINUTE, &[(KEY_A, Working)]),
            (FIRST_MINUTE + 1, &[(KEY_A, Done)])
        ]),
        "wd"
    );
    assert_eq!(
        letters_of_a(&[
            (FIRST_MINUTE, &[(KEY_A, Working)]),
            (FIRST_MINUTE + 4, &[(KEY_A, Idle)])
        ]),
        "wwwwi"
    );
}

/// A gap longer than the hour, or than any string could hold, gives 59 repeats and the new cell.
#[test]
fn a_long_gap_gives_an_hour_of_cells() {
    let expected = format!("{}d", "w".repeat(SESSION_STATE_HISTORY_CELLS - 1));
    for gap in [500, 1_i64 << 40, i64::MAX - FIRST_MINUTE] {
        assert_eq!(
            letters_of_a(&[
                (FIRST_MINUTE, &[(KEY_A, Working)]),
                (FIRST_MINUTE + gap, &[(KEY_A, Done)])
            ]),
            expected
        );
    }
}

/// A session missing from a sample is forgotten and starts empty when it comes back, after the
/// sessions kept; the wall clock set back overwrites the last cell.
#[test]
fn a_session_missing_is_forgotten_and_a_clock_set_back_overwrites() {
    assert_eq!(
        letters_after(&[
            (FIRST_MINUTE, &[(KEY_A, Working), (KEY_B, Idle)]),
            (FIRST_MINUTE + 1, &[(KEY_B, Idle)]),
            (FIRST_MINUTE + 2, &[(KEY_A, Blocked), (KEY_B, Idle)]),
        ]),
        [
            (KEY_B.to_string(), "iii".to_string()),
            (KEY_A.to_string(), "b".to_string())
        ]
    );
    assert_eq!(
        letters_of_a(&[
            (FIRST_MINUTE, &[(KEY_A, Working)]),
            (FIRST_MINUTE + 1, &[(KEY_A, Idle)]),
            (FIRST_MINUTE - 30, &[(KEY_A, Blocked)]),
            (FIRST_MINUTE + 2, &[(KEY_A, Done)]),
        ]),
        "wbd"
    );
}

/// Each state has its letter, and a name not listed is unknown's.
#[test]
fn each_state_has_its_letter() {
    let names = [
        Some("working"),
        Some("blocked"),
        Some("idle"),
        Some("done"),
        Some("unknown"),
        Some("asleep"),
        None,
    ];
    let letters: String = names
        .map(|name| SessionState::from_name(name).letter())
        .iter()
        .collect();
    assert_eq!(letters, "wbiduuu");
}

/// A sample's minute is its wall-clock time in whole minutes since the epoch, rounded down.
#[test]
fn a_minute_is_whole_minutes_since_the_epoch() {
    assert_eq!(
        [0.0, 60e6 - 1.0, 60e6, 29_000_000.0 * 60e6 + 59e6, -1.0].map(minute_index_of_usec),
        [0, 0, 1, FIRST_MINUTE, -1]
    );
}
