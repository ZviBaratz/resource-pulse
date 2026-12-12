//! Which paths the sessions reader never opens. They may be listed and stat'ed: counting or dating
//! a file is not reading it.
//!
//! Three rules, each on the path as it is given:
//!
//! - the stat-only paths the extension's readers refuse (`isStatOnlyPath` in
//!   `service/sources/sourceIo.js`): keys, credentials, and a home's own settings for one host;
//! - under Claude Code's sessions folder, all but a session's file: the folder also holds
//!   `<pid>.<hash>.key` files. The extension leaves those out by name as it lists the folder; here
//!   the reader refuses them too;
//! - a path with a `..` in it, which no source makes, since what it names is not what it reads as.
//!
//! A link elsewhere that points at such a file is not caught: this guards against a caller's own
//! mistakes, and is not a boundary.

use std::ffi::OsStr;
use std::path::{Component, Path};

use super::session_files::{is_session_file_name, CLAUDE_SESSIONS_RELATIVE_PATH};
use crate::constants::STAT_ONLY_PATH_FRAGMENTS;

/// What separates a path's components.
const PATH_SEPARATOR: char = '/';
/// What a dotfile's name starts with.
const DOTFILE_PREFIX: char = '.';
/// What the name of a host's own settings file holds, after its first character.
const LOCAL_SETTINGS_MARKER: &str = ".local";

/// Whether the reader must refuse `path` before opening it.
pub fn is_never_opened(path: &Path) -> bool {
    let goes_up = path
        .components()
        .any(|component| component == Component::ParentDir);
    goes_up || is_stat_only_path(path) || is_other_file_of_sessions_folder(path)
}

/// Whether `path` is one the extension's readers stat and never open (`isStatOnlyPath`): it holds
/// one of [`STAT_ONLY_PATH_FRAGMENTS`], or a host's local dotfile.
pub fn is_stat_only_path(path: &Path) -> bool {
    // A byte that is not UTF-8 becomes U+FFFD, which is in no pattern here and hides none.
    let path_text = path.to_string_lossy();
    let holds_fragment = STAT_ONLY_PATH_FRAGMENTS
        .iter()
        .any(|fragment| path_text.contains(fragment));
    // Only a component after a separator counts, as the pattern's leading `/` has it.
    let mut components_after_separator = path_text.split(PATH_SEPARATOR).skip(1);
    holds_fragment || components_after_separator.any(is_local_dotfile_name)
}

/// `STAT_ONLY_LOCAL_DOTFILE_PATTERN` (`lib/constants.js`) on one component: a dot, at least one
/// character, then `.local`, whatever else the name holds. So neither `.local` itself nor a
/// `.local` file that is not a dotfile is one.
fn is_local_dotfile_name(component: &str) -> bool {
    component
        .strip_prefix(DOTFILE_PREFIX)
        .and_then(|name_after_dot| name_after_dot.rfind(LOCAL_SETTINGS_MARKER))
        .is_some_and(|marker_index| marker_index > 0)
}

/// Whether `path` is inside a home's sessions folder and is not one of its session files. The path
/// is read by its components, so a doubled separator or a `.` in it changes nothing.
fn is_other_file_of_sessions_folder(path: &Path) -> bool {
    let components: Vec<&OsStr> = path.iter().collect();
    let folder_components: Vec<&OsStr> = Path::new(CLAUDE_SESSIONS_RELATIVE_PATH).iter().collect();
    let Some(folder_index) = components
        .windows(folder_components.len())
        .position(|window| window == folder_components.as_slice())
    else {
        return false;
    };
    let mut components_inside = components
        .iter()
        .skip(folder_index + folder_components.len());
    match (components_inside.next(), components_inside.next()) {
        // The folder itself: opening a directory reads nothing.
        (None, _) => false,
        (Some(entry_name), None) => !entry_name.to_str().is_some_and(is_session_file_name),
        (Some(_), Some(_)) => true,
    }
}

#[cfg(test)]
mod tests;
