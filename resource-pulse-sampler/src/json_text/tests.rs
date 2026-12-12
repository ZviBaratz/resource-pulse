//! How the hand-written JSON spells a string.

use super::*;

/// The text of a name written as a JSON string.
fn string_text(value: &str) -> String {
    let mut text = String::new();
    push_string(&mut text, value);
    text
}

#[test]
fn a_name_is_escaped_as_json_requires_and_parses_back_to_itself() {
    let control_characters: String = (0_u8..0x20).map(char::from).collect();
    let names = [
        "plain".to_string(),
        r#"quote " here"#.to_string(),
        r"back \ slash".to_string(),
        control_characters,
        "del \u{7f} and café and 日本 and \u{2028}".to_string(),
        "astral \u{1F600} and \u{10FFFF}".to_string(),
        String::new(),
    ];
    for name in &names {
        let text = string_text(name);
        assert!(
            !text.chars().any(|character| character < ' '),
            "a raw control character in {text:?}"
        );
        let parsed: String = serde_json::from_str(&text).unwrap();
        assert_eq!(&parsed, name, "{name:?} written as {text}");
    }
    assert_eq!(string_text("a\"b\\c\n"), r#""a\"b\\c\n""#);
    assert_eq!(string_text("\u{1}"), r#""\u0001""#);
}
