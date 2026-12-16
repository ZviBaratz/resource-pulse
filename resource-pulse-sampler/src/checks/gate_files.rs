//! What the gate's files are read through: a file's or folder's modification time, a folder's
//! names, a whole small file, and a span of the journal. [`RealGateFiles`] reads the file system,
//! and only reads: it opens nothing for writing, and takes no lock.

use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::time::UNIX_EPOCH;

use crate::ports::ReadFailure;

/// Where a span of a file starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpanStart {
    /// At this byte.
    At(u64),
    /// This many bytes before the end, or at the start of a shorter file.
    BeforeEnd(u64),
}

/// A span of a file, and what the file was when it was read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileSpan {
    /// The bytes read, at most as many as were asked for.
    pub bytes: Vec<u8>,
    /// The byte the span starts at.
    pub start: u64,
    /// The file's length when it was opened.
    pub file_length: u64,
    /// Which file it was: its device and inode, which change when the file is replaced.
    pub file_identity: (u64, u64),
}

/// Reads the gate's files.
pub trait GateFiles {
    /// When the file or folder was last modified, in nanoseconds since 1970 (0 for any time before).
    fn modified_nsec(&self, path: &Path) -> Result<u64, ReadFailure>;
    /// The names in a folder, without opening any entry; names that are not UTF-8 are left out, as
    /// none of the gate's is one.
    fn entry_names(&self, folder_path: &Path) -> Result<Vec<String>, ReadFailure>;
    /// A whole file, every byte that is not UTF-8 replaced.
    fn read_to_text(&self, path: &Path) -> Result<String, ReadFailure>;
    /// At most `most_bytes` of a file, from `start`.
    fn read_span(
        &self,
        path: &Path,
        start: SpanStart,
        most_bytes: u64,
    ) -> Result<FileSpan, ReadFailure>;
}

/// The real file system.
pub struct RealGateFiles;

/// A failure of the file system's, NotFound for a path that is not there: none by that name, or
/// one under a file where a folder would be.
fn read_failure_of(path: &Path, error: &io::Error) -> ReadFailure {
    if matches!(
        error.kind(),
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
    ) {
        return ReadFailure::NotFound;
    }
    ReadFailure::Other(format!("{}: {error}", path.display()))
}

impl GateFiles for RealGateFiles {
    fn modified_nsec(&self, path: &Path) -> Result<u64, ReadFailure> {
        let metadata = fs::metadata(path).map_err(|error| read_failure_of(path, &error))?;
        let modified = metadata
            .modified()
            .map_err(|error| read_failure_of(path, &error))?;
        let since_epoch = modified.duration_since(UNIX_EPOCH).unwrap_or_default();
        Ok(u64::try_from(since_epoch.as_nanos()).unwrap_or(u64::MAX))
    }

    fn entry_names(&self, folder_path: &Path) -> Result<Vec<String>, ReadFailure> {
        let entries =
            fs::read_dir(folder_path).map_err(|error| read_failure_of(folder_path, &error))?;
        let mut names = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|error| read_failure_of(folder_path, &error))?;
            if let Ok(name) = entry.file_name().into_string() {
                names.push(name);
            }
        }
        Ok(names)
    }

    fn read_to_text(&self, path: &Path) -> Result<String, ReadFailure> {
        let bytes = fs::read(path).map_err(|error| read_failure_of(path, &error))?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    fn read_span(
        &self,
        path: &Path,
        start: SpanStart,
        most_bytes: u64,
    ) -> Result<FileSpan, ReadFailure> {
        let failure = |error: io::Error| read_failure_of(path, &error);
        let mut file = File::open(path).map_err(failure)?;
        let metadata = file.metadata().map_err(failure)?;
        let file_length = metadata.len();
        let start_byte = match start {
            SpanStart::At(byte) => byte.min(file_length),
            SpanStart::BeforeEnd(byte_count) => file_length.saturating_sub(byte_count),
        };
        file.seek(SeekFrom::Start(start_byte)).map_err(failure)?;
        // Room for the span as the file's length gives it, so a file that kept its length is read in
        // one call and one more that finds its end, not in reads that grow from a few bytes.
        let span_length = file_length.saturating_sub(start_byte).min(most_bytes);
        let mut bytes = Vec::with_capacity(usize::try_from(span_length).unwrap_or_default());
        file.take(most_bytes)
            .read_to_end(&mut bytes)
            .map_err(failure)?;
        Ok(FileSpan {
            bytes,
            start: start_byte,
            file_length,
            file_identity: (metadata.dev(), metadata.ino()),
        })
    }
}
