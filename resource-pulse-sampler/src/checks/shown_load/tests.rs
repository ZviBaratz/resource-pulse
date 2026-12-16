use super::*;

/// Each number shown for `loads` read in turn, the first with none shown before.
fn shown_in_turn(loads: &[f64]) -> Vec<u64> {
    let mut shown_before = None;
    loads
        .iter()
        .map(|&load| {
            let shown = shown_whole_load(load, shown_before);
            shown_before = Some(shown);
            shown
        })
        .collect()
}

#[test]
fn with_none_shown_before_a_load_rounds_a_half_up() {
    assert_eq!(shown_whole_load(6.49, None), 6);
    assert_eq!(shown_whole_load(6.5, None), 7);
    assert_eq!(shown_whole_load(0.0, None), 0);
}

#[test]
fn a_load_that_alternates_across_a_half_keeps_the_first_number_it_showed() {
    let across_the_half = [6.49, 6.51, 6.49, 6.51, 6.5, 6.49, 6.51];
    assert_eq!(shown_in_turn(&across_the_half), [6; 7]);
    let from_above = [6.51, 6.49, 6.51, 6.49, 6.5];
    assert_eq!(shown_in_turn(&from_above), [7; 5]);
}

#[test]
fn the_number_moves_at_0_2_past_the_half_and_not_before() {
    assert_eq!(shown_whole_load(6.69, Some(6)), 6);
    assert_eq!(shown_whole_load(6.7, Some(6)), 7);
    assert_eq!(shown_whole_load(6.31, Some(7)), 7);
    assert_eq!(shown_whole_load(6.3, Some(7)), 6);
    // 9.7 is a little under 9.7 as a double, and is still 0.2 past the half.
    assert_eq!(shown_whole_load(9.7, Some(9)), 10);
    assert_eq!(shown_whole_load(0.7, Some(0)), 1);
    assert_eq!(shown_whole_load(0.31, Some(1)), 1);
}

#[test]
fn a_load_that_moves_on_is_shown_at_once_rounded() {
    assert_eq!(shown_in_turn(&[6.2, 7.0]), [6, 7]);
    assert_eq!(shown_in_turn(&[6.2, 8.6]), [6, 9]);
    assert_eq!(shown_in_turn(&[6.6, 2.4]), [7, 2]);
}

#[test]
fn a_load_past_what_a_u64_holds_is_shown_as_the_largest_with_no_overflow() {
    assert_eq!(shown_whole_load(1e300, None), u64::MAX);
    assert_eq!(shown_whole_load(1e300, Some(6)), u64::MAX);
    assert_eq!(shown_whole_load(1e300, Some(u64::MAX)), u64::MAX);
    assert_eq!(shown_whole_load(6.2, Some(u64::MAX)), 6);
}
