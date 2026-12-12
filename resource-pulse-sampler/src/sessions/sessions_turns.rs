//! The sessions as the program's loop sees them: on which tick their worker is given a sample, and
//! what came of it. Nothing here waits on herdr, and nothing here is a timer: the turns come on the
//! program's own ticks.

use std::io;

use super::sessions_cadence::SessionsCadence;
use super::sessions_source::SessionsSource;
use super::sessions_worker::{SessionsJob, SessionsOutcome};
use crate::constants::SAMPLE_INTERVAL_SECONDS;
use crate::worker::Worker;

/// The template keys of the lines about the sessions, each logged at most once per ten minutes.
/// The first is the cockpit service's.
const SAMPLE_FAILURE_LOG_KEY: &str = "sample failed: sessions";
const WORKER_ENDED_LOG_KEY: &str = "sessions: the worker ended";
const WORKER_START_FAILURE_LOG_KEY: &str = "sessions: cannot start the worker";

const ENDLESS_SAMPLE_LOG_KEY: &str = "sessions: a sample does not end";

/// How long, at the shipped pace, a sample may run before its turns say so in the journal. herdr's requests have
/// deadlines; a file's read has none, and one that never returns (a home on a network that went
/// away) would otherwise end the sampling in silence.
const LONGEST_QUIET_SAMPLE_SECONDS: u64 = 60;
const LONGEST_QUIET_SAMPLE_TICKS: u64 = LONGEST_QUIET_SAMPLE_SECONDS / SAMPLE_INTERVAL_SECONDS;

/// Where a journal line goes: the line, and its template key.
pub type LogSessionsLine<'a> = dyn FnMut(&str, &str) + 'a;

/// What the turns reach beyond the loop.
pub struct SessionsTurnsPorts {
    /// Whether the machine runs on battery now. Asked at each turn that is not skipped.
    pub is_on_battery: Box<dyn FnMut() -> bool>,
    /// Starts a worker, or says why the system would not.
    pub start_worker: Box<dyn FnMut() -> io::Result<Worker<SessionsJob>>>,
}

/// The sessions' turns, their worker and its latest sample.
pub struct SessionsTurns {
    cadence: SessionsCadence,
    ports: SessionsTurnsPorts,
    /// `None` before the first turn, and after a start the system refused.
    worker: Option<Worker<SessionsJob>>,
    /// The grid slot of the tick that gave the worker a sample whose outcome has not come back.
    running_sample_slot: Option<u64>,
    /// The latest sample that succeeded; `None` before the first.
    latest_source: Option<SessionsSource>,
}

impl SessionsTurns {
    /// Turns that start at the next tick. Starts no thread and reads nothing yet.
    pub fn new(is_watched: bool, ports: SessionsTurnsPorts) -> SessionsTurns {
        SessionsTurns {
            cadence: SessionsCadence::new(is_watched),
            ports,
            worker: None,
            running_sample_slot: None,
            latest_source: None,
        }
    }

    /// Takes whether any client watches the sessions ([`SessionsCadence::set_watched`]).
    pub fn set_watched(&mut self, is_watched: bool) {
        self.cadence.set_watched(is_watched);
    }

    /// Gives the worker a sample when the tick of this grid slot is a turn. A turn that comes while
    /// a sample still runs is skipped, and logged once that sample has run for
    /// [`LONGEST_QUIET_SAMPLE_TICKS`]. A worker that is not there is started first, and one that
    /// ended by itself is replaced and logged: the new one knows nothing of the last hour's states.
    pub fn take_tick(&mut self, tick_slot: u64, log: &mut LogSessionsLine) {
        if !self.cadence.is_turn_due(tick_slot) {
            return;
        }
        self.forget_ended_worker(log);
        if let Some(sample_slot) = self.running_sample_slot {
            self.cadence.skip_turn(tick_slot);
            log_endless_sample(tick_slot.saturating_sub(sample_slot), log);
            return;
        }
        let is_on_battery = (self.ports.is_on_battery)();
        let interval_seconds = self.cadence.start_turn(tick_slot, is_on_battery);
        let Some(worker) = self.running_worker(log) else {
            return;
        };
        // A worker that ended since it was looked at takes no job: the next turn replaces it.
        let given = worker.give(SessionsJob::Sample { interval_seconds });
        self.running_sample_slot = given.is_ok().then_some(tick_slot);
    }

    /// Takes what came of a sample, and gives its source when it has one. A failure is logged, and
    /// leaves the latest source as it was.
    pub fn take_outcome(
        &mut self,
        outcome: SessionsOutcome,
        log: &mut LogSessionsLine,
    ) -> Option<&SessionsSource> {
        self.running_sample_slot = None;
        let failure_text = match outcome {
            SessionsOutcome::Sampled(Ok(source)) => return Some(self.latest_source.insert(source)),
            SessionsOutcome::Sampled(Err(failure)) => failure.to_string(),
            SessionsOutcome::Panicked(panic_text) => panic_text,
        };
        log(&format!("sessions: {failure_text}"), SAMPLE_FAILURE_LOG_KEY);
        None
    }

    /// The latest sample that succeeded, if any.
    pub fn latest_source(&self) -> Option<&SessionsSource> {
        self.latest_source.as_ref()
    }

    /// Forgets a worker that ended, and the sample it took with it.
    fn forget_ended_worker(&mut self, log: &mut LogSessionsLine) {
        if self.worker.as_ref().is_some_and(Worker::has_ended) {
            self.worker = None;
            self.running_sample_slot = None;
            log(
                "sessions: the worker thread ended; starting another",
                WORKER_ENDED_LOG_KEY,
            );
        }
    }

    /// The worker, started now when there is none; `None` when the system would not, which is
    /// logged and tried again at the next turn.
    fn running_worker(&mut self, log: &mut LogSessionsLine) -> Option<&Worker<SessionsJob>> {
        if self.worker.is_none() {
            match (self.ports.start_worker)() {
                Ok(worker) => self.worker = Some(worker),
                Err(error) => log(
                    &format!("sessions: cannot start the worker thread: {error}"),
                    WORKER_START_FAILURE_LOG_KEY,
                ),
            }
        }
        self.worker.as_ref()
    }
}

/// Says so when the running sample was given this many ticks ago, and that is too long.
fn log_endless_sample(ticks_run: u64, log: &mut LogSessionsLine) {
    if ticks_run >= LONGEST_QUIET_SAMPLE_TICKS {
        let line = format!(
            "sessions: a sample has not ended in {LONGEST_QUIET_SAMPLE_TICKS} ticks; none is \
             taken until it does"
        );
        log(&line, ENDLESS_SAMPLE_LOG_KEY);
    }
}

#[cfg(test)]
mod tests;
