use super::super::json_fields::parse_json_object;
use super::*;

/// The snapshot a JSON text gives.
fn snapshot_of(text: &str) -> HerdrSnapshot {
    parse_json_object(text).unwrap()
}

/// Claude's agents are kept with what the rows read, in order, and any other agent is dropped.
#[test]
fn only_claudes_agents_are_kept_with_what_the_rows_read() {
    let snapshot = snapshot_of(
        r#"{"agents":[
            {"agent":"codex","pane_id":"p_1"},
            {"agent":"claude","agent_session":{"value":"s","kind":"id"},"agent_status":"done",
             "cwd":"/srv","pane_id":"p_2","workspace_id":"w","terminal_title":"t",
             "tokens":{"acct":"a","ctx_ok":"1%","ctx_warn":"2%","ctx_crit":"3%","need_since":"4",
                       "ask":"b","mdl":"m"}},
            {"agent":"claude"}
        ]}"#,
    );
    let text = |text: &str| Some(text.to_string());
    let full_agent = ClaudeAgent {
        pane_id: text("p_2"),
        workspace_id: text("w"),
        session_id: text("s"),
        state: SessionState::Done,
        cwd: text("/srv"),
        tokens: SidebarTokens {
            account: text("a"),
            context_ok: text("1%"),
            context_warning: text("2%"),
            context_critical: text("3%"),
            need_since: text("4"),
            ask: text("b"),
        },
    };
    let bare_agent = ClaudeAgent {
        pane_id: None,
        workspace_id: None,
        session_id: None,
        state: SessionState::Unknown,
        cwd: None,
        tokens: SidebarTokens::default(),
    };
    assert_eq!(snapshot.claude_agents, [full_agent, bare_agent]);
}

/// A workspace is named when the snapshot gives both its id and its label, and the last one of an
/// id stands.
#[test]
fn a_workspace_is_named_by_its_id() {
    let snapshot = snapshot_of(
        r#"{"workspaces":[{"workspace_id":"w","label":"first"},{"workspace_id":"v"},{"label":"L"},
            {"workspace_id":"w","label":"last"}]}"#,
    );
    let expected = HashMap::from([("w".to_string(), "last".to_string())]);
    assert_eq!(snapshot.workspace_labels_by_id, expected);
    assert_eq!(snapshot.claude_agents, []);
}
