//! Each pane's Claude process, remembered across samples. Asking herdr for every pane at every
//! sample was most of the cost of reading the sessions, so herdr is asked only for a pane that is
//! new, or whose remembered answer no longer stands ([`PaneProcesses::process_of`]). Ported from
//! `_claudeProcessOfPane` and what it calls in the extension's `service/sources/sessions.js`.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use serde_json::{Map, Value};

use super::claude_process::{ClaudeProcess, ProcessInfoReply};
use super::herdr_protocol::{HerdrErrorCode, HerdrFailure};
use super::ports::HerdrRequester;
use super::process_reader::ProcessReader;
use crate::constants::HERDR_REQUEST_TIMEOUT_MS;

/// herdr's method that says what runs in a pane.
const PROCESS_INFO_METHOD: &str = "pane.process_info";
/// The name of that method's parameter, the pane.
const PANE_ID_PARAMETER: &str = "pane_id";
/// How old, at the shipped pace, herdr's answer about a pane may be before herdr is asked again though its process still
/// lives. It bounds how long this can disagree with herdr about which process is the pane's
/// foreground Claude.
pub(super) const PROCESS_INFO_MAX_AGE_SECONDS: u64 = 600;

/// A pane's Claude process.
#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct PaneProcess {
    /// Its pid; `None` when not known.
    pub pid: Option<u32>,
    /// Its working directory; `None` when herdr does not give one.
    pub cwd: Option<String>,
    /// When it started, in clock ticks after boot; `None` when it has no pid or has exited.
    pub start_time_ticks: Option<u64>,
}

/// An answer of herdr's that can be recognised again: its process had a pid and a start time.
struct RememberedProcess {
    process: PaneProcess,
    /// When herdr was asked, on the wall clock.
    asked_at_usec: u64,
}

impl RememberedProcess {
    /// Whether the answer still stands (`_isRememberedAnswerCurrent`): it is younger than
    /// `max_age_usec`; its pid still names the process herdr named, which the
    /// start time tells; and that process is still in its terminal's foreground group, where herdr
    /// found it.
    fn is_current(&self, now_usec: u64, max_age_usec: u64, processes: &ProcessReader) -> bool {
        // A wall clock that went back gives no age, which says nothing of how old the answer is.
        let is_young = now_usec
            .checked_sub(self.asked_at_usec)
            .is_some_and(|age_usec| age_usec < max_age_usec);
        if !is_young {
            return false;
        }
        let identity = self.process.pid.and_then(|pid| processes.identity_of(pid));
        identity.is_some_and(|identity| {
            Some(identity.start_time_ticks) == self.process.start_time_ticks
                && identity.is_in_terminal_foreground
        })
    }
}

/// The panes' Claude processes, as herdr last gave them.
pub(super) struct PaneProcesses {
    /// How old an answer may be: [`PROCESS_INFO_MAX_AGE_SECONDS`] at the shipped pace.
    max_age_usec: u64,
    remembered_by_pane_id: HashMap<String, RememberedProcess>,
}

impl PaneProcesses {
    /// Panes nothing is known of yet, whose answers will stand for `max_age_usec`.
    pub fn new(max_age_usec: u64) -> Self {
        Self {
            max_age_usec,
            remembered_by_pane_id: HashMap::new(),
        }
    }

    /// The Claude process of a pane: the remembered one while it stands, otherwise herdr's, which is
    /// remembered when its start time could be read. One without a pid, a directory or a start time
    /// when the pane holds no Claude, or is gone.
    ///
    /// Fails with any failure of herdr's but its own error, which says that the pane is gone.
    pub fn process_of<Herdr: HerdrRequester>(
        &mut self,
        pane_id: &str,
        herdr: &Herdr,
        processes: &ProcessReader,
        now_usec: u64,
    ) -> Result<PaneProcess, HerdrFailure> {
        // Taken out, and put back only when it stands: an answer that does not is never used again,
        // whatever becomes of the request below.
        if let Some(remembered) = self.remembered_by_pane_id.remove(pane_id) {
            if remembered.is_current(now_usec, self.max_age_usec, processes) {
                let process = remembered.process.clone();
                self.remembered_by_pane_id
                    .insert(pane_id.to_string(), remembered);
                return Ok(process);
            }
        }
        let Some(claude_process) = request_claude_process(herdr, pane_id)? else {
            return Ok(PaneProcess::default());
        };
        let identity = claude_process
            .pid
            .and_then(|pid| processes.identity_of(pid));
        let process = PaneProcess {
            pid: claude_process.pid,
            cwd: claude_process.cwd,
            start_time_ticks: identity.map(|identity| identity.start_time_ticks),
        };
        if process.start_time_ticks.is_some() {
            self.remembered_by_pane_id.insert(
                pane_id.to_string(),
                RememberedProcess {
                    process: process.clone(),
                    asked_at_usec: now_usec,
                },
            );
        }
        Ok(process)
    }

    /// Forgets every pane but these.
    pub fn keep_only(&mut self, pane_ids: &HashSet<&str>) {
        self.remembered_by_pane_id
            .retain(|pane_id, _| pane_ids.contains(pane_id.as_str()));
    }
}

/// Asks herdr for a pane's Claude process (`_requestClaudeProcess`); `None` when herdr knows no such
/// pane any more, or none of its foreground processes is Claude.
fn request_claude_process<Herdr: HerdrRequester>(
    herdr: &Herdr,
    pane_id: &str,
) -> Result<Option<ClaudeProcess>, HerdrFailure> {
    let params = Map::from_iter([(PANE_ID_PARAMETER.to_string(), Value::from(pane_id))]);
    let timeout = Duration::from_millis(HERDR_REQUEST_TIMEOUT_MS);
    match herdr.request::<ProcessInfoReply>(PROCESS_INFO_METHOD, &params, timeout) {
        Ok(reply) => Ok(reply.into_claude_process()),
        Err(failure) if failure.code == HerdrErrorCode::RemoteError => Ok(None),
        Err(failure) => Err(failure),
    }
}
