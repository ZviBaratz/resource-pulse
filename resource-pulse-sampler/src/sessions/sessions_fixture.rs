//! The sessions fixture (`--sessions-fixture <file>`), for the nested test harness: the sessions and
//! the focus reply of a file in place of what herdr and Claude Code's files would give, as the
//! cockpit service's fixture mode serves them (`service/cockpit.js`).
//!
//! - **The file is the cockpit service's own:** a JSON object whose `state.sources.sessions` object is
//!   the sessions source, served as the file spells it, and whose `focusReply` object answers every
//!   `FocusSession`, whatever its id. Anything else in it is the cockpit's, and not read here.
//! - **It is read through the refusing reader** ([`SessionFileReader`]), so a path that names a file
//!   that may only be stat'ed is never opened.
//! - **The program has no file watch.** At each tick the file's modification time is stat'ed, never
//!   opened; a time other than that of the reading served reads the file again. A new reading whose
//!   sessions differ from those served is a change. They are compared as JSON values, so neither
//!   whitespace nor the order of keys counts, and the sample time is compared like any other field.
//! - **A file that cannot be served** (it cannot be read, its path is refused, or it does not hold
//!   both objects) is refused at the start, where [`SessionsFixture::open`] says why. Later, the
//!   reading before is kept and the failure is said; its time is not taken as read, so the next tick
//!   reads the file again, until it serves.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::value::RawValue;
use serde_json::{Map, Value};

use super::ports::SessionFileReader;

/// What a file that can be read and does not hold both objects is said to hold.
const MALFORMED_FIXTURE_REASON: &str =
    "not a JSON object with a state.sources.sessions object and a focusReply object";

/// The keys on the way to the sessions object, and the focus reply's.
const STATE_KEY: &str = "state";
const SOURCES_KEY: &str = "sources";
const SESSIONS_KEY: &str = "sessions";
const FOCUS_REPLY_KEY: &str = "focusReply";

/// A JSON object's members by key, each kept as the file spells it.
type RawMembers = HashMap<String, Box<RawValue>>;

/// What one reading of the file gives.
#[derive(Debug, Clone, PartialEq)]
struct FixtureReading {
    /// The sessions object, as the file spells it.
    sessions_text: String,
    /// The same object, parsed, for the comparison with the next reading.
    sessions_value: Value,
    /// The focus reply object, as the file spells it.
    focus_reply_text: String,
}

/// The fixture a program serves its sessions from.
pub struct SessionsFixture {
    path: PathBuf,
    files: Box<dyn SessionFileReader>,
    reading: FixtureReading,
    /// The modification time stat'ed before the reading served was read.
    reading_modified_usec: Option<u64>,
}

impl SessionsFixture {
    /// Reads the fixture at `path` through `files`.
    ///
    /// Returns the fixture, or why the file cannot be served: the line to say before refusing to
    /// start.
    pub fn open(path: &Path, files: Box<dyn SessionFileReader>) -> Result<SessionsFixture, String> {
        let modified_usec = files.modified_usec(path);
        let reading = read_fixture(path, files.as_ref())
            .map_err(|reason| format!("cannot serve the sessions fixture: {reason}"))?;
        Ok(SessionsFixture {
            path: path.to_owned(),
            files,
            reading,
            reading_modified_usec: modified_usec,
        })
    }

    /// The sessions source served, as the file spells it.
    pub fn sessions_text(&self) -> &str {
        &self.reading.sessions_text
    }

    /// What every `FocusSession` is answered with, as the file spells it.
    pub fn focus_reply_text(&self) -> &str {
        &self.reading.focus_reply_text
    }

    /// Looks at the file, at a tick: reads it again when its modification time is not that of the
    /// reading served.
    ///
    /// Returns the new sessions text when a new reading changed the sessions; `None` when the file
    /// was not read again, or its sessions are the same (a new focus reply is taken all the same).
    /// `Err` is the line to log when it was read again and cannot be served: the reading before is
    /// kept.
    pub fn look(&mut self) -> Result<Option<&str>, String> {
        let modified_usec = self.files.modified_usec(&self.path);
        if modified_usec == self.reading_modified_usec {
            return Ok(None);
        }
        let reading = read_fixture(&self.path, self.files.as_ref()).map_err(|reason| {
            format!("the sessions fixture no longer serves, the reading before is kept: {reason}")
        })?;
        self.reading_modified_usec = modified_usec;
        let is_changed = reading.sessions_value != self.reading.sessions_value;
        self.reading = reading;
        Ok(is_changed.then_some(self.reading.sessions_text.as_str()))
    }
}

/// Reads the file and takes its two objects out; `Err` says why it cannot be served.
fn read_fixture(path: &Path, files: &dyn SessionFileReader) -> Result<FixtureReading, String> {
    let fixture_text = files
        .read_to_text(path)
        .map_err(|failure| failure.text(path))?;
    let malformed = || format!("{}: {MALFORMED_FIXTURE_REASON}", path.display());
    let fixture_members = raw_members(&fixture_text).ok_or_else(malformed)?;
    let state_members = member_members(&fixture_members, STATE_KEY).ok_or_else(malformed)?;
    let source_members = member_members(&state_members, SOURCES_KEY).ok_or_else(malformed)?;
    let sessions_text = object_member_text(&source_members, SESSIONS_KEY).ok_or_else(malformed)?;
    let focus_reply_text =
        object_member_text(&fixture_members, FOCUS_REPLY_KEY).ok_or_else(malformed)?;
    let sessions_value = serde_json::from_str(&sessions_text).map_err(|_| malformed())?;
    Ok(FixtureReading {
        sessions_text,
        sessions_value,
        focus_reply_text,
    })
}

/// The members of the JSON object `text` holds; `None` when it holds anything else.
fn raw_members(text: &str) -> Option<RawMembers> {
    serde_json::from_str(text).ok()
}

/// The members of the object under `key`; `None` when there is no such member or it is no object.
fn member_members(members: &RawMembers, key: &str) -> Option<RawMembers> {
    raw_members(members.get(key)?.get())
}

/// The text of the object under `key`, as spelt; `None` when there is no such member or it is no
/// object.
fn object_member_text(members: &RawMembers, key: &str) -> Option<String> {
    let member_text = members.get(key)?.get();
    serde_json::from_str::<Map<String, Value>>(member_text).ok()?;
    Some(member_text.to_owned())
}

#[cfg(test)]
mod tests;
