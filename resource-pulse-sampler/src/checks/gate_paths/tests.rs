use std::collections::HashMap;
use std::ffi::OsString;
use std::path::Path;

use super::*;

/// An environment of these variables alone.
fn environment(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<OsString> {
    let variables: HashMap<String, OsString> = pairs
        .iter()
        .map(|(name, value)| ((*name).to_string(), OsString::from(value)))
        .collect();
    move |name| variables.get(name).cloned()
}

#[test]
fn the_folders_are_in_the_runtime_directory_and_the_journal_in_the_state_directory() {
    let variables = environment(&[
        ("XDG_RUNTIME_DIR", "/run/user/1000"),
        ("XDG_STATE_HOME", "/home/me/state"),
        ("HOME", "/home/me"),
    ]);
    let paths = GatePaths::from_environment(variables, Path::new("/")).unwrap();
    assert_eq!(paths.runtime_folder, Path::new("/run/user/1000/checks"));
    assert_eq!(paths.queue_folder, Path::new("/run/user/1000/checks/queue"));
    assert_eq!(paths.runs_folder, Path::new("/run/user/1000/checks/runs"));
    assert_eq!(
        paths.machines_folder,
        Path::new("/run/user/1000/checks/machines")
    );
    assert_eq!(
        paths.remote_runs_folder,
        Path::new("/run/user/1000/checks/remote-runs")
    );
    assert_eq!(
        paths.journal_path,
        Path::new("/home/me/state/checks/journal.tsv")
    );
}

#[test]
fn without_a_state_directory_the_journal_is_under_the_home() {
    let variables = environment(&[("XDG_RUNTIME_DIR", "/run/user/1000"), ("HOME", "/home/me")]);
    let paths = GatePaths::from_environment(variables, Path::new("/")).unwrap();
    assert_eq!(
        paths.journal_path,
        Path::new("/home/me/.local/state/checks/journal.tsv")
    );
}

#[test]
fn a_relative_state_directory_does_not_count() {
    let variables = environment(&[
        ("XDG_RUNTIME_DIR", "/run/user/1000"),
        ("XDG_STATE_HOME", "state"),
        ("HOME", "/home/me"),
    ]);
    let paths = GatePaths::from_environment(variables, Path::new("/")).unwrap();
    assert_eq!(
        paths.journal_path,
        Path::new("/home/me/.local/state/checks/journal.tsv")
    );
}

#[test]
fn there_is_no_gate_to_find_without_a_runtime_directory_or_a_state_directory() {
    let no_runtime = environment(&[("HOME", "/home/me")]);
    assert_eq!(
        GatePaths::from_environment(no_runtime, Path::new("/")),
        None
    );
    let no_state = environment(&[("XDG_RUNTIME_DIR", "/run/user/1000")]);
    assert_eq!(GatePaths::from_environment(no_state, Path::new("/")), None);
}

#[test]
fn a_path_the_gate_wrote_is_read_under_the_root() {
    let paths = GatePaths::under(Path::new("/r"), Path::new("/s"), Path::new("/fixture"));
    assert_eq!(
        paths.under_fs_root(Path::new("/sys/fs/cgroup/a.scope")),
        Path::new("/fixture/sys/fs/cgroup/a.scope")
    );
}
