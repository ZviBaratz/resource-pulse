//! Samples the sessions: herdr's snapshot, Claude Code's session files, and what only a process, a
//! transcript's modification time or herdr's `pane.process_info` says, gathered into the source
//! [`super::sessions_source`] builds. Ported from the extension's `service/sources/sessions.js`.
//!
//! Every sample starts with a `session.snapshot` request, then brings the session files up to date
//! (`kept_session_files`): for each session, its status and since when, what it waits for,
//! and its process. A sample is one of two kinds.
//!
//! - A full sample then reads each session's facts (`session_facts`), one at a time: the memory of
//!   its process, and for a busy session when its transcript was last written, which is its last
//!   output.
//! - A snapshot tick reads nothing more, but to check the process of a session file that is not
//!   confirmed, such as a new one's. It builds the rows from the snapshot, the session files and the
//!   last full sample's facts, and counts each idle age to that full sample's time, not to now. So a
//!   tick that changes nothing drawn gives the same source but for its own time, unless it starts a
//!   minute, which adds a cell to every state history.
//!
//! A sample is a tick while the last full sample is younger than [`SESSION_FACTS_MAX_AGE_SECONDS`]
//! and holds facts for every Claude session in the snapshot, and every session it read from a file
//! still has one. herdr not running forgets the facts, and keeps the state histories.
//!
//! A session without a file is read from herdr, its process and its transcript alone: a teammate of
//! an agent team, for which Claude Code writes none; any session of a Claude Code whose files this
//! version cannot read; one whose file's process is gone; and one with two live processes or two
//! panes, whose id does not tell a pane's file from the other's.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

use serde::de::{IgnoredAny, MapAccess};
use serde_json::Map;

use super::herdr_protocol::{HerdrErrorCode, HerdrFailure};
use super::herdr_snapshot::{ClaudeAgent, HerdrSnapshot};
use super::json_fields::{ObjectFields, ObjectOrNull};
use super::kept_session_files::KeptSessionFiles;
use super::ports::{HerdrRequester, SessionFileReader};
use super::process_reader::ProcessReader;
use super::session_facts::{SampleReads, SampleTimes, SessionFactsReader};
use super::session_files::ClaudeSessionFile;
use super::session_row::session_key_of;
use super::session_waits::history_state_of;
use super::sessions_ages::SessionsAges;
use super::sessions_source::{SessionFacts, SessionsInputs, SessionsSource};
use super::state_history::{minute_index_of_usec, SessionState, SessionStateHistory};
use crate::constants::HERDR_REQUEST_TIMEOUT_MS;
use crate::insertion_ordered_map::InsertionOrderedMap;
use crate::ports::{Clock, WallClock};
use crate::rate_limited_log::RateLimitedLog;

/// herdr's method that says what every pane holds.
const SNAPSHOT_METHOD: &str = "session.snapshot";
/// How old, at the shipped pace, the last full sample's facts may be for a sample to reuse them and take the snapshot and
/// the session files alone. Below 30 s by more than a tick's jitter, so that at the watched pace
/// (10 s) every third sample reads them again; at the unwatched pace (60 s) every sample does.
pub const SESSION_FACTS_MAX_AGE_SECONDS: u64 = 25;
/// The template key of the line for a herdr that refuses its connection.
const CONNECT_REFUSED_LOG_KEY: &str = "sessions: herdr: connect-refused";

/// What the sessions are read, timed and logged through.
pub struct SessionsPorts<Herdr> {
    /// herdr's API.
    pub herdr: Herdr,
    /// Claude Code's files, and the kernel's.
    pub files: Box<dyn SessionFileReader>,
    /// Times the age of the facts and of a process's check, and the journal's lines.
    pub clock: Box<dyn Clock>,
    /// Dates the samples, and what is measured against a file's modification time.
    pub wall_clock: Box<dyn WallClock>,
    /// Where the rate-limited journal lines go.
    pub log: Box<dyn FnMut(&str)>,
}

/// Where the sessions are read.
pub struct SessionsPlaces {
    /// The root `/proc` is under: `/` in the program.
    pub fs_root: PathBuf,
    /// The user's home, under which the session files and the transcripts are.
    pub home_directory: String,
}

/// The last full sample, for snapshot ticks to reuse.
struct FullSample {
    facts: SessionFacts,
    /// When it was taken: idle ages count to its wall-clock time, the facts' age from the other.
    times: SampleTimes,
    /// Each agent it read, by [`session_key_of`].
    session_keys: HashSet<String>,
    /// The sessions whose facts lean on their file, which dates them.
    session_ids_read_from_file: HashSet<String>,
}

impl FullSample {
    /// The full sample that read these facts, its session files those that were believed to the end.
    fn of(
        facts: SessionFacts,
        claude_agents: &[ClaudeAgent],
        session_file_by_session_id: &HashMap<String, ClaudeSessionFile>,
        times: SampleTimes,
    ) -> Self {
        Self {
            facts,
            times,
            session_keys: claude_agents.iter().map(session_key_of).collect(),
            session_ids_read_from_file: session_file_by_session_id.keys().cloned().collect(),
        }
    }

    /// Whether a sample of these agents can be a tick (`_reusableFullSample`): the facts are young
    /// enough and hold every one of them, by the same pane and session id, and none was read from a
    /// file that is not there now, which alone dated a session at rest.
    fn can_serve(
        &self,
        claude_agents: &[ClaudeAgent],
        session_file_by_session_id: &HashMap<String, ClaudeSessionFile>,
        now_monotonic_usec: u64,
        max_age_usec: u64,
    ) -> bool {
        let is_young = now_monotonic_usec
            .checked_sub(self.times.monotonic_usec)
            .is_some_and(|age_usec| age_usec < max_age_usec);
        let has_facts_of = |agent: &ClaudeAgent| self.session_keys.contains(&session_key_of(agent));
        let has_lost_its_file = |session_id: &str| {
            self.session_ids_read_from_file.contains(session_id)
                && !session_file_by_session_id.contains_key(session_id)
        };
        is_young
            && claude_agents.iter().all(has_facts_of)
            && !claude_agents
                .iter()
                .filter_map(|agent| agent.session_id.as_deref())
                .any(has_lost_its_file)
    }
}

/// The `result` of a `session.snapshot` reply.
#[derive(Default)]
struct SnapshotReply {
    snapshot: ObjectOrNull<HerdrSnapshot>,
}

impl ObjectFields for SnapshotReply {
    fn read_field<'de, Fields: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Fields,
    ) -> Result<(), Fields::Error> {
        match name {
            "snapshot" => self.snapshot = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// Samples the Claude sessions herdr runs. What it keeps from one sample to the next grows with the
/// desk and not with time: each listing of the session files forgets the files that are gone, and
/// each full sample that succeeds forgets the panes and sessions it did not see. While every full
/// sample fails, the panes it asked about and the transcripts it found are kept.
pub struct SessionsSampler<Herdr> {
    places: SessionsPlaces,
    ages: SessionsAges,
    herdr: Herdr,
    files: Box<dyn SessionFileReader>,
    clock: Box<dyn Clock>,
    wall_clock: Box<dyn WallClock>,
    error_log: RateLimitedLog,
    kept_session_files: KeptSessionFiles,
    facts_reader: SessionFactsReader,
    /// `None` before the first full sample, and once herdr was found not running.
    last_full_sample: Option<Rc<FullSample>>,
    /// Each session's state over the last hour: recorded at every sample that gives rows, and kept
    /// while herdr is not running.
    state_history: SessionStateHistory,
}

impl<Herdr: HerdrRequester> SessionsSampler<Herdr> {
    /// A sampler that has read nothing yet. Does no I/O.
    pub fn new(places: SessionsPlaces, ages: SessionsAges, ports: SessionsPorts<Herdr>) -> Self {
        Self {
            kept_session_files: KeptSessionFiles::new(
                &places.home_directory,
                ages.process_confirmation_usec,
            ),
            places,
            ages,
            herdr: ports.herdr,
            files: ports.files,
            clock: ports.clock,
            wall_clock: ports.wall_clock,
            error_log: RateLimitedLog::new(ports.log),
            facts_reader: SessionFactsReader::new(ages.process_info_usec),
            last_full_sample: None,
            state_history: SessionStateHistory::new(),
        }
    }

    /// Samples the sessions, and blocks until it has them: for at most [`HERDR_REQUEST_TIMEOUT_MS`]
    /// a request, one for the snapshot and, in a full sample, one for each pane whose process has to
    /// be asked for.
    ///
    /// - `interval_seconds`: the seconds between samples, which the source carries.
    ///
    /// herdr not running is not a failure: it gives a source without sessions. A refused connection
    /// is read so too and logged, since a herdr that crashed leaves its socket behind. Any other
    /// failure of herdr's is the sample's, except herdr's own error about one pane (it closed
    /// meanwhile), which leaves only that pane's process unknown. A sample that fails records no
    /// state, and leaves the last full sample's facts as they were.
    pub fn sample(&mut self, interval_seconds: u64) -> Result<SessionsSource, HerdrFailure> {
        let sampled_at_usec = self.wall_clock.real_usec();
        let snapshot = match request_snapshot(&self.herdr) {
            Ok(snapshot) => snapshot,
            Err(failure) => {
                self.note_herdr_not_running(failure)?;
                return Ok(SessionsSource::without_herdr(
                    sampled_at_usec,
                    interval_seconds,
                ));
            }
        };
        let times = SampleTimes {
            wall_usec: sampled_at_usec,
            monotonic_usec: self.clock.monotonic_usec(),
        };
        self.source_of(&snapshot, times, interval_seconds)
    }

    /// The source of the snapshot a sample was answered with, and the state it adds to the histories.
    fn source_of(
        &mut self,
        snapshot: &HerdrSnapshot,
        times: SampleTimes,
        interval_seconds: u64,
    ) -> Result<SessionsSource, HerdrFailure> {
        let claude_agents = &snapshot.claude_agents;
        let mut session_file_by_session_id = self.live_session_files(claude_agents, times);
        let full_sample =
            self.full_sample_for(claude_agents, &mut session_file_by_session_id, times)?;
        let state_by_session_key = states_of(claude_agents, &session_file_by_session_id);
        let minute_index = minute_index_of_usec(times.wall_usec as f64);
        self.state_history
            .record(minute_index, &state_by_session_key);
        Ok(SessionsSource::of_inputs(&SessionsInputs {
            snapshot,
            session_file_by_session_id: &session_file_by_session_id,
            facts: &full_sample.facts,
            state_history: &self.state_history,
            // Idle ages count to the full sample's time: a tick between full samples leaves them as
            // drawn.
            now_usec: full_sample.times.wall_usec,
            sampled_at_usec: times.wall_usec,
            interval_seconds,
        }))
    }

    /// Brings the session files up to date, and gives those of these agents' sessions whose process
    /// lives, by session id. With no agent, no file is looked at.
    fn live_session_files(
        &mut self,
        claude_agents: &[ClaudeAgent],
        times: SampleTimes,
    ) -> HashMap<String, ClaudeSessionFile> {
        if claude_agents.is_empty() {
            return HashMap::new();
        }
        let mut log =
            |line: &str, template_key: &str| self.error_log.log(&*self.clock, line, template_key);
        self.kept_session_files.refresh(&*self.files, &mut log);
        let processes = ProcessReader {
            files: &*self.files,
            fs_root: &self.places.fs_root,
        };
        self.kept_session_files.live_files_of(
            &session_ids_of_one_agent(claude_agents),
            &processes,
            times.monotonic_usec,
        )
    }

    /// The full sample whose facts a sample of these agents shows: the last one where it can serve,
    /// which makes the sample a tick, otherwise one read now. Reading it takes the files whose
    /// process is gone out of `session_file_by_session_id`.
    fn full_sample_for(
        &mut self,
        claude_agents: &[ClaudeAgent],
        session_file_by_session_id: &mut HashMap<String, ClaudeSessionFile>,
        times: SampleTimes,
    ) -> Result<Rc<FullSample>, HerdrFailure> {
        if let Some(last_full_sample) = &self.last_full_sample {
            let can_serve = last_full_sample.can_serve(
                claude_agents,
                session_file_by_session_id,
                times.monotonic_usec,
                self.ages.facts_usec,
            );
            if can_serve {
                return Ok(Rc::clone(last_full_sample));
            }
        }
        let reads = SampleReads {
            herdr: &self.herdr,
            files: &*self.files,
            processes: ProcessReader {
                files: &*self.files,
                fs_root: &self.places.fs_root,
            },
            home_directory: &self.places.home_directory,
            times,
        };
        let facts = self.facts_reader.read_facts(
            claude_agents,
            session_file_by_session_id,
            &mut self.kept_session_files,
            &reads,
        )?;
        let full_sample = FullSample::of(facts, claude_agents, session_file_by_session_id, times);
        Ok(Rc::clone(
            self.last_full_sample.insert(Rc::new(full_sample)),
        ))
    }

    /// Takes a failure of the snapshot's request that means herdr is not running, and gives back any
    /// other.
    ///
    /// The last full sample is forgotten: a herdr that comes back may hold other panes and sessions,
    /// so the next sample reads every fact again. The state histories are kept: a session still
    /// there when herdr answers goes on, its missed minutes repeated.
    fn note_herdr_not_running(&mut self, failure: HerdrFailure) -> Result<(), HerdrFailure> {
        match failure.code {
            HerdrErrorCode::NoSocket => {}
            HerdrErrorCode::ConnectRefused => {
                let line =
                    format!("sessions: herdr: connect-refused, read as not running: {failure}");
                self.error_log
                    .log(&*self.clock, &line, CONNECT_REFUSED_LOG_KEY);
            }
            _ => return Err(failure),
        }
        self.last_full_sample = None;
        Ok(())
    }
}

/// Asks herdr for its snapshot; one whose `snapshot` is not an object has no session.
fn request_snapshot<Herdr: HerdrRequester>(herdr: &Herdr) -> Result<HerdrSnapshot, HerdrFailure> {
    let timeout = Duration::from_millis(HERDR_REQUEST_TIMEOUT_MS);
    let reply: SnapshotReply = herdr.request(SNAPSHOT_METHOD, &Map::new(), timeout)?;
    Ok(reply.snapshot.0.unwrap_or_default())
}

/// The session ids exactly one agent has, in the agents' order. Where two have one, its file is one
/// pane's, and the id does not say which.
fn session_ids_of_one_agent(claude_agents: &[ClaudeAgent]) -> Vec<&str> {
    let session_ids = || {
        claude_agents
            .iter()
            .filter_map(|agent| agent.session_id.as_deref())
    };
    let mut agent_count_by_session_id: HashMap<&str, usize> = HashMap::new();
    for session_id in session_ids() {
        *agent_count_by_session_id.entry(session_id).or_default() += 1;
    }
    session_ids()
        .filter(|session_id| agent_count_by_session_id.get(session_id) == Some(&1))
        .collect()
}

/// Each session's state as its history records it, by [`session_key_of`]: waiting, for a session
/// that waits on you, whatever herdr's state.
fn states_of(
    claude_agents: &[ClaudeAgent],
    session_file_by_session_id: &HashMap<String, ClaudeSessionFile>,
) -> InsertionOrderedMap<SessionState> {
    let mut state_by_session_key = InsertionOrderedMap::new();
    for agent in claude_agents {
        let session_file = agent
            .session_id
            .as_deref()
            .and_then(|session_id| session_file_by_session_id.get(session_id));
        let state = history_state_of(agent, session_file);
        state_by_session_key.insert(&session_key_of(agent), state);
    }
    state_by_session_key
}

#[cfg(test)]
mod tests;
