//! The rows of the extension's `gnome-shell/tests/claudeSessionFiles.test.js` on the files as they
//! are kept, on made-up files.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use serde_json::{json, Value};

use super::*;
use crate::constants::ERROR_LOG_REPEAT_INTERVAL_USEC;
use crate::ports::Clock;
use crate::rate_limited_log::RateLimitedLog;
use crate::sessions::test_fakes::{
    session_file_path, session_file_text, stat_path, stat_text, FakeFiles, ProcessCondition,
    FAKE_HOME, FAKE_SESSIONS_FOLDER,
};
use crate::test_support::SettableClock;

const PID: u32 = 1001;
const SESSION_ID: &str = "sess-one";
const START_TICKS: u64 = 4000;
const LATER_START_TICKS: u64 = 9000;
const FIRST_MODIFIED_USEC: u64 = 1_796_200_000_000_000;
const START_MONOTONIC_USEC: u64 = 5_000_000;
/// [`PROCESS_CONFIRMATION_MAX_AGE_SECONDS`] in microseconds.
const PROCESS_CONFIRMATION_MAX_AGE_USEC: u64 = PROCESS_CONFIRMATION_MAX_AGE_SECONDS * 1_000_000;

/// The kept files of a home, over files a row changes, with the lines the journal gets of them.
struct KeptFolder {
    files: Rc<FakeFiles>,
    kept: KeptSessionFiles,
    monotonic_usec: Rc<Cell<u64>>,
    clock: SettableClock,
    error_log: RateLimitedLog,
    logged_lines: Rc<RefCell<Vec<String>>>,
}

impl KeptFolder {
    /// A folder of one idle session, whose process lives; a key file is beside it.
    fn of_one_idle_session() -> Self {
        let monotonic_usec = Rc::new(Cell::new(START_MONOTONIC_USEC));
        let logged_lines: Rc<RefCell<Vec<String>>> = Rc::default();
        let journal = Rc::clone(&logged_lines);
        let folder = Self {
            files: Rc::default(),
            kept: KeptSessionFiles::new(FAKE_HOME, PROCESS_CONFIRMATION_MAX_AGE_USEC),
            clock: SettableClock::with_fixed_label(Rc::clone(&monotonic_usec)),
            monotonic_usec,
            error_log: RateLimitedLog::new(Box::new(move |line| {
                journal.borrow_mut().push(line.to_string())
            })),
            logged_lines,
        };
        folder
            .files
            .set_entries(FAKE_SESSIONS_FOLDER, &["1001.json", "1001.abcd.key"]);
        folder.write_session(0, json!({}));
        folder.start_process(PID, START_TICKS);
        folder
    }

    /// Writes the session's file with these fields, at the first time and `write_number` after.
    fn write_session(&self, write_number: u64, fields: Value) {
        let text = session_file_text(PID, SESSION_ID, START_TICKS, fields);
        self.write_text(write_number, &text);
    }

    /// Writes a text in the session's file, at the first time and `write_number` after.
    fn write_text(&self, write_number: u64, text: &str) {
        self.files.write(session_file_path(PID), text);
        let modified_usec = FIRST_MODIFIED_USEC + write_number;
        self.files
            .set_modified(session_file_path(PID), modified_usec);
    }

    /// Has a pid name a process of this start.
    fn start_process(&self, pid: u32, start_time_ticks: u64) {
        let stat = stat_text(pid, start_time_ticks, ProcessCondition::Foreground);
        self.files.write(stat_path(pid), stat);
    }

    /// Brings the kept files up to date.
    fn refresh(&mut self) {
        let (error_log, clock) = (&mut self.error_log, &self.clock);
        self.kept.refresh(&self.files, &mut |line, template_key| {
            error_log.log(clock, line, template_key)
        });
    }

    /// Brings them up to date so long after the last time that the journal's limit holds no line
    /// back.
    fn refresh_after_the_logs_interval(&mut self) {
        self.pass_usec(ERROR_LOG_REPEAT_INTERVAL_USEC);
        self.refresh();
    }

    /// Moves the clock on.
    fn pass_usec(&self, usec: u64) {
        self.monotonic_usec.set(self.monotonic_usec.get() + usec);
    }

    /// Notes a read of the session's process at this time.
    fn note_process_read(&mut self, was_read: bool) {
        self.kept
            .note_process_read(PID, was_read, self.clock.monotonic_usec());
    }

    /// The file of a session whose process lives.
    fn live_file_of(&mut self, session_id: &str) -> Option<ClaudeSessionFile> {
        let processes = ProcessReader {
            files: &self.files,
            fs_root: Path::new("/"),
        };
        self.kept
            .live_files_of(&[session_id], &processes, self.clock.monotonic_usec())
            .remove(session_id)
    }

    /// The status of the one session, while its file is believed.
    fn status(&mut self) -> Option<String> {
        self.live_file_of(SESSION_ID).map(|file| file.status)
    }

    /// How many times its process was looked at since the last look at the reads.
    fn take_process_check_count(&self) -> usize {
        let read_paths = self.files.take_work().read;
        let is_check = |path: &&String| path.starts_with("/proc/");
        read_paths.iter().filter(is_check).count()
    }
}

/// The folder is listed and its session files stat'ed at each refresh; a file is read again only
/// once its modification time changed, and a key file is neither stat'ed nor read.
#[test]
fn a_file_is_read_again_only_once_its_modification_time_changed() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    folder.refresh();
    let work = folder.files.take_work();
    let path = session_file_path(PID);
    assert_eq!(work.listed, [FAKE_SESSIONS_FOLDER, FAKE_SESSIONS_FOLDER]);
    assert_eq!(work.stat, [path.as_str(), path.as_str()]);
    assert_eq!(work.read, [path.as_str()]);
    folder.write_session(1, json!({"status": "busy"}));
    folder.refresh();
    assert_eq!(folder.files.take_work().read, [path]);
    assert_eq!(folder.status().as_deref(), Some("busy"));
}

/// A session its process left for another is forgotten, and so is a file gone from the folder.
#[test]
fn a_file_gone_is_forgotten_and_so_is_a_session_its_process_left() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    folder.write_session(1, json!({"sessionId": "sess-cleared"}));
    folder.refresh();
    assert_eq!(folder.live_file_of(SESSION_ID), None);
    assert!(folder.live_file_of("sess-cleared").is_some());
    folder.files.set_entries(FAKE_SESSIONS_FOLDER, &[]);
    folder.refresh();
    assert_eq!(folder.live_file_of("sess-cleared"), None);
}

/// A file removed between the listing that names it and its stat is forgotten.
#[test]
fn a_file_removed_after_the_listing_is_forgotten() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    assert!(folder.status().is_some());
    folder.files.remove(&session_file_path(PID));
    folder.refresh();
    assert_eq!(folder.status(), None);
}

/// A file caught half written keeps its last reading, and is read again at the next refresh though
/// its time is the same; nothing is logged.
#[test]
fn a_file_caught_half_written_keeps_its_last_reading() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    folder.write_text(1, r#"{"pid":1001,"sess"#);
    folder.refresh();
    assert_eq!(folder.status().as_deref(), Some("idle"));
    folder.write_session(1, json!({"status": "busy"}));
    folder.refresh();
    assert_eq!(folder.status().as_deref(), Some("busy"));
    assert!(folder.logged_lines.borrow().is_empty());
}

/// A file that still says nothing at the second read is dropped, logged once, and not read again
/// until it changes.
#[test]
fn a_file_that_says_nothing_twice_is_dropped_and_logged_once() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    folder.files.take_work();
    folder.write_text(1, r#"{"format":"another"}"#);
    for _ in 0..4 {
        folder.refresh_after_the_logs_interval();
    }
    assert_eq!(folder.files.take_work().read.len(), 2);
    assert_eq!(folder.status(), None);
    assert_eq!(
        *folder.logged_lines.borrow(),
        [
            "resource-pulse: sessions: a Claude Code session file says nothing this version reads: \
          /home/tester/.claude/sessions/1001.json"
        ]
    );
}

/// A file written again before each refresh, saying nothing each time, is dropped and logged at the
/// second.
#[test]
fn a_file_rewritten_with_nothing_each_time_is_dropped_at_the_second() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    let status_by_refresh = [1, 2, 3].map(|write_number| {
        folder.write_text(write_number, r#"{"format":"another"}"#);
        folder.refresh();
        folder.status()
    });
    assert_eq!(status_by_refresh, [Some("idle".to_string()), None, None]);
    assert_eq!(folder.logged_lines.borrow().len(), 1);
}

/// A missing folder is no session at all, logged once each time it goes missing.
#[test]
fn a_missing_folder_is_logged_once_each_time_it_goes_missing() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    folder.files.remove_directory(FAKE_SESSIONS_FOLDER);
    for _ in 0..3 {
        folder.refresh_after_the_logs_interval();
    }
    assert_eq!(folder.status(), None);
    assert_eq!(folder.logged_lines.borrow().len(), 1);
    let line = folder.logged_lines.borrow()[0].clone();
    let line_start = "resource-pulse: sessions: Claude Code's session files cannot be listed";
    assert!(line.starts_with(line_start), "{line}");
    assert!(line.contains(FAKE_SESSIONS_FOLDER), "{line}");
    folder
        .files
        .set_entries(FAKE_SESSIONS_FOLDER, &["1001.json"]);
    folder.refresh();
    assert_eq!(folder.status().as_deref(), Some("idle"));
    folder.files.remove_directory(FAKE_SESSIONS_FOLDER);
    folder.refresh_after_the_logs_interval();
    assert_eq!(folder.logged_lines.borrow().len(), 2);
}

/// A folder that goes missing and, once back, may not be listed is two lines, however soon after
/// each other: they say two things.
#[test]
fn a_folder_that_fails_for_another_reason_logs_another_line() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.files.remove_directory(FAKE_SESSIONS_FOLDER);
    folder.refresh();
    folder
        .files
        .set_entries(FAKE_SESSIONS_FOLDER, &["1001.json"]);
    folder.refresh();
    folder
        .files
        .refuse_listing(FAKE_SESSIONS_FOLDER, "Permission denied");
    folder.refresh();
    let logged_lines = folder.logged_lines.borrow();
    assert_eq!(logged_lines.len(), 2);
    assert!(logged_lines[1].ends_with(": Permission denied"));
}

/// A process is checked once, and then only when no read of it was noted for
/// [`PROCESS_CONFIRMATION_MAX_AGE_SECONDS`] or such a read failed; one found gone stays gone, so its
/// file is not checked again while it says the same.
#[test]
fn a_process_is_checked_once_and_again_only_when_its_reads_stop() {
    assert_eq!(PROCESS_CONFIRMATION_MAX_AGE_SECONDS, 600);
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    folder.files.take_work();
    assert!(folder.status().is_some());
    assert!(folder.status().is_some());
    assert_eq!(folder.take_process_check_count(), 1);
    folder.pass_usec(PROCESS_CONFIRMATION_MAX_AGE_USEC - 1);
    folder.note_process_read(true);
    folder.pass_usec(PROCESS_CONFIRMATION_MAX_AGE_USEC - 1);
    assert!(folder.status().is_some());
    assert_eq!(folder.take_process_check_count(), 0);
    folder.pass_usec(1);
    assert!(folder.status().is_some());
    assert_eq!(folder.take_process_check_count(), 1);
    folder.start_process(PID, LATER_START_TICKS);
    folder.note_process_read(false);
    assert_eq!(folder.status(), None);
    assert_eq!(folder.take_process_check_count(), 1);
    folder.refresh();
    assert_eq!(folder.status(), None);
    assert_eq!(folder.take_process_check_count(), 0);
}

/// A file written again by another process of the same pid is checked against that one.
#[test]
fn a_file_rewritten_by_another_process_is_checked_against_it() {
    let mut folder = KeptFolder::of_one_idle_session();
    folder.refresh();
    assert!(folder.status().is_some());
    let later_text = session_file_text(PID, SESSION_ID, LATER_START_TICKS, json!({}));
    folder.write_text(1, &later_text);
    folder.refresh();
    // The process of that pid is still the first one.
    assert_eq!(folder.status(), None);
    folder.start_process(PID, LATER_START_TICKS);
    folder.write_text(2, &later_text);
    folder.refresh();
    let start_time_ticks = folder
        .live_file_of(SESSION_ID)
        .map(|file| file.start_time_ticks);
    assert_eq!(start_time_ticks, Some(LATER_START_TICKS));
}

/// A process is forgotten with its file, so one listed again is checked again.
#[test]
fn a_process_is_forgotten_with_its_file() {
    let mut folder = KeptFolder::of_one_idle_session();
    for entry_names in [&["1001.json"][..], &[], &["1001.json"]] {
        folder.files.set_entries(FAKE_SESSIONS_FOLDER, entry_names);
        folder.refresh();
        folder.status();
    }
    assert_eq!(folder.take_process_check_count(), 2);
}

/// Of a session's two files the one whose process lives is taken, as after a crash and a resume;
/// with both alive neither is, and both are checked again each time, since one may have exited.
#[test]
fn of_two_files_of_a_session_the_one_whose_process_lives_is_taken() {
    const RESUMED_PID: u32 = 2002;
    let mut folder = KeptFolder::of_one_idle_session();
    let resumed_text = session_file_text(RESUMED_PID, SESSION_ID, LATER_START_TICKS, json!({}));
    folder
        .files
        .write(session_file_path(RESUMED_PID), resumed_text);
    folder
        .files
        .set_modified(session_file_path(RESUMED_PID), FIRST_MODIFIED_USEC);
    folder
        .files
        .add_entry(FAKE_SESSIONS_FOLDER, format!("{RESUMED_PID}.json"));
    folder.start_process(RESUMED_PID, LATER_START_TICKS);
    folder.refresh();
    assert_eq!(folder.live_file_of(SESSION_ID), None);
    folder.files.remove(&stat_path(PID));
    let live_pid = folder.live_file_of(SESSION_ID).map(|file| file.pid);
    assert_eq!(live_pid, Some(RESUMED_PID));
}
