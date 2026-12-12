//! The name guard's golden cases.

use resource_pulse_sampler::sessions::name_guard::secret_shapes::SECRET_SHAPES;
use resource_pulse_sampler::sessions::name_guard::{guard_display_name, guard_free_text};

use super::{cases, golden, joined_text, json_text, output_text, NAME_GUARD_GOLDEN};

/// Each name is published as the JavaScript publishes it.
#[test]
fn each_name_is_published_as_the_javascript_publishes_it() {
    for case in cases(&golden(NAME_GUARD_GOLDEN), "names") {
        let name = joined_text(&case["textPieces"]);
        let rust_text = json_text(guard_display_name(&name));
        assert_eq!(rust_text, output_text(case), "{name:?}");
    }
}

/// Each free text is published as the JavaScript publishes it.
#[test]
fn each_free_text_is_published_as_the_javascript_publishes_it() {
    for case in cases(&golden(NAME_GUARD_GOLDEN), "freeTexts") {
        let text = joined_text(&case["textPieces"]);
        let rust_text = json_text(guard_free_text(&text));
        assert_eq!(rust_text, output_text(case), "{text:?}");
    }
}

/// The credential shapes are the JavaScript's, and each is found in the texts it finds it in.
#[test]
fn each_credential_shape_is_found_where_the_javascript_finds_it() {
    let golden = golden(NAME_GUARD_GOLDEN);
    let shape_names: Vec<&str> = SECRET_SHAPES.iter().map(|shape| shape.name).collect();
    assert_eq!(serde_json::json!(shape_names), golden["shapeNames"]);
    for case in cases(&golden, "shapeTexts") {
        let text = joined_text(&case["textPieces"]);
        let found_names: Vec<&str> = SECRET_SHAPES
            .iter()
            .filter(|shape| shape.is_found_in(&text))
            .map(|shape| shape.name)
            .collect();
        let rust_text = serde_json::to_string(&found_names).unwrap();
        assert_eq!(rust_text, output_text(case), "{text:?}");
    }
}
