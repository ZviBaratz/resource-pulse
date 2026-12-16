//! The checks queue as the service serves it (`Checks1`), held to the tests' double
//! (`gnome-shell/tests/checksDouble.js`): the checks are read at the first watch of all, before
//! its reply, with no signal; at a `GetChecks` while no watch is held, for that answer, kept as the
//! checks read last; and at each tick while any watch is held, where a reading that differs by the
//! extension's rule (`isSameChecks`) is one `ChecksChanged`. With no watch held a tick touches
//! nothing of the gate. Every read is on the loop's thread, inside a catch: a look that panicked
//! costs that look alone, is logged under one key, and counts as checks that could not be read,
//! which are sent once. So does a gate that is there but could not be read, logged under a key of
//! its own; the checks are sent again once a read is whole.

use std::path::Path;

use crate::caught_panic::catching_panic;
use crate::checks::checks_fixture::ChecksFixture;
use crate::checks::checks_origin::{
    ChecksLook, ChecksOrigin, ChecksSessions, GateLook, GateOrigin, LookFailure,
};
use crate::checks::gate_files::RealGateFiles;
use crate::checks::gate_paths::GatePaths;
use crate::checks::gate_reader::ChecksGateReader;
use crate::checks::published_checks::{CheckSession, PublishedChecks, SessionByProcessId};
use crate::checks_face::ChecksChange;
use crate::sessions::sessions_source::SessionsSource;
use crate::sessions::sessions_turns::SessionsTurns;

use super::sampler_service::SamplerService;
use super::{
    CHECKS_FIXTURE_FAILURE_LOG_KEY, CHECKS_GATE_UNREADABLE_LOG_KEY, CHECKS_LOOK_FAILURE_LOG_KEY,
};

/// Where the program reads the checks: checks-gate's files where the environment names a runtime
/// directory (`XDG_RUNTIME_DIR`, and the state directory for its journal), `/proc` and the cgroups
/// read under `fs_root`; no gate without one.
pub(super) fn checks_origin_of_environment(fs_root: &Path) -> ChecksOrigin {
    let Some(gate_paths) = GatePaths::from_environment(|name| std::env::var_os(name), fs_root)
    else {
        return ChecksOrigin::NoGate;
    };
    let make_look = Box::new(move || {
        let reader = ChecksGateReader::new(gate_paths.clone(), RealGateFiles);
        Box::new(reader) as Box<dyn GateLook>
    });
    ChecksOrigin::Gate(GateOrigin::new(
        make_look,
        Box::new(RealGateFiles),
        fs_root.to_path_buf(),
    ))
}

/// The sessions of a sample by the pid of their Claude process, each as its row names it; a row
/// whose process is not known names no check. Two rows with one pid (one process is one pane, so
/// none is expected) keep the later row's session, as the collect keeps the last of a key.
pub(super) fn sessions_by_process_of(source: Option<&SessionsSource>) -> SessionByProcessId {
    source
        .map(|source| source.rows.as_slice())
        .unwrap_or_default()
        .iter()
        .filter_map(|row| {
            let process_id = row.process_id?;
            let session = CheckSession {
                id: row.id.clone(),
                name: row.name.clone(),
            };
            Some((process_id, session))
        })
        .collect()
}

impl SamplerService {
    /// Serves the checks read from `checks_origin`, from now on.
    pub(super) fn serve_checks_from(&mut self, checks_origin: ChecksOrigin) {
        self.checks_origin = Some(checks_origin);
    }

    /// Serves the checks from this fixture, from now on: the gate is never read, and `GetChecks`
    /// has the file's checks at once.
    pub(super) fn serve_checks_fixture(&mut self, checks_fixture: ChecksFixture) {
        self.checks_face
            .keep_reading(checks_fixture.checks().cloned());
        self.checks_origin = Some(ChecksOrigin::Fixture(checks_fixture));
    }

    /// Before a `GetChecks` is answered: while no watch is held, the checks are read for it, and
    /// kept as the checks read last; while one is, the answer is what was read last.
    pub(super) fn read_checks_for_call(&mut self) {
        if self.checks_face.is_watched() {
            return;
        }
        if let ChecksLook::Made(checks) = self.look_at_checks_inside_catch() {
            self.checks_face.keep_reading(checks.map(|checks| *checks));
        }
    }

    /// After the checks watches changed: the first watch of all reads the checks at once, before
    /// its reply, sending nothing.
    pub(super) fn tell_checks_whether_watched(&mut self) {
        let is_watched = self.checks_face.is_watched();
        let is_first_watch = is_watched && !self.were_checks_watched;
        self.were_checks_watched = is_watched;
        if !is_first_watch {
            return;
        }
        if let ChecksLook::Made(checks) = self.look_at_checks_inside_catch() {
            self.checks_face.keep_reading(checks.map(|checks| *checks));
        }
    }

    /// The checks' look of a tick, once its Sample has gone: nothing while no watch is held;
    /// otherwise the `ChecksChanged` to send when the checks made again differ from those read
    /// before.
    pub(super) fn look_at_checks_at_tick(&mut self) -> Option<ChecksChange> {
        if !self.checks_face.is_watched() {
            return None;
        }
        match self.look_at_checks_inside_catch() {
            ChecksLook::Unchanged => None,
            ChecksLook::Made(checks) => {
                let published_at_usec = self.real_usec();
                self.checks_face
                    .take_reading(checks.map(|checks| *checks), published_at_usec)
            }
        }
    }

    /// One look at the checks, inside a catch. A fixture that no longer serves is logged, and its
    /// checks before kept. A panic is logged under one key, the gate's reader starts again, and the
    /// look counts as checks that could not be read. A gate that could not be read is logged under
    /// a key of its own, and counts as checks that could not be read too.
    fn look_at_checks_inside_catch(&mut self) -> ChecksLook {
        let now_usec = self.real_usec();
        let source = self
            .sessions_turns
            .as_ref()
            .and_then(SessionsTurns::latest_source);
        let sample_key = source.map(|source| source.sampled_at_usec);
        let make_sessions = || sessions_by_process_of(source);
        let sessions = ChecksSessions {
            sample_key,
            make: &make_sessions,
        };
        let Some(checks_origin) = self.checks_origin.as_mut() else {
            return ChecksLook::Unchanged;
        };
        let looked = catching_panic(|| checks_origin.look(now_usec, &sessions));
        match looked {
            Ok(Ok(checks_look)) => checks_look,
            Ok(Err(LookFailure::FixtureNotServed(failure_line))) => {
                self.log_failure(&failure_line, CHECKS_FIXTURE_FAILURE_LOG_KEY);
                ChecksLook::Unchanged
            }
            Ok(Err(LookFailure::GateUnreadable(failure_line))) => {
                self.log_failure(
                    &format!("the checks gate could not be read: {failure_line}"),
                    CHECKS_GATE_UNREADABLE_LOG_KEY,
                );
                ChecksLook::Made(None::<Box<PublishedChecks>>)
            }
            Err(panic_text) => {
                checks_origin.start_again();
                self.log_failure(
                    &format!("looking at the checks failed: {panic_text}"),
                    CHECKS_LOOK_FAILURE_LOG_KEY,
                );
                ChecksLook::Made(None::<Box<PublishedChecks>>)
            }
        }
    }
}
