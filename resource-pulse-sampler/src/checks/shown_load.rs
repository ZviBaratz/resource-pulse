//! A machine's load as the tile shows it: a whole number that holds while the load sits near a
//! half. A machine's link writes its load about every 10 s, and a load that sits at 6.5 rounds to 6
//! and to 7 in turn, so plain rounding would change the tile's number at nearly every line. The
//! number shown moves only once the load is [`LOAD_HOLD_MARGIN_HUNDREDTHS`] from it, 0.2 past the
//! half: after 6, a load of 6.7 shows 7, and after 7, a load of 6.3 shows 6 again. A load that
//! moves further is shown at once, rounded.
//!
//! The distance is taken in hundredths, the precision a link writes the load to, so that a load
//! written 9.7 is as far from 9 as 6.7 is from 6, which in doubles it is not.

/// How far a load must be from the whole number shown, in hundredths, before another is shown: the
/// half at which plain rounding moves, and 0.2 more.
pub const LOAD_HOLD_MARGIN_HUNDREDTHS: u64 = 70;
/// Hundredths in a whole number.
const HUNDREDTHS_PER_WHOLE: u64 = 100;
/// The same as a double, to take a load in hundredths.
const HUNDREDTHS_PER_WHOLE_AS_DOUBLE: f64 = 100.0;

/// The whole number to show for a machine's load of `load`, finite and not negative, where
/// `shown_before` is the number shown for the same machine at its last read: that number while the
/// load is less than [`LOAD_HOLD_MARGIN_HUNDREDTHS`] from it, otherwise the load rounded, a half
/// up. With none shown before, the load rounded. A load past what a `u64` holds is shown as the
/// largest.
pub fn shown_whole_load(load: f64, shown_before: Option<u64>) -> u64 {
    // `as` saturates: a load too large for a u64, in hundredths or whole, gives `u64::MAX`.
    let rounded_load = load.round() as u64;
    let Some(shown_before) = shown_before else {
        return rounded_load;
    };
    let load_hundredths = (load * HUNDREDTHS_PER_WHOLE_AS_DOUBLE).round() as u64;
    let shown_before_hundredths = shown_before.saturating_mul(HUNDREDTHS_PER_WHOLE);
    let distance_hundredths = load_hundredths.abs_diff(shown_before_hundredths);
    if distance_hundredths < LOAD_HOLD_MARGIN_HUNDREDTHS {
        shown_before
    } else {
        rounded_load
    }
}

#[cfg(test)]
mod tests;
