//! The credential shapes a published text may not hold (`SECRET_SHAPE_PATTERNS` in
//! `lib/nameGuard.js`), each the JavaScript's regular expression written by hand: how a match
//! starts, and what must follow. A match anywhere in a text counts.

use crate::parsers::{is_js_whitespace, skip_whitespace_run};

/// What ends a private key's header, after its kind.
const PRIVATE_KEY_WORDS: &str = "PRIVATE KEY";
/// The dashes that close a private key's header.
const PRIVATE_KEY_CLOSING_DASHES: &str = "-----";

/// One credential's shape.
pub struct SecretShape {
    /// The shape's name in `SECRET_SHAPE_PATTERNS`, which the golden test pairs the two lists by.
    pub name: &'static str,
    /// The texts a match can start with.
    openings: &'static [&'static str],
    /// Whether the text after an opening completes the match.
    is_completed_by: fn(&str) -> bool,
}

/// Every credential shape, in the order `SECRET_SHAPE_PATTERNS` lists them.
pub const SECRET_SHAPES: [SecretShape; 15] = [
    SecretShape {
        name: "github-token",
        openings: &["ghp_", "gho_", "ghu_", "ghs_", "ghr_"],
        is_completed_by: |rest| starts_with_run(rest, 30, |byte| byte.is_ascii_alphanumeric()),
    },
    SecretShape {
        name: "github-pat",
        openings: &["github_pat_"],
        is_completed_by: |rest| starts_with_run(rest, 20, |byte| is_alphanumeric_or(byte, b"_")),
    },
    SecretShape {
        name: "anthropic-key",
        openings: &["sk-ant-"],
        is_completed_by: |rest| starts_with_run(rest, 20, |byte| is_alphanumeric_or(byte, b"_-")),
    },
    SecretShape {
        name: "slack-token",
        openings: &["xoxb-", "xoxa-", "xoxp-", "xoxr-", "xoxs-", "xoxe-"],
        is_completed_by: |rest| starts_with_run(rest, 10, |byte| is_alphanumeric_or(byte, b"-")),
    },
    SecretShape {
        name: "aws-access-key-id",
        openings: &["AKIA"],
        is_completed_by: |rest| starts_with_run(rest, 16, is_digit_or_capital),
    },
    SecretShape {
        name: "aws-temp-key-id",
        openings: &["ASIA"],
        is_completed_by: |rest| starts_with_run(rest, 16, is_digit_or_capital),
    },
    SecretShape {
        name: "aws-secret",
        openings: &["aws_secret_access_key"],
        is_completed_by: |rest| {
            let secret = skip_whitespace(rest).strip_prefix('=').map(skip_whitespace);
            secret.is_some_and(|secret| {
                starts_with_run(secret, 30, |byte| is_alphanumeric_or(byte, b"/+="))
            })
        },
    },
    SecretShape {
        name: "gitlab-pat",
        openings: &["glpat-"],
        is_completed_by: |rest| starts_with_run(rest, 20, |byte| is_alphanumeric_or(byte, b"_-")),
    },
    SecretShape {
        name: "notion-token",
        openings: &["ntn_"],
        is_completed_by: |rest| starts_with_run(rest, 40, |byte| byte.is_ascii_alphanumeric()),
    },
    SecretShape {
        name: "linear-key",
        openings: &["lin_api_"],
        is_completed_by: |rest| starts_with_run(rest, 30, |byte| byte.is_ascii_alphanumeric()),
    },
    SecretShape {
        name: "saml-request",
        openings: &["SAMLRequest="],
        is_completed_by: |rest| {
            starts_with_run(rest, 20, |byte| is_alphanumeric_or(byte, b"%+/=_-"))
        },
    },
    SecretShape {
        name: "vpn-auth-challenge",
        openings: &["CRV1:"],
        is_completed_by: |rest| {
            let is_challenge_character =
                |character| !is_js_whitespace(character) && !matches!(character, '"' | '<');
            rest.chars().next().is_some_and(is_challenge_character)
        },
    },
    SecretShape {
        name: "bearer",
        openings: &["Bearer", "bearer"],
        is_completed_by: |rest| {
            skip_whitespace_run(rest).is_some_and(|token| {
                starts_with_run(token, 20, |byte| is_alphanumeric_or(byte, b"._~+/-"))
            })
        },
    },
    SecretShape {
        name: "private-key",
        openings: &["-----BEGIN "],
        is_completed_by: is_private_key_header_end,
    },
    SecretShape {
        name: "url-password",
        openings: &["http://", "https://"],
        is_completed_by: is_user_and_password,
    },
];

/// Whether any of [`SECRET_SHAPES`] matches anywhere in `text`.
pub(super) fn has_secret_shape(text: &str) -> bool {
    SECRET_SHAPES.iter().any(|shape| shape.is_found_in(text))
}

impl SecretShape {
    /// Whether the shape matches anywhere in `text`.
    pub fn is_found_in(&self, text: &str) -> bool {
        // From every character in turn, not from each opening found: an opening can overlap its own
        // start, as `AKIA` does.
        let mut characters = text.chars();
        loop {
            if self.matches_start_of(characters.as_str()) {
                return true;
            }
            if characters.next().is_none() {
                return false;
            }
        }
    }

    /// Whether the shape matches from the first character of `text`.
    fn matches_start_of(&self, text: &str) -> bool {
        self.openings
            .iter()
            .filter_map(|opening| text.strip_prefix(opening))
            .any(self.is_completed_by)
    }
}

/// Whether `text` starts with at least `shortest_run` bytes of a class.
fn starts_with_run(text: &str, shortest_run: usize, is_in_class: fn(u8) -> bool) -> bool {
    text.bytes()
        .take(shortest_run)
        .filter(|&byte| is_in_class(byte))
        .count()
        == shortest_run
}

/// Whether `byte` is an ASCII letter or digit, or one of `others`.
fn is_alphanumeric_or(byte: u8, others: &[u8]) -> bool {
    byte.is_ascii_alphanumeric() || others.contains(&byte)
}

/// Whether `byte` is an ASCII digit or capital letter.
fn is_digit_or_capital(byte: u8) -> bool {
    byte.is_ascii_digit() || byte.is_ascii_uppercase()
}

/// `text` without the white space it starts with.
fn skip_whitespace(text: &str) -> &str {
    text.trim_start_matches(is_js_whitespace)
}

/// Whether `text` starts with what follows `-----BEGIN ` in a private key's header:
/// `[A-Z ]*PRIVATE KEY-----`. The dashes are not of the class, so a match takes the whole run of
/// capitals and spaces, and that run ends with the words.
fn is_private_key_header_end(text: &str) -> bool {
    let after_run = text
        .trim_start_matches(|character: char| character.is_ascii_uppercase() || character == ' ');
    let is_key_kind = text
        .strip_suffix(after_run)
        .is_some_and(|run| run.ends_with(PRIVATE_KEY_WORDS));
    is_key_kind && after_run.starts_with(PRIVATE_KEY_CLOSING_DASHES)
}

/// Whether `text` starts with a URL's user and password: `[^:@\s/]+:[^@\s/]+@`. Neither run holds
/// the character that ends it, so each is taken whole.
fn is_user_and_password(text: &str) -> bool {
    let is_separator =
        |character: char| matches!(character, '@' | '/') || is_js_whitespace(character);
    let after_user =
        text.trim_start_matches(|character: char| !is_separator(character) && character != ':');
    let Some(password_onwards) = after_user.strip_prefix(':') else {
        return false;
    };
    let after_password =
        password_onwards.trim_start_matches(|character: char| !is_separator(character));
    let has_user = after_user.len() < text.len();
    let has_password = after_password.len() < password_onwards.len();
    has_user && has_password && after_password.starts_with('@')
}
