use super::*;

/// The ranges are in order and apart, as the search needs them.
#[test]
fn the_ranges_are_in_order_and_apart() {
    assert!(INVISIBLE_IN_SHAPE_RANGES
        .iter()
        .all(|(first, last)| first <= last));
    assert!(INVISIBLE_IN_SHAPE_RANGES
        .windows(2)
        .all(|pair| pair[0].1 < pair[1].0));
}

/// Each range holds both its ends and neither neighbour.
#[test]
fn a_range_holds_its_ends_and_not_its_neighbours() {
    for character in [
        '\u{ad}',
        '\u{300}',
        '\u{36f}',
        '\u{200b}',
        '\u{feff}',
        '\u{e01ef}',
    ] {
        assert!(is_invisible_in_shape(character), "{character:?}");
    }
    for character in [
        '\0',
        'a',
        '\u{ac}',
        '\u{ae}',
        '\u{2ff}',
        '\u{370}',
        '\u{e01f0}',
        '\u{10ffff}',
    ] {
        assert!(!is_invisible_in_shape(character), "{character:?}");
    }
}
