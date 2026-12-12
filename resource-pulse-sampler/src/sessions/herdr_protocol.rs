//! herdr's JSON API as text, pure: the request line, what a reply line says, and why a request
//! failed. Ported from the extension's `service/herdrSocket.js`; what sends the lines is
//! [`crate::real_ports::HerdrSocketClient`].
//!
//! The framing, measured on herdr 0.9.1 (protocol 22):
//!
//! - A request is one line: `{"id": <string>, "method": <string>, "params": <object>}` and a
//!   newline. herdr answers nothing until the newline arrives, and needs all three fields.
//! - The reply is one line: `{"id": <the request's>, "result": {"type": <its kind>, ...}}`, or
//!   `{"id": <the request's>, "error": {"code": <string>, "message": <string>}}`. A request herdr
//!   cannot read gets the error `invalid_request` under an empty id, since it could not read one.
//! - herdr closes the connection after its one reply, so each request has a connection of its own.

use std::fmt;
use std::path::{Path, PathBuf};

use serde::de::{IgnoredAny, MapAccess};
use serde_json::{Map, Value};

use super::json_fields::{ObjectFields, ObjectOrNull, TextOrNull};
use crate::constants::{HERDR_ERROR_MESSAGE_MAX_CHARS, HERDR_SOCKET_RELATIVE_PATH};

/// Ends a request line; herdr's reply line ends with it too.
pub const LINE_TERMINATOR: char = '\n';
/// The id herdr gives the reply to a request it could not read.
const UNREADABLE_REQUEST_REPLY_ID: &str = "";
/// Appended to herdr's error text when it is cut to [`HERDR_ERROR_MESSAGE_MAX_CHARS`].
const TRUNCATION_MARK: char = '…';

/// The path of herdr's API socket under the user's config home (`herdrSocketPath`).
pub fn herdr_socket_path(config_home: &Path) -> PathBuf {
    config_home.join(HERDR_SOCKET_RELATIVE_PATH)
}

/// What kind of failure a request met (`HERDR_ERROR_CODES`): callers decide by it, never by the
/// failure's text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HerdrErrorCode {
    /// Nothing exists at the socket's path: herdr is not running.
    NoSocket,
    /// Something exists at the path but no connection was made, or it broke before the request was
    /// sent: a stale socket after a crash, a plain file, a refused connection.
    ConnectRefused,
    /// No reply within the time the request was given.
    Timeout,
    /// The reply is not herdr's shape, is longer than
    /// [`HERDR_REPLY_MAX_BYTES`](crate::constants::HERDR_REPLY_MAX_BYTES), could not be read, or
    /// never came before herdr closed the connection.
    Malformed,
    /// herdr answered with an error.
    RemoteError,
    /// The client was closed before the request settled, or before it was made.
    Closed,
}

impl HerdrErrorCode {
    /// The code's name, as the extension's client gives it and the log carries it.
    pub fn name(self) -> &'static str {
        match self {
            HerdrErrorCode::NoSocket => "no-socket",
            HerdrErrorCode::ConnectRefused => "connect-refused",
            HerdrErrorCode::Timeout => "timeout",
            HerdrErrorCode::Malformed => "malformed",
            HerdrErrorCode::RemoteError => "remote-error",
            HerdrErrorCode::Closed => "closed",
        }
    }
}

/// Why a request failed. Its text starts with `herdr: ` and never holds the reply's own text, which
/// can carry terminal titles; herdr's error text alone is quoted, cut short.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HerdrFailure {
    /// The kind of failure.
    pub code: HerdrErrorCode,
    /// What failed, after the `herdr: ` prefix.
    description: String,
}

impl HerdrFailure {
    /// A failure of the kind `code`, described without the `herdr: ` prefix.
    pub fn new(code: HerdrErrorCode, description: impl Into<String>) -> HerdrFailure {
        HerdrFailure {
            code,
            description: description.into(),
        }
    }

    /// The failure of a reply that is not herdr's shape.
    fn malformed_reply(reason: &str) -> HerdrFailure {
        HerdrFailure::new(
            HerdrErrorCode::Malformed,
            format!("malformed reply: {reason}"),
        )
    }
}

impl fmt::Display for HerdrFailure {
    fn fmt(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        write!(formatter, "herdr: {}", self.description)
    }
}

impl std::error::Error for HerdrFailure {}

/// The request as herdr reads it: one line of JSON, its newline included.
pub fn request_line(
    request_id: &str,
    method: &str,
    params: &Map<String, Value>,
) -> Result<String, HerdrFailure> {
    let request = Map::from_iter([
        ("id".to_string(), Value::from(request_id)),
        ("method".to_string(), Value::from(method)),
        ("params".to_string(), Value::from(params.clone())),
    ]);
    let mut line = serde_json::to_string(&request).map_err(|error| {
        HerdrFailure::new(
            HerdrErrorCode::Malformed,
            format!("cannot encode the request: {error}"),
        )
    })?;
    line.push(LINE_TERMINATOR);
    Ok(line)
}

/// The fields of herdr's `error`.
#[derive(Default)]
struct RemoteErrorFields {
    code: TextOrNull,
    message: TextOrNull,
}

impl ObjectFields for RemoteErrorFields {
    fn read_field<'de, Fields: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Fields,
    ) -> Result<(), Fields::Error> {
        match name {
            "code" => self.code = map.next_value()?,
            "message" => self.message = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// The fields of a reply. `error` and `result` are `None` only when the reply lacks them: one that
/// is there and is no object is `Some(ObjectOrNull(None))`.
#[derive(Default)]
struct ReplyFields<Reply> {
    id: TextOrNull,
    error: Option<ObjectOrNull<RemoteErrorFields>>,
    result: Option<ObjectOrNull<Reply>>,
}

impl<Reply: ObjectFields> ObjectFields for ReplyFields<Reply> {
    fn read_field<'de, Fields: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Fields,
    ) -> Result<(), Fields::Error> {
        match name {
            "id" => self.id = map.next_value()?,
            "error" => self.error = Some(map.next_value()?),
            "result" => self.result = Some(map.next_value()?),
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// What a reply line says to the request `request_id`, checked against herdr's shape
/// (`resultFromReplyLine`): the fields `Reply` reads of its `result`, or herdr's own error.
pub fn result_from_reply_line<Reply: ObjectFields>(
    reply_line: &[u8],
    request_id: &str,
) -> Result<Reply, HerdrFailure> {
    let reply_text =
        std::str::from_utf8(reply_line).map_err(|_| HerdrFailure::malformed_reply("not UTF-8"))?;
    let reply: ObjectOrNull<ReplyFields<Reply>> =
        serde_json::from_str(reply_text).map_err(|_| HerdrFailure::malformed_reply("not JSON"))?;
    let ObjectOrNull(Some(fields)) = reply else {
        return Err(HerdrFailure::malformed_reply("not an object"));
    };
    let reply_id = fields.id.0.as_deref();
    let is_for_unreadable_request = reply_id == Some(UNREADABLE_REQUEST_REPLY_ID);
    let is_for_this_request = reply_id == Some(request_id);
    if let Some(error) = fields.error {
        // herdr answers a request it could not read under an empty id: that error is still the
        // answer to this request.
        if !is_for_this_request && !is_for_unreadable_request {
            return Err(HerdrFailure::malformed_reply("not the id of the request"));
        }
        return Err(remote_failure_of(error));
    }
    if is_for_unreadable_request {
        return Err(HerdrFailure::malformed_reply("an empty id on a result"));
    }
    if !is_for_this_request {
        return Err(HerdrFailure::malformed_reply("not the id of the request"));
    }
    let Some(result) = fields.result else {
        return Err(HerdrFailure::malformed_reply("neither result nor error"));
    };
    result
        .0
        .ok_or_else(|| HerdrFailure::malformed_reply("a result that is not an object"))
}

/// The failure herdr's `error` says, or the malformed reply it makes when it is not herdr's shape.
fn remote_failure_of(error: ObjectOrNull<RemoteErrorFields>) -> HerdrFailure {
    let error_fields = error.0.unwrap_or_default();
    let (Some(code), Some(message)) = (error_fields.code.0, error_fields.message.0) else {
        return HerdrFailure::malformed_reply("an error without a string code and message");
    };
    HerdrFailure::new(
        HerdrErrorCode::RemoteError,
        bounded_remote_text(&format!("{code}: {message}")),
    )
}

/// herdr's error text cut to [`HERDR_ERROR_MESSAGE_MAX_CHARS`] UTF-16 code units, never inside a
/// character, with [`TRUNCATION_MARK`] when cut (`boundedRemoteText`). An unknown method's message
/// lists every method herdr has, about 2,000 characters.
fn bounded_remote_text(remote_text: &str) -> String {
    let mut code_unit_count = 0;
    let mut kept_text = String::new();
    for character in remote_text.chars() {
        code_unit_count += character.len_utf16();
        if code_unit_count > HERDR_ERROR_MESSAGE_MAX_CHARS {
            kept_text.push(TRUNCATION_MARK);
            return kept_text;
        }
        kept_text.push(character);
    }
    kept_text
}

#[cfg(test)]
mod tests;
