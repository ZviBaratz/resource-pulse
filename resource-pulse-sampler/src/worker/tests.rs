use std::time::{Duration, Instant};

use super::*;

/// Far longer than any step here takes: a wait this long is a failure, not a slow machine.
const STEP_LIMIT: Duration = Duration::from_secs(20);
const POLL_INTERVAL: Duration = Duration::from_millis(1);
const THREAD_NAME: &str = "test-worker";

/// What the tests give a worker.
enum TestJob {
    /// Says that it runs, then waits until the test lets it go.
    Wait {
        started: Sender<()>,
        release: Receiver<()>,
    },
    Ordinary(u32),
    Urgent(u32),
    Panic,
}

/// A job's number and how many jobs its worker had done, or the text of its panic.
type CountedOutcome = Result<(u32, u32), String>;

/// A worker whose state counts its jobs, and the outcomes it delivers: each job's number and the
/// count so far.
fn counting_worker() -> (Worker<TestJob>, Receiver<CountedOutcome>) {
    let (outcome_sender, outcomes) = mpsc::channel();
    let duties = WorkerDuties {
        make_state: || 0,
        goes_ahead: |job| matches!(job, TestJob::Urgent(_)),
        run_job: |jobs_done: &mut u32, job| {
            *jobs_done += 1;
            match job {
                TestJob::Wait { started, release } => {
                    started.send(()).unwrap();
                    release.recv_timeout(STEP_LIMIT).unwrap();
                    (0, *jobs_done)
                }
                TestJob::Ordinary(number) | TestJob::Urgent(number) => (number, *jobs_done),
                TestJob::Panic => panic!("the job failed"),
            }
        },
        deliver: move |outcome| outcome_sender.send(outcome).unwrap(),
    };
    (Worker::start(THREAD_NAME, duties).unwrap(), outcomes)
}

#[test]
fn a_job_that_goes_ahead_passes_the_waiting_ones_but_not_the_running_one() {
    let (worker, outcomes) = counting_worker();
    let (started_sender, started) = mpsc::channel();
    let (release_sender, release) = mpsc::channel();
    let give = |job| worker.give(job).unwrap();
    give(TestJob::Wait {
        started: started_sender,
        release,
    });
    started.recv_timeout(STEP_LIMIT).unwrap();
    give(TestJob::Ordinary(1));
    give(TestJob::Urgent(2));
    give(TestJob::Urgent(3));
    assert!(
        outcomes.try_recv().is_err(),
        "an urgent job ended the running one"
    );
    release_sender.send(()).unwrap();
    let job_numbers: Vec<u32> = (0..4)
        .map(|_| outcomes.recv_timeout(STEP_LIMIT).unwrap().unwrap().0)
        .collect();
    assert_eq!(job_numbers, [0, 2, 3, 1]);
}

#[test]
fn a_job_that_panics_costs_itself_alone_and_the_state_is_kept() {
    let (worker, outcomes) = counting_worker();
    worker.give(TestJob::Ordinary(1)).unwrap();
    worker.give(TestJob::Panic).unwrap();
    worker.give(TestJob::Ordinary(2)).unwrap();
    let next_outcome = || outcomes.recv_timeout(STEP_LIMIT).unwrap();
    assert_eq!(next_outcome(), Ok((1, 1)));
    assert!(next_outcome().unwrap_err().contains("the job failed"));
    assert_eq!(next_outcome(), Ok((2, 3)));
    assert!(!worker.has_ended());
}

#[test]
fn a_worker_whose_state_cannot_be_made_has_ended_and_takes_no_job() {
    let duties = WorkerDuties {
        make_state: || panic!("no state"),
        goes_ahead: |_: &u32| false,
        run_job: |_: &mut (), _| (),
        deliver: |_| (),
    };
    let worker = Worker::start(THREAD_NAME, duties).unwrap();
    let started_at = Instant::now();
    while !worker.has_ended() && started_at.elapsed() < STEP_LIMIT {
        thread::sleep(POLL_INTERVAL);
    }
    assert!(worker.has_ended());
    assert_eq!(worker.give(1), Err(WorkerEnded));
}

#[test]
fn a_dropped_worker_does_the_jobs_it_was_given_and_ends() {
    let (worker, outcomes) = counting_worker();
    worker.give(TestJob::Ordinary(1)).unwrap();
    worker.give(TestJob::Ordinary(2)).unwrap();
    drop(worker);
    let job_numbers: Vec<u32> = outcomes.iter().map(|outcome| outcome.unwrap().0).collect();
    assert_eq!(job_numbers, [1, 2]);
}
