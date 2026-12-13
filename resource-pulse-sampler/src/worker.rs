//! A thread for work that may block, so that the program's loop never waits on it. The thread
//! sleeps on a channel between jobs, with no timeout, and hands each job's outcome to the function
//! it was started with.

use std::io;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread::{self, JoinHandle};

use crate::caught_panic::catching_panic;

/// A running worker thread. Dropping it lets the thread end once it has done the jobs it was given.
#[derive(Debug)]
pub struct Worker<Job> {
    job_sender: Sender<Job>,
    thread: JoinHandle<()>,
}

/// The worker has ended, so the job it was given is lost.
#[derive(Debug, PartialEq, Eq)]
pub struct WorkerEnded;

/// What a worker does.
pub struct WorkerDuties<MakeState, Job, State, Outcome, Deliver> {
    /// Makes, on the worker's thread, what its jobs work on and keep between them, which so need
    /// not be `Send`.
    pub make_state: MakeState,
    /// Does one job, in the order they were given. A panic in it is caught, and costs that job
    /// alone.
    pub run_job: fn(&mut State, Job) -> Outcome,
    /// Takes each job's outcome, or the text of the panic that ended the job, on the worker's
    /// thread.
    pub deliver: Deliver,
}

impl<Job: Send + 'static> Worker<Job> {
    /// Starts the thread, named as `top -H` shows it (Linux keeps 15 bytes), or says why the system
    /// would not.
    pub fn start<MakeState, State, Outcome, Deliver>(
        thread_name: &str,
        duties: WorkerDuties<MakeState, Job, State, Outcome, Deliver>,
    ) -> io::Result<Worker<Job>>
    where
        MakeState: FnOnce() -> State + Send + 'static,
        State: 'static,
        Outcome: 'static,
        Deliver: Fn(Result<Outcome, String>) + Send + 'static,
    {
        let (job_sender, job_receiver) = mpsc::channel();
        let thread = thread::Builder::new()
            .name(thread_name.to_owned())
            .spawn(move || do_jobs(duties, &job_receiver))?;
        Ok(Worker { job_sender, thread })
    }

    /// Gives the worker a job, without waiting for it.
    pub fn give(&self, job: Job) -> Result<(), WorkerEnded> {
        self.job_sender.send(job).map_err(|_| WorkerEnded)
    }

    /// Whether the thread has ended. It does so while its [`Worker`] is held only when something
    /// outside a job's catch panicked.
    pub fn has_ended(&self) -> bool {
        self.thread.is_finished()
    }
}

/// The worker's thread: makes its state, then does the jobs until nobody can give it another.
fn do_jobs<MakeState, Job, State, Outcome, Deliver>(
    duties: WorkerDuties<MakeState, Job, State, Outcome, Deliver>,
    job_receiver: &Receiver<Job>,
) where
    MakeState: FnOnce() -> State,
    Deliver: Fn(Result<Outcome, String>),
{
    let WorkerDuties {
        make_state,
        run_job,
        deliver,
    } = duties;
    let mut state = make_state();
    for job in job_receiver {
        deliver(catching_panic(|| run_job(&mut state, job)));
    }
}

#[cfg(test)]
mod tests;
