use super::*;

/// A ticket as the gate writes it today.
const TICKET_TEXT: &str = "format=1\npid=4100\nstart_time=912345\nkind=heavy\nlabel=cargo test\n\
need_mib=3000\nreason=memory: needs 3000 MiB available\nwaits_on=memory\nsince=1765649990\n\
head_waits_since=\n";

#[test]
fn a_ticket_reads_its_arrival_and_pid_from_its_name() {
    let ticket = parse_ticket("1765650000000000-4100", TICKET_TEXT).unwrap();
    assert_eq!(
        ticket,
        GateTicket {
            arrival_usec: 1_765_650_000_000_000,
            pid: 4100,
            is_exclusive: false,
            label: "cargo test".to_string(),
            needed_memory_bytes: Some(3000 * BYTES_PER_MIB),
            reason: Some("memory: needs 3000 MiB available".to_string()),
            waits_on: Some(ChecksWait::Memory),
        }
    );
}

#[test]
fn a_ticket_of_an_earlier_gate_has_no_format_and_no_waits_on() {
    let text =
        "pid=4100\nstart_time=912345\nkind=exclusive\nlabel=perf\nneed_mib=\nreason=\nsince=1\n";
    let ticket = parse_ticket("1765650000000000-4100", text).unwrap();
    assert!(ticket.is_exclusive);
    assert_eq!(ticket.waits_on, None);
    assert_eq!(ticket.reason, None);
    assert_eq!(ticket.needed_memory_bytes, None);
}

#[test]
fn a_word_of_waits_on_this_reader_does_not_know_is_unknown() {
    let text = "format=1\nkind=heavy\nlabel=x\nwaits_on=tide\n";
    let ticket = parse_ticket("1-2", text).unwrap();
    assert_eq!(ticket.waits_on, Some(ChecksWait::Unknown));
}

#[test]
fn a_ticket_of_another_format_or_name_is_left_alone() {
    assert_eq!(parse_ticket("1-2", "format=2\nkind=heavy\n"), None);
    assert_eq!(parse_ticket(".tmp-2", TICKET_TEXT), None);
    assert_eq!(parse_ticket("1-99999999999", TICKET_TEXT), None);
}

#[test]
fn exclusive_calls_go_first_then_the_earliest_arrival_then_the_lowest_pid() {
    let ticket = |arrival_usec: u64, pid: u32, is_exclusive: bool| GateTicket {
        arrival_usec,
        pid,
        is_exclusive,
        label: String::new(),
        needed_memory_bytes: None,
        reason: None,
        waits_on: None,
    };
    let mut tickets = [
        ticket(30, 7, false),
        ticket(20, 9, false),
        ticket(20, 8, false),
        ticket(40, 1, true),
    ];
    tickets.sort_by(admission_order);
    let order: Vec<(u64, u32)> = tickets.iter().map(|t| (t.arrival_usec, t.pid)).collect();
    assert_eq!(order, vec![(40, 1), (20, 8), (20, 9), (30, 7)]);
}
