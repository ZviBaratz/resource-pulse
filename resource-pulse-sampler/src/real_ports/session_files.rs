//! The real reader of the sessions' files (`service/sources/sourceIo.js`): it refuses the paths
//! never opened before anything opens them, names a directory's entries, and dates a file by a stat.

use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use super::{listed_entries, utf8_entry_name, FileSystemReader};
use crate::ports::{FileReader, ReadFailure};
use crate::sessions::ports::{SessionFileReader, SessionReadFailure};
use crate::sessions::stat_only_paths::is_never_opened;

/// The sessions' files, read through `Reader` once their path is allowed: the filesystem's own,
/// unless a test gives another.
pub struct SessionFileSystem<Reader = FileSystemReader> {
    reader: Reader,
}

impl SessionFileSystem {
    /// The files of the running machine.
    pub fn new() -> SessionFileSystem {
        SessionFileSystem {
            reader: FileSystemReader,
        }
    }
}

impl Default for SessionFileSystem {
    fn default() -> Self {
        Self::new()
    }
}

impl<Reader: FileReader> SessionFileReader for SessionFileSystem<Reader> {
    /// The file's text as [`FileSystemReader`] gives it, or the refusal of a path never opened,
    /// decided on the path alone.
    fn read_to_text(&self, path: &Path) -> Result<String, SessionReadFailure> {
        if is_never_opened(path) {
            return Err(SessionReadFailure::Refused);
        }
        self.reader
            .read_to_text(path)
            .map_err(SessionReadFailure::Unreadable)
    }

    /// The names in the order the directory lists them.
    fn entry_names(&self, directory_path: &Path) -> Result<Vec<String>, ReadFailure> {
        listed_entries(directory_path)?
            .map(|entry| utf8_entry_name(&entry?))
            .collect()
    }

    /// One stat, which also finds a missing file missing. A time before the epoch is 0.
    fn modified_usec(&self, path: &Path) -> Option<u64> {
        let modified_at = fs::metadata(path).ok()?.modified().ok()?;
        let since_epoch = modified_at.duration_since(UNIX_EPOCH).unwrap_or_default();
        u64::try_from(since_epoch.as_micros()).ok()
    }
}

#[cfg(test)]
mod tests;
