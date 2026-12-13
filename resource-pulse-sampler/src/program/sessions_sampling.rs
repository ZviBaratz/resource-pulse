//! The sessions in the program: where they are read, their turns on the real ports, and the threads
//! that bring one to the front.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::mains_power::MainsSupplies;
use crate::real_ports::{
    FileSystemLister, FileSystemReader, HerdrSocketClient, SessionFileSystem, SystemClock,
    SystemWallClock,
};
use crate::sessions::focus_threads::{FocusThreads, LogFocusLine, SendFocusOutcome};
use crate::sessions::herdr_protocol::herdr_socket_path;
use crate::sessions::session_focus::{focus_session, FocusTarget};
use crate::sessions::sessions_ages::SessionsAges;
use crate::sessions::sessions_sampler::{SessionsPlaces, SessionsPorts, SessionsSampler};
use crate::sessions::sessions_turns::{SessionsTurns, SessionsTurnsPorts};
use crate::sessions::sessions_worker::{start_sessions_worker, SendSessionsOutcome};

use super::{failure_log_writer, SamplerSettings, WriteLogLine, HOME_VARIABLE};

/// The variable whose value is the user's config home, where herdr's socket is.
const CONFIG_HOME_VARIABLE: &str = "XDG_CONFIG_HOME";
/// The config home under the user's home, when the variable does not give one.
const DEFAULT_CONFIG_HOME_RELATIVE_PATH: &str = ".config";

/// The home read when the environment gives none, which holds no session.
const NO_HOME_DIRECTORY: &str = "/";

/// Where the sessions are read, when not where the environment says.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SessionsSettings {
    /// The home that holds Claude Code's files; `None` for the user's.
    pub home_directory: Option<String>,
    /// herdr's API socket; `None` for the user's.
    pub herdr_socket_path: Option<PathBuf>,
}

/// The two places a sessions sample reads from, resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct SessionsLocations {
    pub(super) home_directory: String,
    pub(super) herdr_socket_path: PathBuf,
}

impl SessionsSettings {
    /// The places these settings give, and for those they do not, the user's, by `environment`. A
    /// variable that is unset or holds no absolute path gives none: a relative one would read
    /// relative to wherever the program was started.
    pub(super) fn locations(
        &self,
        environment: &dyn Fn(&str) -> Option<String>,
    ) -> SessionsLocations {
        let absolute_path_of = |variable_name: &str| {
            environment(variable_name).filter(|path| Path::new(path).is_absolute())
        };
        let user_home =
            absolute_path_of(HOME_VARIABLE).unwrap_or_else(|| NO_HOME_DIRECTORY.to_owned());
        let herdr_socket_path = self.herdr_socket_path.clone().unwrap_or_else(|| {
            let config_home = absolute_path_of(CONFIG_HOME_VARIABLE).map_or_else(
                || Path::new(&user_home).join(DEFAULT_CONFIG_HOME_RELATIVE_PATH),
                PathBuf::from,
            );
            herdr_socket_path(&config_home)
        });
        SessionsLocations {
            home_directory: self.home_directory.clone().unwrap_or(user_home),
            herdr_socket_path,
        }
    }
}

/// The sessions' turns on the real ports: a worker that reads `locations`, the mains supplies
/// listed at the first turn, and each outcome handed to `send_outcome` on the worker's thread.
pub(super) fn sessions_turns_with_real_ports(
    settings: &SamplerSettings,
    locations: SessionsLocations,
    is_watched: bool,
    send_outcome: SendSessionsOutcome,
    write_line: WriteLogLine,
) -> SessionsTurns {
    let ages = SessionsAges::at_tick_interval(settings.tick_interval_usec);
    let fs_root = settings.fs_root.clone();
    let start_worker = {
        let fs_root = fs_root.clone();
        move || {
            let places = SessionsPlaces {
                fs_root: fs_root.clone(),
                home_directory: locations.home_directory.clone(),
            };
            let herdr = HerdrSocketClient::new(locations.herdr_socket_path.clone());
            let make_sampler = move || {
                let ports = SessionsPorts {
                    herdr,
                    files: Box::new(SessionFileSystem::new()),
                    clock: Box::new(SystemClock),
                    wall_clock: Box::new(SystemWallClock),
                    log: failure_log_writer(write_line),
                };
                SessionsSampler::new(places, ages, ports)
            };
            start_sessions_worker(make_sampler, send_outcome.clone())
        }
    };
    let mut mains_supplies: Option<MainsSupplies> = None;
    let is_on_battery = move || {
        mains_supplies
            .get_or_insert_with(|| {
                MainsSupplies::list(&fs_root, &FileSystemLister, &FileSystemReader)
            })
            .is_on_battery(&FileSystemReader)
    };
    SessionsTurns::new(
        is_watched,
        SessionsTurnsPorts {
            is_on_battery: Box::new(is_on_battery),
            start_worker: Box::new(start_worker),
        },
    )
}

/// The threads that bring a session to the front, over the herdr of `locations` and the settings'
/// `/proc`, each outcome handed to `send_outcome` on its thread.
pub(super) fn focus_threads_with_real_ports(
    settings: &SamplerSettings,
    locations: &SessionsLocations,
    send_outcome: SendFocusOutcome,
) -> FocusThreads {
    let herdr = HerdrSocketClient::new(locations.herdr_socket_path.clone());
    let fs_root = settings.fs_root.clone();
    let focus_one_session = move |target: &FocusTarget, log: &mut LogFocusLine| {
        focus_session(&herdr, &SessionFileSystem::new(), &fs_root, target, log)
    };
    FocusThreads::new(Arc::new(focus_one_session), send_outcome)
}

#[cfg(test)]
mod tests;
