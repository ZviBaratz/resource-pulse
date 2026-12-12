use super::*;

/// A GitHub token's shape, built here so that none is written in the source.
fn token() -> String {
    format!("ghp_{}", "A1".repeat(18))
}

/// A name passes as it is, up to the longest, counted in characters.
#[test]
fn a_name_passes_up_to_the_longest() {
    let longest_name = "\u{1f600}".repeat(COCKPIT_NAME_MAX_CHARS);
    assert_eq!(guard_display_name(&longest_name), longest_name);
    assert_eq!(
        guard_display_name(&format!("{longest_name}a")),
        COCKPIT_REDACTED_NAME
    );
    assert_eq!(guard_display_name(""), COCKPIT_REDACTED_NAME);
}

/// A credential, or a control character, redacts the whole of a name and of a free text.
#[test]
fn a_credential_or_a_control_character_redacts_the_whole() {
    for text in [token(), format!("Use {}?", token()), "a\u{1b}b".to_string()] {
        assert_eq!(guard_display_name(&text), COCKPIT_REDACTED_NAME, "{text:?}");
        assert_eq!(guard_free_text(&text), COCKPIT_REDACTED_NAME, "{text:?}");
    }
}

/// Free text alone refuses what reorders text, and a credential split by what nobody sees; its
/// length is its caller's.
#[test]
fn free_text_refuses_what_hides() {
    let split_token = token().replace('_', "_\u{200b}");
    for text in [split_token.as_str(), "a\u{202e}b", "a\u{85}b"] {
        assert_eq!(guard_free_text(text), COCKPIT_REDACTED_NAME, "{text:?}");
        assert_eq!(guard_display_name(text), text);
    }
    let long_text = "a\u{ad}b ".repeat(100);
    assert_eq!(guard_free_text(&long_text), long_text);
}
