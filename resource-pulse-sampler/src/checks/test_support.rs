//! What the checks modules' tests share: a fixture root of the test's own, made under the system's
//! temporary directory and removed when it is dropped, a stat line of a process, and the real files
//! with each look at them logged. Compiled for tests only.

use std::cell::RefCell;
use std::fs::{self, File, FileTimes};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, UNIX_EPOCH};

use super::gate_files::{FileSpan, GateFiles, RealGateFiles, SpanStart};
use super::gate_paths::GatePaths;
use crate::ports::ReadFailure;

/// Tells apart the roots one test process makes.
static ROOT_COUNT: AtomicUsize = AtomicUsize::new(0);

/// A fixture root: `run/` is the runtime directory, `state/` the state directory, and `/proc` and
/// the cgroups are read under the root itself.
pub(crate) struct TestRoot {
    pub(crate) path: PathBuf,
}

impl TestRoot {
    /// A new, empty root.
    pub(crate) fn new() -> TestRoot {
        let root_number = ROOT_COUNT.fetch_add(1, Ordering::Relaxed);
        let name = format!("rp-checks-{}-{root_number}", std::process::id());
        let path = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        TestRoot { path }
    }

    /// The gate's paths under this root.
    pub(crate) fn gate_paths(&self) -> GatePaths {
        GatePaths::under(&self.path.join("run"), &self.path.join("state"), &self.path)
    }

    /// Makes the gate's two folders.
    pub(crate) fn make_gate_folders(&self) {
        let paths = self.gate_paths();
        fs::create_dir_all(paths.queue_folder).unwrap();
        fs::create_dir_all(paths.runs_folder).unwrap();
    }

    /// Writes `text` at `relative_path`, making its folders.
    pub(crate) fn write(&self, relative_path: &str, text: &str) {
        let path = self.path.join(relative_path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// Writes a live process's stat line under `proc/`.
    pub(crate) fn write_process(&self, pid: u32, start_time_ticks: u64) {
        self.write(
            &format!("proc/{pid}/stat"),
            &stat_line(pid, start_time_ticks),
        );
    }
}

impl Drop for TestRoot {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

/// A `/proc/<pid>/stat` line of a sleeping process that started at `start_time_ticks`.
pub(crate) fn stat_line(pid: u32, start_time_ticks: u64) -> String {
    format!("{pid} (checks) S 1 {pid} {pid} 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 {start_time_ticks} 0 0\n")
}

/// Sets the modification time of a file or folder to `usec` since 1970.
pub(crate) fn set_modified_usec(path: &Path, usec: u64) {
    let file = File::open(path).unwrap();
    let time = UNIX_EPOCH + Duration::from_micros(usec);
    file.set_times(FileTimes::new().set_modified(time)).unwrap();
}

/// The real files, with each time, listing, read and span named in a log the test keeps, by the
/// last part of its path: `time queue`, `list machines`, `read stat`, `span build-box`.
pub(crate) struct LoggedFiles {
    pub(crate) log: Rc<RefCell<Vec<String>>>,
}

impl LoggedFiles {
    /// Logs one look at `path`, of the kind `kind`.
    fn note(&self, kind: &str, path: &Path) {
        self.log
            .borrow_mut()
            .push(format!("{kind} {}", file_name(path)));
    }
}

impl GateFiles for LoggedFiles {
    fn modified_nsec(&self, path: &Path) -> Result<u64, ReadFailure> {
        self.note("time", path);
        RealGateFiles.modified_nsec(path)
    }
    fn entry_names(&self, folder_path: &Path) -> Result<Vec<String>, ReadFailure> {
        self.note("list", folder_path);
        RealGateFiles.entry_names(folder_path)
    }
    fn read_to_text(&self, path: &Path) -> Result<String, ReadFailure> {
        self.note("read", path);
        RealGateFiles.read_to_text(path)
    }
    fn read_span(
        &self,
        path: &Path,
        start: SpanStart,
        most_bytes: u64,
    ) -> Result<FileSpan, ReadFailure> {
        self.note("span", path);
        RealGateFiles.read_span(path, start, most_bytes)
    }
}

/// The last part of a path.
pub(crate) fn file_name(path: &Path) -> String {
    path.file_name().unwrap().to_string_lossy().into_owned()
}
