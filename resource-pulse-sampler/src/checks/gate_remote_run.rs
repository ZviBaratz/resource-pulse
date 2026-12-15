//! One run sent to another machine, `remote-runs/<pid>-<start>`: lines of `key=value`, written by
//! the program that sent it. A file is left alone unless its `format` is 1 and it names its
//! `machine`, its `remote_run` there, and its `checks` process here (`outer_pid` and
//! `outer_start`). A file can outlive its `checks`, so a file whose process is gone is passed over
//! by the reader.

use std::path::Path;

use super::gate_run::{run_name_parts, ProcessStart};
use super::key_value_text::{value_of, whole_number};
use super::machines_state::RemoteRunPhase;

/// The key of the file's format number.
const FORMAT_KEY: &str = "format";
/// The one format number this reader knows.
const KNOWN_FORMAT: &str = "1";
/// Microseconds in a second.
const MICROSECONDS_PER_SECOND: u64 = 1_000_000;

/// What a remote run's file says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateRemoteRun {
    /// The `checks` process here that sent it: what tells whether the file is alive, and leads to
    /// its session.
    pub outer: ProcessStart,
    /// The machine it was sent to, as its `machines/` file is named.
    pub machine: String,
    /// The run's id on that machine: a job of its file with the same `remote_run` is this run.
    pub remote_run: String,
    /// Its label; `None` for an empty one.
    pub label: Option<String>,
    /// The repository it runs, the last part of its `checkout`; `None` for none.
    pub project: Option<String>,
    /// When it started on the machine, in microseconds since 1970; `None` until then.
    pub started_at_usec: Option<u64>,
    /// Where it stands; `None` for a word this reader does not know.
    pub phase: Option<RemoteRunPhase>,
}

/// The remote run of the file `name` whose text is `text`; `None` for a name that is not
/// `<pid>-<start>`, or a file this reader leaves alone.
pub fn parse_remote_run(name: &str, text: &str) -> Option<GateRemoteRun> {
    run_name_parts(name)?;
    if value_of(text, FORMAT_KEY) != Some(KNOWN_FORMAT) {
        return None;
    }
    let outer = ProcessStart {
        pid: u32::try_from(whole_number(value_of(text, "outer_pid")?)?).ok()?,
        start_time_ticks: whole_number(value_of(text, "outer_start")?)?,
    };
    let machine = non_empty_value_of(text, "machine")?;
    let remote_run = non_empty_value_of(text, "remote_run")?;
    Some(GateRemoteRun {
        outer,
        machine,
        remote_run,
        label: non_empty_value_of(text, "label"),
        project: value_of(text, "checkout").and_then(last_path_part),
        started_at_usec: value_of(text, "started_at")
            .and_then(whole_number)
            .and_then(|seconds| seconds.checked_mul(MICROSECONDS_PER_SECOND)),
        phase: value_of(text, "phase").and_then(RemoteRunPhase::from_word),
    })
}

/// A key's value when it is not empty.
fn non_empty_value_of(text: &str, key: &str) -> Option<String> {
    value_of(text, key)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

/// The last part of a checkout's path, a slash at its end ignored; `None` for a path with none.
fn last_path_part(checkout: &str) -> Option<String> {
    let name = Path::new(checkout).file_name()?.to_str()?;
    (!name.is_empty()).then(|| name.to_string())
}

#[cfg(test)]
mod tests;
