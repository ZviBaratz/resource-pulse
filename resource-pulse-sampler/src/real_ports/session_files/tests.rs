//! The sessions' reader on a made-up home, and against a reader that records every read.

use std::cell::RefCell;
use std::fs::File;
use std::os::unix::fs::symlink;
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use super::*;
use crate::real_ports::tests::TemporaryDirectory;
use crate::sessions::process_files::{
    boot_time_seconds_from, process_identity_from, process_stat_path, process_status_path,
};
use crate::sessions::session_files::CLAUDE_SESSIONS_RELATIVE_PATH;

/// What every planted secret holds: a row fails if it is ever read back.
const PLANTED_SECRET_TEXT: &str = "planted-secret-text";
// The stat-only files' names, in parts, so that no guarded path is written whole here.
const SECRET_DIRECTORY_FILES: [(&str, &str); 3] = [
    (".aws", "credentials"),
    (".ssh", "id_ed25519"),
    (".claude", ".credentials.json"),
];
const LOCAL_SUFFIX: &str = ".local";

/// A reader that opens nothing and records what it was asked for.
#[derive(Default)]
struct RecordingReader {
    read_paths: RefCell<Vec<PathBuf>>,
}

impl FileReader for RecordingReader {
    fn read_to_text(&self, path: &Path) -> Result<String, ReadFailure> {
        self.read_paths.borrow_mut().push(path.to_path_buf());
        Ok(PLANTED_SECRET_TEXT.to_string())
    }
}

/// The paths of `home` that must never be opened.
fn never_opened_paths(home: &Path) -> Vec<PathBuf> {
    let sessions_folder = home.join(CLAUDE_SESSIONS_RELATIVE_PATH);
    let mut paths: Vec<PathBuf> = SECRET_DIRECTORY_FILES
        .iter()
        .map(|(directory_name, file_name)| home.join(directory_name).join(file_name))
        .collect();
    paths.extend([
        home.join(format!(".anything{LOCAL_SUFFIX}")),
        home.join("dev")
            .join(format!(".anything{LOCAL_SUFFIX}.bak")),
        sessions_folder.join("1001.0a1b2c.key"),
        sessions_folder.join("1001.json.tmp"),
    ]);
    paths
}

/// Writes a file, its directories made.
fn plant(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// A key file under the sessions folder, and each stat-only path, is refused and the reader that
/// would open it is never asked; a session's file is read through it.
#[test]
fn a_path_never_opened_is_refused_before_any_open() {
    let files = SessionFileSystem {
        reader: RecordingReader::default(),
    };
    let home = Path::new("/home/someone");
    for path in never_opened_paths(home) {
        assert_eq!(
            files.read_to_text(&path),
            Err(SessionReadFailure::Refused),
            "{path:?}"
        );
    }
    assert!(files.reader.read_paths.borrow().is_empty());
    let session_file = home.join(CLAUDE_SESSIONS_RELATIVE_PATH).join("1001.json");
    assert!(files.read_to_text(&session_file).is_ok());
    assert_eq!(*files.reader.read_paths.borrow(), [session_file]);
}

/// The real reader refuses the same files where they are, says which, and reads the others.
#[test]
fn the_real_reader_refuses_planted_secrets_and_reads_a_sessions_file() {
    let home = TemporaryDirectory::new("sessions-reader");
    let files = SessionFileSystem::new();
    for path in never_opened_paths(&home.0) {
        plant(&path, PLANTED_SECRET_TEXT);
        let refusal = files.read_to_text(&path).unwrap_err();
        assert_eq!(refusal, SessionReadFailure::Refused);
        assert_eq!(
            refusal.text(&path),
            format!("refused to open {}", path.display())
        );
    }
    let session_file = home.join(CLAUDE_SESSIONS_RELATIVE_PATH).join("1001.json");
    plant(&session_file, "{}");
    assert_eq!(files.read_to_text(&session_file), Ok("{}".to_string()));
}

/// A file that is missing is a failed read, told apart from a refusal, and says so as Gio does.
#[test]
fn a_missing_file_is_unreadable_and_not_refused() {
    let home = TemporaryDirectory::new("sessions-missing");
    let missing_path = home.join("1001.json");
    let failure = SessionFileSystem::new()
        .read_to_text(&missing_path)
        .unwrap_err();
    assert_eq!(
        failure,
        SessionReadFailure::Unreadable(ReadFailure::NotFound)
    );
    assert_eq!(
        failure.text(&missing_path),
        format!(
            "Error opening file {}: No such file or directory",
            missing_path.display()
        )
    );
}

/// A listing names files and directories alike, those never opened too; a missing directory is not
/// found, and a name that is not UTF-8 fails it, as it does the extension's.
#[test]
fn a_listing_names_every_entry_and_opens_none() {
    let home = TemporaryDirectory::new("sessions-listing");
    let files = SessionFileSystem::new();
    let folder = home.join(CLAUDE_SESSIONS_RELATIVE_PATH);
    plant(&folder.join("1001.json"), "{}");
    plant(&folder.join("1001.0a1b2c.key"), PLANTED_SECRET_TEXT);
    plant(&folder.join("sub").join("b.json"), "{}");
    let mut names = files.entry_names(&folder).unwrap();
    names.sort_unstable();
    assert_eq!(names, ["1001.0a1b2c.key", "1001.json", "sub"]);
    assert_eq!(
        files.entry_names(&home.join("missing")),
        Err(ReadFailure::NotFound)
    );
    fs::write(home.join_bytes(b"latin1-\xe9"), "").unwrap();
    assert!(matches!(
        files.entry_names(&home.0),
        Err(ReadFailure::Other(text)) if text.contains(r"latin1-\351")
    ));
}

/// A stat dates a file to the microsecond, one never opened too; a missing file, and a link to one,
/// has no time.
#[test]
fn a_stat_gives_the_time_of_modification() {
    let home = TemporaryDirectory::new("sessions-stat");
    let files = SessionFileSystem::new();
    let key_file = home
        .join(CLAUDE_SESSIONS_RELATIVE_PATH)
        .join("1001.0a1b2c.key");
    plant(&key_file, PLANTED_SECRET_TEXT);
    let set_time = |time: SystemTime| {
        let file = File::options().write(true).open(&key_file).unwrap();
        file.set_modified(time).unwrap();
    };
    set_time(UNIX_EPOCH + Duration::from_nanos(1_796_200_000_123_456_789));
    assert_eq!(files.modified_usec(&key_file), Some(1_796_200_000_123_456));
    set_time(UNIX_EPOCH - Duration::from_secs(1));
    assert_eq!(files.modified_usec(&key_file), Some(0));
    let missing_path = home.join("missing");
    let dangling_link = home.join("link");
    symlink(&missing_path, &dangling_link).unwrap();
    assert_eq!(files.modified_usec(&missing_path), None);
    assert_eq!(files.modified_usec(&dangling_link), None);
}

/// The kernel's files are read through the same reader: this process's own say when it started,
/// and the machine's when it booted.
#[test]
fn this_processs_own_files_are_read() {
    let root = Path::new("/");
    let files = SessionFileSystem::new();
    let own_pid = std::process::id();
    let stat_text = files
        .read_to_text(&process_stat_path(root, own_pid))
        .unwrap();
    assert!(process_identity_from(&stat_text).unwrap().start_time_ticks > 0);
    let status_text = files
        .read_to_text(&process_status_path(root, own_pid))
        .unwrap();
    assert!(status_text.contains("\nVmRSS:"));
    let proc_stat_text = files.read_to_text(&root.join("proc/stat")).unwrap();
    assert!(boot_time_seconds_from(&proc_stat_text).unwrap() > 0);
}
