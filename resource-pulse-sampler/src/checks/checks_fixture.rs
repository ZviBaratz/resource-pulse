//! The checks fixture (`--checks-fixture <file>`), for the nested test harness: the checks of a
//! file in place of what checks-gate's files would give, with the gate never read while it is
//! given.
//!
//! - **The file** holds a checks object as `lib/checksProtocol.js` reads it, or `null` for checks
//!   that could not be read. Every label in it passes the same guard as a read of the gate's
//!   ([`super::published_checks_reading`]). It is read through the refusing reader
//!   ([`SessionFileReader`]), so a path that names a file that may only be stat'ed is never opened.
//! - **The program has no file watch.** At each watched tick, and for a `GetChecks` made while
//!   no watch is held, the file's modification time is stat'ed, never opened; a time other than
//!   that of the reading served reads the file again.
//!   Whether its checks changed is the caller's to tell, by the rule every reading follows.
//! - **A file that cannot be served** (it cannot be read, its path is refused, or it holds neither
//!   an object nor `null`) is refused at the start, where [`ChecksFixture::open`] says why. Later,
//!   the reading before is kept and the failure is said; its time is not taken as read, so the next
//!   look reads the file again, until it serves.
//! - **Two texts `JSON.parse` takes are refused here**: a number out of a double's range (`1e400`,
//!   which JavaScript reads as `Infinity`) and a lone surrogate escape (`"\ud800"`). Only a
//!   hand-written fixture holds either, and it is refused as a file that cannot be served.

use std::path::{Path, PathBuf};

use serde_json::Value;

use super::published_checks::PublishedChecks;
use super::published_checks_reading::published_checks_of_value;
use crate::sessions::ports::SessionFileReader;

/// What a file that can be read and holds neither a JSON object nor `null` is said to hold.
const MALFORMED_FIXTURE_REASON: &str = "not a checks object, nor null";

/// What a look at the file found.
#[derive(Debug, Clone, PartialEq)]
pub enum ChecksFixtureLook {
    /// Its time is that of the reading served: it was not read.
    Unchanged,
    /// It was read again: these checks, `None` for checks that could not be read. Boxed, as the
    /// checks are many times the size of the other variant.
    Read(Option<Box<PublishedChecks>>),
}

/// The fixture a program serves its checks from.
pub struct ChecksFixture {
    path: PathBuf,
    files: Box<dyn SessionFileReader>,
    /// The checks of the reading served.
    checks: Option<PublishedChecks>,
    /// The modification time stat'ed before the reading served was read.
    reading_modified_usec: Option<u64>,
}

impl ChecksFixture {
    /// Reads the fixture at `path` through `files`.
    ///
    /// Returns the fixture, or why the file cannot be served: the line to say before refusing to
    /// start.
    pub fn open(path: &Path, files: Box<dyn SessionFileReader>) -> Result<ChecksFixture, String> {
        let modified_usec = files.modified_usec(path);
        let checks = read_fixture(path, files.as_ref())
            .map_err(|reason| format!("cannot serve the checks fixture: {reason}"))?;
        Ok(ChecksFixture {
            path: path.to_owned(),
            files,
            checks,
            reading_modified_usec: modified_usec,
        })
    }

    /// The checks of the reading served.
    pub fn checks(&self) -> Option<&PublishedChecks> {
        self.checks.as_ref()
    }

    /// Looks at the file: reads it again when its modification time is not that of the reading
    /// served. `Err` is the line to log when it was read again and cannot be served: the reading
    /// before is kept, and so is its time, so the next look reads it again.
    pub fn look(&mut self) -> Result<ChecksFixtureLook, String> {
        let modified_usec = self.files.modified_usec(&self.path);
        if modified_usec == self.reading_modified_usec {
            return Ok(ChecksFixtureLook::Unchanged);
        }
        let checks = read_fixture(&self.path, self.files.as_ref()).map_err(|reason| {
            format!("the checks fixture no longer serves, the reading before is kept: {reason}")
        })?;
        self.reading_modified_usec = modified_usec;
        self.checks.clone_from(&checks);
        Ok(ChecksFixtureLook::Read(checks.map(Box::new)))
    }
}

/// Reads the file and the checks it holds; `Err` says why it cannot be served.
fn read_fixture(
    path: &Path,
    files: &dyn SessionFileReader,
) -> Result<Option<PublishedChecks>, String> {
    let fixture_text = files
        .read_to_text(path)
        .map_err(|failure| failure.text(path))?;
    let malformed = || format!("{}: {MALFORMED_FIXTURE_REASON}", path.display());
    let fixture_value: Value = serde_json::from_str(&fixture_text).map_err(|_| malformed())?;
    match fixture_value {
        Value::Null => Ok(None),
        Value::Object(_) => Ok(published_checks_of_value(&fixture_value)),
        _ => Err(malformed()),
    }
}

#[cfg(test)]
mod tests;
