//! The threads that bring a session to the front: each `FocusSession` has one of its own, which ends
//! with it. The program's loop never waits on herdr, and whoever clicked waits for no sample, whose
//! requests to a slow herdr may take longer together than a client waits for its answer.

use std::sync::Arc;
use std::thread;

use super::session_focus::{FocusError, FocusResult, FocusTarget};
use crate::bus::IncomingCall;
use crate::caught_panic::catching_panic;

/// A thread's name, as `top -H` shows it.
const FOCUS_THREAD_NAME: &str = "rp-focus";
/// Most focuses under way at once, far above what clicks make: each ends within its requests' time
/// limits, so only a client that calls without pause reaches it.
pub const FOCUSES_UNDER_WAY_MAX: usize = 4;
/// The template keys of the journal's lines.
const TOO_MANY_FOCUSES_LOG_KEY: &str = "focus refused";
const THREAD_START_FAILURE_LOG_KEY: &str = "focus thread failed to start";

/// Where a journal line goes: the line, and its template key.
pub type LogFocusLine<'a> = dyn FnMut(&str, &str) + 'a;

/// Brings a session to the front, on the thread that calls it.
pub type FocusOneSession =
    Arc<dyn Fn(&FocusTarget, &mut LogFocusLine) -> FocusResult + Send + Sync>;

/// Takes each outcome from its thread into the channel the program's loop waits on.
pub type SendFocusOutcome = Arc<dyn Fn(FocusOutcome) + Send + Sync>;

/// What came of a focus.
#[derive(Debug)]
pub struct FocusOutcome {
    /// The call that asked for it.
    pub call: IncomingCall,
    /// What to answer the call, or the text of the panic that ended the focus.
    pub result: Result<FocusResult, String>,
    /// What to log of it, each line with its template key: the loop's log limits how often one is
    /// written, which a log of the thread's own could not.
    pub log_lines: Vec<(String, String)>,
}

/// Starts a thread for each focus, and counts those whose outcome has not come back.
pub struct FocusThreads {
    focus_one_session: FocusOneSession,
    send_outcome: SendFocusOutcome,
    under_way_count: usize,
}

impl FocusThreads {
    /// None under way yet.
    pub fn new(focus_one_session: FocusOneSession, send_outcome: SendFocusOutcome) -> FocusThreads {
        FocusThreads {
            focus_one_session,
            send_outcome,
            under_way_count: 0,
        }
    }

    /// Brings the target to the front on a thread of its own; the outcome brings `call` back, to be
    /// answered. `Err` is the answer when no thread is started, which is logged: herdr counts as
    /// unreachable when [`FOCUSES_UNDER_WAY_MAX`] are still waiting for it.
    pub fn start(
        &mut self,
        target: FocusTarget,
        call: IncomingCall,
        log: &mut LogFocusLine,
    ) -> Result<(), FocusError> {
        if self.under_way_count >= FOCUSES_UNDER_WAY_MAX {
            let line = format!(
                "focus: {}: {FOCUSES_UNDER_WAY_MAX} are under way already",
                target.session_id
            );
            log(&line, TOO_MANY_FOCUSES_LOG_KEY);
            return Err(FocusError::HerdrUnreachable);
        }
        let focus_one_session = Arc::clone(&self.focus_one_session);
        let send_outcome = Arc::clone(&self.send_outcome);
        let started = thread::Builder::new()
            .name(FOCUS_THREAD_NAME.to_owned())
            .spawn(move || send_outcome(outcome_of_focus(&focus_one_session, &target, call)));
        match started {
            Ok(_detached_thread) => {
                self.under_way_count += 1;
                Ok(())
            }
            Err(error) => {
                let line = format!("focus: cannot start its thread: {error}");
                log(&line, THREAD_START_FAILURE_LOG_KEY);
                Err(FocusError::Internal)
            }
        }
    }

    /// Counts one fewer under way: the loop has taken an outcome.
    pub fn count_one_ended(&mut self) {
        self.under_way_count = self.under_way_count.saturating_sub(1);
    }
}

/// Does the focus inside a catch, so that its call is answered whatever becomes of it.
fn outcome_of_focus(
    focus_one_session: &FocusOneSession,
    target: &FocusTarget,
    call: IncomingCall,
) -> FocusOutcome {
    let mut log_lines = Vec::new();
    let result = catching_panic(|| {
        focus_one_session(target, &mut |line, template_key| {
            log_lines.push((line.to_owned(), template_key.to_owned()));
        })
    });
    FocusOutcome {
        call,
        result,
        log_lines,
    }
}

#[cfg(test)]
mod tests;
