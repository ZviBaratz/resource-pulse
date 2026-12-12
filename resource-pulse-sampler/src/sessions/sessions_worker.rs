//! The sessions worker: the one thread that samples the sessions, so that the program's loop never
//! waits on herdr. Started at the first ask for the sessions, it lives for the life of the process
//! and sleeps between samples.

use std::io;
use std::sync::Arc;

use super::herdr_protocol::HerdrFailure;
use super::ports::HerdrRequester;
use super::sessions_sampler::SessionsSampler;
use super::sessions_source::SessionsSource;
use crate::worker::{Worker, WorkerDuties};

/// The thread's name, as `top -H` shows it.
const WORKER_THREAD_NAME: &str = "rp-sessions";

/// What the worker is given to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionsJob {
    /// Sample the sessions; the source carries the seconds to the next sample.
    Sample {
        /// The seconds between samples, at the shipped pace.
        interval_seconds: u64,
    },
}

impl SessionsJob {
    /// Whether the job goes ahead of the waiting ones that do not: a sample does not, since nobody
    /// waits for it.
    fn goes_ahead(&self) -> bool {
        match self {
            SessionsJob::Sample { .. } => false,
        }
    }
}

/// What came of a job.
#[derive(Debug)]
pub enum SessionsOutcome {
    /// A sample's source, or herdr's failure that ended it.
    Sampled(Result<SessionsSource, HerdrFailure>),
    /// The job panicked, with this text.
    Panicked(String),
}

/// Takes each outcome from the worker's thread into the channel the program's loop waits on.
pub type SendSessionsOutcome = Arc<dyn Fn(SessionsOutcome) + Send + Sync>;

/// Starts the worker, or says why the system would not. `make_sampler` runs on its thread: what the
/// sampler keeps never leaves it.
pub fn start_sessions_worker<Herdr: HerdrRequester + 'static>(
    make_sampler: impl FnOnce() -> SessionsSampler<Herdr> + Send + 'static,
    send_outcome: SendSessionsOutcome,
) -> io::Result<Worker<SessionsJob>> {
    let duties = WorkerDuties {
        make_state: make_sampler,
        goes_ahead: SessionsJob::goes_ahead,
        run_job: |sampler: &mut SessionsSampler<Herdr>, job| match job {
            SessionsJob::Sample { interval_seconds } => sampler.sample(interval_seconds),
        },
        deliver: move |outcome: Result<_, String>| {
            send_outcome(match outcome {
                Ok(sampled) => SessionsOutcome::Sampled(sampled),
                Err(panic_text) => SessionsOutcome::Panicked(panic_text),
            });
        },
    };
    Worker::start(WORKER_THREAD_NAME, duties)
}
