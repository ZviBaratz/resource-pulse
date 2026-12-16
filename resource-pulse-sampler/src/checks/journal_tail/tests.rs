use std::fs::OpenOptions;
use std::io::Write;

use super::super::gate_files::RealGateFiles;
use super::super::test_support::TestRoot;
use super::*;

/// 2025-12-13T18:20:00Z, a minute's start; now is thirty seconds after it.
const MINUTE_USEC: u64 = 1_765_650_000_000_000;
const NOW_USEC: u64 = MINUTE_USEC + 30_000_000;
/// Where the journal is, under a fixture root.
const JOURNAL_RELATIVE_PATH: &str = "state/checks/journal.tsv";

/// The journal's time `seconds_before` the minute of now starts, in UTC.
fn time_text(seconds_before: u64) -> String {
    let seconds = MINUTE_USEC / 1_000_000 - seconds_before;
    let days = seconds / 86_400;
    // 2025-12-13 is day 20435 after 1970-01-01; the rows stay within two days of it.
    let date = match days {
        20_434 => "2025-12-12",
        20_435 => "2025-12-13",
        _ => panic!("no date for day {days}"),
    };
    let in_day = seconds % 86_400;
    format!(
        "{date}T{:02}:{:02}:{:02}+0000",
        in_day / 3600,
        in_day % 3600 / 60,
        in_day % 60
    )
}

/// A start line of `pid`, `seconds_before` the minute of now.
fn started(seconds_before: u64, pid: u32) -> String {
    format!(
        "{}\tstarted\theavy\tcheck {pid}\tweb\t{pid}\t1536\t1.000\t\t\tyes\t\t\t\t\n",
        time_text(seconds_before)
    )
}

/// An end line of `pid`, that ran `run_seconds`, `seconds_before` the minute of now.
fn ended(seconds_before: u64, pid: u32, run_seconds: u64) -> String {
    format!(
        "{}\tended\theavy\tcheck {pid}\tweb\t{pid}\t1536\t1.000\t\t0\tyes\t{run_seconds}.000\t800\t0\t\n",
        time_text(seconds_before)
    )
}

/// Appends `text` to the journal.
fn append(root: &TestRoot, text: &str) {
    let path = root.path.join(JOURNAL_RELATIVE_PATH);
    let mut journal = OpenOptions::new()
        .append(true)
        .create(true)
        .open(path)
        .unwrap();
    journal.write_all(text.as_bytes()).unwrap();
}

/// A tail that has read the journal under `root` at now.
fn read_tail(root: &TestRoot, tail: &mut JournalTail) {
    tail.read(&RealGateFiles, &root.gate_paths().journal_path, NOW_USEC)
        .unwrap();
}

#[test]
fn the_first_read_keeps_the_hours_ended_runs_and_the_latest() {
    let root = TestRoot::new();
    root.write(JOURNAL_RELATIVE_PATH, "");
    append(
        &root,
        &format!("{}{}", started(7300, 11), ended(7200, 11, 100)),
    );
    append(
        &root,
        &format!("{}{}", started(600, 12), ended(300, 12, 290)),
    );
    append(&root, &ended(120, 13, 30));
    let mut tail = JournalTail::new();
    read_tail(&root, &mut tail);
    assert_eq!(
        tail.ended_spans(),
        &[
            RunSpan {
                start_usec: MINUTE_USEC - 600_000_000,
                end_usec: Some(MINUTE_USEC - 300_000_000)
            },
            RunSpan {
                start_usec: MINUTE_USEC - 150_000_000,
                end_usec: Some(MINUTE_USEC - 120_000_000)
            },
        ]
    );
    assert_eq!(
        tail.latest(),
        Some(&LatestCheck {
            label: "check 13".to_string(),
            ended_at_usec: MINUTE_USEC - 120_000_000
        })
    );
}

#[test]
fn a_later_read_takes_the_lines_written_since_and_waits_for_a_line_to_end() {
    let root = TestRoot::new();
    root.write(JOURNAL_RELATIVE_PATH, &started(600, 12));
    let mut tail = JournalTail::new();
    read_tail(&root, &mut tail);
    assert!(tail.ended_spans().is_empty());
    let end_line = ended(300, 12, 290);
    let (first_part, second_part) = end_line.split_at(20);
    append(&root, first_part);
    read_tail(&root, &mut tail);
    assert!(tail.ended_spans().is_empty());
    append(&root, second_part);
    read_tail(&root, &mut tail);
    assert_eq!(
        tail.ended_spans(),
        &[RunSpan {
            start_usec: MINUTE_USEC - 600_000_000,
            end_usec: Some(MINUTE_USEC - 300_000_000)
        }]
    );
}

#[test]
fn a_journal_replaced_or_cut_short_is_read_from_its_end_again() {
    let root = TestRoot::new();
    root.write(
        JOURNAL_RELATIVE_PATH,
        &format!("{}{}", started(600, 12), ended(300, 12, 290)),
    );
    let mut tail = JournalTail::new();
    read_tail(&root, &mut tail);
    assert_eq!(tail.ended_spans().len(), 1);
    let journal_path = root.path.join(JOURNAL_RELATIVE_PATH);
    let replacement_path = root.path.join("state/checks/journal.new");
    std::fs::write(&replacement_path, ended(60, 14, 10)).unwrap();
    std::fs::rename(&replacement_path, &journal_path).unwrap();
    read_tail(&root, &mut tail);
    assert_eq!(tail.ended_spans().len(), 1);
    assert_eq!(tail.latest().unwrap().label, "check 14");
}

#[test]
fn lines_with_a_repository_after_detail_are_read() {
    let root = TestRoot::new();
    let older_gate_end = ended(300, 12, 290);
    let newer_gate_end = ended(200, 15, 100).replace('\n', "\towner/name\n");
    root.write(
        JOURNAL_RELATIVE_PATH,
        &format!("{older_gate_end}{newer_gate_end}"),
    );
    let mut tail = JournalTail::new();
    read_tail(&root, &mut tail);
    assert_eq!(tail.ended_spans().len(), 2);
    assert_eq!(tail.latest().unwrap().label, "check 15");
}

#[test]
fn no_journal_is_no_runs() {
    let root = TestRoot::new();
    let mut tail = JournalTail::new();
    read_tail(&root, &mut tail);
    assert!(tail.ended_spans().is_empty());
    assert_eq!(tail.latest(), None);
}

#[test]
fn a_last_end_past_the_first_read_back_is_found_in_the_second() {
    let root = TestRoot::new();
    let mut text = ended(5000, 16, 10);
    // Lines that end no run, enough to fill the first read back twice.
    let filler = started(4000, 17);
    while text.len() < 2 * FIRST_READ_BACK_BYTES as usize {
        text.push_str(&filler);
    }
    root.write(JOURNAL_RELATIVE_PATH, &text);
    let mut tail = JournalTail::new();
    read_tail(&root, &mut tail);
    assert_eq!(tail.latest().unwrap().label, "check 16");
    assert!(tail.ended_spans().is_empty());
}
