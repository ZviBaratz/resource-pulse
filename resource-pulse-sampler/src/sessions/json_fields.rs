//! Typed readers of untrusted JSON, as the extension's `lib/jsonFields.js` reads it: each takes a
//! value when it is of its type and gives no data otherwise, so a field missing or mistyped is no
//! data for that field alone. A value of another type is consumed and dropped, never kept.
//!
//! Where `serde_json` and `JSON.parse` differ, a document `JSON.parse` reads is refused whole. Two
//! things do it, neither of them valid output of the programs the model reads:
//!
//! - a string escape that is half of a surrogate pair, in a key of the document, in a key of an
//!   object that is a read field's value or an element of a list the model reads, or in a string
//!   that is itself such a value or element;
//! - a number too large for a double (which `JSON.parse` reads as `Infinity`) that is itself such a
//!   value or element.
//!
//! Anything else is skipped however it is nested and whatever it holds: a field the model does not
//! read, a list where a read field takes none, and the values of an object where a read field takes
//! none.

use serde::de::{Deserialize, Deserializer, Error as _, IgnoredAny, MapAccess, SeqAccess, Visitor};
use std::fmt;
use std::marker::PhantomData;

/// A value read as `stringOrNull` reads it: its text when it is a string, `None` for any other.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TextOrNull(pub Option<String>);

/// A value read as `finiteNumberOrNull` reads it: the number when it is one, `None` for any other
/// value. A JSON number is always finite once read.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct NumberOrNull(pub Option<f64>);

/// The fields of a JSON object a model type reads. Each field it does not read is skipped.
pub trait ObjectFields: Default {
    /// Reads the value of the field `name` from `map` when the type reads that field, and skips it
    /// otherwise. A name given twice is read twice, so its last value stands.
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error>;
}

/// A value read as an object of `Fields` when it is one (`isPlainObject`), `None` for any other.
#[derive(Debug, Clone, PartialEq)]
pub struct ObjectOrNull<Fields>(pub Option<Fields>);

impl<Fields> Default for ObjectOrNull<Fields> {
    /// No object.
    fn default() -> Self {
        Self(None)
    }
}

/// An entry of a JSON list a model type keeps, made from the fields of the object it is written as.
pub trait ListEntry: Sized {
    /// The fields read from the object.
    type Fields: ObjectFields;

    /// The entry the fields give; `None` for one the model does not keep, which is dropped before
    /// the next is read.
    fn from_fields(fields: Self::Fields) -> Option<Self>;
}

/// A value read as a list of `Entry`: each object of the list the model keeps, in order. An element
/// that is not an object is dropped, and a value that is not a list gives no entry.
#[derive(Debug, Clone, PartialEq)]
pub struct EntriesOfList<Entry>(pub Vec<Entry>);

/// Parses JSON text whose top level must be an object (`parseJsonObject`).
///
/// Returns the object's fields; `None` for invalid JSON, or JSON that is not an object.
pub fn parse_json_object<Fields: ObjectFields>(text: &str) -> Option<Fields> {
    serde_json::from_str::<ObjectOrNull<Fields>>(text)
        .ok()
        .and_then(|object| object.0)
}

/// One JSON value, sorted by the kind the readers tell apart. An object is read as `Fields`, and
/// every other value of a kind no reader takes is consumed and dropped.
enum ValueOfKind<Fields> {
    /// A string.
    Text(String),
    /// A number.
    Number(f64),
    /// An object, its fields read.
    Object(Fields),
    /// `null`, a boolean or a list.
    Other,
}

/// The fields of an object whose value no reader takes: none is read.
#[derive(Default)]
struct NoFields;

impl ObjectFields for NoFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        _name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        map.next_value::<IgnoredAny>().map(|_| ())
    }
}

/// The visitor of [`ValueOfKind`].
struct ValueOfKindVisitor<Fields>(PhantomData<Fields>);

impl<'de, Fields: ObjectFields> Visitor<'de> for ValueOfKindVisitor<Fields> {
    type Value = ValueOfKind<Fields>;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("any JSON value")
    }

    fn visit_bool<Failure: serde::de::Error>(self, _value: bool) -> Result<Self::Value, Failure> {
        Ok(ValueOfKind::Other)
    }

    // A whole number beyond 2^53 rounds to the nearest double, as `JSON.parse` reads it.
    fn visit_i64<Failure: serde::de::Error>(self, number: i64) -> Result<Self::Value, Failure> {
        Ok(ValueOfKind::Number(number as f64))
    }

    fn visit_u64<Failure: serde::de::Error>(self, number: u64) -> Result<Self::Value, Failure> {
        Ok(ValueOfKind::Number(number as f64))
    }

    fn visit_f64<Failure: serde::de::Error>(self, number: f64) -> Result<Self::Value, Failure> {
        Ok(ValueOfKind::Number(number))
    }

    fn visit_str<Failure: serde::de::Error>(self, text: &str) -> Result<Self::Value, Failure> {
        Ok(ValueOfKind::Text(text.to_string()))
    }

    fn visit_unit<Failure: serde::de::Error>(self) -> Result<Self::Value, Failure> {
        Ok(ValueOfKind::Other)
    }

    fn visit_seq<Sequence: SeqAccess<'de>>(
        self,
        mut sequence: Sequence,
    ) -> Result<Self::Value, Sequence::Error> {
        while sequence.next_element::<IgnoredAny>()?.is_some() {}
        Ok(ValueOfKind::Other)
    }

    fn visit_map<Map: MapAccess<'de>>(self, mut map: Map) -> Result<Self::Value, Map::Error> {
        let mut fields = Fields::default();
        while let Some(name) = map.next_key::<ValueOfKind<NoFields>>()? {
            let ValueOfKind::Text(name) = name else {
                return Err(Map::Error::custom("an object's key is not text"));
            };
            fields.read_field(&name, &mut map)?;
        }
        Ok(ValueOfKind::Object(fields))
    }
}

impl<'de, Fields: ObjectFields> Deserialize<'de> for ValueOfKind<Fields> {
    fn deserialize<Source: Deserializer<'de>>(source: Source) -> Result<Self, Source::Error> {
        source.deserialize_any(ValueOfKindVisitor(PhantomData))
    }
}

impl<'de> Deserialize<'de> for TextOrNull {
    fn deserialize<Source: Deserializer<'de>>(source: Source) -> Result<Self, Source::Error> {
        match ValueOfKind::<NoFields>::deserialize(source)? {
            ValueOfKind::Text(text) => Ok(Self(Some(text))),
            _ => Ok(Self(None)),
        }
    }
}

impl<'de> Deserialize<'de> for NumberOrNull {
    fn deserialize<Source: Deserializer<'de>>(source: Source) -> Result<Self, Source::Error> {
        match ValueOfKind::<NoFields>::deserialize(source)? {
            ValueOfKind::Number(number) => Ok(Self(Some(number))),
            _ => Ok(Self(None)),
        }
    }
}

impl<'de, Fields: ObjectFields> Deserialize<'de> for ObjectOrNull<Fields> {
    fn deserialize<Source: Deserializer<'de>>(source: Source) -> Result<Self, Source::Error> {
        match ValueOfKind::<Fields>::deserialize(source)? {
            ValueOfKind::Object(fields) => Ok(Self(Some(fields))),
            _ => Ok(Self(None)),
        }
    }
}

/// The visitor of [`EntriesOfList`].
struct EntriesOfListVisitor<Entry>(PhantomData<Entry>);

impl<Entry> EntriesOfListVisitor<Entry> {
    /// What a value that is not a list gives.
    fn no_entries<Failure>() -> Result<EntriesOfList<Entry>, Failure> {
        Ok(EntriesOfList(Vec::new()))
    }
}

impl<'de, Entry: ListEntry> Visitor<'de> for EntriesOfListVisitor<Entry> {
    type Value = EntriesOfList<Entry>;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("any JSON value")
    }

    fn visit_bool<Failure: serde::de::Error>(self, _value: bool) -> Result<Self::Value, Failure> {
        Self::no_entries()
    }

    fn visit_i64<Failure: serde::de::Error>(self, _number: i64) -> Result<Self::Value, Failure> {
        Self::no_entries()
    }

    fn visit_u64<Failure: serde::de::Error>(self, _number: u64) -> Result<Self::Value, Failure> {
        Self::no_entries()
    }

    fn visit_f64<Failure: serde::de::Error>(self, _number: f64) -> Result<Self::Value, Failure> {
        Self::no_entries()
    }

    fn visit_str<Failure: serde::de::Error>(self, _text: &str) -> Result<Self::Value, Failure> {
        Self::no_entries()
    }

    fn visit_unit<Failure: serde::de::Error>(self) -> Result<Self::Value, Failure> {
        Self::no_entries()
    }

    fn visit_map<Map: MapAccess<'de>>(self, mut map: Map) -> Result<Self::Value, Map::Error> {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        Self::no_entries()
    }

    fn visit_seq<Sequence: SeqAccess<'de>>(
        self,
        mut sequence: Sequence,
    ) -> Result<Self::Value, Sequence::Error> {
        let mut entries = Vec::new();
        while let Some(element) = sequence.next_element::<ObjectOrNull<Entry::Fields>>()? {
            entries.extend(element.0.and_then(Entry::from_fields));
        }
        Ok(EntriesOfList(entries))
    }
}

impl<'de, Entry: ListEntry> Deserialize<'de> for EntriesOfList<Entry> {
    fn deserialize<Source: Deserializer<'de>>(source: Source) -> Result<Self, Source::Error> {
        source.deserialize_any(EntriesOfListVisitor(PhantomData))
    }
}

#[cfg(test)]
mod tests;
