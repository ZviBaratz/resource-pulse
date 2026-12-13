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
//! - [`checks_state`]: the model, as the tile reads it.
//! - [`gate_reader`]: the reader, which looks at the gate on each tick it is given and reads it
//!   again only when the gate's folders changed, a running check ended or a ticket went stale or
//!   fresh again.
//!
//! Lines the journal writes for a run on another machine are left out: this reads the queue of the
//! machine it runs on.

pub mod checks_hour;
pub mod checks_state;
pub mod gate_files;
pub mod gate_paths;
pub mod gate_reader;
pub mod gate_run;
pub mod gate_ticket;
pub mod journal_line;
pub mod journal_tail;
pub mod key_value_text;
#[cfg(test)]
mod test_support;
