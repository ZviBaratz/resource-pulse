use super::*;

/// A source of one row with this id and workspace id.
fn source_of_row(id: &str, workspace_id: &str) -> SessionsSource {
    let row = SessionRow {
        id: id.to_string(),
        name: "n".to_string(),
        state: SessionState::Blocked,
        idle_seconds: Some(5.0),
        is_idle_from_process_age: false,
        memory_bytes: Some(1024.5),
        workspace_id: Some(workspace_id.to_string()),
        pane_id: None,
        account: None,
        context_percent: Some(f64::INFINITY),
        state_history: Some("wb".to_string()),
        is_waiting_on_you: true,
        waited_seconds: Some(MAX_SAFE_INTEGER + 1.0),
        ask: None,
        waiting_for: Some("input needed".to_string()),
        process_id: None,
    };
    SessionsSource {
        rows: vec![row],
        total_memory_bytes: Some(1e21),
        ..SessionsSource::without_herdr(7, 5)
    }
}

/// Every field is written in the reader's order, and a number no reader takes as `null`.
#[test]
fn every_field_is_written_in_the_readers_order() {
    assert_eq!(
        sessions_source_text(&source_of_row("w:p", "w")),
        concat!(
            r#"{"sampledAtUsec":7,"intervalSeconds":5,"herdrRunning":false,"totalMemoryBytes":1e+21,"#,
            r#""counts":{"working":0,"blocked":1,"idle":0,"done":0,"unknown":0},"waitingCount":1,"#,
            r#""rows":[{"id":"w:p","name":"n","state":"blocked","idleSeconds":5,"#,
            r#""idleFromProcessAge":false,"memoryBytes":1024.5,"workspaceId":"w","paneId":null,"#,
            r#""account":null,"contextPercent":null,"stateHistory":"wb","isWaitingOnYou":true,"#,
            r#""waitedSeconds":null,"ask":null,"waitingFor":"input needed"}]}"#
        )
    );
}

/// A row nothing can be opened by is counted and not written, and an id too long is `null`.
#[test]
fn an_id_out_of_bounds_is_not_written() {
    let longest_row_id = "i".repeat(COCKPIT_SESSION_ID_MAX_CHARS);
    let too_long_workspace_id = "w".repeat(COCKPIT_ID_MAX_CHARS + 1);
    let text = sessions_source_text(&source_of_row(&longest_row_id, &too_long_workspace_id));
    assert!(text.contains(&longest_row_id));
    assert!(text.contains(r#""workspaceId":null"#));
    for id in ["", &format!("{longest_row_id}i")] {
        let text = sessions_source_text(&source_of_row(id, "w"));
        assert!(text.contains(r#""blocked":1"#) && text.ends_with(r#""rows":[]}"#));
    }
}

#[test]
fn the_text_without_its_sample_time_starts_at_the_next_field() {
    let text = sessions_source_text(&source_of_row("w:p", "w"));
    let (sample_time_field, _) = text.split_once(',').unwrap();
    assert!(
        sample_time_field.starts_with("{\"sampledAtUsec\":"),
        "{text}"
    );
    let compared_text = text_without_sample_time(&text);
    assert!(compared_text.starts_with("\"intervalSeconds\":"), "{text}");
    assert!(text.ends_with(compared_text), "{text}");
}
