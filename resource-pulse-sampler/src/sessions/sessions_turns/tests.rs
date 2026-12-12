use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::{Duration, Instant};

use super::*;
use crate::sessions::herdr_protocol::{HerdrErrorCode, HerdrFailure};
use crate::worker::WorkerDuties;

/// Far longer than any step here takes: a wait this long is a failure, not a slow machine.
const STEP_LIMIT: Duration = Duration::from_secs(20);
const POLL_INTERVAL: Duration = Duration::from_millis(1);
/// The ticks between two turns while watched, on mains.
const WATCHED_TURN_TICKS: u64 = 5;

/// How a started worker behaves.
#[derive(Clone, Copy)]
enum WorkerBehaviour {
    /// Takes each job, and says what it was.
    Works,
    /// Ends at once, as one whose state panics.
    Ends,
    /// Is refused by the system.
    Refused,
}

/// The turns, with what their workers were given and what was logged.
struct TestTurns {
    turns: SessionsTurns,
    given_jobs: Receiver<SessionsJob>,
    behaviour: Rc<Cell<WorkerBehaviour>>,
    start_count: Rc<Cell<u32>>,
    battery_reads: Rc<Cell<u32>>,
    logged: Rc<RefCell<Vec<String>>>,
}

impl TestTurns {
    fn watched() -> TestTurns {
        let (job_sender, given_jobs) = mpsc::channel();
        let behaviour = Rc::new(Cell::new(WorkerBehaviour::Works));
        let start_count = Rc::new(Cell::new(0));
        let battery_reads = Rc::new(Cell::new(0));
        let ports = SessionsTurnsPorts {
            is_on_battery: {
                let battery_reads = Rc::clone(&battery_reads);
                Box::new(move || {
                    battery_reads.set(battery_reads.get() + 1);
                    false
                })
            },
            start_worker: {
                let (behaviour, start_count) = (Rc::clone(&behaviour), Rc::clone(&start_count));
                Box::new(move || {
                    start_count.set(start_count.get() + 1);
                    start_test_worker(behaviour.get(), job_sender.clone())
                })
            },
        };
        TestTurns {
            turns: SessionsTurns::new(true, ports),
            given_jobs,
            behaviour,
            start_count,
            battery_reads,
            logged: Rc::default(),
        }
    }

    fn take_tick(&mut self, tick_slot: u64) {
        let logged = Rc::clone(&self.logged);
        self.turns.take_tick(tick_slot, &mut |line, _| {
            logged.borrow_mut().push(line.to_string())
        });
    }

    fn take_outcome(&mut self, outcome: SessionsOutcome) -> bool {
        let logged = Rc::clone(&self.logged);
        let source = self.turns.take_outcome(outcome, &mut |line, _| {
            logged.borrow_mut().push(line.to_string())
        });
        source.is_some()
    }

    fn next_job(&self) -> SessionsJob {
        self.given_jobs.recv_timeout(STEP_LIMIT).unwrap()
    }

    fn wait_for_the_worker_to_end(&self) {
        let started_at = Instant::now();
        while !self.turns.worker.as_ref().unwrap().has_ended() {
            assert!(started_at.elapsed() < STEP_LIMIT, "the worker did not end");
            thread::sleep(POLL_INTERVAL);
        }
    }
}

/// A worker that passes each job on instead of sampling.
fn start_test_worker(
    behaviour: WorkerBehaviour,
    job_sender: Sender<SessionsJob>,
) -> io::Result<Worker<SessionsJob>> {
    let should_end = match behaviour {
        WorkerBehaviour::Refused => return Err(io::ErrorKind::WouldBlock.into()),
        WorkerBehaviour::Ends => true,
        WorkerBehaviour::Works => false,
    };
    let duties = WorkerDuties {
        make_state: move || {
            assert!(!should_end, "made to end");
            job_sender
        },
        goes_ahead: |_| false,
        run_job: |job_sender: &mut Sender<SessionsJob>, job| job_sender.send(job).unwrap(),
        deliver: |_| (),
    };
    Worker::start("test-sessions", duties)
}

fn source_taken_at(sampled_at_usec: u64) -> SessionsOutcome {
    SessionsOutcome::Sampled(Ok(SessionsSource::without_herdr(sampled_at_usec, 10)))
}

const SAMPLE_JOB: SessionsJob = SessionsJob::Sample {
    interval_seconds: 10,
};

#[test]
fn the_worker_starts_at_the_first_turn_and_never_again_while_it_lives() {
    let mut turns = TestTurns::watched();
    assert_eq!(turns.start_count.get(), 0);
    for tick_slot in 0..=3 * WATCHED_TURN_TICKS {
        turns.take_tick(tick_slot);
        if tick_slot % WATCHED_TURN_TICKS == 0 {
            assert_eq!(turns.next_job(), SAMPLE_JOB);
            turns.take_outcome(source_taken_at(tick_slot));
        }
    }
    assert!(turns.given_jobs.try_recv().is_err());
    assert_eq!(turns.start_count.get(), 1);
    assert_eq!(turns.battery_reads.get(), 4);
    assert!(turns.logged.borrow().is_empty());
}

#[test]
fn a_turn_is_skipped_while_a_sample_runs_and_the_next_one_samples() {
    let mut turns = TestTurns::watched();
    turns.take_tick(0);
    assert_eq!(turns.next_job(), SAMPLE_JOB);
    turns.take_tick(WATCHED_TURN_TICKS);
    assert!(turns.turns.running_sample_slot.is_some());
    assert_eq!(turns.battery_reads.get(), 1);
    turns.take_outcome(source_taken_at(1));
    // The skipped turn is not made up for: the next one is a whole interval after it.
    turns.take_tick(WATCHED_TURN_TICKS + 1);
    assert!(turns.turns.running_sample_slot.is_none());
    turns.take_tick(2 * WATCHED_TURN_TICKS);
    assert_eq!(turns.next_job(), SAMPLE_JOB);
    assert!(
        turns.given_jobs.try_recv().is_err(),
        "a skipped turn's job was given"
    );
}

#[test]
fn a_sample_that_never_ends_is_logged_at_the_turns_after_a_minute() {
    let mut turns = TestTurns::watched();
    for tick_slot in 0..LONGEST_QUIET_SAMPLE_TICKS {
        turns.take_tick(tick_slot);
    }
    assert!(turns.logged.borrow().is_empty());
    turns.take_tick(LONGEST_QUIET_SAMPLE_TICKS);
    assert_eq!(
        *turns.logged.borrow(),
        ["sessions: a sample has not ended for a minute or more; none is taken until it does"]
    );
}

#[test]
fn a_watcher_that_comes_while_a_sample_runs_gets_one_at_the_first_tick_after_it() {
    let mut turns = TestTurns::watched();
    turns.take_tick(0);
    assert_eq!(turns.next_job(), SAMPLE_JOB);
    turns.turns.set_watched(false);
    turns.turns.set_watched(true);
    turns.take_tick(1);
    turns.take_outcome(source_taken_at(1));
    turns.take_tick(2);
    assert_eq!(turns.next_job(), SAMPLE_JOB);
}

#[test]
fn a_worker_that_ended_is_started_again_at_the_next_turn_and_logged() {
    let mut turns = TestTurns::watched();
    turns.behaviour.set(WorkerBehaviour::Ends);
    turns.take_tick(0);
    turns.wait_for_the_worker_to_end();
    turns.behaviour.set(WorkerBehaviour::Works);
    turns.take_tick(WATCHED_TURN_TICKS - 1);
    assert_eq!(turns.start_count.get(), 1);
    turns.take_tick(WATCHED_TURN_TICKS);
    assert_eq!(turns.next_job(), SAMPLE_JOB);
    assert_eq!(turns.start_count.get(), 2);
    assert_eq!(
        *turns.logged.borrow(),
        ["sessions: the worker thread ended; starting another"]
    );
}

#[test]
fn a_worker_the_system_refuses_is_logged_and_tried_again_at_the_next_turn() {
    let mut turns = TestTurns::watched();
    turns.behaviour.set(WorkerBehaviour::Refused);
    turns.take_tick(0);
    assert_eq!(turns.logged.borrow().len(), 1);
    assert!(turns.logged.borrow()[0].starts_with("sessions: cannot start the worker thread: "));
    turns.behaviour.set(WorkerBehaviour::Works);
    turns.take_tick(WATCHED_TURN_TICKS);
    assert_eq!(turns.next_job(), SAMPLE_JOB);
}

#[test]
fn a_sample_that_fails_is_logged_and_the_latest_source_stays() {
    let mut turns = TestTurns::watched();
    assert!(turns.take_outcome(source_taken_at(7)));
    let failure = HerdrFailure::new(HerdrErrorCode::Timeout, "timed out after 2000 ms");
    let failure_line = format!("sessions: {failure}");
    assert!(!turns.take_outcome(SessionsOutcome::Sampled(Err(failure))));
    assert!(!turns.take_outcome(SessionsOutcome::Panicked("index out of bounds".to_string())));
    let latest_source = turns.turns.latest_source().unwrap();
    assert_eq!(latest_source.sampled_at_usec, 7);
    assert_eq!(
        *turns.logged.borrow(),
        [failure_line, "sessions: index out of bounds".to_string()]
    );
}
