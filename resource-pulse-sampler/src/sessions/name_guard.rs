//! The guard on every text a session row shows that another program wrote, ported from the
//! extension's `lib/nameGuard.js`. A name (a workspace label, a directory, an account) that is
//! empty, too long, carries a control character or has the shape of a credential is published as
//! [`COCKPIT_REDACTED_NAME`]. Free text (a session's question, and what it waits for) keeps the same
//! two rules on its characters, also refuses the controls that can hide or reorder text, is searched
//! for the shapes with every invisible character taken out, and leaves its length to its caller.

mod invisible_characters;
pub mod secret_shapes;

use std::borrow::Cow;

use crate::constants::{COCKPIT_NAME_MAX_CHARS, COCKPIT_REDACTED_NAME};
use crate::js_string::has_at_most_chars;
use invisible_characters::is_invisible_in_shape;
use secret_shapes::has_secret_shape;

/// A name as it is published (`guardDisplayName`): the name itself when it is 1 to
/// [`COCKPIT_NAME_MAX_CHARS`] characters (code points) long, with no control character and no shape
/// of a credential; otherwise [`COCKPIT_REDACTED_NAME`].
pub fn guard_display_name(name: &str) -> &str {
    let is_unsafe = name.is_empty()
        || !has_at_most_chars(name, COCKPIT_NAME_MAX_CHARS)
        || name.chars().any(is_control_character)
        || has_secret_shape(name);
    if is_unsafe {
        COCKPIT_REDACTED_NAME
    } else {
        name
    }
}

/// Free text as it is published (`guardFreeText`): the text itself when it has no control character,
/// no line or paragraph separator, no bidirectional control, and no shape of a credential anywhere
/// once its invisible characters are taken out; otherwise [`COCKPIT_REDACTED_NAME`].
///
/// The caller caps the length after the guard, so a credential past the cap still redacts the whole
/// text.
pub fn guard_free_text(text: &str) -> &str {
    let has_refused_character = text
        .chars()
        .any(|character| is_control_character(character) || is_hiding_character(character));
    if has_refused_character || has_secret_shape(&text_for_shape_search(text)) {
        COCKPIT_REDACTED_NAME
    } else {
        text
    }
}

/// Free text as it is searched for the shapes. A character that draws nothing there, or only a mark
/// on the letter before it, can split a credential's shape while the text still reads as the
/// credential, so each is taken out.
fn text_for_shape_search(text: &str) -> Cow<'_, str> {
    if text.chars().any(is_invisible_in_shape) {
        Cow::Owned(
            text.chars()
                .filter(|&character| !is_invisible_in_shape(character))
                .collect(),
        )
    } else {
        Cow::Borrowed(text)
    }
}

/// Whether `character` is a control character no published text may carry: below U+0020, or U+007F.
fn is_control_character(character: char) -> bool {
    character.is_ascii_control()
}

/// Whether free text may not carry `character` besides a control character: a C1 control, the line
/// and paragraph separators, and the bidirectional embeddings, overrides and isolates, which draw
/// text in an order other than its own.
fn is_hiding_character(character: char) -> bool {
    matches!(
        character,
        '\u{80}'..='\u{9f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
    )
}

#[cfg(test)]
mod tests;
