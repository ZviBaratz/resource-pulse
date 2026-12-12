use super::*;

/// An agent with these ids and nothing else.
fn agent_of(pane_id: Option<&str>, session_id: Option<&str>) -> ClaudeAgent {
    ClaudeAgent {
        pane_id: pane_id.map(str::to_string),
        workspace_id: None,
        session_id: session_id.map(str::to_string),
        state: SessionState::Idle,
        cwd: None,
        tokens: SidebarTokens::default(),
    }
}

/// A session's key pairs its pane and its session, so that one id never reads as another's halves.
#[test]
fn a_sessions_key_pairs_its_pane_and_its_session() {
    let key_of = |pane_id, session_id| session_key_of(&agent_of(pane_id, session_id));
    assert_eq!(key_of(Some("p"), Some("s")), r#"["p","s"]"#);
    assert_eq!(key_of(Some("p"), None), r#"["p",null]"#);
    assert_ne!(
        key_of(Some(r#"a","b"#), Some("c")),
        key_of(Some("a"), Some(r#"b","c"#))
    );
}

/// A row is named by its workspace, then its directory, and by neither as redacted.
#[test]
fn a_row_is_named_by_its_workspace_then_its_directory() {
    assert_eq!(display_name_of_session(Some("L"), Some("/x/y")), "L");
    assert_eq!(display_name_of_session(Some(""), Some("/x/y/")), "y");
    assert_eq!(
        display_name_of_session(None, Some("/")),
        COCKPIT_REDACTED_NAME
    );
    assert_eq!(display_name_of_session(None, None), COCKPIT_REDACTED_NAME);
}

/// The percent read is the first number a percent sign follows, its fraction with it.
#[test]
fn the_percent_is_the_first_number_a_percent_sign_follows() {
    let cases = [
        ("▅ 62%", Some(62.0)),
        ("12.5 %", Some(12.5)),
        ("1.2.5%", Some(2.5)),
        ("1 2%", Some(2.0)),
        ("5.%", None),
        ("62", None),
        ("%", None),
        ("", None),
    ];
    for (text, expected_percent) in cases {
        assert_eq!(first_percent_in(text), expected_percent, "{text:?}");
    }
}
