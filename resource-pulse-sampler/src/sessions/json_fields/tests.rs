use super::*;

/// A test object: one field of each reader, and the rest skipped.
#[derive(Default, Debug, PartialEq)]
struct TestFields {
    text: TextOrNull,
    number: NumberOrNull,
    inner: ObjectOrNull<InnerFields>,
}

/// The object a test object holds: one text field.
#[derive(Default, Debug, PartialEq)]
struct InnerFields {
    value: TextOrNull,
}

impl ObjectFields for TestFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "text" => self.text = map.next_value()?,
            "number" => self.number = map.next_value()?,
            "inner" => self.inner = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

impl ObjectFields for InnerFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "value" => self.value = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// The three fields of a test object, read from `text`.
fn fields_of(text: &str) -> (Option<String>, Option<f64>, Option<Option<String>>) {
    let fields = parse_json_object::<TestFields>(text).unwrap();
    let inner_value = fields.inner.0.map(|inner| inner.value.0);
    (fields.text.0, fields.number.0, inner_value)
}

/// Each field takes a value of its type, whatever the others hold.
#[test]
fn each_field_takes_a_value_of_its_type() {
    assert_eq!(
        fields_of(
            r#"{"text":"a","number":1.5,"inner":{"value":"v","other":[1]},"skipped":{"x":[true]}}"#
        ),
        (
            Some("a".to_string()),
            Some(1.5),
            Some(Some("v".to_string()))
        )
    );
}

/// A field missing, or of another type, is no data for that field alone.
#[test]
fn a_field_of_another_type_is_no_data_for_that_field_alone() {
    assert_eq!(fields_of("{}"), (None, None, None));
    assert_eq!(
        fields_of(r#"{"text":7,"number":"7","inner":["value"]}"#),
        (None, None, None)
    );
    assert_eq!(
        fields_of(r#"{"text":null,"number":true,"inner":"value"}"#),
        (None, None, None)
    );
    assert_eq!(
        fields_of(r#"{"text":{"a":1},"number":[2],"inner":{"value":3}}"#),
        (None, None, Some(None))
    );
}

/// A name given twice takes its last value, as `JSON.parse` reads it, even one of another type.
#[test]
fn a_name_given_twice_takes_its_last_value() {
    assert_eq!(
        fields_of(r#"{"text":"first","text":"second","number":1,"number":"two"}"#),
        (Some("second".to_string()), None, None)
    );
}

/// Whole numbers of every size read as `JSON.parse` reads them: to the nearest double.
#[test]
fn whole_numbers_read_as_the_nearest_double() {
    assert_eq!(fields_of(r#"{"number":-3}"#).1, Some(-3.0));
    assert_eq!(
        fields_of(r#"{"number":18446744073709551615}"#).1,
        Some(18_446_744_073_709_551_615.0)
    );
}

/// Text that is not one JSON object gives nothing.
#[test]
fn text_that_is_not_one_object_gives_nothing() {
    for text in [
        "",
        "[]",
        "\"text\"",
        "null",
        "{\"text\":\"a\"",
        "{} {}",
        "{}x",
    ] {
        assert_eq!(parse_json_object::<TestFields>(text), None, "{text:?}");
    }
}

/// A number beyond a double's range is skipped where no reader reads it, and refuses the whole
/// document where one does (`JSON.parse` reads it as `Infinity`; see the module documentation).
#[test]
fn a_number_beyond_a_double_is_skipped_unread_and_refused_read() {
    assert_eq!(
        fields_of(r#"{"skipped":1e400,"text":"a"}"#).0,
        Some("a".to_string())
    );
    assert_eq!(parse_json_object::<TestFields>(r#"{"number":1e400}"#), None);
}

/// A pid is a positive whole number.
#[test]
fn a_pid_is_a_positive_whole_number() {
    assert_eq!(
        [1.0, 1001.0, 0.0, -1.0, 1.5, f64::NAN, f64::INFINITY].map(is_pid),
        [true, true, false, false, false, false, false]
    );
}
