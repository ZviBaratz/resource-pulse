use super::*;

// What a stat line says is held to the extension's JavaScript by
// `gnome-shell/tests/golden/sessions/process-identity.json` (tests/sessions_golden.rs). These rows
// are the paths', and the boot time's, whose JavaScript no other module can call.

/// The files are the process's own, under the root given.
#[test]
fn a_processs_files_are_under_the_root_given() {
    assert_eq!(
        process_stat_path(Path::new("/"), 1001),
        Path::new("/proc/1001/stat")
    );
    assert_eq!(
        process_status_path(Path::new("/fixture"), 1001),
        Path::new("/fixture/proc/1001/status")
    );
}

/// The kernel's statistics are beside the processes, under the root given.
#[test]
fn the_kernels_statistics_are_under_the_root_given() {
    assert_eq!(
        kernel_statistics_path(Path::new("/fixture")),
        Path::new("/fixture/proc/stat")
    );
}

/// A pid is a positive whole number, of a value the kernel's own type holds.
#[test]
fn a_pid_is_a_positive_whole_number() {
    assert_eq!(
        [1.0, 1001.0, 4_294_967_295.0].map(pid_from_number),
        [Some(1), Some(1001), Some(u32::MAX)]
    );
    assert_eq!(
        [0.0, -1.0, 1.5, 4_294_967_296.0, f64::NAN, f64::INFINITY].map(pid_from_number),
        [None; 6]
    );
}

/// The boot time is the first line with the key and one number.
#[test]
fn the_boot_time_is_the_btime_lines_number() {
    let cases = [
        (
            "cpu 1 2 3 4\nbtime 1796200000\nprocesses 5\n",
            Some(1_796_200_000),
        ),
        ("btime 1796200000", Some(1_796_200_000)),
        ("btime \t 7  \n", Some(7)),
        ("btime soon\nbtime 7\n", Some(7)),
        ("btime 7 8\n", None),
        ("btime7\n", None),
        (" btime 7\n", None),
        ("btime \n", None),
        ("btime 99999999999999999999\n", None),
        ("cpu 1 2 3 4\n", None),
        ("", None),
    ];
    for (proc_stat_text, expected) in cases {
        assert_eq!(
            boot_time_seconds_from(proc_stat_text),
            expected,
            "{proc_stat_text:?}"
        );
    }
}
