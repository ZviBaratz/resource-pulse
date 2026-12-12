//! What the sessions' rows read through in place of the machine: files made of tables and a herdr
//! that answers from its own, each recording what it is asked. A row holds the same fake as the code
//! it runs, and changes what exists between samples. Compiled for tests only.

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;
use std::time::Duration;

use serde_json::{json, Map, Value};

use super::herdr_protocol::{result_from_reply_line, HerdrErrorCode, HerdrFailure};
use super::json_fields::ObjectFields;
use super::ports::{HerdrRequester, SessionFileReader, SessionReadFailure};
use crate::ports::ReadFailure;

/// The home directory of the rows.
pub(super) const FAKE_HOME: &str = "/home/tester";
/// Where that home's session files are.
pub(super) const FAKE_SESSIONS_FOLDER: &str = "/home/tester/.claude/sessions";
/// The id of every request the fake herdr answers.
const FAKE_REQUEST_ID: &str = "cockpit:1";

/// What was asked of the fake files, in order.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct FileWork {
    /// The files opened.
    pub read: Vec<String>,
    /// The files stat'ed.
    pub stat: Vec<String>,
    /// The directories listed.
    pub listed: Vec<String>,
}

/// A file system made of tables by path.
#[derive(Default)]
pub(super) struct FakeFiles {
    text_by_path: RefCell<HashMap<String, String>>,
    modified_usec_by_path: RefCell<HashMap<String, u64>>,
    entry_names_by_directory: RefCell<HashMap<String, Vec<String>>>,
    /// The directories that are there and cannot be listed, with what says why.
    listing_failure_by_directory: RefCell<HashMap<String, String>>,
    work: RefCell<FileWork>,
}

impl FakeFiles {
    /// Gives a file this text.
    pub fn write(&self, path: impl Into<String>, text: impl Into<String>) {
        self.text_by_path
            .borrow_mut()
            .insert(path.into(), text.into());
    }

    /// Gives a file this modification time, which a stat reads.
    pub fn set_modified(&self, path: impl Into<String>, modified_usec: u64) {
        self.modified_usec_by_path
            .borrow_mut()
            .insert(path.into(), modified_usec);
    }

    /// Takes a file's text and modification time away.
    pub fn remove(&self, path: &str) {
        self.text_by_path.borrow_mut().remove(path);
        self.modified_usec_by_path.borrow_mut().remove(path);
    }

    /// Moves what a stat of one path finds to another.
    pub fn move_modified(&self, from_path: &str, to_path: &str) {
        let modified_usec = self.modified_usec_by_path.borrow_mut().remove(from_path);
        self.set_modified(to_path, modified_usec.unwrap());
    }

    /// Gives a directory these entries.
    pub fn set_entries(&self, directory: &str, entry_names: &[&str]) {
        let entry_names = entry_names.iter().map(|name| name.to_string()).collect();
        self.entry_names_by_directory
            .borrow_mut()
            .insert(directory.to_string(), entry_names);
    }

    /// Adds an entry to a directory, unless it has it.
    pub fn add_entry(&self, directory: &str, entry_name: String) {
        let mut entry_names_by_directory = self.entry_names_by_directory.borrow_mut();
        let entry_names = entry_names_by_directory
            .entry(directory.to_string())
            .or_default();
        if !entry_names.contains(&entry_name) {
            entry_names.push(entry_name);
        }
    }

    /// Takes a directory away.
    pub fn remove_directory(&self, directory: &str) {
        self.entry_names_by_directory.borrow_mut().remove(directory);
    }

    /// Has a directory refuse to be listed, for this reason.
    pub fn refuse_listing(&self, directory: &str, reason: &str) {
        self.listing_failure_by_directory
            .borrow_mut()
            .insert(directory.to_string(), reason.to_string());
    }

    /// What was asked since the last call.
    pub fn take_work(&self) -> FileWork {
        self.work.take()
    }
}

impl SessionFileReader for Rc<FakeFiles> {
    fn read_to_text(&self, path: &Path) -> Result<String, SessionReadFailure> {
        let path = path.to_str().unwrap();
        self.work.borrow_mut().read.push(path.to_string());
        let text = self.text_by_path.borrow().get(path).cloned();
        text.ok_or(SessionReadFailure::Unreadable(ReadFailure::NotFound))
    }

    fn entry_names(&self, directory_path: &Path) -> Result<Vec<String>, ReadFailure> {
        let directory = directory_path.to_str().unwrap();
        self.work.borrow_mut().listed.push(directory.to_string());
        if let Some(reason) = self.listing_failure_by_directory.borrow().get(directory) {
            return Err(ReadFailure::Other(reason.clone()));
        }
        let entry_names = self
            .entry_names_by_directory
            .borrow()
            .get(directory)
            .cloned();
        entry_names.ok_or(ReadFailure::NotFound)
    }

    fn modified_usec(&self, path: &Path) -> Option<u64> {
        let path = path.to_str().unwrap();
        self.work.borrow_mut().stat.push(path.to_string());
        self.modified_usec_by_path.borrow().get(path).copied()
    }
}

/// A herdr that answers from its tables, through the reader of its real replies.
pub(super) struct FakeHerdr {
    /// The text of `session.snapshot`'s `snapshot`.
    pub snapshot_text: RefCell<String>,
    /// How `session.snapshot` fails; `None` while it answers.
    pub snapshot_failure: RefCell<Option<HerdrErrorCode>>,
    /// The `process_info` of each pane; herdr knows no other.
    pub process_info_by_pane_id: RefCell<HashMap<String, Value>>,
    /// How `pane.process_info` fails; `None` while it answers.
    pub process_info_failure: RefCell<Option<HerdrErrorCode>>,
    /// What either failure says.
    pub failure_message: RefCell<String>,
    requests: RefCell<Vec<(String, Option<String>)>>,
}

impl Default for FakeHerdr {
    /// A herdr that knows no pane, and fails nothing.
    fn default() -> Self {
        Self {
            snapshot_text: RefCell::default(),
            snapshot_failure: RefCell::default(),
            process_info_by_pane_id: RefCell::default(),
            process_info_failure: RefCell::default(),
            failure_message: RefCell::new("made to fail".to_string()),
            requests: RefCell::default(),
        }
    }
}

impl FakeHerdr {
    /// The method of each request since the last call, with the pane it names, in order.
    pub fn take_requests(&self) -> Vec<(String, Option<String>)> {
        self.requests.take()
    }

    /// The `result` of a request, as text, or the error herdr answers with.
    fn reply_text(&self, method: &str, pane_id: Option<&str>) -> String {
        let result_text = match (method, pane_id) {
            ("session.snapshot", None) => {
                let snapshot_text = self.snapshot_text.borrow();
                Some(format!(
                    r#"{{"type":"session_snapshot","snapshot":{snapshot_text}}}"#
                ))
            }
            ("pane.process_info", Some(pane_id)) => {
                let process_infos = self.process_info_by_pane_id.borrow();
                let process_info = process_infos.get(pane_id);
                process_info.map(|process_info| {
                    json!({"type": "pane_process_info", "process_info": process_info}).to_string()
                })
            }
            _ => panic!("no such request of herdr's: {method} {pane_id:?}"),
        };
        match result_text {
            Some(result_text) => {
                format!(r#"{{"id":"{FAKE_REQUEST_ID}","result":{result_text}}}"#)
            }
            None => json!({
                "id": FAKE_REQUEST_ID,
                "error": {"code": "pane_not_found", "message": "pane not found"},
            })
            .to_string(),
        }
    }
}

impl HerdrRequester for Rc<FakeHerdr> {
    fn request<Reply: ObjectFields>(
        &self,
        method: &str,
        params: &Map<String, Value>,
        timeout: Duration,
    ) -> Result<Reply, HerdrFailure> {
        assert_eq!(timeout, Duration::from_secs(2), "{method}");
        let pane_id = params
            .get("pane_id")
            .map(|pane_id| pane_id.as_str().unwrap().to_string());
        self.requests
            .borrow_mut()
            .push((method.to_string(), pane_id.clone()));
        let failure_code = match pane_id {
            None => *self.snapshot_failure.borrow(),
            Some(_) => *self.process_info_failure.borrow(),
        };
        if let Some(failure_code) = failure_code {
            return Err(HerdrFailure::new(
                failure_code,
                self.failure_message.borrow().clone(),
            ));
        }
        let reply_text = self.reply_text(method, pane_id.as_deref());
        result_from_reply_line(reply_text.as_bytes(), FAKE_REQUEST_ID)
    }
}

/// The path of a Claude Code process's session file.
pub(super) fn session_file_path(pid: u32) -> String {
    format!("{FAKE_SESSIONS_FOLDER}/{pid}.json")
}

/// The path of a process's stat line.
pub(super) fn stat_path(pid: u32) -> String {
    format!("/proc/{pid}/stat")
}

/// The path of a process's status.
pub(super) fn status_path(pid: u32) -> String {
    format!("/proc/{pid}/status")
}

/// A session file's text as Claude Code writes it: these fields, over those it always has.
pub(super) fn session_file_text(
    pid: u32,
    session_id: &str,
    start_time_ticks: u64,
    fields: Value,
) -> String {
    let mut file = json!({
        "pid": pid, "sessionId": session_id, "cwd": "/srv/project",
        "startedAt": 1_796_100_000_000_u64, "procStart": start_time_ticks.to_string(),
        "version": "2.1.337", "kind": "interactive", "name": "a session", "status": "idle",
    });
    let file_fields = file.as_object_mut().unwrap();
    file_fields.extend(fields.as_object().unwrap().clone());
    file.to_string()
}

/// What condition a process is in, as its stat line says it.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ProcessCondition {
    /// In its terminal's foreground group.
    Foreground,
    /// Stopped, its shell's group in the foreground.
    Suspended,
    /// Exited, and not reaped yet.
    Zombie,
}

/// A `/proc/<pid>/stat` line whose command holds spaces and a parenthesis, as a renamed process's
/// can. The process leads its group, as a job's leader does; its session is its shell's, `pid - 1`.
pub(super) fn stat_text(pid: u32, start_time_ticks: u64, condition: ProcessCondition) -> String {
    let shell_pid = pid - 1;
    let state = match condition {
        ProcessCondition::Foreground => 'S',
        ProcessCondition::Suspended => 'T',
        ProcessCondition::Zombie => 'Z',
    };
    let foreground_group = match condition {
        ProcessCondition::Suspended => shell_pid,
        _ => pid,
    };
    format!(
        "{pid} (claude (x) y) {state} {shell_pid} {pid} {shell_pid} 34816 {foreground_group} \
         4194560 100 0 0 0 50 10 0 0 20 0 12 0 {start_time_ticks} 1000000 2000\n"
    )
}

/// A `/proc/<pid>/status` text, with its memory in kibibytes.
pub(super) fn status_text(resident_kib: u64, swapped_kib: u64) -> String {
    format!("Name:\tclaude\nVmRSS:\t {resident_kib} kB\nVmSwap:\t {swapped_kib} kB\nThreads:\t12\n")
}
