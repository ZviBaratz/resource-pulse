//! What the reader keeps of the gate's journal: the runs on this machine that ended within the last
//! hour, and the one that ended last. The first read takes the journal's last lines, enough for an
//! hour; each later one takes only the lines written since, from where the last stopped. A journal
//! replaced, cut short or grown by more than one read takes is read from its end again.

use std::path::Path;

use super::checks_hour::{RunSpan, CHECKS_HOUR_CELLS, MICROSECONDS_PER_MINUTE};
use super::checks_state::LatestCheck;
use super::gate_files::{FileSpan, GateFiles, SpanStart};
use super::journal_line::{journal_time_usec, parse_journal_line, JournalEntry};
use crate::ports::ReadFailure;

/// The bytes a first read takes from the journal's end: about four hundred lines, more than most
/// hours hold.
const FIRST_READ_BACK_BYTES: u64 = 64 * 1024;
/// The most a first read takes, when the first bytes hold less than an hour or no run's end.
const MOST_READ_BACK_BYTES: u64 = 512 * 1024;
/// The most a later read takes of what the journal gained: past it, the journal is read from its
/// end again.
const MOST_GAINED_BYTES: u64 = 256 * 1024;
/// The most starts kept that no end has followed yet: a run's start is kept only to date its end.
const MOST_KEPT_STARTS: usize = 64;
/// What ends a line.
const LINE_END: u8 = b'\n';
/// The microseconds the hour reaches back, to the start of its first minute.
const HOUR_USEC: u64 = CHECKS_HOUR_CELLS * MICROSECONDS_PER_MINUTE;

/// A run's start, kept until its end is read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct KeptStart {
    pid: u32,
    time_usec: u64,
}

/// What is kept of the journal.
#[derive(Debug, Default)]
pub struct JournalTail {
    /// Which file was read, and where the first line not yet read whole starts; `None` before the
    /// first read, and while there is no journal.
    position: Option<((u64, u64), u64)>,
    /// Starts not yet followed by an end, the latest last.
    starts: Vec<KeptStart>,
    /// The runs that ended within the hour, in the order they ended.
    ended_spans: Vec<RunSpan>,
    /// The run that ended last.
    latest: Option<LatestCheck>,
}

impl JournalTail {
    /// Nothing read yet.
    pub fn new() -> JournalTail {
        JournalTail::default()
    }

    /// The runs that ended within the hour of the last read, in the order they ended.
    pub fn ended_spans(&self) -> &[RunSpan] {
        &self.ended_spans
    }

    /// The run that ended last.
    pub fn latest(&self) -> Option<&LatestCheck> {
        self.latest.as_ref()
    }

    /// Reads what the journal at `path` gained since the last read, at `now_usec`. No journal is no
    /// runs; any other failure keeps what was kept and is returned.
    pub fn read(
        &mut self,
        files: &impl GateFiles,
        path: &Path,
        now_usec: u64,
    ) -> Result<(), ReadFailure> {
        let result = match self.position {
            Some(position) => self.read_gained(files, path, position, now_usec),
            None => self.read_back(files, path, now_usec),
        };
        if result == Err(ReadFailure::NotFound) {
            *self = JournalTail::new();
            return Ok(());
        }
        result?;
        self.forget_before(now_usec.saturating_sub(HOUR_USEC));
        Ok(())
    }

    /// Reads the lines written since `position`, or the journal's end again when it is another
    /// file, shorter than before, or grew by more than [`MOST_GAINED_BYTES`].
    fn read_gained(
        &mut self,
        files: &impl GateFiles,
        path: &Path,
        (file_identity, next_byte): ((u64, u64), u64),
        now_usec: u64,
    ) -> Result<(), ReadFailure> {
        let span = files.read_span(path, SpanStart::At(next_byte), MOST_GAINED_BYTES)?;
        let span_end = span.start + span.bytes.len() as u64;
        let is_same_file = span.file_identity == file_identity && span.file_length >= next_byte;
        if !is_same_file || span_end < span.file_length {
            return self.read_back(files, path, now_usec);
        }
        let read_bytes = self.take_whole_lines(&span.bytes);
        self.position = Some((file_identity, next_byte + read_bytes));
        Ok(())
    }

    /// Reads the journal's last lines afresh: [`FIRST_READ_BACK_BYTES`], or up to
    /// [`MOST_READ_BACK_BYTES`] when those hold less than the hour or no run's end.
    fn read_back(
        &mut self,
        files: &impl GateFiles,
        path: &Path,
        now_usec: u64,
    ) -> Result<(), ReadFailure> {
        let hour_start_usec = now_usec.saturating_sub(HOUR_USEC);
        let mut span = files.read_span(
            path,
            SpanStart::BeforeEnd(FIRST_READ_BACK_BYTES),
            FIRST_READ_BACK_BYTES,
        )?;
        if !is_enough_read_back(&span, hour_start_usec) {
            span = files.read_span(
                path,
                SpanStart::BeforeEnd(MOST_READ_BACK_BYTES),
                MOST_READ_BACK_BYTES,
            )?;
        }
        *self = JournalTail::new();
        let whole_lines = whole_lines_of_span(&span);
        let skipped_bytes = span.bytes.len() - whole_lines.len();
        let read_bytes = self.take_whole_lines(whole_lines);
        let next_byte = span.start + (skipped_bytes as u64) + read_bytes;
        self.position = Some((span.file_identity, next_byte));
        Ok(())
    }

    /// Takes each whole line of `bytes` in turn, and returns how many bytes they were: a last line
    /// with no end yet is left for the next read.
    fn take_whole_lines(&mut self, bytes: &[u8]) -> u64 {
        let Some(last_line_end) = bytes.iter().rposition(|&byte| byte == LINE_END) else {
            return 0;
        };
        let whole_bytes = bytes.get(..=last_line_end).unwrap_or_default();
        for line in String::from_utf8_lossy(whole_bytes).lines() {
            if let Some(entry) = parse_journal_line(line) {
                self.take_entry(entry);
            }
        }
        whole_bytes.len() as u64
    }

    /// Takes one line's run: a start is kept to date its end by, and an end is a span, dated from
    /// its start when that was read, else from its own `run_s`.
    fn take_entry(&mut self, entry: JournalEntry) {
        match entry {
            JournalEntry::Started { time_usec, pid } => {
                if self.starts.len() == MOST_KEPT_STARTS {
                    self.starts.remove(0);
                }
                self.starts.push(KeptStart { pid, time_usec });
            }
            JournalEntry::Ended {
                time_usec,
                pid,
                run_usec,
                label,
            } => {
                let start_index = self.starts.iter().rposition(|start| start.pid == pid);
                let start_usec = match start_index {
                    Some(index) => self.starts.remove(index).time_usec,
                    None => time_usec.saturating_sub(run_usec),
                };
                self.ended_spans.push(RunSpan {
                    start_usec,
                    end_usec: Some(time_usec),
                });
                self.latest = Some(LatestCheck {
                    label,
                    ended_at_usec: time_usec,
                });
            }
        }
    }

    /// Forgets the runs that ended before `hour_start_usec`.
    fn forget_before(&mut self, hour_start_usec: u64) {
        self.ended_spans.retain(|span| {
            span.end_usec
                .is_some_and(|end_usec| end_usec >= hour_start_usec)
        });
    }
}

/// The bytes of `span` from its first whole line on: a span that starts inside the file starts
/// inside a line, which is left out.
fn whole_lines_of_span(span: &FileSpan) -> &[u8] {
    if span.start == 0 {
        return &span.bytes;
    }
    match span.bytes.iter().position(|&byte| byte == LINE_END) {
        Some(first_line_end) => span.bytes.get(first_line_end + 1..).unwrap_or_default(),
        None => &[],
    }
}

/// Whether a first read's span is enough: it holds the whole file, or it reaches back past the
/// hour's start and holds a run's end.
fn is_enough_read_back(span: &FileSpan, hour_start_usec: u64) -> bool {
    if span.start == 0 {
        return true;
    }
    let text = String::from_utf8_lossy(whole_lines_of_span(span));
    let first_line_time_usec = text
        .lines()
        .find_map(|line| journal_time_usec(line.split('\t').next().unwrap_or_default()));
    let reaches_hour_start =
        first_line_time_usec.is_some_and(|time_usec| time_usec <= hour_start_usec);
    let holds_end = text
        .lines()
        .any(|line| matches!(parse_journal_line(line), Some(JournalEntry::Ended { .. })));
    reaches_hour_start && holds_end
}

#[cfg(test)]
mod tests;
