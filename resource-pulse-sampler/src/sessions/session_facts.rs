//! Each session's facts, as a full sample reads them one session at a time: the memory of its
//! process, and what dates its idle age. Ported from `_gatherSessionFacts` and what it calls in the
//! extension's `service/sources/sessions.js`.

use std::collections::{HashMap, HashSet};

use super::herdr_protocol::HerdrFailure;
use super::herdr_snapshot::ClaudeAgent;
use super::kept_session_files::KeptSessionFiles;
use super::pane_processes::PaneProcesses;
use super::ports::{HerdrRequester, SessionFileReader};
use super::process_reader::{started_at_usec, ProcessReader};
use super::session_files::ClaudeSessionFile;
use super::sessions_source::SessionFacts;
use super::transcript_search::{SampleListings, TranscriptSearch};

/// When a sample is taken.
#[derive(Clone, Copy)]
pub(super) struct SampleTimes {
    /// When it started, on the wall clock.
    pub wall_usec: u64,
    /// When herdr had answered its snapshot and nothing else was read yet, on the monotonic clock.
    pub monotonic_usec: u64,
}

/// What one sample reads through, and when it is taken.
pub(super) struct SampleReads<'a, Herdr> {
    pub herdr: &'a Herdr,
    pub files: &'a dyn SessionFileReader,
    pub processes: ProcessReader<'a>,
    /// The home the transcripts are under.
    pub home_directory: &'a str,
    pub times: SampleTimes,
}

/// What a full sample reads of one session, each `None` when not known.
#[derive(Default)]
struct FactsOfSession {
    transcript_modified_usec: Option<f64>,
    process_started_at_usec: Option<f64>,
    memory_bytes: Option<f64>,
    /// The session's Claude process, alive when it was read.
    process_id: Option<u32>,
}

/// What one full sample reads at most once, whichever of its sessions needs it first.
struct SharedReads<'a> {
    listings: SampleListings<'a>,
    /// When the machine booted; `None` until a session needs it, `Some(None)` when nothing says.
    boot_time_seconds: Option<Option<u64>>,
}

impl SharedReads<'_> {
    /// When a process started, in microseconds since the epoch; `None` when its start or the boot
    /// time is not known.
    fn process_started_at_usec(
        &mut self,
        start_time_ticks: Option<u64>,
        processes: &ProcessReader,
    ) -> Option<f64> {
        let start_time_ticks = start_time_ticks?;
        let boot_time_seconds = *self
            .boot_time_seconds
            .get_or_insert_with(|| processes.boot_time_seconds());
        boot_time_seconds.map(|boot_time| started_at_usec(boot_time, start_time_ticks))
    }
}

/// Reads the sessions' facts, and remembers across samples what makes the next ones cheaper: each
/// pane's Claude process, and where each transcript was found.
pub(super) struct SessionFactsReader {
    pane_processes: PaneProcesses,
    transcript_search: TranscriptSearch,
}

impl SessionFactsReader {
    /// A reader that remembers nothing yet, and will remember a pane's process for
    /// `process_info_max_age_usec`.
    pub fn new(process_info_max_age_usec: u64) -> Self {
        Self {
            pane_processes: PaneProcesses::new(process_info_max_age_usec),
            transcript_search: TranscriptSearch::default(),
        }
    }

    /// Reads each session's facts, from its session file's process where it has one, otherwise from
    /// its pane's; then forgets what it remembers of the panes and sessions not among these.
    ///
    /// A session whose file's process turns out to be gone is taken out of
    /// `session_file_by_session_id`, and `kept_session_files` is told of each such process read.
    ///
    /// Fails with any failure of herdr's but its own error, which says that a pane is gone. It then
    /// forgets nothing, which is safe: all it remembers is checked again before it is used.
    pub fn read_facts<Herdr: HerdrRequester>(
        &mut self,
        claude_agents: &[ClaudeAgent],
        session_file_by_session_id: &mut HashMap<String, ClaudeSessionFile>,
        kept_session_files: &mut KeptSessionFiles,
        reads: &SampleReads<Herdr>,
    ) -> Result<SessionFacts, HerdrFailure> {
        let mut shared_reads = SharedReads {
            listings: SampleListings::new(reads.files),
            boot_time_seconds: None,
        };
        let mut facts = SessionFacts::default();
        for agent in claude_agents {
            let facts_of_session = self.facts_of_session(
                agent,
                session_file_by_session_id,
                kept_session_files,
                reads,
                &mut shared_reads,
            )?;
            add_facts(&mut facts, agent, &facts_of_session);
        }
        self.keep_only(claude_agents);
        Ok(facts)
    }

    /// One session's facts, from its file's process, or from its pane's where it has no file or that
    /// process is gone, which takes the file out of `session_file_by_session_id`.
    fn facts_of_session<Herdr: HerdrRequester>(
        &mut self,
        agent: &ClaudeAgent,
        session_file_by_session_id: &mut HashMap<String, ClaudeSessionFile>,
        kept_session_files: &mut KeptSessionFiles,
        reads: &SampleReads<Herdr>,
        shared_reads: &mut SharedReads,
    ) -> Result<FactsOfSession, HerdrFailure> {
        if let Some(session_id) = agent.session_id.as_deref() {
            if let Some(session_file) = session_file_by_session_id.get(session_id) {
                let facts_from_file = self.facts_from_session_file(
                    session_file,
                    kept_session_files,
                    reads,
                    shared_reads,
                );
                if let Some(facts_of_session) = facts_from_file {
                    return Ok(facts_of_session);
                }
                session_file_by_session_id.remove(session_id);
            }
        }
        self.facts_from_pane(agent, reads, shared_reads)
    }

    /// The facts of a session that has a file (`_factsFromSessionFile`): its process is the file's,
    /// so herdr is not asked, and its transcript is looked for only when the file does not say since
    /// when it rests. `None` when that process is gone.
    fn facts_from_session_file<Herdr>(
        &mut self,
        session_file: &ClaudeSessionFile,
        kept_session_files: &mut KeptSessionFiles,
        reads: &SampleReads<Herdr>,
        shared_reads: &mut SharedReads,
    ) -> Option<FactsOfSession> {
        let pid = session_file.pid;
        let memory_bytes = reads.processes.memory_bytes_of(pid);
        kept_session_files.note_process_read(
            pid,
            memory_bytes.is_some(),
            reads.times.monotonic_usec,
        );
        memory_bytes?;
        let transcript_modified_usec = if session_file.resting_since_usec().is_none() {
            self.transcript_modified_usec(
                session_file.cwd.as_deref(),
                Some(&session_file.session_id),
                reads.home_directory,
                shared_reads,
            )
        } else {
            None
        };
        // The start time is only the idle age's fallback, for a file that dates no status and has no
        // transcript.
        let is_start_needed =
            session_file.status_since_usec.is_none() && transcript_modified_usec.is_none();
        let start_time_ticks = is_start_needed.then_some(session_file.start_time_ticks);
        Some(FactsOfSession {
            transcript_modified_usec,
            process_started_at_usec: shared_reads
                .process_started_at_usec(start_time_ticks, &reads.processes),
            memory_bytes,
            process_id: Some(pid),
        })
    }

    /// The facts of a session without a file (`_factsFromPane`): its pane's Claude process,
    /// remembered or asked of herdr, and its transcript.
    fn facts_from_pane<Herdr: HerdrRequester>(
        &mut self,
        agent: &ClaudeAgent,
        reads: &SampleReads<Herdr>,
        shared_reads: &mut SharedReads,
    ) -> Result<FactsOfSession, HerdrFailure> {
        let process = match agent.pane_id.as_deref() {
            Some(pane_id) => self.pane_processes.process_of(
                pane_id,
                reads.herdr,
                &reads.processes,
                reads.times.wall_usec,
            )?,
            None => Default::default(),
        };
        let transcript_modified_usec = self.transcript_modified_usec(
            process.cwd.as_deref().or(agent.cwd.as_deref()),
            agent.session_id.as_deref(),
            reads.home_directory,
            shared_reads,
        );
        // The start time is only the idle age's fallback, so it is used only when no transcript was
        // found.
        let start_time_ticks = match transcript_modified_usec {
            Some(_) => None,
            None => process.start_time_ticks,
        };
        Ok(FactsOfSession {
            transcript_modified_usec,
            process_started_at_usec: shared_reads
                .process_started_at_usec(start_time_ticks, &reads.processes),
            memory_bytes: process
                .pid
                .and_then(|pid| reads.processes.memory_bytes_of(pid)),
            process_id: process.pid,
        })
    }

    /// When a session's transcript was last written, as the rows' ages take it.
    fn transcript_modified_usec(
        &mut self,
        cwd: Option<&str>,
        session_id: Option<&str>,
        home_directory: &str,
        shared_reads: &mut SharedReads,
    ) -> Option<f64> {
        self.transcript_search
            .modified_usec_of(cwd, session_id, home_directory, &mut shared_reads.listings)
            .map(|modified_usec| modified_usec as f64)
    }

    /// Forgets the panes and sessions that are not these agents'.
    fn keep_only(&mut self, claude_agents: &[ClaudeAgent]) {
        let pane_ids: HashSet<&str> = claude_agents
            .iter()
            .filter_map(|agent| agent.pane_id.as_deref())
            .collect();
        let session_ids: HashSet<&str> = claude_agents
            .iter()
            .filter_map(|agent| agent.session_id.as_deref())
            .collect();
        self.pane_processes.keep_only(&pane_ids);
        self.transcript_search.keep_only(&session_ids);
    }
}

/// Adds one session's facts to the sample's: its transcript's by its session id, its process's by its
/// pane id.
fn add_facts(facts: &mut SessionFacts, agent: &ClaudeAgent, facts_of_session: &FactsOfSession) {
    let pane_id = agent.pane_id.as_deref();
    set_fact(
        &mut facts.transcript_mtime_usec_by_session_id,
        agent.session_id.as_deref(),
        facts_of_session.transcript_modified_usec,
    );
    set_fact(
        &mut facts.process_started_at_usec_by_pane_id,
        pane_id,
        facts_of_session.process_started_at_usec,
    );
    set_fact(
        &mut facts.memory_bytes_by_pane_id,
        pane_id,
        facts_of_session.memory_bytes,
    );
    set_fact(
        &mut facts.process_id_by_pane_id,
        pane_id,
        facts_of_session.process_id,
    );
}

/// Sets the fact of one id, or takes out what an earlier agent of the same id set when this one's is
/// not known. Without an id there is nothing to set.
fn set_fact<Fact>(fact_by_id: &mut HashMap<String, Fact>, id: Option<&str>, fact: Option<Fact>) {
    let Some(id) = id else {
        return;
    };
    match fact {
        Some(fact) => {
            fact_by_id.insert(id.to_string(), fact);
        }
        None => {
            fact_by_id.remove(id);
        }
    }
}
