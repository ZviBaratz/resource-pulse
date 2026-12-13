//! What one look at each origin makes: the gate's checks are made again only when its reader read
//! again or the sessions were sampled since; a session found later names its checks; a reader
//! started again has read nothing; and no gate is always the checks of a machine without one.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use super::*;
use crate::checks::checks_state::WaitingCheck;
use crate::checks::gate_files::RealGateFiles;
use crate::checks::published_checks::CheckSession;
use crate::checks::test_support::TestRoot;

/// The pid of the waiting check's `checks` process, and its shell's, a session's Claude process.
const CHECK_PID: u32 = 4_100;
const CLAUDE_PID: u32 = 4_000;
const NOW_USEC: u64 = 1_794_000_000_000_000;

/// What the rows' readers share: what the next tick says, and how many ticks and readers there
/// were.
#[derive(Default)]
struct ReaderScript {
    next_outcome: Option<TickOutcome>,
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
}

/// The gate's origin over scripted readers, the processes' status files under `root`.
fn gate_origin(script: &Rc<RefCell<ReaderScript>>, root: &TestRoot) -> GateOrigin {
    let shared_script = Rc::clone(script);
    let make_look: MakeGateLook = Box::new(move || {
        shared_script.borrow_mut().made_count += 1;
        let checks = Checks {
            is_gate_installed: true,
            waiting: vec![WaitingCheck {
                label: "npm test".to_string(),
                is_exclusive: false,
                arrived_at_usec: NOW_USEC,
                needed_memory_bytes: None,
                pid: CHECK_PID,
            }],
            waiting_count: 1,
            ..Checks::without_gate()
        };
        Box::new(ScriptedLook {
            script: Rc::clone(&shared_script),
            checks,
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
/// naming the check's session; and a reader started again is a new one.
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
    let one_session = || {
        let session = CheckSession {
            id: "w1:p1".to_string(),
            name: "billing".to_string(),
        };
        HashMap::from([(CLAUDE_PID, session)])
    };
    let unsampled = ChecksSessions {
        sample_key: None,
        make: &no_sessions,
    };
    let sampled = ChecksSessions {
        sample_key: Some(7),
        make: &one_session,
    };
    let unchanged = origin.look(NOW_USEC, &unsampled);
    script.borrow_mut().next_outcome = Some(TickOutcome::Read);
    let read = origin.look(NOW_USEC, &unsampled);
    let with_sessions = origin.look(NOW_USEC, &sampled);
    let again = origin.look(NOW_USEC, &sampled);
    origin.start_again();
    let after_start_again = origin.look(NOW_USEC, &sampled);
    let script = script.borrow();
    assert_eq!(
        (
            unchanged,
            matches!(read, ChecksLook::Made(Some(_))),
            session_name_of(&read),
            session_name_of(&with_sessions),
            again,
            session_name_of(&after_start_again),
            (script.tick_count, script.made_count),
        ),
        (
            ChecksLook::Unchanged,
            true,
            None,
            Some("billing".to_string()),
            ChecksLook::Unchanged,
            Some("billing".to_string()),
            (5, 2),
        )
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
