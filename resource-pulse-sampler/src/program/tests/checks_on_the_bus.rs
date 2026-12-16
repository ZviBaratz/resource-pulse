//! The checks as the bus serves them, through a bus the row fakes and a gate whose reader the row
//! scripts: when the gate is read (never with no watch; at the first watch of all; at a
//! `GetChecks` with none), which ticks send a change and where, what a vanished caller leaves, and
//! what a look that panicked costs, and what a gate that could not be read sends. Each row holds `checksDouble.js`'s rule for the same steps.

use super::*;
use crate::checks::checks_origin::{ChecksOrigin, GateLook, GateOrigin, MakeGateLook};
use crate::checks::checks_state::{Checks, WaitingCheck};
use crate::checks::gate_files::RealGateFiles;
use crate::checks::gate_reader::{ChecksGateReader, TickOutcome};
use crate::checks::test_support::{LoggedFiles, TestRoot};
use crate::constants::{
    CHECKS_INTERFACE_NAME, GET_CHECKS_METHOD_NAME, UNWATCH_CHECKS_METHOD_NAME,
    WATCH_CHECKS_METHOD_NAME,
};
use crate::program::calls::{answer_call, drop_vanished_caller, end_watch, start_watch, CallReply};
use crate::program::checks_serving::sessions_by_process_of;
use crate::program::tick_loop::{BusOutlet, TickLoopOutlet};
use crate::test_support::sessions_source_of;
use crate::watchdog::Notification;

/// The text a planted panic in the gate's reader carries.
const READ_PANIC_MESSAGE: &str = "the gate's reader exploded";
/// The pid of each waiting check's `checks` process.
const CHECK_PID: u32 = 4_100;
/// Why the scripted gate could not be read, as a real reader's failure says it.
const UNREADABLE_GATE_LINE: &str = "/run/user/1000/checks/queue: Permission denied (os error 13)";

/// The gate as the row scripts it: the checks its files hold, whether its files can be read,
/// whether the next tick finds a change or panics, and how many ticks and readers there were.
#[derive(Default)]
struct GateScript {
    waiting_count: usize,
    is_unreadable: bool,
    is_next_tick_a_change: bool,
    is_next_tick_a_panic: bool,
    tick_count: usize,
    made_count: usize,
}

impl GateScript {
    /// The checks the gate's files hold: as many waiting as the script says.
    fn checks(&self) -> Checks {
        let waiting_check = WaitingCheck {
            label: "npm test".to_string(),
            is_exclusive: false,
            arrived_at_usec: SERVICE_STARTED_AT_USEC,
            needed_memory_bytes: None,
            pid: CHECK_PID,
        };
        Checks {
            is_gate_installed: true,
            waiting: vec![waiting_check; self.waiting_count],
            waiting_count: self.waiting_count,
            ..Checks::without_gate()
        }
    }
}

/// A reader of the scripted gate: its first tick reads, as a real reader's does, and a later one
/// reads only when the script says the files changed, or after a read that could not be made.
struct ScriptedReader {
    script: Rc<RefCell<GateScript>>,
    has_read: bool,
    checks: Checks,
    read_failure: Option<String>,
}

impl GateLook for ScriptedReader {
    fn tick(&mut self, _now_usec: u64) -> TickOutcome {
        let mut script = self.script.borrow_mut();
        script.tick_count += 1;
        if std::mem::take(&mut script.is_next_tick_a_panic) {
            drop(script);
            panic!("{READ_PANIC_MESSAGE}");
        }
        let is_change = std::mem::take(&mut script.is_next_tick_a_change);
        if self.has_read && !is_change && self.read_failure.is_none() {
            return TickOutcome::Unchanged;
        }
        self.has_read = true;
        self.checks = script.checks();
        self.read_failure = script
            .is_unreadable
            .then(|| UNREADABLE_GATE_LINE.to_string());
        TickOutcome::Read
    }

    fn checks(&self) -> &Checks {
        &self.checks
    }

    fn read_failure(&self) -> Option<String> {
        self.read_failure.clone()
    }
}

/// A service whose checks come from the scripted gate, the script, and the bus's outlet on a fake
/// bus.
struct ChecksService {
    test: TestService,
    script: Rc<RefCell<GateScript>>,
    outlet: BusOutlet<FakeWatchBus>,
}

impl ChecksService {
    /// The service over a gate with one check waiting.
    fn new() -> ChecksService {
        let script = Rc::new(RefCell::new(GateScript {
            waiting_count: 1,
            ..GateScript::default()
        }));
        let shared_script = Rc::clone(&script);
        let make_look: MakeGateLook = Box::new(move || {
            shared_script.borrow_mut().made_count += 1;
            Box::new(ScriptedReader {
                script: Rc::clone(&shared_script),
                has_read: false,
                checks: Checks::without_gate(),
                read_failure: None,
            })
        });
        ChecksService::over(make_look, script)
    }

    /// The service over the readers `make_look` makes, and the script of the scripted ones.
    fn over(make_look: MakeGateLook, script: Rc<RefCell<GateScript>>) -> ChecksService {
        let mut test = TestService::at_fixture("root-a", &[]);
        let fs_root = fixture_root("root-a");
        let gate_origin = GateOrigin::new(make_look, Box::new(RealGateFiles), fs_root);
        test.service
            .serve_checks_from(ChecksOrigin::Gate(gate_origin));
        ChecksService {
            test,
            script,
            outlet: BusOutlet {
                bus: FakeWatchBus::default(),
                notify_watchdog: Box::new(|| Ok(Notification::Sent)),
            },
        }
    }

    /// Answers a call of the checks' interface from `caller` through the outlet's bus.
    fn call(&mut self, caller: &str, member: &str) {
        let message = zbus::Message::method_call(RESOURCE_PULSE_OBJECT_PATH, member)
            .sender(caller)
            .interface(CHECKS_INTERFACE_NAME)
            .build(&())
            .unwrap();
        let call = IncomingCall::from_message(message);
        answer_call(&self.outlet.bus, &mut self.test.service, &call);
    }

    /// `GetChecks` from FIRST_CALLER, and the waiting count its reply has.
    fn waiting_count_got(&mut self) -> Value {
        self.call(FIRST_CALLER, GET_CHECKS_METHOD_NAME);
        let replies = self.outlet.bus.replies.take();
        let [(_, CallReply::Text(state_text))] = replies.as_slice() else {
            panic!("not one text: {replies:?}");
        };
        parse_json(state_text)["checks"]["waitingCount"].clone()
    }

    /// One tick of the program: the sampler's tick, then the bus outlet's end of it.
    fn tick(&mut self) {
        self.test.advance_clock(INTERVAL_USEC);
        let sample_text = self.test.service.run_tick();
        let _ = self
            .outlet
            .finish_tick(&mut self.test.service, sample_text.as_deref());
    }

    /// How many times the gate was looked at.
    fn tick_count(&self) -> usize {
        self.script.borrow().tick_count
    }

    /// What the bus was asked to do, Samples left out.
    fn events_but_samples(&self) -> Vec<String> {
        let events = self.outlet.bus.events();
        events
            .into_iter()
            .filter(|event| !event.starts_with("Sample "))
            .collect()
    }
}

/// With no watch held, ticks touch nothing of the gate and send nothing.
#[test]
fn ticks_with_no_watch_read_nothing_of_the_gate() {
    let mut checks = ChecksService::new();
    for _ in 0..3 {
        checks.tick();
    }
    assert_eq!(
        (checks.tick_count(), checks.events_but_samples()),
        (0, Vec::<String>::new())
    );
}

/// With no watch held, ticks look at no file of a real gate, its other machines' folders and files
/// included; the first watch then looks at them all.
#[test]
fn ticks_with_no_watch_look_at_no_file_of_the_gate_or_of_its_other_machines() {
    let root = TestRoot::new();
    root.make_gate_folders();
    root.write(
        "run/checks/machines/build-box",
        r#"{"format":1,"checked_at":1,"reachable":false,"jobs":[]}"#,
    );
    root.write("run/checks/remote-runs/.keep", "");
    let log = Rc::new(RefCell::new(Vec::new()));
    let (paths, shared_log) = (root.gate_paths(), Rc::clone(&log));
    let make_look: MakeGateLook = Box::new(move || {
        let files = LoggedFiles {
            log: Rc::clone(&shared_log),
        };
        Box::new(ChecksGateReader::new(paths.clone(), files))
    });
    let mut checks = ChecksService::over(make_look, Rc::default());
    for _ in 0..3 {
        checks.tick();
    }
    let looks_unwatched = log.borrow().len();
    checks.call(FIRST_CALLER, WATCH_CHECKS_METHOD_NAME);
    let looks_watched = log.borrow().clone();
    let has_looked_at = |look: &str| looks_watched.iter().any(|logged| logged == look);
    assert_eq!(
        (
            looks_unwatched,
            has_looked_at("time machines"),
            has_looked_at("span build-box"),
            has_looked_at("list remote-runs"),
        ),
        (0, true, true, true)
    );
}

/// A `GetChecks` with no watch reads the gate for that answer and keeps it as the checks read
/// last; ticks between still read nothing.
#[test]
fn get_checks_with_no_watch_reads_for_that_answer() {
    let mut checks = ChecksService::new();
    let first = checks.waiting_count_got();
    checks.script.borrow_mut().waiting_count = 2;
    checks.script.borrow_mut().is_next_tick_a_change = true;
    checks.tick();
    let ticks_after_tick = checks.tick_count();
    let second = checks.waiting_count_got();
    assert_eq!(
        (first, ticks_after_tick, second, checks.tick_count()),
        (Value::from(1), 1, Value::from(2), 2)
    );
}

/// The first watch of all reads the gate before its reply and sends no change; a second caller's
/// reads nothing; while one is held, `GetChecks` answers the checks read last and reads nothing.
#[test]
fn the_first_watch_reads_before_its_reply_and_get_checks_then_reads_nothing() {
    let mut checks = ChecksService::new();
    checks.call(FIRST_CALLER, WATCH_CHECKS_METHOD_NAME);
    let ticks_after_first_watch = checks.tick_count();
    checks.call(SECOND_CALLER, WATCH_CHECKS_METHOD_NAME);
    checks.outlet.bus.replies.take();
    let got = checks.waiting_count_got();
    assert_eq!(
        (
            ticks_after_first_watch,
            checks.tick_count(),
            got,
            checks.outlet.bus.events()
        ),
        (
            1,
            1,
            Value::from(1),
            vec![
                format!("follow {FIRST_CALLER}"),
                format!("follow {SECOND_CALLER}")
            ]
        )
    );
}

/// While a watch is held, a tick whose read changed what is drawn sends one change, right after
/// its Sample; a tick that read again and found the same checks (a ticket rewritten, or touched)
/// sends none; and unwatched again, ticks read nothing.
#[test]
fn a_watched_tick_sends_one_change_after_its_sample_and_none_for_the_same_checks() {
    let mut checks = ChecksService::new();
    checks.call(FIRST_CALLER, WATCH_CHECKS_METHOD_NAME);
    checks.tick();
    checks.script.borrow_mut().is_next_tick_a_change = true;
    checks.tick();
    checks.script.borrow_mut().waiting_count = 3;
    checks.script.borrow_mut().is_next_tick_a_change = true;
    checks.tick();
    let events = checks.outlet.bus.events();
    checks.call(FIRST_CALLER, UNWATCH_CHECKS_METHOD_NAME);
    let ticks_while_watched = checks.tick_count();
    checks.tick();
    assert_eq!(
        (events, ticks_while_watched, checks.tick_count()),
        (
            vec![
                format!("follow {FIRST_CALLER}"),
                "Sample 1 tick".to_string(),
                "Sample 2 tick".to_string(),
                "Sample 3 tick".to_string(),
                "ChecksChanged waiting 3".to_string(),
            ],
            4,
            4
        )
    );
}

/// A caller whose name vanished drops its checks watches with the others' (the bus link has
/// stopped following it already); the next tick reads nothing.
#[test]
fn a_vanished_callers_checks_watches_are_dropped() {
    let mut checks = ChecksService::new();
    checks.call(FIRST_CALLER, WATCH_CHECKS_METHOD_NAME);
    checks.call(FIRST_CALLER, WATCH_CHECKS_METHOD_NAME);
    drop_vanished_caller(&checks.outlet.bus, &mut checks.test.service, FIRST_CALLER);
    checks.tick();
    assert_eq!(
        (
            checks.test.service.checks_face.is_watched(),
            checks.tick_count(),
            checks.events_but_samples()
        ),
        (false, 1, vec![format!("follow {FIRST_CALLER}")])
    );
}

/// A caller holding a checks watch beside a sessions watch is unfollowed only once its last watch of
/// any kind ends; a caller holding a detail watch and a checks watch that vanishes drops both, and
/// the sampler hears no detail watch is held, so a later caller's detail watch, past the reveal
/// cooldown, reveals again.
#[test]
fn a_caller_with_watches_of_two_kinds_stays_followed_until_its_last_and_vanishes_whole() {
    let mut checks = ChecksService::new();
    let reveal_count = |checks: &ChecksService| {
        let events = checks.outlet.bus.events();
        events
            .iter()
            .filter(|event| event.ends_with(" reveal"))
            .count()
    };
    let watch_call = |checks: &mut ChecksService, is_start: bool, kind: WatchKind, caller: &str| {
        let watch_step = if is_start { start_watch } else { end_watch };
        watch_step(kind, &checks.outlet.bus, &mut checks.test.service, caller);
    };
    watch_call(&mut checks, true, WatchKind::Sessions, FIRST_CALLER);
    watch_call(&mut checks, true, WatchKind::Checks, FIRST_CALLER);
    watch_call(&mut checks, false, WatchKind::Sessions, FIRST_CALLER);
    let events_after_sessions_unwatch = checks.events_but_samples();
    watch_call(&mut checks, false, WatchKind::Checks, FIRST_CALLER);
    let events_after_checks_unwatch = checks.events_but_samples();
    checks.tick();
    checks.tick();
    checks.test.advance_clock(WATCH_AFTER_LAST_TICK_USEC);
    watch_call(&mut checks, true, WatchKind::Detail, SECOND_CALLER);
    watch_call(&mut checks, true, WatchKind::Checks, SECOND_CALLER);
    drop_vanished_caller(&checks.outlet.bus, &mut checks.test.service, SECOND_CALLER);
    let service = &checks.test.service;
    let watches_after_vanish = (
        service.checks_face.is_watched(),
        service.face.detail_watches.total(),
        service.sessions_face.watches.total(),
    );
    let reveals_before = reveal_count(&checks);
    for _ in 0..3 {
        checks.tick();
    }
    checks.test.advance_clock(WATCH_AFTER_LAST_TICK_USEC);
    watch_call(&mut checks, true, WatchKind::Detail, THIRD_CALLER);
    let reveals_after = reveal_count(&checks);
    assert_eq!(
        (
            events_after_sessions_unwatch,
            events_after_checks_unwatch,
            watches_after_vanish,
            (reveals_before, reveals_after),
        ),
        (
            vec![format!("follow {FIRST_CALLER}")],
            vec![
                format!("follow {FIRST_CALLER}"),
                format!("unfollow {FIRST_CALLER}")
            ],
            (false, 0, 0),
            (1, 2),
        )
    );
}

/// A read that panicked costs that look alone: it is logged under one key, its checks are sent
/// once as checks that could not be read, and the next look starts a new reader that reads the
/// gate whole and sends them again.
#[test]
fn a_read_that_panicked_publishes_null_checks_once_and_the_next_reads_again() {
    let mut checks = ChecksService::new();
    checks.call(FIRST_CALLER, WATCH_CHECKS_METHOD_NAME);
    checks.script.borrow_mut().is_next_tick_a_panic = true;
    checks.tick();
    checks.tick();
    checks.tick();
    let logged = checks.test.logged();
    assert_eq!(
        (
            checks.events_but_samples(),
            checks.script.borrow().made_count
        ),
        (
            vec![
                format!("follow {FIRST_CALLER}"),
                "ChecksChanged waiting null".to_string(),
                "ChecksChanged waiting 1".to_string(),
            ],
            2
        )
    );
    assert!(
        logged.len() == 1 && logged[0].contains(READ_PANIC_MESSAGE),
        "{logged:?}"
    );
}

/// A gate that is there but could not be read is sent once as checks that could not be read, never
/// as a queue with nothing in it, and logged under one key however many ticks it lasts; once a read
/// is whole again, the next tick sends the checks, with no change to the gate's files.
#[test]
fn a_gate_that_could_not_be_read_publishes_null_checks_once_and_the_checks_once_read_whole() {
    let mut checks = ChecksService::new();
    checks.call(FIRST_CALLER, WATCH_CHECKS_METHOD_NAME);
    checks.script.borrow_mut().is_unreadable = true;
    checks.script.borrow_mut().is_next_tick_a_change = true;
    checks.tick();
    checks.tick();
    checks.tick();
    let events_while_unreadable = checks.events_but_samples();
    let logged = checks.test.logged();
    checks.script.borrow_mut().is_unreadable = false;
    checks.tick();
    checks.tick();
    assert_eq!(
        (
            events_while_unreadable,
            checks.events_but_samples(),
            checks.script.borrow().made_count
        ),
        (
            vec![
                format!("follow {FIRST_CALLER}"),
                "ChecksChanged waiting null".to_string(),
            ],
            vec![
                format!("follow {FIRST_CALLER}"),
                "ChecksChanged waiting null".to_string(),
                "ChecksChanged waiting 1".to_string(),
            ],
            1
        )
    );
    assert!(
        logged.len() == 1
            && logged[0].contains("the checks gate could not be read")
            && logged[0].contains(UNREADABLE_GATE_LINE),
        "{logged:?}"
    );
}

/// `GetChecks` with no watch held, of a gate that could not be read, answers checks that could not
/// be read; a later one, once the gate can be read again, answers the queue.
#[test]
fn get_checks_of_a_gate_that_could_not_be_read_answers_null_checks() {
    let mut checks = ChecksService::new();
    checks.script.borrow_mut().is_unreadable = true;
    let count_while_unreadable = checks.waiting_count_got();
    checks.script.borrow_mut().is_unreadable = false;
    assert_eq!(
        (count_while_unreadable, checks.waiting_count_got()),
        (Value::Null, Value::from(1))
    );
}

/// The sessions the checks are matched to: each sampled row whose Claude process is known, by
/// that pid, named as its row; none with nothing sampled.
#[test]
fn the_sessions_by_process_are_the_rows_with_a_known_process() {
    let mut source = sessions_source_of("session-a", Some("p1"));
    let unknown_process_row = source.rows[0].clone();
    source.rows[0].process_id = Some(4_000);
    source.rows.push(unknown_process_row);
    let sessions = sessions_by_process_of(Some(&source));
    assert_eq!(
        (
            sessions.len(),
            sessions.get(&4_000).map(|session| session.id.as_str()),
            sessions_by_process_of(None).len()
        ),
        (1, Some("session-a"), 0)
    );
}
