//! The sessions model, pure: what Claude Code's session files say, and an hour of each session's
//! state. Ported from the extension's `lib/claudeSessionFiles.js` and `lib/sessionStateHistory.js`,
//! and held to them by the golden files under `gnome-shell/tests/golden/sessions/`, which
//! `gnome-shell/tests/write-sessions-goldens.js` writes from the JavaScript. No file is read, no
//! thread started and nothing sent here: the readers hand in what they read.
//!
//! JSON is read with `serde_json`, each field only as far as the JavaScript readers read it
//! ([`json_fields`]): a field missing or of another type is no data for that field alone, a field
//! the model does not use is skipped without being kept, and a name given twice takes its last
//! value, as `JSON.parse` does.

pub mod json_fields;
pub mod session_files;
pub mod state_history;
