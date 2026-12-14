//! JavaScript's text for a number, where the sampler writes JSON a JavaScript reader compares as
//! text. `JSON.stringify` writes a finite number as `Number.prototype.toString` does: the fewest
//! significant digits that read back as the same double, laid out by the rules of ECMA-262's
//! `Number::toString`. Those rules use an exponent from 1e21 up and below 1e-6, and Rust's own
//! `Display` never does, so the two spell some values differently (`1e+21`, `1e-7`).

/// The largest point position (ECMA-262's `n`: the number is `0.<digits> × 10^n`) JavaScript writes
/// without an exponent part. 1e20 has `n` 21 and is written plain; 1e21 has `n` 22 and is `1e+21`.
const LARGEST_PLAIN_POINT_POSITION: i32 = 21;
/// The smallest point position JavaScript writes as a plain fraction. 1e-6 has `n` -5 and is
/// `0.000001`; 1e-7 has `n` -6 and is `1e-7`.
const SMALLEST_PLAIN_POINT_POSITION: i32 = -5;
/// The largest whole number a double holds with every smaller one (`Number.MAX_SAFE_INTEGER`): the
/// JavaScript readers take no larger count.
pub const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

/// `JSON.stringify(value)` for a number: `null` when it is not finite, and otherwise
/// `String(value)`, with a negative zero written `0`.
pub fn js_json_number_text(value: f64) -> String {
    if value.is_finite() {
        js_number_text(value)
    } else {
        "null".to_string()
    }
}

/// `String(value)` for a finite number (ECMA-262 `Number::toString` with radix 10). A number that
/// is not finite is written as JavaScript writes it too: `NaN`, `Infinity` or `-Infinity`.
pub fn js_number_text(value: f64) -> String {
    if value.is_nan() {
        return "NaN".to_string();
    }
    if value == 0.0 {
        // Both zeros: `String(-0)` is `0`.
        return "0".to_string();
    }
    if value < 0.0 {
        return format!("-{}", js_number_text(-value));
    }
    if value.is_infinite() {
        return "Infinity".to_string();
    }
    let (digits, point_position) = shortest_digits(value);
    lay_out(&digits, point_position)
}

/// The fewest significant digits that read back as `value`, and where the decimal point goes:
/// `value` is `0.<digits> × 10^point_position`, as ECMA-262 names them `s` and `n`.
///
/// Rust's shortest exponent form (`{:e}`) gives as many digits as JavaScript writes, and of those
/// the closest to the value. A value halfway between two such texts takes the larger there and the
/// even one in JavaScript, as Rust's form with a number of digits asked for does. That form of
/// some powers of two reads back as the number below, as the gap below one is half the gap above,
/// and the shortest form stands then.
fn shortest_digits(value: f64) -> (String, i32) {
    let shortest_form = format!("{value:e}");
    let (digits, point_position) = digits_and_point_position(&shortest_form);
    let digits_after_first = digits.len().saturating_sub(1);
    let even_on_tie_form = format!("{value:.digits_after_first$e}");
    if even_on_tie_form.parse() == Ok(value) {
        digits_and_point_position(&even_on_tie_form)
    } else {
        (digits, point_position)
    }
}

/// The digits of a number in Rust's exponent form (`1.5e-7`), and its point position.
fn digits_and_point_position(exponent_form: &str) -> (String, i32) {
    let (mantissa, exponent_text) = exponent_form
        .split_once('e')
        .unwrap_or((exponent_form, "0"));
    let exponent: i32 = exponent_text.parse().unwrap_or(0);
    let digits: String = mantissa
        .chars()
        .filter(|character| character.is_ascii_digit())
        .collect();
    (digits, exponent + 1)
}

/// Lays `digits` out with the point at `point_position`, by the four cases of ECMA-262
/// `Number::toString`.
fn lay_out(digits: &str, point_position: i32) -> String {
    let digit_count = i32::try_from(digits.len()).unwrap_or(i32::MAX);
    let is_whole = digit_count <= point_position;
    if is_whole && point_position <= LARGEST_PLAIN_POINT_POSITION {
        let trailing_zeros = zeros(point_position - digit_count);
        return format!("{digits}{trailing_zeros}");
    }
    if 0 < point_position && point_position <= LARGEST_PLAIN_POINT_POSITION {
        let split_at = usize::try_from(point_position).unwrap_or(0);
        let (whole_digits, fraction_digits) = digits.split_at(split_at.min(digits.len()));
        return format!("{whole_digits}.{fraction_digits}");
    }
    if (SMALLEST_PLAIN_POINT_POSITION..=0).contains(&point_position) {
        let leading_zeros = zeros(-point_position);
        return format!("0.{leading_zeros}{digits}");
    }
    let exponent = point_position - 1;
    let exponent_sign = if exponent < 0 { '-' } else { '+' };
    let exponent_magnitude = exponent.unsigned_abs();
    let mut digit_characters = digits.chars();
    let first_digit = digit_characters.next().unwrap_or('0');
    let other_digits = digit_characters.as_str();
    if other_digits.is_empty() {
        format!("{first_digit}e{exponent_sign}{exponent_magnitude}")
    } else {
        format!("{first_digit}.{other_digits}e{exponent_sign}{exponent_magnitude}")
    }
}

/// `count` zeros; none for a count below one.
fn zeros(count: i32) -> String {
    "0".repeat(usize::try_from(count).unwrap_or(0))
}

#[cfg(test)]
mod tests;
