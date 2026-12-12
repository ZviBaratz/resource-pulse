use super::*;

/// What a reply's result says of its kind, the one field these rows read.
#[derive(Debug, Default, PartialEq)]
struct ResultKind(TextOrNull);

impl ObjectFields for ResultKind {
    fn read_field<'de, Fields: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Fields,
    ) -> Result<(), Fields::Error> {
        if name == "type" {
            self.0 = map.next_value()?;
        } else {
            map.next_value::<IgnoredAny>()?;
        }
        Ok(())
    }
}

/// What `reply_line` says to the request `r1`: its result's kind, or the failure's text.
fn kind_or_failure(reply_line: &str) -> Result<Option<String>, String> {
    result_from_reply_line::<ResultKind>(reply_line.as_bytes(), "r1")
        .map(|ResultKind(TextOrNull(kind))| kind)
        .map_err(|failure| failure.to_string())
}

/// The codes are exactly the six names the extension's client gives.
#[test]
fn the_codes_are_the_extensions_six() {
    let names = [
        HerdrErrorCode::NoSocket,
        HerdrErrorCode::ConnectRefused,
        HerdrErrorCode::Timeout,
        HerdrErrorCode::Malformed,
        HerdrErrorCode::RemoteError,
        HerdrErrorCode::Closed,
    ]
    .map(HerdrErrorCode::name);
    assert_eq!(
        names,
        [
            "no-socket",
            "connect-refused",
            "timeout",
            "malformed",
            "remote-error",
            "closed"
        ]
    );
}

/// The socket is at its place under the config home, with or without a separator at its end.
#[test]
fn the_sockets_path_joins_the_config_home() {
    for config_home in ["/tmp/c", "/tmp/c/"] {
        assert_eq!(
            herdr_socket_path(Path::new(config_home)),
            Path::new("/tmp/c/herdr/herdr.sock")
        );
    }
}

/// A reply's fields count wherever they stand, and one this client does not know changes nothing.
#[test]
fn a_replys_fields_are_read_in_any_order_and_unknown_ones_skipped() {
    let reply_line = r#"{"result":{"more":[1],"type":"pong"},"later":{"a":1},"id":"r1"}"#;
    assert_eq!(kind_or_failure(reply_line), Ok(Some("pong".to_string())));
}

/// An `error` there at all, `null` included, makes the reply an error, whatever result is beside
/// it; and an error for another request is not this one's.
#[test]
fn an_error_that_is_there_outranks_a_result() {
    let without_code = "herdr: malformed reply: an error without a string code and message";
    let for_another_request = "herdr: malformed reply: not the id of the request";
    let cases = [
        (r#"{"id":"r1","result":{},"error":null}"#, without_code),
        (
            r#"{"id":"r1","error":{"code":5,"message":"m"}}"#,
            without_code,
        ),
        (
            r#"{"id":"r1","result":{},"error":{"code":"c","message":"m"}}"#,
            "herdr: c: m",
        ),
        (
            r#"{"id":"r2","error":{"code":"c","message":"m"}}"#,
            for_another_request,
        ),
        (
            r#"{"error":{"code":"c","message":"m"}}"#,
            for_another_request,
        ),
    ];
    for (reply_line, expected_text) in cases {
        assert_eq!(
            kind_or_failure(reply_line),
            Err(expected_text.to_string()),
            "{reply_line}"
        );
    }
}

/// A malformed reply's failure never quotes it: a reply can carry terminal titles.
#[test]
fn a_malformed_replys_text_is_not_quoted() {
    let cut_short_reply = r#"{"id":"r1","result":{"title":"a private title"#;
    assert_eq!(
        kind_or_failure(cut_short_reply),
        Err("herdr: malformed reply: not JSON".to_string())
    );
}
