use std::os::unix::ffi::OsStrExt;

use super::*;

// The rule the extension has too is held to its JavaScript by
// `gnome-shell/tests/golden/sessions/stat-only-paths.json` (tests/sessions_golden.rs). These rows
// are the sessions folder's, which only this reader has.

/// Whether a file of a home's sessions folder is never opened, by its path from that folder.
fn is_entry_never_opened(relative_path: &str) -> bool {
    let sessions_folder = Path::new("/home/someone").join(CLAUDE_SESSIONS_RELATIVE_PATH);
    is_never_opened(&sessions_folder.join(relative_path))
}

/// Under the sessions folder a session's file may be opened, and nothing else.
#[test]
fn only_a_sessions_file_of_the_sessions_folder_may_be_opened() {
    let names = [
        "1001.json",
        "1001.0a1b2c.key",
        "1001.key",
        "1001.json.tmp",
        "notes.json",
        "archive/1001.json",
        "./1001.0a1b2c.key",
    ];
    let opened_names: Vec<&str> = names
        .into_iter()
        .filter(|name| !is_entry_never_opened(name))
        .collect();
    assert_eq!(opened_names, ["1001.json"]);
}

/// The folder is known by its components: a doubled separator hides nothing, and a name that only
/// starts as it does is another folder.
#[test]
fn the_sessions_folder_is_known_by_its_components() {
    let cases = [
        ("/home/someone/.claude//sessions/1001.0a1b.key", true),
        ("/home/someone/.claude/./sessions/1001.0a1b.key", true),
        ("/home/someone/.claude/sessions-old/1001.0a1b.key", false),
        ("/home/someone/claude/sessions/1001.0a1b.key", false),
        ("/proc/1001/stat", false),
    ];
    for (path, expected) in cases {
        assert_eq!(is_never_opened(Path::new(path)), expected, "{path}");
    }
}

/// A path that goes up is refused, whatever it would come to, so that none leads into the folder
/// unseen. A name with dots in it is only a name.
#[test]
fn a_path_that_goes_up_is_never_opened() {
    let cases = [
        (
            "/home/someone/.claude/projects/../sessions/1001.0a1b.key",
            true,
        ),
        ("/home/someone/.claude/projects/../sessions/1001.json", true),
        ("/proc/1001/..", true),
        ("/home/someone/a..b/notes.json", false),
    ];
    for (path, expected) in cases {
        assert_eq!(is_never_opened(Path::new(path)), expected, "{path}");
    }
}

/// A name that is not valid UTF-8 is not a session's file.
#[test]
fn a_name_that_is_not_utf8_is_not_opened() {
    let path = Path::new("/home/someone")
        .join(CLAUDE_SESSIONS_RELATIVE_PATH)
        .join(OsStr::from_bytes(b"1001.\xff.json"));
    assert!(is_never_opened(&path));
}
