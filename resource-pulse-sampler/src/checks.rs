//! The machine's checks queue, read from the files of checks-gate
//! (<https://github.com/ZviBaratz/checks-gate>), which runs heavy checks one or two at a time:
//! what runs, what waits and in which order, what holds the queue and since when, the check that
//! ended last, and the last hour, a letter a minute. The gate's guide, "Reading the gate's state",
//! is the format this follows (version 1); a reader never writes, locks, renames or removes
//! anything there.
//!
//! - [`gate_paths`]: where the gate keeps its folders and its journal.
//! - [`gate_files`]: what they are read through, so that a test can hand in its own root.
//! - [`gate_ticket`] and [`gate_run`]: one waiting call's file, and one run's, with whether the
//!   run is still alive ([`key_value_text`] reads both).
//! - [`journal_line`] and [`journal_tail`]: the journal's lines, and what of them is kept: the
//!   runs of the last hour on this machine, and the run that ended last.
//! - [`checks_hour`]: the hour's letters.
//! - [`gate_machine`] and [`gate_remote_run`]: one other machine's file, which its link to that
//!   machine keeps current, and one run sent to another machine; [`machines_reader`]: what of them
//!   is looked at on each tick, and how a run is joined to its machine's job;
//!   [`machines_state`]: the machines, as the tile reads them, each one's load held near a half by
//!   [`shown_load`].
//! - [`checks_state`]: the model, as the tile reads it.
//! - [`gate_reader`]: the reader, which looks at the gate on each tick it is given and reads it
//!   again only when the gate's folders changed, a running check ended or a ticket went stale or
//!   fresh again.
//!
//! - [`published_checks`], [`published_checks_text`] and [`published_checks_reading`]: the checks
//!   as the bus publishes them, guarded, and their JSON both ways, and [`published_machines`],
//!   [`published_machines_text`] and [`published_machines_reading`] the same of the machines; [`same_checks`]: whether a
//!   later reading is the same checks, by the extension's own rule.
//! - [`check_sessions`]: the Claude Code session each check was started from, by its parents.
//! - [`checks_fixture`] and [`checks_origin`]: what the bus serves the checks from: the gate, no
//!   gate, or a fixture file.
//!
//! The gate's journal has no column for another machine: what other machines run is in its
//! `machines/` and `remote-runs/` files, so every line of the journal is read as a run here.

pub mod check_sessions;
pub mod checks_fixture;
pub mod checks_hour;
pub mod checks_origin;
pub mod checks_state;
pub mod gate_files;
pub mod gate_machine;
pub mod gate_paths;
pub mod gate_reader;
pub mod gate_remote_run;
pub mod gate_run;
pub mod gate_ticket;
pub mod journal_line;
pub mod journal_tail;
pub mod key_value_text;
pub mod machines_reader;
pub mod machines_state;
pub mod published_checks;
pub mod published_checks_reading;
pub mod published_checks_text;
pub mod published_machines;
pub mod published_machines_reading;
pub mod published_machines_text;
pub mod same_checks;
pub mod shown_load;
#[cfg(test)]
pub(crate) mod test_support;
