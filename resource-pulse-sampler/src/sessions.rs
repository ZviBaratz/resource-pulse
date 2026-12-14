//! The Claude sessions herdr runs, as the sessions source publishes them, in four parts, and a
//! fixture that stands in for all four in the nested test harness. No file is
//! opened nor request sent but through [`ports`]: the real ones are in [`crate::real_ports`].
//!
//! - The model, pure: it turns herdr's snapshot, what Claude Code's session files say, and what a
//!   sample read of each session's process and transcript into one row per session, and writes the
//!   source's JSON. It also holds herdr's requests and replies as text, what a process's stat line
//!   says, and which paths are never opened. Ported from the extension's JavaScript (each module
//!   names its own), and held to it by the golden files under `gnome-shell/tests/golden/sessions/`,
//!   which the JavaScript wrote before it was removed; the files are fixed now, and nothing writes
//!   them again.
//! - The sampling: [`sessions_sampler`] takes one sample at a time through the ports, and keeps
//!   what makes the next one cheaper: the session files, each pane's Claude process, where each
//!   transcript was found, and the last full sample's facts.
//! - The turns: [`sessions_turns`] says on which of the program's ticks a sample is taken
//!   ([`sessions_cadence`]) and takes what came of it, and [`sessions_worker`] is the one thread
//!   that takes them.
//! - The focus: [`session_focus`] brings a session's pane to the front, which waits on herdr too.
//!   Each focus has a thread of its own ([`focus_threads`]), so that it waits for no sample.
//! - The fixture: [`sessions_fixture`] serves the sessions and every focus's answer from the cockpit
//!   service's fixture file (`--sessions-fixture`), with no sample, no thread and no herdr.
//!
//! JSON is read with `serde_json`, each field only as far as the JavaScript readers read it
//! ([`json_fields`]): a field missing or of another type is no data for that field alone, a field
//! the model does not use is skipped without being kept, and a name given twice takes its last
//! value, as `JSON.parse` does.

mod claude_process;
pub mod focus_threads;
pub mod herdr_protocol;
pub mod herdr_snapshot;
pub mod json_fields;
mod kept_session_files;
pub mod name_guard;
mod pane_processes;
pub mod ports;
pub mod process_files;
pub mod process_memory;
mod process_reader;
mod session_facts;
pub mod session_files;
pub mod session_focus;
pub mod session_row;
mod session_times;
pub mod session_waits;
pub mod sessions_ages;
pub mod sessions_cadence;
pub mod sessions_fixture;
pub mod sessions_json;
pub mod sessions_sampler;
pub mod sessions_source;
pub mod sessions_turns;
pub mod sessions_worker;
pub mod stat_only_paths;
pub mod state_history;
#[cfg(test)]
mod test_fakes;
pub mod transcript_paths;
mod transcript_search;
pub mod window_candidates;
