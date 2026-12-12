//! What the sessions model is read through, so that a test can hand in its own: herdr, and the
//! files of Claude Code's sessions and processes. The real ones are in [`crate::real_ports`]. Each
//! call blocks its caller until it has its answer, herdr's for at most the time it is given.

use std::path::Path;
use std::time::Duration;

use serde_json::{Map, Value};

use super::herdr_protocol::HerdrFailure;
use super::json_fields::ObjectFields;
use crate::ports::ReadFailure;

/// Asks herdr (`HerdrSocketClient.request`).
pub trait HerdrRequester {
    /// Sends one request and waits for herdr's reply.
    ///
    /// - `method`: the request's kind as herdr's schema names it, such as `session.snapshot`.
    /// - `params`: its parameters, none for a method that takes none.
    /// - `timeout`: how long the whole request may take, from the connect to the reply's last byte.
    ///
    /// Returns the fields `Reply` reads of the reply's `result`. Only those are ever kept, so a
    /// snapshot costs what the model reads of it and not its whole tree.
    fn request<Reply: ObjectFields>(
        &self,
        method: &str,
        params: &Map<String, Value>,
        timeout: Duration,
    ) -> Result<Reply, HerdrFailure>;
}

/// Why a sessions file was not read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionReadFailure {
    /// The path is one never opened ([`super::stat_only_paths`]), so nothing opened it: a fault of
    /// the caller's, not of the file (`StatOnlyPathRefusedError`).
    Refused,
    /// The file could not be opened or read.
    Unreadable(ReadFailure),
}

impl SessionReadFailure {
    /// What to log about this failure of a read of `path`.
    pub fn text(&self, path: &Path) -> String {
        match self {
            SessionReadFailure::Refused => format!("refused to open {}", path.display()),
            SessionReadFailure::Unreadable(failure) => failure.file_failure_text(path),
        }
    }
}

/// Reads the files the sessions come from (`service/sources/sourceIo.js`).
pub trait SessionFileReader {
    /// A whole file as text, unless its path is one never opened (`readFileRefusingSecrets`).
    fn read_to_text(&self, path: &Path) -> Result<String, SessionReadFailure>;

    /// The names of all a directory's entries, files and directories alike, in no defined order
    /// and without opening any (`listEntryNames`). A name that is not valid UTF-8 fails the
    /// listing.
    fn entry_names(&self, directory_path: &Path) -> Result<Vec<String>, ReadFailure>;

    /// When a file was last modified, in microseconds since the epoch, from a stat and never an
    /// open; `None` when it is missing or cannot be stat'ed (`modificationTimeUsecOrNull`). A link
    /// is followed, so one whose target is missing is missing too.
    fn modified_usec(&self, path: &Path) -> Option<u64>;
}
