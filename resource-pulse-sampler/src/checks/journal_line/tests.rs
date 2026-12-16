use super::*;

/// A journal line of these columns, joined by tabs.
fn line_of(columns: &[&str]) -> String {
    columns.join("\t")
}

/// An `ended` line of a gate before its `repository` column: fifteen columns, `detail` last.
fn ended_line(time: &str, run_seconds: &str) -> String {
    line_of(&[
        time,
        "ended",
        "heavy",
        "npm test",
        "web",
        "4100",
        "1536",
        "12.000",
        "",
        "0",
        "yes",
        run_seconds,
        "812",
        "0",
        "beside=1",
    ])
}

#[test]
fn a_start_line_gives_its_time_and_pid() {
    let line = line_of(&[
        "2025-12-13T18:20:00+0000",
        "started",
        "heavy",
        "npm test",
        "web",
        "4100",
        "1536",
        "3.250",
        "turn",
        "",
        "yes",
        "",
        "",
        "",
        "",
    ]);
    assert_eq!(
        parse_journal_line(&line),
        Some(JournalEntry::Started {
            time_usec: 1_765_650_000_000_000,
            pid: 4100
        })
    );
}

#[test]
fn an_end_line_gives_its_time_pid_run_and_label() {
    assert_eq!(
        parse_journal_line(&ended_line("2025-12-13T18:20:00+0000", "38.353")),
        Some(JournalEntry::Ended {
            time_usec: 1_765_650_000_000_000,
            pid: 4100,
            run_usec: 38_353_000,
            label: "npm test".to_string(),
        })
    );
}

#[test]
fn every_end_event_of_a_run_ends_it() {
    for event in ["ended", "run-limit", "starved", "oom-kill", "interrupted"] {
        let line = ended_line("2025-12-13T18:20:00+0000", "1.000").replacen("ended", event, 1);
        assert!(
            matches!(parse_journal_line(&line), Some(JournalEntry::Ended { .. })),
            "{event}"
        );
    }
}

#[test]
fn a_call_interrupted_while_it_waited_ended_no_run() {
    let line = line_of(&[
        "2025-12-13T18:20:00+0000",
        "interrupted",
        "heavy",
        "npm test",
        "web",
        "4100",
        "1536",
        "3.250",
        "turn",
        "130",
    ]);
    assert_eq!(parse_journal_line(&line), None);
}

#[test]
fn other_events_say_nothing_of_a_run() {
    for event in ["gave-up", "nested", "stale-admission", "lost"] {
        let line = ended_line("2025-12-13T18:20:00+0000", "1.000").replacen("ended", event, 1);
        assert_eq!(parse_journal_line(&line), None, "{event}");
    }
}

#[test]
fn a_line_with_a_repository_after_detail_is_read_as_this_machines() {
    let fifteen_column_line = ended_line("2025-12-13T18:20:00+0000", "1.000");
    let expected = parse_journal_line(&fifteen_column_line);
    assert!(expected.is_some());
    for repository in ["owner/name", "/home/user/scratch"] {
        let sixteen_column_line = format!("{fifteen_column_line}\t{repository}");
        assert_eq!(
            parse_journal_line(&sixteen_column_line),
            expected,
            "{repository}"
        );
    }
}

#[test]
fn columns_after_the_ones_read_are_ignored() {
    let fifteen_column_line = ended_line("2025-12-13T18:20:00+0000", "1.000");
    let longer_line = format!("{fifteen_column_line}\towner/name\ta later column\t");
    assert_eq!(
        parse_journal_line(&longer_line),
        parse_journal_line(&fifteen_column_line)
    );
}

#[test]
fn a_line_not_of_the_gate_shape_says_nothing() {
    assert_eq!(parse_journal_line(""), None);
    assert_eq!(parse_journal_line(&ended_line("yesterday", "1.000")), None);
    assert_eq!(
        parse_journal_line(&ended_line("2025-12-13T18:20:00+0000", "")),
        None
    );
    assert_eq!(
        parse_journal_line(&ended_line("2025-12-13T18:20:00+0000", "1.2x")),
        None
    );
}

#[test]
fn run_seconds_keep_six_decimals() {
    assert_eq!(decimal_seconds_usec("0.531"), Some(531_000));
    assert_eq!(decimal_seconds_usec("7"), Some(7_000_000));
    assert_eq!(decimal_seconds_usec("1.1234567"), Some(1_123_456));
    assert_eq!(decimal_seconds_usec(".5"), None);
}

#[test]
fn the_time_column_is_read_with_its_offset() {
    assert_eq!(
        journal_time_usec("2026-12-13T21:03:32+0200"),
        Some(1_797_188_612_000_000)
    );
    assert_eq!(
        journal_time_usec("2024-02-29T23:59:59-0530"),
        Some(1_709_270_999_000_000)
    );
    assert_eq!(journal_time_usec("1970-01-01T00:00:00+0000"), Some(0));
    assert_eq!(journal_time_usec("1970-01-01T00:00:00+0100"), None);
    assert_eq!(journal_time_usec("2026-13-13T21:03:32+0200"), None);
    assert_eq!(journal_time_usec("2026-12-13T24:03:32+0200"), None);
    assert_eq!(journal_time_usec("2026-12-13 21:03:32+0200"), None);
    assert_eq!(journal_time_usec("2026-12-13T21:03:32+02:00"), None);
}
