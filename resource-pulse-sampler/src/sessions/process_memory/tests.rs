use super::*;

/// Memory is the resident part plus the swapped one, in bytes, and the resident part alone where
/// nothing is said of swap.
#[test]
fn memory_is_resident_plus_swapped() {
    let status =
        "Name:\tclaude\nVmPeak:\t 350 kB\nVmRSS:\t 310 kB\nVmSwap:\t  20 kB\nThreads:\t12\n";
    assert_eq!(
        memory_bytes_from_proc_status(status),
        Some(330.0 * BYTES_PER_KIB as f64)
    );
    assert_eq!(
        memory_bytes_from_proc_status("VmRSS:\t 100 kB\n"),
        Some(100.0 * BYTES_PER_KIB as f64)
    );
}

/// Without a resident line that reads as a count of kibibytes there is no answer: an exited
/// process's status has none.
#[test]
fn no_resident_line_is_no_answer() {
    for status in [
        "",
        "Name:\tclaude\nVmSwap:\t 20 kB\n",
        "VmRSS: 5 MB\n",
        "VmRSS: kB\n",
        "VmRSS:5 kB\n",
    ] {
        assert_eq!(memory_bytes_from_proc_status(status), None, "{status:?}");
    }
}
