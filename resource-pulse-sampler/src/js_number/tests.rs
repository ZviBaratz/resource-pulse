use super::*;

/// Numbers and the text gjs gives each (`String(value)`), across the four layouts and their
/// edges.
const JS_TEXTS: [(f64, &str); 23] = [
    (1.0, "1"),
    (0.5, "0.5"),
    (62.5, "62.5"),
    (1e21, "1e+21"),
    (999_999_999_999_999_900_000.0, "999999999999999900000"),
    (1e-7, "1e-7"),
    (1e-6, "0.000001"),
    (0.000_001_234, "0.000001234"),
    (1.234_567_890_123_456_8e23, "1.2345678901234569e+23"),
    (0.300_000_000_000_000_04, "0.30000000000000004"),
    (5e-324, "5e-324"),
    (1.797_693_134_862_315_7e308, "1.7976931348623157e+308"),
    (9_007_199_254_740_994.0, "9007199254740994"),
    (4_294_967_296.0, "4294967296"),
    (1_796_200_000_000_000.0, "1796200000000000"),
    (123e-20, "1.23e-18"),
    (-1.5, "-1.5"),
    (-0.0, "0"),
    (1.5e300, "1.5e+300"),
    (100.0, "100"),
    // Halfway between two texts of the fewest digits (100.000030517578125, 1125899906842625.25): the
    // even one.
    (100.0 + 1.0 / 32_768.0, "100.00003051757812"),
    (1_125_899_906_842_625.0 + 0.25, "1125899906842625.2"),
    // A power of two: the closest text of as many digits reads back as the number below it.
    (7.120_236_347_223_045e-307, "7.120236347223045e-307"),
];

/// Each number is written as gjs writes it.
#[test]
fn numbers_are_written_as_javascript_writes_them() {
    for (value, expected_text) in JS_TEXTS {
        assert_eq!(js_number_text(value), expected_text, "{value:e}");
    }
}

/// `JSON.stringify` writes a number that is not finite as `null`, and any other as `String` does.
#[test]
fn json_writes_a_number_that_is_not_finite_as_null() {
    assert_eq!(
        [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 1e21, -0.0].map(js_json_number_text),
        ["null", "null", "null", "1e+21", "0"]
    );
    assert_eq!(
        [f64::NAN, f64::INFINITY, f64::NEG_INFINITY].map(js_number_text),
        ["NaN", "Infinity", "-Infinity"]
    );
}
