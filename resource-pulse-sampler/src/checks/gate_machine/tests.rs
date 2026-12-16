use super::*;

/// A machine's file as its link writes it: answering, taking checks, one job of each source.
const MACHINE_TEXT: &str = r#"{"format":1,"machine":"build-box","checked_at":1765650000,"reachable":true,"state_at":1765649990,"accepting":true,"refuses_because":null,"load1":6.49,"load_limit":14,"cpus":16,"mem_available_mib":22527,"slots_total":2,"waiting":1,"jobs":[{"label":"npm test","project":"web","started_at":1765649700,"source":"checks","remote_run":"r-17"},{"label":"","project":"","started_at":null,"source":"other","remote_run":""}]}"#;

#[test]
fn a_file_reads_its_values_its_load_as_given_and_its_memory_as_coarse_as_it_is_published() {
    let machine = parse_machine("build-box", MACHINE_TEXT).unwrap();
    assert_eq!(machine.name, "build-box");
    assert_eq!(machine.checked_at_usec, 1_765_650_000_000_000);
    assert!(machine.is_reachable);
    assert_eq!(machine.state_at_usec, Some(1_765_649_990_000_000));
    assert_eq!(machine.is_accepting, Some(true));
    assert_eq!(machine.refuses_because, None);
    assert_eq!(machine.load_over_last_minute, Some(6.49));
    assert_eq!(machine.load_limit, Some(14.0));
    assert_eq!(machine.cpu_count, Some(16));
    // 22527 MiB is 21.999 GiB: rounded down.
    assert_eq!(machine.available_memory_gib, Some(21));
    assert_eq!(machine.slot_count, Some(2));
    assert_eq!(machine.waiting_count, Some(1));
    assert_eq!(
        machine.jobs,
        [
            GateMachineJob {
                label: Some("npm test".to_string()),
                project: Some("web".to_string()),
                started_at_usec: Some(1_765_649_700_000_000),
                is_sent_by_checks: Some(true),
                remote_run: Some("r-17".to_string()),
            },
            GateMachineJob {
                label: None,
                project: None,
                started_at_usec: None,
                is_sent_by_checks: Some(false),
                remote_run: None,
            },
        ]
    );
}

#[test]
fn a_file_of_another_format_or_without_its_time_or_reachable_is_left_alone() {
    let left_alone = [
        r#"{"format":2,"checked_at":1,"reachable":true}"#,
        r#"{"checked_at":1,"reachable":true}"#,
        r#"{"format":"1","checked_at":1,"reachable":true}"#,
        r#"{"format":1,"reachable":true}"#,
        r#"{"format":1,"checked_at":"1","reachable":true}"#,
        r#"{"format":1,"checked_at":-1,"reachable":true}"#,
        r#"{"format":1,"checked_at":1}"#,
        r#"{"format":1,"checked_at":1,"reachable":"yes"}"#,
        r#"[{"format":1,"checked_at":1,"reachable":true}]"#,
        "format=1\nchecked_at=1\nreachable=true\n",
        "",
    ];
    for text in left_alone {
        assert_eq!(parse_machine("build-box", text), None, "{text}");
    }
    assert!(parse_machine(
        "build-box",
        r#"{"format":1,"checked_at":1,"reachable":false}"#
    )
    .is_some());
}

#[test]
fn a_value_of_another_type_is_not_known_for_itself_alone_and_an_unknown_key_is_ignored() {
    let text = r#"{"format":1,"checked_at":1765650000.75,"reachable":false,"state_at":"then","accepting":1,"refuses_because":"the moon","load1":-1,"load_limit":"14","cpus":16.5,"mem_available_mib":null,"slots_total":-2,"waiting":"1","jobs":[3,{"label":7,"project":["web"],"started_at":-5,"source":"elsewhere","remote_run":4,"command":"npm test --verbose"}],"address":"10.0.0.2"}"#;
    let machine = parse_machine("build-box", text).unwrap();
    assert_eq!(machine.checked_at_usec, 1_765_650_000_750_000);
    assert!(!machine.is_reachable);
    let not_known = (
        machine.state_at_usec,
        machine.is_accepting,
        machine.refuses_because,
        machine.load_over_last_minute,
        machine.load_limit,
        machine.cpu_count,
        machine.available_memory_gib,
        machine.slot_count,
        machine.waiting_count,
    );
    assert_eq!(
        not_known,
        (None, None, None, None, None, None, None, None, None)
    );
    assert_eq!(
        machine.jobs,
        [GateMachineJob {
            label: None,
            project: None,
            started_at_usec: None,
            is_sent_by_checks: None,
            remote_run: None,
        }]
    );
}

#[test]
fn a_time_past_what_microseconds_hold_is_none_and_free_memory_rounds_down() {
    assert_eq!(seconds_as_usec(&serde_json::json!(u64::MAX)), None);
    assert_eq!(seconds_as_usec(&serde_json::json!(1e300)), None);
    assert_eq!(seconds_as_usec(&serde_json::json!(0)), Some(0));
    let text =
        r#"{"format":1,"checked_at":1,"reachable":true,"load1":6.5,"mem_available_mib":1023}"#;
    let machine = parse_machine("build-box", text).unwrap();
    assert_eq!(
        (machine.load_over_last_minute, machine.available_memory_gib),
        (Some(6.5), Some(0))
    );
}
