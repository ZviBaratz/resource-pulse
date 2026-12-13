//! Claude Code's session files as last read ([`super::session_files`] reads each one's text), and
//! which of them to believe. Ported from the extension's `service/sources/claudeSessionFiles.js`.
//!
//! [`KeptSessionFiles::refresh`], at every sample, lists the folder, stats each session file and
//! reads those whose modification time changed. Claude Code writes a file in place, so the folder's
//! own time says nothing, and a read can catch a file half written: a file that says nothing keeps
//! its last reading until the next refresh reads it again, and is dropped and logged only when that
//! read says nothing either.
//!
//! A file outlives a Claude Code that crashed, and its pid may then name another process, so a file
//! is believed only while its pid names a process with the file's start time. That is read once for a
//! process, and stands while its memory goes on being read ([`KeptSessionFiles::note_process_read`]):
//! an exit fails such a read, and a pid is not reused between two of them. Where two of a session's
//! files look live, neither is given, so neither process is read: both are checked at every sample,
//! since one may have crashed. A process found gone stays gone, so its file is not checked again
//! until it is rewritten.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use super::ports::SessionFileReader;
use super::process_reader::ProcessReader;
use super::session_files::{
    is_session_file_name, parse_session_file, ClaudeSessionFile, CLAUDE_SESSIONS_RELATIVE_PATH,
};

/// How long, at the shipped pace, a process stays confirmed as its file's after the last read that
/// found it: longer than
/// the slowest pace's interval (60 s, tripled on battery), so only a pause in the sampling has it
/// checked again.
pub(super) const PROCESS_CONFIRMATION_MAX_AGE_SECONDS: u64 = 600;
/// The template key of the line for a file that says nothing: a changed format logs one line, not
/// one for each file.
const UNREADABLE_FILE_LOG_KEY: &str = "sessions: unreadable session file";

/// Where a failure's journal line goes: the line, and its template key.
pub(super) type LogLine<'a> = dyn FnMut(&str, &str) + 'a;

/// What a file said when it was last read to say something.
struct Reading {
    session_file: ClaudeSessionFile,
    /// Whether the process it names was found gone.
    is_process_gone: bool,
}

/// One file of the folder, as last read.
struct KeptFile {
    /// The modification time its reading stands for; `None` to read it again at the next refresh,
    /// whatever its time.
    read_modified_usec: Option<u64>,
    /// Whether the last read said nothing.
    did_last_read_fail: bool,
    /// Its last good reading; `None` when there is none to believe.
    reading: Option<Reading>,
}

/// A process found to be its file's.
struct ConfirmedProcess {
    start_time_ticks: u64,
    /// When it was last found so, on the monotonic clock.
    confirmed_at_usec: u64,
}

/// The processes found to be their file's, by pid.
struct ConfirmedProcesses {
    /// How long each stays confirmed: [`PROCESS_CONFIRMATION_MAX_AGE_SECONDS`] at the shipped pace.
    max_age_usec: u64,
    by_pid: HashMap<u32, ConfirmedProcess>,
}

impl ConfirmedProcesses {
    /// Whether a reading's pid names the process that wrote it (`_isProcessLive`): confirmed within
    /// `max_age_usec`, or found so now, which confirms it.
    fn is_process_live(
        &mut self,
        reading: &mut Reading,
        processes: &ProcessReader,
        now_usec: u64,
    ) -> bool {
        if reading.is_process_gone {
            return false;
        }
        let pid = reading.session_file.pid;
        let start_time_ticks = reading.session_file.start_time_ticks;
        let is_confirmed = self.by_pid.get(&pid).is_some_and(|confirmed| {
            confirmed.start_time_ticks == start_time_ticks
                && now_usec.saturating_sub(confirmed.confirmed_at_usec) < self.max_age_usec
        });
        if is_confirmed {
            return true;
        }
        self.by_pid.remove(&pid);
        let is_live = processes
            .identity_of(pid)
            .is_some_and(|identity| identity.start_time_ticks == start_time_ticks);
        if is_live {
            self.by_pid.insert(
                pid,
                ConfirmedProcess {
                    start_time_ticks,
                    confirmed_at_usec: now_usec,
                },
            );
        }
        reading.is_process_gone = !is_live;
        is_live
    }

    /// The one of a session's readings whose process lives (`liveFileOf`): a session resumed after a
    /// crash also has the crashed one's file. `None` when there is none, and when two live, as when a
    /// session is resumed while it still runs: its id does not say which is which.
    fn only_live_file(
        &mut self,
        readings_of_session: Vec<&mut Reading>,
        processes: &ProcessReader,
        now_usec: u64,
    ) -> Option<ClaudeSessionFile> {
        let mut live_readings = readings_of_session;
        live_readings.retain_mut(|reading| self.is_process_live(reading, processes, now_usec));
        if live_readings.len() > 1 {
            // One may have exited since it was confirmed: with neither file given, the sample reads
            // neither process.
            for reading in &live_readings {
                self.by_pid.remove(&reading.session_file.pid);
            }
            live_readings.retain_mut(|reading| self.is_process_live(reading, processes, now_usec));
        }
        match live_readings.as_slice() {
            [live_reading] => Some(live_reading.session_file.clone()),
            _ => None,
        }
    }
}

/// Claude Code's session files, kept as last read.
pub(super) struct KeptSessionFiles {
    folder_path: PathBuf,
    /// Whether the last listing failed: a home without the folder logs that once, not at every
    /// sample.
    did_last_listing_fail: bool,
    /// The files of the last listing, by name.
    kept_file_by_name: BTreeMap<String, KeptFile>,
    confirmed_processes: ConfirmedProcesses,
}

impl KeptSessionFiles {
    /// The files of the home `home_directory`, none read yet, whose processes will stay confirmed
    /// for `confirmation_max_age_usec`.
    pub fn new(home_directory: &str, confirmation_max_age_usec: u64) -> Self {
        Self {
            folder_path: Path::new(home_directory).join(CLAUDE_SESSIONS_RELATIVE_PATH),
            did_last_listing_fail: false,
            kept_file_by_name: BTreeMap::new(),
            confirmed_processes: ConfirmedProcesses {
                max_age_usec: confirmation_max_age_usec,
                by_pid: HashMap::new(),
            },
        }
    }

    /// Brings the files up to date with the folder. Nothing it cannot list or read is a failure: a
    /// missing folder leaves no file, logged once until it is there again.
    pub fn refresh(&mut self, files: &dyn SessionFileReader, log: &mut LogLine) {
        let mut last_kept_files = std::mem::take(&mut self.kept_file_by_name);
        for file_name in self.session_file_names(files, log) {
            let path = self.folder_path.join(&file_name);
            let last_kept_file = last_kept_files.remove(&file_name);
            if let Some(kept_file) = refreshed_file(&path, last_kept_file, files, log) {
                self.kept_file_by_name.insert(file_name, kept_file);
            }
        }
        let pids_with_file: HashSet<u32> = self
            .kept_file_by_name
            .values()
            .filter_map(|kept_file| kept_file.reading.as_ref())
            .map(|reading| reading.session_file.pid)
            .collect();
        self.confirmed_processes
            .by_pid
            .retain(|pid, _| pids_with_file.contains(pid));
    }

    /// The file of each of these sessions whose process lives, by session id, as of the last
    /// refresh. A session with no such file is left out, and so is one with two.
    pub fn live_files_of(
        &mut self,
        session_ids: &[&str],
        processes: &ProcessReader,
        now_usec: u64,
    ) -> HashMap<String, ClaudeSessionFile> {
        let mut readings_by_session_id: HashMap<&str, Vec<&mut Reading>> = session_ids
            .iter()
            .map(|&session_id| (session_id, Vec::new()))
            .collect();
        let kept_files = self.kept_file_by_name.values_mut();
        for reading in kept_files.filter_map(|kept_file| kept_file.reading.as_mut()) {
            let session_id = reading.session_file.session_id.as_str();
            if let Some(readings) = readings_by_session_id.get_mut(session_id) {
                readings.push(reading);
            }
        }
        let mut live_file_by_session_id = HashMap::new();
        for &session_id in session_ids {
            let readings = readings_by_session_id
                .remove(session_id)
                .unwrap_or_default();
            let live_file = self
                .confirmed_processes
                .only_live_file(readings, processes, now_usec);
            if let Some(live_file) = live_file {
                live_file_by_session_id.insert(session_id.to_string(), live_file);
            }
        }
        live_file_by_session_id
    }

    /// Notes a read of the process of a file [`KeptSessionFiles::live_files_of`] gave, which stands
    /// for a check of it. One that was not read (`was_read` false) has exited, so its file is checked
    /// before it is believed again.
    pub fn note_process_read(&mut self, pid: u32, was_read: bool, now_usec: u64) {
        let confirmed_by_pid = &mut self.confirmed_processes.by_pid;
        if !was_read {
            confirmed_by_pid.remove(&pid);
        } else if let Some(confirmed) = confirmed_by_pid.get_mut(&pid) {
            confirmed.confirmed_at_usec = now_usec;
        }
    }

    /// The names of the folder's session files; none when it cannot be listed.
    fn session_file_names(
        &mut self,
        files: &dyn SessionFileReader,
        log: &mut LogLine,
    ) -> Vec<String> {
        match files.entry_names(&self.folder_path) {
            Ok(mut entry_names) => {
                self.did_last_listing_fail = false;
                entry_names.retain(|entry_name| is_session_file_name(entry_name));
                entry_names
            }
            Err(failure) => {
                if !self.did_last_listing_fail {
                    let reason = failure.directory_failure_text(&self.folder_path);
                    let line = format!(
                        "sessions: Claude Code's session files cannot be listed, so the sessions \
                         are read without them: {reason}"
                    );
                    // Its own key: a folder that is missing and one that may not be read are two
                    // lines.
                    log(&line, &line);
                }
                self.did_last_listing_fail = true;
                Vec::new()
            }
        }
    }
}

/// A file the listing named, as it is to be kept (`_refreshedFile`): as before when its modification
/// time is the one last read, otherwise read again; `None` when it is gone since the listing.
fn refreshed_file(
    path: &Path,
    last_kept_file: Option<KeptFile>,
    files: &dyn SessionFileReader,
    log: &mut LogLine,
) -> Option<KeptFile> {
    let modified_usec = files.modified_usec(path)?;
    let is_unchanged = last_kept_file
        .as_ref()
        .is_some_and(|kept_file| kept_file.read_modified_usec == Some(modified_usec));
    if is_unchanged {
        return last_kept_file;
    }
    // One that cannot be read (its session ended since the stat) says nothing either.
    let text = files.read_to_text(path).ok();
    if let Some(session_file) = text.as_deref().and_then(parse_session_file) {
        return Some(KeptFile {
            read_modified_usec: Some(modified_usec),
            did_last_read_fail: false,
            reading: Some(Reading {
                session_file,
                is_process_gone: false,
            }),
        });
    }
    let did_read_before_fail = last_kept_file
        .as_ref()
        .is_some_and(|kept_file| kept_file.did_last_read_fail);
    if !did_read_before_fail {
        // Perhaps caught half written: its last reading stands for one more sample.
        return Some(KeptFile {
            read_modified_usec: None,
            did_last_read_fail: true,
            reading: last_kept_file.and_then(|kept_file| kept_file.reading),
        });
    }
    let line = format!(
        "sessions: a Claude Code session file says nothing this version reads: {}",
        path.display()
    );
    log(&line, UNREADABLE_FILE_LOG_KEY);
    Some(KeptFile {
        read_modified_usec: Some(modified_usec),
        did_last_read_fail: true,
        reading: None,
    })
}

#[cfg(test)]
mod tests;
