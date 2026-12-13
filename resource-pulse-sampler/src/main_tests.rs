//! The flags' row: what each flag asks for, and what is refused.

use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;

use super::*;

/// The flags, each alone and together; `--print-constants` wins over the run flags; and everything
/// else is refused.
#[test]
fn the_flags_choose_the_mode_and_anything_else_is_refused() {
    let parse = |arguments: &[&[u8]]| {
        let arguments: Vec<OsString> = arguments
            .iter()
            .map(|argument| OsStr::from_bytes(argument).to_os_string())
            .collect();
        parse_arguments(&arguments)
    };
    let settings = |fs_root: &[u8], tick_interval_usec: u64| SamplerSettings {
        fs_root: PathBuf::from(OsStr::from_bytes(fs_root)),
        tick_interval_usec,
    };
    assert_eq!(
        [
            parse(&[]),
            parse(&[b"--print"]),
            parse(&[b"--fs-root", b"/fixture", b"--tick-interval-ms", b"50"]),
            parse(&[b"--print", b"--fs-root", b"/a", b"--fs-root", b"/b\xff"]),
            parse(&[b"--print-constants", b"--print"]),
            parse(&[b"--source-hash"]),
            parse(&[b"--source-hash", b"--source-hash"]),
        ],
        [
            Some(ProgramMode::Serve(
                settings(b"/", DEFAULT_TICK_INTERVAL_USEC),
                ServeFixtures::default()
            )),
            Some(ProgramMode::PrintSamples(
                settings(b"/", DEFAULT_TICK_INTERVAL_USEC),
                None
            )),
            Some(ProgramMode::Serve(
                settings(b"/fixture", 50_000),
                ServeFixtures::default()
            )),
            Some(ProgramMode::PrintSamples(
                settings(b"/b\xff", DEFAULT_TICK_INTERVAL_USEC),
                None
            )),
            Some(ProgramMode::PrintConstants),
            Some(ProgramMode::PrintSourceHash),
            Some(ProgramMode::PrintSourceHash),
        ]
    );
    let refused: Vec<Option<ProgramMode>> = [
        &[&b"--fs-root"[..]][..],
        &[b"--fs-root", b""],
        &[b"--tick-interval-ms", b"0"],
        &[b"--tick-interval-ms", b"18446744073709552"],
        &[b"--print\xff"],
        &[b"--nonsense"],
    ]
    .iter()
    .map(|arguments| parse(arguments))
    .collect();
    assert!(refused.iter().all(Option::is_none), "{refused:?}");
}

/// One answer per run: two different print-and-exit flags, in either order and with run flags
/// between them, are refused; and `--source-hash` reads nothing, so it is refused beside a flag that
/// says what to read or how fast to tick, however they are ordered.
#[test]
fn two_print_and_exit_flags_are_refused_and_so_is_source_hash_beside_a_run_flag() {
    let parse = |arguments: &[&str]| {
        let arguments: Vec<OsString> = arguments.iter().map(OsString::from).collect();
        parse_arguments(&arguments)
    };
    let refused_calls: [&[&str]; 9] = [
        &["--print-constants", "--source-hash"],
        &["--source-hash", "--print-constants"],
        &["--print-constants", "--print", "--source-hash"],
        &["--source-hash", "--print"],
        &["--print", "--source-hash"],
        &["--source-hash", "--fs-root", "/fixture"],
        &["--fs-root", "/fixture", "--source-hash"],
        &["--source-hash", "--tick-interval-ms", "50"],
        &["--source-hash", "--print-constants", "--source-hash"],
    ];
    for refused_call in refused_calls {
        assert_eq!(parse(refused_call), None, "{refused_call:?}");
    }
}

/// `--with-sessions` turns the sessions on for `--print` alone, and the flags that say where they
/// are read mean nothing without it.
#[test]
fn the_sessions_are_sampled_only_with_print_and_read_where_the_flags_say() {
    let parse = |arguments: &[&str]| {
        let arguments: Vec<OsString> = arguments.iter().map(OsString::from).collect();
        parse_arguments(&arguments)
    };
    let sessions_of = |arguments: &[&str]| match parse(arguments) {
        Some(ProgramMode::PrintSamples(_, sessions)) => sessions,
        mode => panic!("{arguments:?} gave {mode:?}"),
    };
    assert_eq!(
        sessions_of(&["--with-sessions", "--print"]),
        Some(SessionsSettings::default())
    );
    let made_up_places = [
        "--print",
        "--with-sessions",
        "--sessions-home",
        "/home/made-up",
        "--herdr-socket",
        "/run/fake-herdr.sock",
    ];
    assert_eq!(
        sessions_of(&made_up_places),
        Some(SessionsSettings {
            home_directory: Some("/home/made-up".to_string()),
            herdr_socket_path: Some(PathBuf::from("/run/fake-herdr.sock")),
        })
    );
    let refused_calls: [&[&str]; 6] = [
        &["--with-sessions"],
        &["--print", "--sessions-home", "/home/made-up"],
        &["--print", "--herdr-socket", "/run/fake-herdr.sock"],
        &["--print", "--with-sessions", "--sessions-home", ""],
        &["--print", "--with-sessions", "--herdr-socket"],
        &["--source-hash", "--with-sessions"],
    ];
    for refused_call in refused_calls {
        assert_eq!(parse(refused_call), None, "{refused_call:?}");
    }
}

/// `--sessions-fixture <path>` serves from that file, beside the flags that say where to read and
/// how fast to tick; never with `--print`, `--with-sessions` or `--source-hash`, never without a
/// path or with an empty one, and `--print-constants` still wins.
#[test]
fn the_sessions_fixture_is_served_without_print_alone() {
    let parse = |arguments: &[&str]| {
        let arguments: Vec<OsString> = arguments.iter().map(OsString::from).collect();
        parse_arguments(&arguments)
    };
    let fixture_path = Some(PathBuf::from("/run/state/cockpit-fixture.json"));
    let sessions_fixture = |sessions_fixture_path| ServeFixtures {
        sessions_fixture_path,
        checks_fixture_path: None,
    };
    assert_eq!(
        [
            parse(&["--sessions-fixture", "/run/state/cockpit-fixture.json"]),
            parse(&[
                "--tick-interval-ms",
                "50",
                "--sessions-fixture",
                "/run/state/cockpit-fixture.json",
            ]),
            parse(&[
                "--print-constants",
                "--sessions-fixture",
                "/run/state/cockpit-fixture.json"
            ]),
        ],
        [
            Some(ProgramMode::Serve(
                SamplerSettings {
                    fs_root: PathBuf::from(DEFAULT_FS_ROOT),
                    tick_interval_usec: DEFAULT_TICK_INTERVAL_USEC,
                },
                sessions_fixture(fixture_path.clone())
            )),
            Some(ProgramMode::Serve(
                SamplerSettings {
                    fs_root: PathBuf::from(DEFAULT_FS_ROOT),
                    tick_interval_usec: 50_000,
                },
                sessions_fixture(fixture_path)
            )),
            Some(ProgramMode::PrintConstants),
        ]
    );
    let refused_calls: [&[&str]; 5] = [
        &["--sessions-fixture"],
        &["--sessions-fixture", ""],
        &["--print", "--sessions-fixture", "/fixture.json"],
        &[
            "--sessions-fixture",
            "/fixture.json",
            "--print",
            "--with-sessions",
        ],
        &["--source-hash", "--sessions-fixture", "/fixture.json"],
    ];
    let refused: Vec<Option<ProgramMode>> = refused_calls.iter().map(|call| parse(call)).collect();
    assert!(refused.iter().all(Option::is_none), "{refused:?}");
}

/// `--checks-fixture <path>` serves the checks from that file, beside a sessions fixture or alone,
/// and is refused without its path, with `--print` and with `--source-hash`.
#[test]
fn the_checks_fixture_flag_names_its_file_for_serving_alone() {
    let parse = |arguments: &[&str]| {
        let arguments: Vec<OsString> = arguments.iter().map(OsString::from).collect();
        parse_arguments(&arguments)
    };
    let default_settings = SamplerSettings {
        fs_root: PathBuf::from(DEFAULT_FS_ROOT),
        tick_interval_usec: DEFAULT_TICK_INTERVAL_USEC,
    };
    let checks_path = Some(PathBuf::from("/run/state/checks.json"));
    let sessions_path = Some(PathBuf::from("/run/state/cockpit-fixture.json"));
    assert_eq!(
        [
            parse(&["--checks-fixture", "/run/state/checks.json"]),
            parse(&[
                "--sessions-fixture",
                "/run/state/cockpit-fixture.json",
                "--checks-fixture",
                "/run/state/checks.json",
            ]),
        ],
        [
            Some(ProgramMode::Serve(
                default_settings.clone(),
                ServeFixtures {
                    sessions_fixture_path: None,
                    checks_fixture_path: checks_path.clone(),
                }
            )),
            Some(ProgramMode::Serve(
                default_settings,
                ServeFixtures {
                    sessions_fixture_path: sessions_path,
                    checks_fixture_path: checks_path,
                }
            )),
        ]
    );
    let refused_calls: [&[&str]; 4] = [
        &["--checks-fixture"],
        &["--checks-fixture", ""],
        &["--print", "--checks-fixture", "/checks.json"],
        &["--source-hash", "--checks-fixture", "/checks.json"],
    ];
    let refused: Vec<Option<ProgramMode>> = refused_calls.iter().map(|call| parse(call)).collect();
    assert!(refused.iter().all(Option::is_none), "{refused:?}");
}
