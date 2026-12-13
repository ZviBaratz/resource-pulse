//! The text of a gate's file: lines of `key=value`, the value everything after the first `=`.
//! A line with no `=` is no key's. A key given twice takes its first value: the gate writes each
//! once.

/// The key of a file's format number.
const FORMAT_KEY: &str = "format";
/// The one format number this reader knows.
const KNOWN_FORMAT: &str = "1";

/// The value of `key` in `text`, or `None` when no line gives it.
pub fn value_of<'text>(text: &'text str, key: &str) -> Option<&'text str> {
    text.lines().find_map(|line| {
        let (line_key, value) = line.split_once('=')?;
        (line_key == key).then_some(value)
    })
}

/// Whether a reader may read `text`: its `format` is the one this reader knows, or it has none,
/// as a file of an earlier gate has. A file of another number is left alone.
pub fn is_known_format(text: &str) -> bool {
    value_of(text, FORMAT_KEY).is_none_or(|format| format == KNOWN_FORMAT)
}

/// A whole number of the gate's, in decimal digits alone; `None` for an empty value or any other.
pub fn whole_number(value: &str) -> Option<u64> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

/// The two whole numbers of a file name the gate gives its tickets and runs, `<number>-<number>`;
/// `None` for any other name, such as a half-written `.tmp-<pid>` or a note `<pid>-<start>.inner`.
pub fn two_numbers_of_name(name: &str) -> Option<(u64, u64)> {
    let (first, second) = name.split_once('-')?;
    Some((whole_number(first)?, whole_number(second)?))
}

#[cfg(test)]
mod tests;
