//! What one look at each origin makes: the gate's checks are made again only when its reader read
//! again or a new sample of the sessions changed a check's session; a session found later names its
//! checks; a reader started again has read nothing; and no gate is always the checks of a machine
//! without one.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use super::*;
use crate::checks::checks_state::WaitingCheck;
use crate::checks::gate_files::RealGateFiles;
use crate::checks::machines_state::{Machine, MachineJob, RemoteRunPhase};
use crate::checks::published_checks::CheckSession;
use crate::checks::test_support::TestRoot;

/// The pid of the waiting check's `checks` process, and its shell's, a session's Claude process.
const CHECK_PID: u32 = 4_100;
const CLAUDE_PID: u32 = 4_000;
const NOW_USEC: u64 = 1_794_000_000_000_000;
/// Why the scripted gate could not be read, as a real reader's failure says it.
const UNREADABLE_GATE_LINE: &str = "/run/user/1000/checks/queue: Permission denied (os error 13)";

/// What the rows' readers share: what the next tick says, why the last read could not be made,
/// and how many ticks and readers there were.
#[derive(Default)]
struct ReaderScript {
    next_outcome: Option<TickOutcome>,
    read_failure: Option<String>,
    tick_count: usize,
    made_count: usize,
}

/// A reader whose checks are one waiting check, and whose ticks say what the script says.
struct ScriptedLook {
    script: Rc<RefCell<ReaderScript>>,
    checks: Checks,
}

impl GateLook for ScriptedLook {
    fn tick(&mut self, _now_usec: u64) -> TickOutcome {
        let mut script = self.script.borrow_mut();
        script.tick_count += 1;
        script.next_outcome.take().unwrap_or(TickOutcome::Unchanged)
    }

    fn checks(&self) -> &Checks {
        &self.checks
    }

    fn read_failure(&self) -> Option<String> {
        self.script.borrow().read_failure.clone()
    }
}

/// The gate's origin over scripted readers whose checks are one waiting check, the processes'
/// status files under `root`.
fn gate_origin(script: &Rc<RefCell<ReaderScript>>, root: &TestRoot) -> GateOrigin {
    let waiting = vec![WaitingCheck {
        label: "npm test".to_string(),
        is_exclusive: false,
        arrived_at_usec: NOW_USEC,
        needed_memory_bytes: None,
        pid: CHECK_PID,
    }];
    gate_origin_with_waiting(script, root, waiting)
}

/// The gate's origin over scripted readers whose checks are `waiting` alone, the processes' status
/// files under `root`.
fn gate_origin_with_waiting(
    script: &Rc<RefCell<ReaderScript>>,
    root: &TestRoot,
    waiting: Vec<WaitingCheck>,
) -> GateOrigin {
    let checks = Checks {
        is_gate_installed: true,
        waiting_count: waiting.len(),
        waiting,
        ..Checks::without_gate()
    };
    gate_origin_with_checks(script, root, checks)
}

/// The gate's origin over scripted readers whose checks are `checks`, the processes' status files
/// under `root`.
fn gate_origin_with_checks(
    script: &Rc<RefCell<ReaderScript>>,
    root: &TestRoot,
    checks: Checks,
) -> GateOrigin {
    let shared_script = Rc::clone(script);
    let make_look: MakeGateLook = Box::new(move || {
        shared_script.borrow_mut().made_count += 1;
        Box::new(ScriptedLook {
            script: Rc::clone(&shared_script),
            checks: checks.clone(),
        })
    });
    GateOrigin::new(make_look, Box::new(RealGateFiles), root.path.clone())
}

/// The session of the waiting check of a made look.
fn session_name_of(look: &ChecksLook) -> Option<String> {
    let ChecksLook::Made(Some(checks)) = look else {
        return None;
    };
    checks.waiting.first()?.session_name.clone()
}

/// Unchanged files make nothing; a read makes the checks; sessions sampled since make them again,
/// naming the check's session; a later sample that matches every check as before makes nothing,
/// one that renames the check's session makes them again; and a reader started again is a new one.
#[test]
fn the_gates_checks_are_made_again_only_when_read_or_sessions_moved() {
    let root = TestRoot::new();
    root.write(
        &format!("proc/{CHECK_PID}/status"),
        &format!("PPid:\t{CLAUDE_PID}\n"),
    );
    let script = Rc::new(RefCell::new(ReaderScript::default()));
    let mut origin = gate_origin(&script, &root);
    let no_sessions = || SessionByProcessId::new();
    let session_named = |name: &str| {
        let session = CheckSession {
            id: "w1:p1".to_string(),
            name: name.to_string(),
        };
        HashMap::from([(CLAUDE_PID, session)])
    };
    let one_session = || session_named("billing");
    let renamed_session = || session_named("invoices");
    let unsampled = ChecksSessions {
        sample_key: None,
        make: &no_sessions,
    };
    let sampled = ChecksSessions {
        sample_key: Some(7),
        make: &one_session,
    };
    let unchanged = origin.look(NOW_USEC, &unsampled).unwrap();
    script.borrow_mut().next_outcome = Some(TickOutcome::Read);
    let read = origin.look(NOW_USEC, &unsampled).unwrap();
    let with_sessions = origin.look(NOW_USEC, &sampled).unwrap();
    let again = origin.look(NOW_USEC, &sampled).unwrap();
    let same_matches = origin
        .look(
            NOW_USEC,
            &ChecksSessions {
                sample_key: Some(8),
                make: &one_session,
            },
        )
        .unwrap();
    let renamed = origin
        .look(
            NOW_USEC,
            &ChecksSessions {
                sample_key: Some(9),
                make: &renamed_session,
            },
        )
        .unwrap();
    origin.start_again();
    let after_start_again = origin.look(NOW_USEC, &sampled).unwrap();
    let script = script.borrow();
    assert_eq!(
        (
            unchanged,
            matches!(read, ChecksLook::Made(Some(_))),
            session_name_of(&read),
            session_name_of(&with_sessions),
            again,
            same_matches,
            session_name_of(&renamed),
            session_name_of(&after_start_again),
            (script.tick_count, script.made_count),
        ),
        (
            ChecksLook::Unchanged,
            true,
            None,
            Some("billing".to_string()),
            ChecksLook::Unchanged,
            ChecksLook::Unchanged,
            Some("invoices".to_string()),
            Some("billing".to_string()),
            (7, 2),
        )
    );
}

/// A gate that is there but could not be read makes no checks: the look says why, and makes no
/// sessions; and the look after a read that is whole again makes the checks, with the sessions
/// sampled meanwhile.
#[test]
fn a_gate_that_could_not_be_read_makes_no_checks_and_says_why() {
    let root = TestRoot::new();
    let script = Rc::new(RefCell::new(ReaderScript::default()));
    let mut origin = gate_origin(&script, &root);
    let sessions_made_count = RefCell::new(0);
    let counted_sessions = || {
        *sessions_made_count.borrow_mut() += 1;
        SessionByProcessId::new()
    };
    let sampled = ChecksSessions {
        sample_key: Some(7),
        make: &counted_sessions,
    };
    script.borrow_mut().read_failure = Some(UNREADABLE_GATE_LINE.to_string());
    script.borrow_mut().next_outcome = Some(TickOutcome::Read);
    let unreadable = origin.look(NOW_USEC, &sampled);
    let sessions_made_while_unreadable = *sessions_made_count.borrow();
    script.borrow_mut().read_failure = None;
    script.borrow_mut().next_outcome = Some(TickOutcome::Read);
    let read_whole = origin.look(NOW_USEC, &sampled);
    assert_eq!(
        (
            unreadable,
            sessions_made_while_unreadable,
            matches!(read_whole, Ok(ChecksLook::Made(Some(_)))),
        ),
        (Err(UNREADABLE_GATE_LINE.to_string()), 0, true)
    );
}

/// The origin's look says a gate that could not be read apart from a fixture that cannot be
/// served, as the two are served differently.
#[test]
fn the_origins_look_says_a_gate_that_could_not_be_read_as_such() {
    let root = TestRoot::new();
    let script = Rc::new(RefCell::new(ReaderScript::default()));
    let mut origin = ChecksOrigin::Gate(gate_origin(&script, &root));
    let no_sessions = || SessionByProcessId::new();
    let unsampled = ChecksSessions {
        sample_key: None,
        make: &no_sessions,
    };
    script.borrow_mut().read_failure = Some(UNREADABLE_GATE_LINE.to_string());
    script.borrow_mut().next_outcome = Some(TickOutcome::Read);
    assert_eq!(
        origin.look(NOW_USEC, &unsampled),
        Err(LookFailure::GateUnreadable(
            UNREADABLE_GATE_LINE.to_string()
        ))
    );
}

/// With no check listed, a new sample of the sessions costs nothing: the sessions by their process
/// are not made, and nothing is made again.
#[test]
fn sessions_sampled_with_no_check_listed_make_nothing() {
    let root = TestRoot::new();
    let script = Rc::new(RefCell::new(ReaderScript::default()));
    let mut origin = gate_origin_with_waiting(&script, &root, Vec::new());
    let sessions_made_count = RefCell::new(0_usize);
    let counted_sessions = || {
        *sessions_made_count.borrow_mut() += 1;
        SessionByProcessId::new()
    };
    script.borrow_mut().next_outcome = Some(TickOutcome::Read);
    let read = origin
        .look(
            NOW_USEC,
            &ChecksSessions {
                sample_key: Some(7),
                make: &counted_sessions,
            },
        )
        .unwrap();
    let later_samples: Vec<ChecksLook> = [8, 9]
        .into_iter()
        .map(|sample_key| {
            origin
                .look(
                    NOW_USEC,
                    &ChecksSessions {
                        sample_key: Some(sample_key),
                        make: &counted_sessions,
                    },
                )
                .unwrap()
        })
        .collect();
    assert_eq!(
        (
            matches!(read, ChecksLook::Made(Some(_))),
            later_samples,
            *sessions_made_count.borrow()
        ),
        (true, vec![ChecksLook::Unchanged, ChecksLook::Unchanged], 0)
    );
}

/// No gate: every look makes the checks of a machine without one, which a fixture or a gate never
/// gives unread.
#[test]
fn no_gate_is_always_the_checks_of_a_machine_without_one() {
    let no_sessions = || SessionByProcessId::new();
    let sessions = ChecksSessions {
        sample_key: None,
        make: &no_sessions,
    };
    let mut origin = ChecksOrigin::NoGate;
    let look = origin.look(NOW_USEC, &sessions).unwrap();
    let ChecksLook::Made(Some(checks)) = look else {
        panic!("no gate made nothing: {look:?}");
    };
    assert_eq!(
        (
            checks.is_gate_installed,
            checks.running.len(),
            checks.waiting_count
        ),
        (Some(false), 0, Some(0.0))
    );
}

/// A job that a check sent to another machine names its session as a check here does, by the
/// parents of its `checks` process, with no check listed here; a job started on the machine
/// directly names none, and asks for no walk.
#[test]
fn a_job_sent_to_another_machine_names_the_session_of_its_checks_process() {
    let root = TestRoot::new();
    root.write(
        &format!("proc/{CHECK_PID}/status"),
        &format!("PPid:\t{CLAUDE_PID}\n"),
    );
    let job_of = |pid: Option<u32>| MachineJob {
        label: Some("npm test".to_string()),
        project: Some("web".to_string()),
        started_at_usec: Some(NOW_USEC),
        is_sent_by_checks: Some(pid.is_some()),
        phase: pid.map(|_| RemoteRunPhase::Running),
        pid,
    };
    let machine = Machine {
        name: "build-box".to_string(),
        is_answering: true,
        last_answer_at_usec: None,
        is_accepting: Some(true),
        refuses_because: None,
        load: Some(6),
        load_limit: Some(14.0),
        cpu_count: Some(16),
        available_memory_gib: Some(21),
        slot_count: Some(2),
        waiting_count: Some(0),
        jobs: vec![job_of(Some(CHECK_PID)), job_of(None)],
    };
    let checks = Checks {
        is_gate_installed: true,
        machines: vec![machine],
        ..Checks::without_gate()
    };
    let script = Rc::new(RefCell::new(ReaderScript {
        next_outcome: Some(TickOutcome::Read),
        ..ReaderScript::default()
    }));
    let mut origin = gate_origin_with_checks(&script, &root, checks);
    let one_session = || {
        let session = CheckSession {
            id: "w1:p1".to_string(),
            name: "billing".to_string(),
        };
        HashMap::from([(CLAUDE_PID, session)])
    };
    let sampled = ChecksSessions {
        sample_key: Some(7),
        make: &one_session,
    };
    let ChecksLook::Made(Some(checks)) = origin.look(NOW_USEC, &sampled).unwrap() else {
        panic!("the checks were not made");
    };
    let session_names: Vec<Option<&str>> = checks.machines[0]
        .jobs
        .iter()
        .map(|job| job.session_name.as_deref())
        .collect();
    assert_eq!(session_names, [Some("billing"), None]);
}
