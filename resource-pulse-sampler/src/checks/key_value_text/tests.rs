use super::*;

#[test]
fn a_value_is_everything_after_the_first_equals_sign() {
    let text = "kind=heavy\nreason=memory: needs 10240 MiB = 10 GiB\n";
    assert_eq!(
        value_of(text, "reason"),
        Some("memory: needs 10240 MiB = 10 GiB")
    );
    assert_eq!(value_of(text, "kind"), Some("heavy"));
}

#[test]
fn a_missing_key_and_a_line_without_equals_sign_give_nothing() {
    let text = "kind\nlabel=\n";
    assert_eq!(value_of(text, "kind"), None);
    assert_eq!(value_of(text, "label"), Some(""));
    assert_eq!(value_of(text, "pid"), None);
}

#[test]
fn a_key_given_twice_takes_its_first_value() {
    assert_eq!(value_of("pid=1\npid=2\n", "pid"), Some("1"));
}

#[test]
fn a_file_with_no_format_or_format_one_is_read_and_any_other_is_left_alone() {
    assert!(is_known_format("kind=heavy\n"));
    assert!(is_known_format("format=1\nkind=heavy\n"));
    assert!(!is_known_format("format=2\nkind=heavy\n"));
    assert!(!is_known_format("format=\n"));
}

#[test]
fn whole_numbers_are_digits_alone() {
    assert_eq!(whole_number("42"), Some(42));
    assert_eq!(whole_number(""), None);
    assert_eq!(whole_number("+4"), None);
    assert_eq!(whole_number("4.5"), None);
    assert_eq!(whole_number(" 4"), None);
    assert_eq!(whole_number("99999999999999999999999"), None);
}

#[test]
fn only_two_numbers_with_a_dash_name_a_ticket_or_a_run() {
    assert_eq!(
        two_numbers_of_name("1765650000000000-4100"),
        Some((1_765_650_000_000_000, 4100))
    );
    assert_eq!(two_numbers_of_name(".tmp-4100"), None);
    assert_eq!(two_numbers_of_name("4100-912345.inner"), None);
    assert_eq!(two_numbers_of_name("4100"), None);
    assert_eq!(two_numbers_of_name("4100-"), None);
    assert_eq!(two_numbers_of_name("1-2-3"), None);
}
