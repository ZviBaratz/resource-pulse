//! The checks gate's reader against golden scenarios: each one in `tests/checks_golden/scenarios.json`
//! is a state of checks-gate's files (its tickets, its run records, its other machines' files and
//! its runs sent to them, the processes and cgroups they name, and its journal) and the checks a
//! reader must read from it, in the shape the extension's `lib/checksProtocol.js` reads, with each
//! check's and each job's `pid` beside. The expected checks were worked
//! out by hand from the gate's guide, "Reading the gate's state", not written by the reader.

// A failing test should say so loudly: it may unwrap, index a JSON value and panic.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::indexing_slicing,
    clippy::panic
)]

use std::fs::{self, File, FileTimes};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use resource_pulse_sampler::checks::checks_state::{Checks, ChecksHold, LatestCheck};
use resource_pulse_sampler::checks::gate_files::RealGateFiles;
use resource_pulse_sampler::checks::gate_paths::GatePaths;
use resource_pulse_sampler::checks::gate_reader::{ChecksGateReader, TickOutcome};
use resource_pulse_sampler::checks::machines_state::{Machine, MachineJob};
use serde_json::{json, Value};

/// The scenarios' file, beside this one.
const SCENARIOS_PATH: &str = "tests/checks_golden/scenarios.json";
/// How long before now each scenario's folders last changed: long enough not to be read again.
const FOLDER_AGE_USEC: u64 = 30_000_000;
/// Microseconds in a second.
const MICROSECONDS_PER_SECOND: u64 = 1_000_000;

/// A fixture root of a scenario's own, removed when dropped.
struct ScenarioRoot {
    path: PathBuf,
}

impl ScenarioRoot {
    fn new(index: usize) -> ScenarioRoot {
        let name = format!("rp-checks-golden-{}-{index}", std::process::id());
        let path = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        ScenarioRoot { path }
    }

    fn write(&self, relative_path: &str, text: &str) -> PathBuf {
        let path = self.path.join(relative_path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }
}

impl Drop for ScenarioRoot {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

/// Sets a file's or a folder's modification time to `usec` since 1970.
fn set_modified_usec(path: &Path, usec: u64) {
    let time = UNIX_EPOCH + Duration::from_micros(usec);
    File::open(path)
        .unwrap()
        .set_times(FileTimes::new().set_modified(time))
        .unwrap();
}

/// A `/proc/<pid>/stat` line of a sleeping process that started at `start_time_ticks`.
fn stat_line(pid: u64, start_time_ticks: u64) -> String {
    format!("{pid} (checks) S 1 {pid} {pid} 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 {start_time_ticks} 0 0\n")
}

/// Lays a scenario's files out under `root`, as they would be at `now_usec`.
fn lay_out(root: &ScenarioRoot, scenario: &Value, now_usec: u64) {
    let runtime_folder = root.path.join("run/checks");
    if scenario["runtimeFolder"].as_bool().unwrap() {
        fs::create_dir_all(runtime_folder.join("queue")).unwrap();
        fs::create_dir_all(runtime_folder.join("runs")).unwrap();
    }
    for file in scenario["files"].as_array().unwrap() {
        let path = root.write(
            file["path"].as_str().unwrap(),
            file["text"].as_str().unwrap(),
        );
        if let Some(seconds_ago) = file["touchedSecondsAgo"].as_u64() {
            set_modified_usec(&path, now_usec - seconds_ago * MICROSECONDS_PER_SECOND);
        }
    }
    for process in scenario["processes"].as_array().unwrap() {
        let (pid, start) = (process[0].as_u64().unwrap(), process[1].as_u64().unwrap());
        root.write(&format!("proc/{pid}/stat"), &stat_line(pid, start));
    }
    if let Some(journal_text) = scenario["journal"].as_str() {
        root.write("state/checks/journal.tsv", journal_text);
    }
    for folder_name in ["queue", "runs", "machines", "remote-runs"] {
        let folder_path = runtime_folder.join(folder_name);
        if folder_path.exists() {
            set_modified_usec(&folder_path, now_usec - FOLDER_AGE_USEC);
        }
    }
}

/// The checks as the extension reads them, with each check's pid.
fn checks_json(checks: &Checks) -> Value {
    let running: Vec<Value> = checks
        .running
        .iter()
        .map(|check| {
            json!({
                "label": check.label, "isExclusive": check.is_exclusive, "startedAtUsec": check.started_at_usec,
                "neededMemoryBytes": check.needed_memory_bytes, "pid": check.pid,
            })
        })
        .collect();
    let waiting: Vec<Value> = checks
        .waiting
        .iter()
        .map(|check| {
            json!({
                "label": check.label, "isExclusive": check.is_exclusive, "arrivedAtUsec": check.arrived_at_usec,
                "neededMemoryBytes": check.needed_memory_bytes, "pid": check.pid,
            })
        })
        .collect();
    let hold = checks.hold.as_ref().map(|ChecksHold { since_usec, waits_on, reason }| {
        json!({"sinceUsec": since_usec, "waitsOn": waits_on.map(|wait| wait.word()), "reason": reason})
    });
    let latest = checks.latest.as_ref().map(
        |LatestCheck {
             label,
             ended_at_usec,
         }| { json!({"label": label, "endedAtUsec": ended_at_usec}) },
    );
    let machines: Vec<Value> = checks.machines.iter().map(machine_json).collect();
    json!({
        "isGateInstalled": checks.is_gate_installed, "running": running, "waiting": waiting,
        "waitingCount": checks.waiting_count, "hold": hold, "latest": latest, "hour": checks.hour,
        "hourLastMinuteUsec": checks.hour_last_minute_usec, "machines": machines,
    })
}

/// A machine as the extension reads it, with each job's `pid` beside.
fn machine_json(machine: &Machine) -> Value {
    let jobs: Vec<Value> = machine
        .jobs
        .iter()
        .map(
            |MachineJob {
                 label,
                 project,
                 started_at_usec,
                 is_sent_by_checks,
                 phase,
                 pid,
             }| {
                json!({
                    "label": label, "project": project, "startedAtUsec": started_at_usec,
                    "isSentByChecks": is_sent_by_checks, "phase": phase.map(|phase| phase.word()),
                    "pid": pid,
                })
            },
        )
        .collect();
    json!({
        "name": machine.name, "isAnswering": machine.is_answering,
        "lastAnswerAtUsec": machine.last_answer_at_usec, "isAccepting": machine.is_accepting,
        "refusesBecause": machine.refuses_because.map(|refusal| refusal.word()),
        "load": machine.load, "loadLimit": machine.load_limit, "cpuCount": machine.cpu_count,
        "availableMemoryGib": machine.available_memory_gib, "slotCount": machine.slot_count,
        "waitingCount": machine.waiting_count, "jobs": jobs,
    })
}

#[test]
fn every_scenario_reads_as_its_expected_checks() {
    let document_path = Path::new(env!("CARGO_MANIFEST_DIR")).join(SCENARIOS_PATH);
    let document: Value =
        serde_json::from_str(&fs::read_to_string(document_path).unwrap()).unwrap();
    let now_usec = document["nowUsec"].as_u64().unwrap();
    let scenarios = document["scenarios"].as_array().unwrap();
    assert!(!scenarios.is_empty());
    for (index, scenario) in scenarios.iter().enumerate() {
        let name = scenario["name"].as_str().unwrap();
        let root = ScenarioRoot::new(index);
        lay_out(&root, scenario, now_usec);
        let paths = GatePaths::under(&root.path.join("run"), &root.path.join("state"), &root.path);
        let mut reader = ChecksGateReader::new(paths, RealGateFiles);
        assert_eq!(reader.tick(now_usec), TickOutcome::Read, "{name}");
        assert_eq!(checks_json(reader.checks()), scenario["expected"], "{name}");
    }
}
