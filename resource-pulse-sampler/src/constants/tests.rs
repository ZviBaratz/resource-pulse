use super::*;

/// Every printed line is `NAME=value` and no name repeats.
#[test]
fn constant_lines_are_unique_name_value_pairs() {
    let lines = constant_lines();
    let mut names: Vec<&str> = lines
        .iter()
        .filter_map(|line| line.split_once('='))
        .map(|(name, _)| name)
        .collect();
    assert_eq!(names.len(), lines.len());
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), lines.len());
}

/// A list of numbers prints as JSON that serde_json reads back.
#[test]
fn a_number_list_prints_as_json_that_round_trips() {
    let thresholds: Vec<u64> =
        serde_json::from_str(&json_number_list(&PRESSURE_BAND_THRESHOLDS_PERCENT)).unwrap();
    assert_eq!(thresholds, PRESSURE_BAND_THRESHOLDS_PERCENT);
    assert_eq!(json_number_list(&[]), "[]");
}

/// A list of texts prints as JSON that serde_json reads back.
#[test]
fn a_text_list_prints_as_json_that_round_trips() {
    let fragments: Vec<String> =
        serde_json::from_str(&json_text_list(&STAT_ONLY_PATH_FRAGMENTS)).unwrap();
    assert_eq!(fragments, STAT_ONLY_PATH_FRAGMENTS);
    assert_eq!(json_text_list(&[]), "[]");
}

/// Focusing a session asks herdr twice, then scans for the window: with the margin left for that
/// and for the bus, a herdr that answers neither request is reported before the extension gives up.
#[test]
fn two_focus_requests_and_the_margin_fit_under_the_extensions_wait() {
    let focus_session_budget_ms =
        2 * HERDR_FOCUS_REQUEST_TIMEOUT_MS + FOCUS_SESSION_REPLY_MARGIN_MS;
    let time_to_spare_ms = DBUS_CALL_TIMEOUT_MS.checked_sub(focus_session_budget_ms);
    assert_eq!(time_to_spare_ms, Some(100));
}
