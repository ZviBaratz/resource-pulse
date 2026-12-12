use super::*;

/// The rows' now, in whole seconds.
const NOW_SECONDS: f64 = 1_796_200_000.0;

/// The tokens of a pane with this `need_since` and ask.
fn tokens_with(need_since: &str, ask: &str) -> SidebarTokens {
    SidebarTokens {
        need_since: Some(need_since.to_string()),
        ask: Some(ask.to_string()),
        ..SidebarTokens::default()
    }
}

/// The wait a `need_since` gives at now.
fn waited_seconds_with(need_since: &str) -> Option<f64> {
    let now_usec = NOW_SECONDS * MICROSECONDS_PER_SECOND;
    waited_seconds_from_tokens(&tokens_with(need_since, ""), now_usec)
}

/// A question's wait counts from its `need_since`, from a little after now to a week before it.
#[test]
fn a_questions_wait_counts_from_its_need_since() {
    assert_eq!(waited_seconds_with("1796199100"), Some(900.0));
    assert_eq!(waited_seconds_with("1796200120"), Some(0.0));
    assert_eq!(waited_seconds_with("1796200121"), None);
    assert_eq!(waited_seconds_with("1795595200"), Some(604_800.0));
    assert_eq!(waited_seconds_with("1795595199"), None);
    assert_eq!(waited_seconds_with("soon"), None);
}

/// An ask is published without its marker, and only while its pane carries the question's
/// `need_since`.
#[test]
fn an_ask_is_published_with_its_question() {
    let ask_of = |need_since, ask| published_ask(&tokens_with(need_since, ask));
    assert_eq!(
        ask_of("1", "▸ Pick A or B?").as_deref(),
        Some("Pick A or B?")
    );
    assert_eq!(ask_of("", "▸ Pick A or B?"), None);
    assert_eq!(ask_of("1", "▸ "), None);
}

/// A text over the longest is cut to end with the mark, counted in characters.
#[test]
fn a_long_text_is_cut_to_the_longest() {
    let longest_text = "\u{1f600}".repeat(SHORT_TEXT_MAX_CHARS);
    assert_eq!(guarded_short_text(&longest_text), longest_text);
    let cut_text = guarded_short_text(&format!("{longest_text}a"));
    assert_eq!(cut_text.chars().count(), SHORT_TEXT_MAX_CHARS);
    assert!(cut_text.ends_with(CUT_MARK));
}
