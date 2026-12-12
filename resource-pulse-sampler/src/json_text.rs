//! The parts of JSON text the sampler writes by hand: an object's braces, names and commas, a list's
//! brackets, strings, whole numbers, booleans and `null`. The shape of each payload is its own
//! module's, and so is how it spells a number that is not whole ([`crate::payload`] needs the value
//! alone, the sessions source JavaScript's spelling, [`crate::js_number`]).

use std::fmt::Write as _;

/// How many hex digits a control character's escape has where JSON has no short one: `\u00XX`.
const UNICODE_ESCAPE_DIGITS: usize = 4;
/// The first code point JSON allows in a string without an escape.
const FIRST_UNESCAPED_CODE_POINT: char = ' ';

/// An object under construction: the braces and the commas between its fields.
pub(crate) struct ObjectWriter<'a> {
    /// The text being written; a field's value is pushed here straight after `key`.
    pub(crate) text: &'a mut String,
    /// Whether a field is written already, so the next one needs a comma.
    has_fields: bool,
}

impl<'a> ObjectWriter<'a> {
    /// Starts an object.
    pub(crate) fn open(text: &'a mut String) -> Self {
        text.push('{');
        Self {
            text,
            has_fields: false,
        }
    }

    /// Starts the next field: its separator, its name and the colon.
    pub(crate) fn key(&mut self, name: &str) {
        if self.has_fields {
            self.text.push(',');
        }
        self.has_fields = true;
        push_string(self.text, name);
        self.text.push(':');
    }

    /// Ends the object.
    pub(crate) fn close(self) {
        self.text.push('}');
    }
}

/// Writes a list: its brackets, and each item by `push_item`, with commas between.
pub(crate) fn push_array<T>(text: &mut String, items: &[T], push_item: fn(&mut String, &T)) {
    text.push('[');
    for (index, item) in items.iter().enumerate() {
        if index > 0 {
            text.push(',');
        }
        push_item(text, item);
    }
    text.push(']');
}

/// Writes a string, or `null` for `None`.
pub(crate) fn push_optional_string(text: &mut String, value: Option<&str>) {
    match value {
        Some(string) => push_string(text, string),
        None => push_null(text),
    }
}

/// Writes `null`.
pub(crate) fn push_null(text: &mut String) {
    text.push_str("null");
}

/// Writes `true` or `false`.
pub(crate) fn push_boolean(text: &mut String, value: bool) {
    text.push_str(if value { "true" } else { "false" });
}

/// Writes an integer from the integer: every digit, no float on the way.
pub(crate) fn push_integer(text: &mut String, value: u64) {
    // Writing to a `String` cannot fail.
    let _ = write!(text, "{value}");
}

/// Writes an integer, or `null` for `None`.
pub(crate) fn push_optional_integer(text: &mut String, value: Option<u64>) {
    match value {
        Some(integer) => push_integer(text, integer),
        None => push_null(text),
    }
}

/// Writes a string between quotes, escaping what JSON requires: the quote, the backslash and every
/// control character below U+0020 (short forms where JSON has them, `\u00XX` otherwise). Everything
/// else is written as it is, as UTF-8.
pub(crate) fn push_string(text: &mut String, value: &str) {
    text.push('"');
    for character in value.chars() {
        match character {
            '"' => text.push_str("\\\""),
            '\\' => text.push_str("\\\\"),
            '\n' => text.push_str("\\n"),
            '\r' => text.push_str("\\r"),
            '\t' => text.push_str("\\t"),
            '\u{8}' => text.push_str("\\b"),
            '\u{c}' => text.push_str("\\f"),
            control if control < FIRST_UNESCAPED_CODE_POINT => {
                let _ = write!(
                    text,
                    "\\u{:0width$x}",
                    u32::from(control),
                    width = UNICODE_ESCAPE_DIGITS
                );
            }
            other => text.push(other),
        }
    }
    text.push('"');
}

#[cfg(test)]
mod tests;
