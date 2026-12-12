//! The sessions model, pure: the Claude sessions herdr runs, as the sessions source publishes them.
//! It turns herdr's snapshot, what Claude Code's session files say, and what a sample read of each
//! session's process and transcript into one row per session, and writes the source's JSON. It also
//! holds herdr's requests and replies as text, what a process's stat line says, and which paths are
//! never opened. Ported from the extension's JavaScript (each module names its own), and held to it
//! by the golden files under `gnome-shell/tests/golden/sessions/`, which
//! `gnome-shell/tests/write-sessions-goldens.js` writes from the JavaScript. No file is read, no
//! thread started and nothing sent here: what reads and sends is behind [`ports`], and the real
//! ones are in [`crate::real_ports`].
//!
//! JSON is read with `serde_json`, each field only as far as the JavaScript readers read it
//! ([`json_fields`]): a field missing or of another type is no data for that field alone, a field
//! the model does not use is skipped without being kept, and a name given twice takes its last
//! value, as `JSON.parse` does.

pub mod herdr_protocol;
pub mod herdr_snapshot;
pub mod json_fields;
pub mod name_guard;
pub mod ports;
pub mod process_files;
pub mod process_memory;
pub mod session_files;
pub mod session_row;
mod session_times;
pub mod session_waits;
pub mod sessions_json;
pub mod sessions_source;
pub mod stat_only_paths;
pub mod state_history;
pub mod transcript_paths;
