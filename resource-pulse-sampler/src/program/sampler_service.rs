//! What the tick loop works on: the sampler, its face on the bus, the clocks and the program's log.

use std::path::{Path, PathBuf};

use crate::bus::IncomingCall;
use crate::caught_panic::catching_panic;
use crate::checks::checks_origin::ChecksOrigin;
use crate::checks_face::ChecksFace;
use crate::desktop_names::DesktopNameLookup;
use crate::log_line::write_log_line;
use crate::missed_ticks::MissedTickCounter;
use crate::ports::{Clock, SuspendClock, WallClock};
use crate::rate_limited_log::RateLimitedLog;
use crate::real_ports::{
    FileSystemLister, FileSystemReader, SystemClock, SystemSuspendClock, SystemWallClock,
};
use crate::sampler::{Publish, Sampler, SamplerPorts};
use crate::service::ServiceFace;
use crate::sessions::focus_threads::FocusThreads;
use crate::sessions::session_focus::{FocusError, FocusTarget};
use crate::sessions::sessions_fixture::SessionsFixture;
use crate::sessions::sessions_json::sessions_source_text;
use crate::sessions::sessions_source::SessionsSource;
use crate::sessions::sessions_turns::SessionsTurns;
use crate::sessions::sessions_worker::SessionsOutcome;
use crate::sessions_face::{SessionsChange, SessionsFace};
use crate::tick_schedule::slot_number_at;
use crate::watch_counts::WatchCounts;

use super::{
    failure_log_writer, WriteLogLine, HOME_VARIABLE, INITIALIZE_FAILURE_LOG_KEY,
    SESSIONS_FIXTURE_FAILURE_LOG_KEY, SESSIONS_OUTCOME_FAILURE_LOG_KEY,
    SESSIONS_TURN_FAILURE_LOG_KEY, TICK_FAILURE_LOG_KEY,
};

/// What a watch is held on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum WatchKind {
    /// The detail only an open popup draws (`WatchDetail`).
    Detail,
    /// The Claude Code sessions (`WatchSessions`).
    Sessions,
    /// The machine's checks queue (`WatchChecks`).
    Checks,
}

impl WatchKind {
    /// Every kind.
    pub(super) const ALL: [WatchKind; 3] =
        [WatchKind::Detail, WatchKind::Sessions, WatchKind::Checks];
}

/// Makes the sessions' turns, at the first ask for the sessions.
pub(super) type StartSessions = Box<dyn FnOnce() -> SessionsTurns>;

/// Everything the tick loop works on, in either mode: the sampler, its face on the bus, the clocks,
/// and the program's own log (what were the gjs service's sampler, and its D-Bus face's bookkeeping
/// and logger).
pub(super) struct SamplerService {
    pub(super) sampler: Sampler,
    pub(super) face: ServiceFace,
    /// The sessions, as the bus serves them.
    pub(super) sessions_face: SessionsFace,
    /// The checks queue, as the bus serves it.
    pub(super) checks_face: ChecksFace,
    /// Where the checks are read from; `None` where nobody can ask for them (`--print`, and a row
    /// that gives none).
    pub(super) checks_origin: Option<ChecksOrigin>,
    /// Whether any checks watch was held when the watches last changed: the first watch of all
    /// reads the checks.
    pub(super) were_checks_watched: bool,
    /// Monotonic time, for the tick schedule and the log's rate limit.
    clock: Box<dyn Clock>,
    /// The boot clock, for the time suspended between two ticks.
    suspend_clock: Box<dyn SuspendClock>,
    /// The ticks missed before each tick: no grid, so none, until the tick loop starts one.
    missed_tick_counter: MissedTickCounter,
    /// Real time, for each Sample's `sampledAtUsec`.
    wall_clock: Box<dyn WallClock>,
    /// The program's own failures: a tick or a call that panicked, a send, the watchdog.
    error_log: RateLimitedLog,
    /// How many ticks have run: the next tick's number.
    pub(super) ticks_run: u64,
    /// Whether any watch is held, as the sampler last took it (`_isDetailWatchedForSampler`):
    /// recorded only once `set_detail_watched` returned.
    is_detail_watched_for_sampler: bool,
    /// The sessions' turns; `None` while nobody has asked for the sessions, which then cost nothing.
    pub(super) sessions_turns: Option<SessionsTurns>,
    /// What the first ask on the bus makes the turns with; `None` once it has, and where nobody can
    /// ask.
    start_sessions: Option<StartSessions>,
    /// What brings a session to the front; `None` where nobody can ask for it.
    focus_threads: Option<FocusThreads>,
    /// The file the sessions and every focus are served from, in place of the turns and the focus
    /// threads (`--sessions-fixture`); `None` for the real sessions.
    sessions_fixture: Option<SessionsFixture>,
    tick_grid: TickGrid,
}

/// The grid the ticks run on, which the sessions' turns are told by.
#[derive(Debug, Default, Clone, Copy)]
struct TickGrid {
    first_tick_at_usec: u64,
    interval_usec: u64,
}

impl SamplerService {
    /// A service for `sampler`, started now by `wall_clock`; the program's failures go to
    /// `log_writer`, rate-limited. It counts no tick as missed until
    /// [`SamplerService::start_tick_grid`].
    pub(super) fn new(
        sampler: Sampler,
        clock: Box<dyn Clock>,
        suspend_clock: Box<dyn SuspendClock>,
        wall_clock: Box<dyn WallClock>,
        log_writer: Box<dyn FnMut(&str)>,
    ) -> SamplerService {
        let service_started_at_usec = wall_clock.real_usec();
        SamplerService {
            sampler,
            face: ServiceFace::new(service_started_at_usec),
            sessions_face: SessionsFace::new(service_started_at_usec),
            checks_face: ChecksFace::new(service_started_at_usec),
            checks_origin: None,
            were_checks_watched: false,
            clock,
            suspend_clock,
            missed_tick_counter: MissedTickCounter::without_grid(),
            wall_clock,
            error_log: RateLimitedLog::new(log_writer),
            ticks_run: 0,
            is_detail_watched_for_sampler: false,
            sessions_turns: None,
            start_sessions: None,
            focus_threads: None,
            sessions_fixture: None,
            tick_grid: TickGrid::default(),
        }
    }

    /// The program's service: the real ports and clocks, app names from the `.desktop` files the
    /// environment points at, and every failure log line on stderr, as a warning.
    pub(super) fn with_real_ports(fs_root: &Path) -> SamplerService {
        let environment = |name: &str| std::env::var(name).ok();
        SamplerService::with_real_ports_writing_to(
            fs_root,
            desktop_name_lookup(&environment),
            write_log_line,
        )
    }

    /// The service over `fs_root` with the real ports and clocks, app names from `name_lookup`, and
    /// each line of the sampler's and the program's failure logs handed to `write_line` as a
    /// warning: [`write_log_line`] in the program; a row records them.
    pub(super) fn with_real_ports_writing_to(
        fs_root: &Path,
        name_lookup: DesktopNameLookup,
        write_line: WriteLogLine,
    ) -> SamplerService {
        let ports = real_sampler_ports(name_lookup, write_line);
        let sampler = Sampler::new(fs_root.to_path_buf(), ports);
        SamplerService::new(
            sampler,
            Box::new(SystemClock),
            Box::new(SystemSuspendClock),
            Box::new(SystemWallClock),
            failure_log_writer(write_line),
        )
    }

    /// Real microseconds now, on the wall clock.
    pub(super) fn real_usec(&self) -> u64 {
        self.wall_clock.real_usec()
    }

    /// Monotonic microseconds now.
    pub(super) fn monotonic_usec(&self) -> u64 {
        self.clock.monotonic_usec()
    }

    /// Starts counting the ticks missed on the grid of `interval_usec` from `first_tick_at_usec`:
    /// the tick loop's own grid, given the same origin as its schedule, so that a tick on time is
    /// never read as late.
    pub(super) fn start_tick_grid(&mut self, first_tick_at_usec: u64, interval_usec: u64) {
        self.missed_tick_counter = MissedTickCounter::new(first_tick_at_usec, interval_usec);
        self.tick_grid = TickGrid {
            first_tick_at_usec,
            interval_usec,
        };
    }

    /// Logs a failure of the program's own, at most once per ten minutes for its key.
    pub(super) fn log_failure(&mut self, message: &str, template_key: &str) {
        self.error_log
            .log(self.clock.as_ref(), message, template_key);
    }

    /// The sampler's `initialize`, inside a catch.
    pub(super) fn initialize(&mut self) {
        let sampler = &mut self.sampler;
        if let Err(panic_text) = catching_panic(|| sampler.initialize()) {
            self.log_failure(
                &format!("initialize failed: {panic_text}"),
                INITIALIZE_FAILURE_LOG_KEY,
            );
        }
    }

    /// One tick, inside a catch (`_runNextTick`): the tick's number and the ticks missed before it
    /// are taken first, so a tick that panics still counts, and the Sample's text is returned,
    /// numbered by the face. A panic is logged under "tick failed", and the tick sends nothing.
    pub(super) fn run_tick(&mut self) -> Option<String> {
        let tick_number = self.ticks_run;
        self.ticks_run = self.ticks_run.saturating_add(1);
        let missed_tick_count = self.count_missed_ticks();
        let (sampler, face, wall_clock) = (&mut self.sampler, &mut self.face, &self.wall_clock);
        let ticked = catching_panic(|| {
            let publish = sampler.run_tick_after_missed_ticks(tick_number, missed_tick_count);
            face.next_sample(&publish, wall_clock.real_usec())
        });
        match ticked {
            Ok(sample_text) => Some(sample_text),
            Err(panic_text) => {
                self.log_failure(&format!("tick failed: {panic_text}"), TICK_FAILURE_LOG_KEY);
                None
            }
        }
    }

    /// Samples the sessions from the next tick on, by these turns.
    pub(super) fn sample_sessions(&mut self, sessions_turns: SessionsTurns) {
        self.sessions_turns = Some(sessions_turns);
    }

    /// Samples the sessions from the first ask for them on, by the turns `start_sessions` makes
    /// then: a program nobody asks reads nothing of them and starts no thread.
    pub(super) fn sample_sessions_once_asked(&mut self, start_sessions: StartSessions) {
        self.start_sessions = Some(start_sessions);
    }

    /// Brings sessions to the front with these threads.
    pub(super) fn focus_sessions_with(&mut self, focus_threads: FocusThreads) {
        self.focus_threads = Some(focus_threads);
    }

    /// Serves the sessions and every focus from this fixture, from now on: no turn, no thread and no
    /// herdr. `GetSessions` has its sessions at once.
    pub(super) fn serve_sessions_fixture(&mut self, sessions_fixture: SessionsFixture) {
        let sessions_text = sessions_fixture.sessions_text().to_owned();
        // Nobody can watch yet, so the change it makes is sent to nobody.
        self.sessions_face
            .replace_source_text(sessions_text, self.wall_clock.real_usec());
        self.sessions_fixture = Some(sessions_fixture);
    }

    /// What every `FocusSession` is answered with while the sessions are served from a fixture;
    /// `None` for the real sessions.
    pub(super) fn sessions_fixture_focus_reply_text(&self) -> Option<String> {
        self.sessions_fixture
            .as_ref()
            .map(|sessions_fixture| sessions_fixture.focus_reply_text().to_owned())
    }

    /// Looks at the sessions fixture, at a tick, inside a catch. Returns the `SessionsChanged` to send
    /// when a new reading changed the sessions. A reading that cannot be served is logged, and the
    /// one before is served still; nothing to do for the real sessions.
    pub(super) fn look_at_sessions_fixture(&mut self) -> Option<SessionsChange> {
        let sessions_fixture = self.sessions_fixture.as_mut()?;
        let looked = catching_panic(|| {
            sessions_fixture
                .look()
                .map(|changed_text| changed_text.map(str::to_owned))
        });
        let failure_line = match looked {
            Ok(Ok(Some(sessions_text))) => {
                let published_at_usec = self.wall_clock.real_usec();
                let change = self
                    .sessions_face
                    .replace_source_text(sessions_text, published_at_usec);
                return Some(change);
            }
            Ok(Ok(None)) => return None,
            Ok(Err(failure_line)) => failure_line,
            Err(panic_text) => format!("looking at the sessions fixture failed: {panic_text}"),
        };
        self.log_failure(&failure_line, SESSIONS_FIXTURE_FAILURE_LOG_KEY);
        None
    }

    /// Starts the sampling of the sessions when this is the first ask for them. It then goes on for
    /// the life of the process, so that the hour of states each session shows has no hole in it.
    pub(super) fn start_sessions_if_first_ask(&mut self) {
        if let Some(start_sessions) = self.start_sessions.take() {
            self.sample_sessions(start_sessions());
        }
    }

    /// Tells the sessions' turns whether any client watches them, a watch being an ask for them.
    /// The turns act on a change alone.
    pub(super) fn tell_sessions_whether_watched(&mut self) {
        let is_watched = self.sessions_face.watches.total() > 0;
        if is_watched {
            self.start_sessions_if_first_ask();
        }
        if let Some(sessions_turns) = &mut self.sessions_turns {
            sessions_turns.set_watched(is_watched);
        }
    }

    /// The watches held of one kind.
    pub(super) fn watches_mut(&mut self, kind: WatchKind) -> &mut WatchCounts {
        match kind {
            WatchKind::Detail => &mut self.face.detail_watches,
            WatchKind::Sessions => &mut self.sessions_face.watches,
            WatchKind::Checks => &mut self.checks_face.watches,
        }
    }

    /// Whether a sender holds a watch of any kind, which is while the bus is to say when it leaves.
    pub(super) fn is_any_watch_held_by(&self, sender: &str) -> bool {
        self.face.detail_watches.is_held_by(sender)
            || self.sessions_face.watches.is_held_by(sender)
            || self.checks_face.watches.is_held_by(sender)
    }

    /// Gives the sessions their turn when this tick is one, inside a catch: a panic is logged, and
    /// costs the turn alone. Nothing to do while nobody has asked for the sessions.
    pub(super) fn run_sessions_turn(&mut self) {
        let Some(sessions_turns) = &mut self.sessions_turns else {
            return;
        };
        let (clock, error_log) = (self.clock.as_ref(), &mut self.error_log);
        let grid = self.tick_grid;
        let turned = catching_panic(|| {
            let now_usec = clock.monotonic_usec();
            let tick_slot = slot_number_at(grid.first_tick_at_usec, grid.interval_usec, now_usec);
            sessions_turns.take_tick(tick_slot.unwrap_or_default(), &mut |line, template_key| {
                error_log.log(clock, line, template_key)
            });
        });
        if let Err(panic_text) = turned {
            self.log_failure(
                &format!("sessions turn failed: {panic_text}"),
                SESSIONS_TURN_FAILURE_LOG_KEY,
            );
        }
    }

    /// Takes what came of a sessions sample, a failure being logged, and gives the JSON text of the
    /// source it made.
    pub(super) fn take_sessions_outcome(&mut self, outcome: SessionsOutcome) -> Option<String> {
        self.take_sessions_outcome_writing_it_with(outcome, sessions_source_text)
    }

    /// Has the session of this id brought to the front; `Err` is the answer when that cannot be
    /// asked of herdr. A program nobody asked for the sessions knows none.
    pub(super) fn start_focus(
        &mut self,
        session_id: &str,
        call: IncomingCall,
    ) -> Result<(), FocusError> {
        let latest_source = self
            .sessions_turns
            .as_ref()
            .and_then(SessionsTurns::latest_source);
        let target = FocusTarget::of_session(latest_source, session_id)?;
        let focus_threads = self.focus_threads.as_mut().ok_or(FocusError::Internal)?;
        let (clock, error_log) = (self.clock.as_ref(), &mut self.error_log);
        focus_threads.start(target, call, &mut |line, template_key| {
            error_log.log(clock, line, template_key)
        })
    }

    /// Counts one focus fewer under way, its outcome having come back.
    pub(super) fn count_one_focus_ended(&mut self) {
        if let Some(focus_threads) = &mut self.focus_threads {
            focus_threads.count_one_ended();
        }
    }

    /// Takes what came of a sessions sample, and gives the `SessionsChanged` to send when it changed
    /// the sessions.
    pub(super) fn take_changed_sessions(
        &mut self,
        outcome: SessionsOutcome,
    ) -> Option<SessionsChange> {
        let source_text = self.take_sessions_outcome(outcome)?;
        self.sessions_face
            .take_source_text(source_text, self.wall_clock.real_usec())
    }

    /// [`SamplerService::take_sessions_outcome`], the source written by `text_of_source`, inside a
    /// catch: a panic is logged, and costs the outcome alone. The writer is a parameter so that a row
    /// can make it panic.
    pub(super) fn take_sessions_outcome_writing_it_with(
        &mut self,
        outcome: SessionsOutcome,
        text_of_source: impl FnOnce(&SessionsSource) -> String,
    ) -> Option<String> {
        let sessions_turns = self.sessions_turns.as_mut()?;
        let (clock, error_log) = (self.clock.as_ref(), &mut self.error_log);
        let taken = catching_panic(|| {
            sessions_turns
                .take_outcome(outcome, &mut |line, template_key| {
                    error_log.log(clock, line, template_key)
                })
                .map(text_of_source)
        });
        taken.unwrap_or_else(|panic_text| {
            self.log_failure(
                &format!("taking a sessions sample failed: {panic_text}"),
                SESSIONS_OUTCOME_FAILURE_LOG_KEY,
            );
            None
        })
    }

    /// The ticks missed before the tick that runs now, from the two clocks read in turn: the
    /// monotonic clock, then the boot clock. Both are read inside one catch, so a panic in either
    /// is logged under "tick failed" and this tick counts 0 missed, without being recorded: the
    /// next tick then counts this one's slot as missed. The real clocks cannot panic.
    fn count_missed_ticks(&mut self) -> u64 {
        let (clock, suspend_clock) = (&self.clock, &self.suspend_clock);
        let clock_readings =
            catching_panic(|| (clock.monotonic_usec(), suspend_clock.boottime_usec()));
        match clock_readings {
            Ok((monotonic_usec, boottime_usec)) => self
                .missed_tick_counter
                .count_before_tick(monotonic_usec, boottime_usec),
            Err(panic_text) => {
                self.log_failure(&format!("tick failed: {panic_text}"), TICK_FAILURE_LOG_KEY);
                0
            }
        }
    }

    /// Tells the sampler whether any watch is held, when that differs from what it last took
    /// (`_tellSamplerIfWatchedChanged`), and returns the Sample of the reveal a starting watch
    /// publishes, numbered by the face. What it took is recorded only once `set_detail_watched`
    /// returned, so a call that panicked is made again at the next change of a count.
    pub(super) fn tell_sampler_if_watched_changed(&mut self) -> Option<String> {
        self.tell_sampler_through_if_watched_changed(Sampler::set_detail_watched)
    }

    /// [`SamplerService::tell_sampler_if_watched_changed`], telling the sampler through
    /// `set_detail_watched`: the step is a parameter, as `drop_watches_inside_catch`'s is, so that a
    /// row can make it panic (the sampler's own never panics outward).
    pub(super) fn tell_sampler_through_if_watched_changed(
        &mut self,
        set_detail_watched: impl FnOnce(&mut Sampler, bool) -> Option<Publish>,
    ) -> Option<String> {
        let is_detail_watched = self.face.detail_watches.total() > 0;
        if is_detail_watched == self.is_detail_watched_for_sampler {
            return None;
        }
        let reveal = set_detail_watched(&mut self.sampler, is_detail_watched);
        self.is_detail_watched_for_sampler = is_detail_watched;
        let reveal = reveal?;
        Some(self.face.next_sample(&reveal, self.wall_clock.real_usec()))
    }
}

/// The app-name lookup over the environment, as GLib reads it: `HOME` for the user's data directory
/// when `XDG_DATA_HOME` is unset (empty when `HOME` is unset too, as a unit always sets it).
pub(super) fn desktop_name_lookup(
    environment: &dyn Fn(&str) -> Option<String>,
) -> DesktopNameLookup {
    let home = environment(HOME_VARIABLE)
        .map(PathBuf::from)
        .unwrap_or_default();
    DesktopNameLookup::from_environment(environment, &home)
}

/// The sampler's real ports: the real reader, lister and clock, app names from `name_lookup`, and
/// its failure log's lines handed to `write_line` as warnings.
pub(super) fn real_sampler_ports(
    name_lookup: DesktopNameLookup,
    write_line: WriteLogLine,
) -> SamplerPorts {
    SamplerPorts {
        reader: Box::new(FileSystemReader),
        lister: Box::new(FileSystemLister),
        clock: Box::new(SystemClock),
        resolve_app_name: Box::new(move |desktop_id| name_lookup.name_of(desktop_id)),
        log: failure_log_writer(write_line),
    }
}
