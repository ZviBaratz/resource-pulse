//! Ticks the checks gate's reader once for each line read on stdin, and writes one line for each
//! tick on stdout: whether it read the gate again, and what it read, its other machines counted.
//! The gate is the one under the fixture root given as the only argument: its runtime folder is
//! `<root>/run/checks`, its journal `<root>/state/checks/journal.tsv`, and `/proc` and the cgroups
//! are read under the root.
//!
//! It is the probe of `scripts/test-resource-pulse-sampler-checks-work.sh`, which runs it under
//! `strace` and counts what each tick does between the line it reads and the line it writes. It is
//! not part of the program, which runs the same reader on each watched tick: the probe runs it
//! alone, so the counts are the reader's own and no bus is needed.

use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use resource_pulse_sampler::checks::gate_files::RealGateFiles;
use resource_pulse_sampler::checks::gate_paths::GatePaths;
use resource_pulse_sampler::checks::gate_reader::{ChecksGateReader, TickOutcome};
use resource_pulse_sampler::ports::WallClock;
use resource_pulse_sampler::real_ports::SystemWallClock;

/// What the probe says to stderr when it is called with anything but a root.
const USAGE_LINE: &str = "usage: checks_gate_ticks <fixture root>";
/// Exit status for a call it does not understand.
const USAGE_EXIT_CODE: u8 = 2;
/// The fixture root's runtime and state directories.
const RUNTIME_DIRECTORY_NAME: &str = "run";
const STATE_DIRECTORY_NAME: &str = "state";

fn main() -> ExitCode {
    let arguments: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let [fs_root] = arguments.as_slice() else {
        // Nothing to do if even stderr cannot be written.
        let _ = writeln!(io::stderr(), "{USAGE_LINE}");
        return ExitCode::from(USAGE_EXIT_CODE);
    };
    let paths = GatePaths::under(
        &fs_root.join(RUNTIME_DIRECTORY_NAME),
        &fs_root.join(STATE_DIRECTORY_NAME),
        fs_root,
    );
    match tick_for_each_line(ChecksGateReader::new(paths, RealGateFiles)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

/// Ticks `reader` once for each line on stdin until its end, writing a line for each tick.
fn tick_for_each_line(mut reader: ChecksGateReader<RealGateFiles>) -> io::Result<()> {
    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    let mut line = String::new();
    while stdin.read_line(&mut line)? > 0 {
        line.clear();
        let outcome = reader.tick(SystemWallClock.real_usec());
        let checks = reader.checks();
        let outcome_word = match outcome {
            TickOutcome::Read => "read",
            TickOutcome::Unchanged => "unchanged",
        };
        writeln!(
            stdout,
            "{outcome_word} running={} waiting={} held={} latest={} machines={}",
            checks.running.len(),
            checks.waiting_count,
            checks.hold.is_some(),
            checks
                .latest
                .as_ref()
                .map_or("none", |latest| latest.label.as_str()),
            checks.machines.len(),
        )?;
        stdout.flush()?;
    }
    Ok(())
}
