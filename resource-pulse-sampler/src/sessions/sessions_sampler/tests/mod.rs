//! The sampler on made-up desks: every row that the extension's
//! `gnome-shell/tests/cockpitSources.test.js` held on its sessions source (since removed), but
//! those of GJS's garbage collection, which a compiled program has none of; then the work one
//! sample does on a desk of 42
//! sessions, the golden cases one sample can give, and the size of the `SessionsChanged` a desk of 42
//! sessions sends.

use std::cell::{Cell, RefCell};

use serde_json::{json, Value};

use super::*;
use crate::constants::SAMPLE_INTERVAL_SECONDS;
use crate::sessions::session_row::SessionRow;
use crate::sessions::test_fakes::{
    session_file_path, session_file_text, stat_path, stat_text, status_path, status_text,
    FakeFiles, FakeHerdr, ProcessCondition, FAKE_HOME, FAKE_SESSIONS_FOLDER,
};
use crate::test_support::SettableClock;

mod changed_size;
mod desk_work;
mod golden_cases;
mod remembered_processes;
mod session_files;
mod snapshot_ticks;
mod state_histories;
mod whole_samples;

const USEC_PER_SECOND: u64 = 1_000_000;
const BYTES_PER_KIB: f64 = 1024.0;
const KIB_PER_GIB: u64 = 1024 * 1024;
const BYTES_PER_GIB: f64 = 1024.0 * 1024.0 * 1024.0;
/// The wall clock's start: a whole minute, in microseconds since the epoch.
const START_USEC: u64 = 1_800_000_000 * USEC_PER_SECOND;
/// The monotonic clock's start: any value, not 0.
const START_MONOTONIC_USEC: u64 = 5 * USEC_PER_SECOND;
/// When the machine booted, in seconds since the epoch.
const BOOT_TIME_SECONDS: u64 = 1_799_990_000;
/// The start of the processes, in clock ticks after boot: 40 s.
const START_TICKS: u64 = 4000;
/// The start of a later process.
const LATER_START_TICKS: u64 = 9000;
/// How old those processes are at [`START_USEC`]: 10,000 s since boot, less 40 s.
const PROCESS_AGE_SECONDS: f64 = 9960.0;
/// The pid of the first pane's process; each pane's is the one after the last pane's.
const FIRST_PID: u32 = 1001;
/// The memory of each process.
const PROCESS_MEMORY_KIB: u64 = 1024;
/// The seconds between samples the rows ask for.
const INTERVAL_SECONDS: u64 = 10;
const CLAUDE_PROJECTS_ROOT: &str = "/home/tester/.claude/projects";
const CLAUTH_PROFILES_ROOT: &str = "/home/tester/.clauth/profiles";
const PROC_STAT_PATH: &str = "/proc/stat";

/// A wall clock a row sets.
struct SettableWallClock(Rc<Cell<u64>>);

impl WallClock for SettableWallClock {
    fn real_usec(&self) -> u64 {
        self.0.get()
    }
}

/// A desk: herdr's panes, the files behind them, and the time. A row changes it between samples.
struct Desk {
    files: Rc<FakeFiles>,
    herdr: Rc<FakeHerdr>,
    wall_clock_usec: Rc<Cell<u64>>,
    monotonic_usec: Rc<Cell<u64>>,
    logged_lines: Rc<RefCell<Vec<String>>>,
    /// The snapshot's agents.
    agents: RefCell<Vec<Value>>,
    /// The snapshot's workspaces.
    workspaces: RefCell<Vec<Value>>,
    /// The modification time of the session file written last: each is written later than the last.
    last_written_usec: Cell<u64>,
}

impl Desk {
    /// A desk of no pane, in a home with a sessions folder and nothing in it, on a machine that says
    /// when it booted.
    fn empty() -> Self {
        let desk = Self {
            files: Rc::default(),
            herdr: Rc::default(),
            wall_clock_usec: Rc::new(Cell::new(START_USEC)),
            monotonic_usec: Rc::new(Cell::new(START_MONOTONIC_USEC)),
            logged_lines: Rc::default(),
            agents: RefCell::default(),
            workspaces: RefCell::default(),
            last_written_usec: Cell::new(START_USEC),
        };
        desk.files.set_entries(FAKE_SESSIONS_FOLDER, &[]);
        desk.files.write(
            PROC_STAT_PATH,
            format!("cpu  1 2 3 4\nintr 1\nbtime {BOOT_TIME_SECONDS}\nprocesses 5\n"),
        );
        desk.publish_snapshot();
        desk
    }

    /// A desk of one working session a pane, none with a session file or a transcript, each pane
    /// holding its Claude process.
    fn of_panes(pane_ids: &[&str]) -> Self {
        let desk = Self::empty();
        for (pid, pane_id) in (FIRST_PID..).zip(pane_ids) {
            desk.add_agent(claude_agent(pane_id, &format!("sess-{pane_id}"), "working"));
            desk.run_claude(pane_id, pid, START_TICKS, PROCESS_MEMORY_KIB);
        }
        desk
    }

    /// A sampler of this desk that has read nothing yet.
    fn sampler(&self) -> SessionsSampler<Rc<FakeHerdr>> {
        let logged_lines = Rc::clone(&self.logged_lines);
        let places = SessionsPlaces {
            fs_root: PathBuf::from("/"),
            home_directory: FAKE_HOME.to_string(),
        };
        let ports = SessionsPorts {
            herdr: Rc::clone(&self.herdr),
            files: Box::new(Rc::clone(&self.files)),
            clock: Box::new(SettableClock::with_fixed_label(Rc::clone(
                &self.monotonic_usec,
            ))),
            wall_clock: Box::new(SettableWallClock(Rc::clone(&self.wall_clock_usec))),
            log: Box::new(move |line| logged_lines.borrow_mut().push(line.to_string())),
        };
        let ages = SessionsAges::at_tick_interval(SAMPLE_INTERVAL_SECONDS * USEC_PER_SECOND);
        SessionsSampler::new(places, ages, ports)
    }

    /// Has herdr answer with the agents and workspaces as they are now.
    fn publish_snapshot(&self) {
        let snapshot = json!({
            "version": "0.9.1", "protocol": 22,
            "agents": *self.agents.borrow(), "workspaces": *self.workspaces.borrow(),
        });
        self.herdr.snapshot_text.replace(snapshot.to_string());
    }

    /// Adds an agent to herdr's snapshot.
    fn add_agent(&self, agent: Value) {
        self.agents.borrow_mut().push(agent);
        self.publish_snapshot();
    }

    /// Changes fields of one pane's agent.
    fn change_agent(&self, pane_id: &str, fields: Value) {
        for agent in self.agents.borrow_mut().iter_mut() {
            if agent["pane_id"] == pane_id {
                let agent_fields = agent.as_object_mut().unwrap();
                agent_fields.extend(fields.as_object().unwrap().clone());
            }
        }
        self.publish_snapshot();
    }

    /// Takes one pane's agent out of herdr's snapshot, and returns it.
    fn remove_agent(&self, pane_id: &str) -> Value {
        let mut agents = self.agents.borrow_mut();
        let agent_index = agents
            .iter()
            .position(|agent| agent["pane_id"] == pane_id)
            .unwrap();
        let agent = agents.remove(agent_index);
        drop(agents);
        self.publish_snapshot();
        agent
    }

    /// Starts a Claude process in a pane's foreground.
    fn run_claude(&self, pane_id: &str, pid: u32, start_time_ticks: u64, memory_kib: u64) {
        let working_directory = format!("/srv/{pane_id}");
        let claude_process = json!({"pid": pid, "name": "claude", "argv": ["claude"]});
        self.run_in_pane(pane_id, claude_process, &working_directory);
        self.start_process(pid, start_time_ticks, memory_kib);
    }

    /// Puts a process in a pane's foreground, after a server it started, as herdr reports them.
    fn run_in_pane(&self, pane_id: &str, process: Value, working_directory: &str) {
        let mut process = process;
        process["cwd"] = working_directory.into();
        let process_info = json!({
            "pane_id": pane_id, "shell_pid": 900,
            "foreground_processes": [
                {"pid": 901, "name": "node", "argv": ["node", "mcp-server.js"], "cwd": "/srv"},
                process,
            ],
        });
        self.herdr
            .process_info_by_pane_id
            .borrow_mut()
            .insert(pane_id.to_string(), process_info);
    }

    /// Gives a process its kernel files.
    fn start_process(&self, pid: u32, start_time_ticks: u64, memory_kib: u64) {
        let stat = stat_text(pid, start_time_ticks, ProcessCondition::Foreground);
        self.files.write(stat_path(pid), stat);
        self.files
            .write(status_path(pid), status_text(memory_kib, 0));
    }

    /// Takes a process's kernel files away: it exited and was reaped.
    fn end_process(&self, pid: u32) {
        self.files.remove(&stat_path(pid));
        self.files.remove(&status_path(pid));
    }

    /// Moves both clocks on.
    fn pass_seconds(&self, seconds: u64) {
        let usec = seconds * USEC_PER_SECOND;
        self.wall_clock_usec.set(self.wall_clock_usec.get() + usec);
        self.age_facts_by(seconds);
    }

    /// Moves the monotonic clock alone on, which no row's age is counted by.
    fn age_facts_by(&self, seconds: u64) {
        let usec = seconds * USEC_PER_SECOND;
        self.monotonic_usec.set(self.monotonic_usec.get() + usec);
    }

    /// Makes the next sample a full one.
    fn age_facts(&self) {
        self.age_facts_by(SESSION_FACTS_MAX_AGE_SECONDS);
    }

    /// The panes herdr was asked about since the last look at its requests, in order.
    fn panes_asked(&self) -> Vec<String> {
        self.herdr
            .take_requests()
            .into_iter()
            .filter_map(|(_, pane_id)| pane_id)
            .collect()
    }

    /// Forgets the requests and reads so far, so that a row looks at what comes after.
    fn forget_work(&self) {
        self.herdr.take_requests();
        self.files.take_work();
    }
}

/// A Claude agent of herdr's snapshot, in the live shape, in the workspace `w1`.
fn claude_agent(pane_id: &str, session_id: &str, status: &str) -> Value {
    json!({
        "agent": "claude",
        "agent_session": {"agent": "claude", "kind": "session", "source": "hook", "value": session_id},
        "agent_status": status, "cwd": format!("/srv/{pane_id}"), "focused": false,
        "pane_id": pane_id, "revision": 1, "tab_id": "w1:t1", "terminal_title": "claude",
        "tokens": {}, "workspace_id": "w1",
    })
}

/// One sample of a desk whose herdr answers.
fn sample_of(sampler: &mut SessionsSampler<Rc<FakeHerdr>>) -> SessionsSource {
    sampler.sample(INTERVAL_SECONDS).unwrap()
}

/// A pane's row.
fn row_of<'a>(source: &'a SessionsSource, pane_id: &str) -> &'a SessionRow {
    source
        .rows
        .iter()
        .find(|row| row.pane_id.as_deref() == Some(pane_id))
        .unwrap()
}

/// The panes of the rows, in their order.
fn panes_of(source: &SessionsSource) -> Vec<&str> {
    source
        .rows
        .iter()
        .filter_map(|row| row.pane_id.as_deref())
        .collect()
}

/// The source without the time it was sampled at, which every sample changes.
fn without_sample_time(source: &SessionsSource) -> SessionsSource {
    SessionsSource {
        sampled_at_usec: 0,
        ..source.clone()
    }
}
