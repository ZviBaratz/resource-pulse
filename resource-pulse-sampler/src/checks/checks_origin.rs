//! Where the published checks come from, and what one look at it costs: checks-gate's files, read
//! again only when the reader finds they changed ([`super::gate_reader`]); no gate at all, for a
//! program with no runtime directory to find one in; or the checks fixture
//! (`--checks-fixture`), in place of the gate.
//!
//! The checks are made again from the gate's last read when its files changed, and also when a new
//! sample of the sessions changed the session some listed check is matched to, so a session found
//! later names its checks. Nothing else makes them: a look at an unchanged gate between samples of
//! the sessions allocates nothing, and a new sample costs, while any check is listed, the sessions
//! by their process and one match of the listed checks' kept chains ([`super::check_sessions`]), not
//! the checks made again; with none listed, nothing. A job on another machine that a check sent
//! from here counts as a listed check: it names its session the same way.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use super::check_sessions::CheckAncestors;
use super::checks_fixture::{ChecksFixture, ChecksFixtureLook};
use super::checks_state::Checks;
use super::gate_files::GateFiles;
use super::gate_reader::{ChecksGateReader, TickOutcome};
use super::published_checks::{CheckSession, PublishedChecks, SessionByProcessId};

/// The gate's reader, as a look needs it: the real one over the real files, or a row's.
pub trait GateLook {
    /// Looks at the gate at `now_usec` and reads it again when something may have changed
    /// ([`ChecksGateReader::tick`]).
    fn tick(&mut self, now_usec: u64) -> TickOutcome;
    /// The checks, as last read.
    fn checks(&self) -> &Checks;
}

impl<Files: GateFiles> GateLook for ChecksGateReader<Files> {
    fn tick(&mut self, now_usec: u64) -> TickOutcome {
        ChecksGateReader::tick(self, now_usec)
    }

    fn checks(&self) -> &Checks {
        ChecksGateReader::checks(self)
    }
}

/// Makes a reader that has read nothing: the first, and one in place of a reader whose read
/// panicked, whose state may be half made.
pub type MakeGateLook = Box<dyn Fn() -> Box<dyn GateLook>>;

/// The sessions the checks are matched to, made only when the checks are: the sessions of the
/// moment, by their Claude process.
pub struct ChecksSessions<'a> {
    /// What tells one sample of the sessions from the next (its time); `None` with none sampled.
    pub sample_key: Option<u64>,
    /// Makes the sessions by their process.
    pub make: &'a dyn Fn() -> SessionByProcessId,
}

/// What a look found.
#[derive(Debug, Clone, PartialEq)]
pub enum ChecksLook {
    /// Nothing was made again: the checks are those made last.
    Unchanged,
    /// The checks were made again: these, `None` for checks that could not be read. Boxed, as the
    /// checks are many times the size of the other variant.
    Made(Option<Box<PublishedChecks>>),
}

/// The gate as a source of checks: its reader, and what names each check's session.
pub struct GateOrigin {
    look: Box<dyn GateLook>,
    make_look: MakeGateLook,
    /// What a check's chain of parents is read through: only `/proc/<pid>/status`.
    process_files: Box<dyn GateFiles>,
    /// The root `/proc` is read under.
    fs_root: PathBuf,
    ancestors: CheckAncestors,
    /// The sessions' sample the checks were last matched with.
    sessions_key_made_with: Option<u64>,
    /// The session each listed check was matched to when the checks were last made, by the check's
    /// pid.
    session_by_check_pid_made_with: SessionByCheckPid,
}

/// The session each listed check is matched to, `None` for none, by the check's pid.
type SessionByCheckPid = HashMap<u32, Option<CheckSession>>;

impl GateOrigin {
    /// The gate, read through the readers `make_look` makes, each check's parents read through
    /// `process_files` under `fs_root`.
    pub fn new(
        make_look: MakeGateLook,
        process_files: Box<dyn GateFiles>,
        fs_root: PathBuf,
    ) -> GateOrigin {
        GateOrigin {
            look: make_look(),
            make_look,
            process_files,
            fs_root,
            ancestors: CheckAncestors::default(),
            sessions_key_made_with: None,
            session_by_check_pid_made_with: SessionByCheckPid::new(),
        }
    }

    /// Looks at the gate at `now_usec`, and makes the checks again when it was read again, or when
    /// the sessions were sampled since and the session some listed check is matched to changed.
    fn look(&mut self, now_usec: u64, sessions: &ChecksSessions) -> ChecksLook {
        let outcome = self.look.tick(now_usec);
        let have_sessions_changed = sessions.sample_key != self.sessions_key_made_with;
        if outcome == TickOutcome::Unchanged && !have_sessions_changed {
            return ChecksLook::Unchanged;
        }
        self.sessions_key_made_with = sessions.sample_key;
        let checks_read = self.look.checks();
        let is_any_check_listed = checks_read.listed_process_ids().next().is_some();
        let sessions_by_process = if sessions.sample_key.is_some() && is_any_check_listed {
            (sessions.make)()
        } else {
            SessionByProcessId::new()
        };
        let session_by_check_pid = self.match_listed_checks(&sessions_by_process);
        if outcome == TickOutcome::Unchanged
            && session_by_check_pid == self.session_by_check_pid_made_with
        {
            return ChecksLook::Unchanged;
        }
        let checks = PublishedChecks::of_gate(self.look.checks(), |pid| {
            session_by_check_pid.get(&pid).cloned().flatten()
        });
        self.session_by_check_pid_made_with = session_by_check_pid;
        ChecksLook::Made(Some(Box::new(checks)))
    }

    /// The session each check of the last read is matched to, by its pid, and each job a check sent
    /// to another machine; the chains of checks no longer listed are forgotten.
    fn match_listed_checks(
        &mut self,
        sessions_by_process: &SessionByProcessId,
    ) -> SessionByCheckPid {
        let checks = self.look.checks();
        let listed_pids: HashSet<u32> = checks.listed_process_ids().collect();
        self.ancestors.keep_only(&listed_pids);
        let (ancestors, files, fs_root) = (
            &mut self.ancestors,
            self.process_files.as_ref(),
            &self.fs_root,
        );
        listed_pids
            .into_iter()
            .map(|pid| {
                let session = ancestors.session_of(pid, sessions_by_process, files, fs_root);
                (pid, session)
            })
            .collect()
    }

    /// Starts again with a reader that has read nothing, and forgets what it made with.
    fn start_again(&mut self) {
        self.look = (self.make_look)();
        self.sessions_key_made_with = None;
        self.session_by_check_pid_made_with.clear();
    }
}

/// Where the checks come from.
pub enum ChecksOrigin {
    /// checks-gate's files.
    Gate(GateOrigin),
    /// No runtime directory, so no gate to find: always the checks of a machine without one.
    NoGate,
    /// The checks fixture, the gate never read.
    Fixture(ChecksFixture),
}

impl ChecksOrigin {
    /// One look at the checks at `now_usec`. `Err` is the line to log when the fixture was read
    /// again and cannot be served: the checks before are kept.
    pub fn look(&mut self, now_usec: u64, sessions: &ChecksSessions) -> Result<ChecksLook, String> {
        match self {
            ChecksOrigin::Gate(gate_origin) => Ok(gate_origin.look(now_usec, sessions)),
            ChecksOrigin::NoGate => Ok(ChecksLook::Made(Some(Box::new(PublishedChecks::of_gate(
                &Checks::without_gate(),
                |_| None,
            ))))),
            ChecksOrigin::Fixture(checks_fixture) => match checks_fixture.look()? {
                ChecksFixtureLook::Unchanged => Ok(ChecksLook::Unchanged),
                ChecksFixtureLook::Read(checks) => Ok(ChecksLook::Made(checks)),
            },
        }
    }

    /// After a look that panicked: the gate's next look reads it whole again.
    pub fn start_again(&mut self) {
        if let ChecksOrigin::Gate(gate_origin) = self {
            gate_origin.start_again();
        }
    }
}

#[cfg(test)]
mod tests;
