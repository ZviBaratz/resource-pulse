use super::super::json_fields::parse_json_object;
use super::*;

/// The source of a desk of panes `a`, `b`, `c` and `d`, each named after itself, with this memory.
fn source_with_memory(memory_bytes_by_pane_id: &[(&str, f64)]) -> SessionsSource {
    let agents: Vec<String> = ["d", "c", "b", "a"]
        .iter()
        .map(|name| format!(r#"{{"agent":"claude","pane_id":"{name}","cwd":"/x/{name}"}}"#))
        .collect();
    let snapshot_text = format!(r#"{{"agents":[{}]}}"#, agents.join(","));
    let facts = SessionFacts {
        memory_bytes_by_pane_id: memory_bytes_by_pane_id
            .iter()
            .map(|(pane_id, memory_bytes)| (pane_id.to_string(), *memory_bytes))
            .collect(),
        ..SessionFacts::default()
    };
    SessionsSource::of_inputs(&SessionsInputs {
        snapshot: &parse_json_object(&snapshot_text).unwrap(),
        session_file_by_session_id: &HashMap::new(),
        facts: &facts,
        state_history: &SessionStateHistory::new(),
        now_usec: 0,
        sampled_at_usec: 0,
        interval_seconds: 5,
    })
}

/// Rows come by memory, the largest first, then those whose memory is not known, ties by name; the
/// total is of what is known.
#[test]
fn rows_come_by_memory_then_by_name() {
    let source = source_with_memory(&[("b", 5.0), ("c", 7.0)]);
    let names: Vec<&str> = source.rows.iter().map(|row| row.name.as_str()).collect();
    assert_eq!(names, ["c", "b", "a", "d"]);
    assert_eq!(source.total_memory_bytes, Some(12.0));
    assert_eq!(source.count_of(SessionState::Unknown), 4);
    assert_eq!(source.waiting_count(), 0);
}

/// Memory that is no count of bytes is not known, and not added.
#[test]
fn memory_that_is_no_count_is_not_known() {
    let source = source_with_memory(&[("a", -1.0), ("b", f64::INFINITY), ("c", 0.0)]);
    let memory_by_row: Vec<Option<f64>> = source.rows.iter().map(|row| row.memory_bytes).collect();
    assert_eq!(memory_by_row, [Some(0.0), None, None, None]);
    assert_eq!(source.total_memory_bytes, Some(0.0));
}
