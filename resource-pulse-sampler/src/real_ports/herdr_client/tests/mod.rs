//! The client against a fake herdr on a unix socket in a temporary directory: the rows of the
//! extension's `gnome-shell/tests/herdrSocket.test.js`, then what blocking sockets add. (Its row on
//! the focus requests' budget is in `constants/tests.rs`, and its last two, on the codes and the
//! socket's path, are in `sessions/herdr_protocol/tests.rs`.)

mod fake_herdr;

use std::fs;
use std::os::fd::AsRawFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::thread;
use std::time::{Duration, Instant};

use serde::de::{IgnoredAny, MapAccess};
use serde_json::{json, Map, Value};

use super::*;
use crate::constants::HERDR_ERROR_MESSAGE_MAX_CHARS;
use crate::sessions::json_fields::TextOrNull;
use fake_herdr::{Behaviour, FakeConfigHome, FakeHerdr};

const SNAPSHOT_METHOD: &str = "session.snapshot";
const PING_METHOD: &str = "ping";
const PROCESS_INFO_METHOD: &str = "pane.process_info";
const SHORT_TIMEOUT: Duration = Duration::from_millis(50);
/// A timeout no row should reach: a row that waits for it has hung.
const LONG_TIMEOUT: Duration = Duration::from_secs(5);
/// A failure that needs no waiting, or only [`SHORT_TIMEOUT`], arrives well inside this.
const PROMPT_FAILURE_BOUND: Duration = Duration::from_secs(1);
/// A request padding far over a unix socket's send buffer, so no single write can take it.
const LARGE_REQUEST_PADDING_BYTES: usize = 1024 * 1024;
/// A remote error message far over [`HERDR_ERROR_MESSAGE_MAX_CHARS`].
const LONG_REMOTE_MESSAGE_CHARS: usize = 2000;

/// Every field of a reply's result, as herdr sent it.
#[derive(Debug, Default, PartialEq)]
struct WholeResult(Map<String, Value>);

impl ObjectFields for WholeResult {
    fn read_field<'de, Fields: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Fields,
    ) -> Result<(), Fields::Error> {
        self.0.insert(name.to_string(), map.next_value()?);
        Ok(())
    }
}

/// A result's `padding`, the one field the row on the longest reply reads.
#[derive(Debug, Default)]
struct Padding(TextOrNull);

impl ObjectFields for Padding {
    fn read_field<'de, Fields: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Fields,
    ) -> Result<(), Fields::Error> {
        if name == "padding" {
            self.0 = map.next_value()?;
        } else {
            map.next_value::<IgnoredAny>()?;
        }
        Ok(())
    }
}

/// A JSON object's fields.
fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(fields) => fields,
        other => panic!("not an object: {other}"),
    }
}

/// herdr's answer to a ping.
fn pong() -> Value {
    json!({"type": "pong", "version": "0.0.0", "protocol": 22})
}

/// herdr's answer for a desk with nothing on it.
fn empty_snapshot() -> Value {
    json!({"type": "session_snapshot", "snapshot": {"agents": [], "workspaces": []}})
}

/// A fake that knows the methods the rows ask.
fn answering_fake() -> FakeHerdr {
    FakeHerdr::start(Behaviour::answering(
        &[(PING_METHOD, pong()), (SNAPSHOT_METHOD, empty_snapshot())],
        &[(
            PROCESS_INFO_METHOD,
            json!({"code": "pane_not_found", "message": "pane not found"}),
        )],
    ))
}

/// What a request gave, and how long it took.
struct Outcome {
    result: Result<WholeResult, HerdrFailure>,
    elapsed: Duration,
}

impl Outcome {
    /// The failure's text and code; panics when the request succeeded.
    fn failure(&self) -> (String, HerdrErrorCode) {
        let failure = self.result.as_ref().unwrap_err();
        (failure.to_string(), failure.code)
    }

    /// Panics when the request took as long as `bound`.
    fn assert_sooner_than(&self, bound: Duration) {
        assert!(self.elapsed < bound, "took {:?}", self.elapsed);
    }

    /// Panics unless the request timed out after `timeout`, and not much after.
    fn assert_timed_out_at(&self, timeout: Duration) {
        let expected_text = format!("herdr: timed out after {} ms", timeout.as_millis());
        assert_eq!(self.failure(), (expected_text, HerdrErrorCode::Timeout));
        assert!(self.elapsed >= timeout, "took {:?}", self.elapsed);
        self.assert_sooner_than(PROMPT_FAILURE_BOUND);
    }
}

/// Makes a request and times it.
fn request(
    client: &HerdrSocketClient,
    method: &str,
    params: &Map<String, Value>,
    timeout: Duration,
) -> Outcome {
    let started_at = Instant::now();
    let result = client.request(method, params, timeout);
    Outcome {
        result,
        elapsed: started_at.elapsed(),
    }
}

/// A ping with no parameters, on a client of its own.
fn ping(herdr: &FakeHerdr, timeout: Duration) -> Outcome {
    let client = HerdrSocketClient::new(herdr.socket_path());
    request(&client, PING_METHOD, &Map::new(), timeout)
}

/// Parameters too long for one write.
fn large_params() -> Map<String, Value> {
    params_with_padding(LARGE_REQUEST_PADDING_BYTES)
}

/// Parameters holding a padding of `byte_count` bytes.
fn params_with_padding(byte_count: usize) -> Map<String, Value> {
    object(json!({"padding": "p".repeat(byte_count)}))
}

/// A listener that accepts nothing and has no room for one more connection, with the connection
/// that took it, and the config home of its socket.
fn full_queue() -> (FakeConfigHome, UnixListener, UnixStream) {
    let config_home = FakeConfigHome::new();
    let listener = UnixListener::bind(config_home.socket_path()).unwrap();
    // SAFETY: listen takes no pointer, and the descriptor is the open listener's.
    let status = unsafe { libc::listen(listener.as_raw_fd(), 0) };
    assert_eq!(status, 0);
    // A queue of length 0 takes one connection, and the next waits.
    let queued_connection = UnixStream::connect(config_home.socket_path()).unwrap();
    (config_home, listener, queued_connection)
}

// The rows of herdrSocket.test.js, in its order.

#[test]
fn a_request_gets_its_result_back_exactly_as_herdr_sent_it() {
    let herdr = answering_fake();
    let client = HerdrSocketClient::new(herdr.socket_path());
    let outcome = request(&client, SNAPSHOT_METHOD, &Map::new(), LONG_TIMEOUT);
    assert_eq!(outcome.result, Ok(WholeResult(object(empty_snapshot()))));
}

#[test]
fn the_request_on_the_wire_is_one_line_with_an_id_a_method_and_params() {
    let herdr = answering_fake();
    let client = HerdrSocketClient::new(herdr.socket_path());
    let params = object(json!({"pane_id": "w1:p2"}));
    let _ = request(&client, PROCESS_INFO_METHOD, &params, LONG_TIMEOUT);
    let received_lines = herdr.received_lines();
    assert_eq!(received_lines.len(), 1);
    let received = object(serde_json::from_str(&received_lines[0]).unwrap());
    let mut field_names: Vec<&str> = received.keys().map(String::as_str).collect();
    field_names.sort_unstable();
    assert_eq!(field_names, ["id", "method", "params"]);
    assert_eq!(received["method"], PROCESS_INFO_METHOD);
    assert_eq!(received["params"], json!({"pane_id": "w1:p2"}));
    let request_id = received["id"].as_str().unwrap();
    assert!(request_id.starts_with("cockpit:"), "{request_id}");
}

#[test]
fn two_requests_at_once_each_get_their_own_result_on_their_own_connection() {
    let herdr = answering_fake();
    let client = HerdrSocketClient::new(herdr.socket_path());
    let (pong_outcome, snapshot_outcome) = thread::scope(|scope| {
        let ping = scope.spawn(|| request(&client, PING_METHOD, &Map::new(), LONG_TIMEOUT));
        let snapshot = request(&client, SNAPSHOT_METHOD, &Map::new(), LONG_TIMEOUT);
        (ping.join().unwrap(), snapshot)
    });
    assert_eq!(pong_outcome.result, Ok(WholeResult(object(pong()))));
    assert_eq!(
        snapshot_outcome.result,
        Ok(WholeResult(object(empty_snapshot())))
    );
    assert_eq!(herdr.connection_count(), 2);
    let mut request_ids: Vec<Value> = herdr
        .received_lines()
        .iter()
        .map(|line| serde_json::from_str::<Value>(line).unwrap()["id"].clone())
        .collect();
    request_ids.dedup();
    assert_eq!(request_ids.len(), 2, "{request_ids:?}");
}

#[test]
fn a_request_larger_than_the_sockets_buffer_is_sent_whole_and_answered() {
    let herdr = answering_fake();
    let client = HerdrSocketClient::new(herdr.socket_path());
    let outcome = request(&client, PING_METHOD, &large_params(), LONG_TIMEOUT);
    assert_eq!(outcome.result, Ok(WholeResult(object(pong()))));
    let received: Value = serde_json::from_str(&herdr.received_lines()[0]).unwrap();
    let received_padding = received["params"]["padding"].as_str().unwrap();
    assert_eq!(received_padding.len(), LARGE_REQUEST_PADDING_BYTES);
}

#[test]
fn a_server_that_closes_before_reading_the_request_is_connect_refused() {
    let herdr = FakeHerdr::start(Behaviour::ClosesOnAccept);
    let client = HerdrSocketClient::new(herdr.socket_path());
    let outcome = request(&client, PING_METHOD, &large_params(), LONG_TIMEOUT);
    let (text, code) = outcome.failure();
    // Then a broken pipe, or a reset connection if the close left a part of the request unread.
    let expected_start = "herdr: cannot send the request: Error sending data: ";
    assert!(text.starts_with(expected_start), "{text}");
    assert_eq!(code, HerdrErrorCode::ConnectRefused);
}

#[test]
fn a_connection_reset_while_the_reply_is_awaited_is_malformed() {
    let herdr = FakeHerdr::start(Behaviour::ClosesWithRequestUnread);
    let expected_text =
        "herdr: cannot read the reply: Error receiving data: Connection reset by peer";
    assert_eq!(
        ping(&herdr, LONG_TIMEOUT).failure(),
        (expected_text.to_string(), HerdrErrorCode::Malformed)
    );
}

#[test]
fn a_server_that_never_answers_times_out_and_the_connection_is_closed() {
    let herdr = FakeHerdr::start(Behaviour::Silent);
    ping(&herdr, SHORT_TIMEOUT).assert_timed_out_at(SHORT_TIMEOUT);
    herdr.wait_for_request();
    herdr.wait_for_client_to_close();
}

#[test]
fn each_request_is_bounded_by_the_timeout_it_is_given() {
    let herdr = FakeHerdr::start(Behaviour::Silent);
    let client = HerdrSocketClient::new(herdr.socket_path());
    for timeout in [SHORT_TIMEOUT, 3 * SHORT_TIMEOUT] {
        request(&client, SNAPSHOT_METHOD, &Map::new(), timeout).assert_timed_out_at(timeout);
    }
}

/// The failure of a ping to a client of `config_home`, which must not wait.
fn prompt_failure_at(config_home: &FakeConfigHome) -> (String, HerdrErrorCode) {
    let client = HerdrSocketClient::new(config_home.socket_path());
    let outcome = request(&client, PING_METHOD, &Map::new(), LONG_TIMEOUT);
    outcome.assert_sooner_than(PROMPT_FAILURE_BOUND);
    outcome.failure()
}

#[test]
fn no_socket_file_fails_at_once_naming_the_path() {
    let config_home = FakeConfigHome::new();
    let expected_text = format!(
        "herdr: no socket at {}",
        config_home.socket_path().display()
    );
    assert_eq!(
        prompt_failure_at(&config_home),
        (expected_text, HerdrErrorCode::NoSocket)
    );
}

/// The failure of a connect the kernel refuses.
fn refused_connect(config_home: &FakeConfigHome) -> (String, HerdrErrorCode) {
    let text = format!(
        "herdr: cannot connect to {}: Could not connect: Connection refused",
        config_home.socket_path().display()
    );
    (text, HerdrErrorCode::ConnectRefused)
}

#[test]
fn a_socket_file_nothing_listens_on_is_connect_refused_at_once() {
    let config_home = FakeConfigHome::new();
    // Dropped at once, which leaves its file, as a crash does.
    drop(UnixListener::bind(config_home.socket_path()).unwrap());
    assert_eq!(
        prompt_failure_at(&config_home),
        refused_connect(&config_home)
    );
}

#[test]
fn a_plain_file_at_the_sockets_path_is_connect_refused_at_once() {
    let config_home = FakeConfigHome::new();
    fs::write(config_home.socket_path(), "not a socket").unwrap();
    assert_eq!(
        prompt_failure_at(&config_home),
        refused_connect(&config_home)
    );
}

#[test]
fn a_reply_carrying_an_error_is_a_remote_error_with_herdrs_code_and_message() {
    let herdr = answering_fake();
    let client = HerdrSocketClient::new(herdr.socket_path());
    let params = object(json!({"pane_id": "w9:p9"}));
    let outcome = request(&client, PROCESS_INFO_METHOD, &params, LONG_TIMEOUT);
    let expected_text = "herdr: pane_not_found: pane not found";
    assert_eq!(
        outcome.failure(),
        (expected_text.to_string(), HerdrErrorCode::RemoteError)
    );
}

#[test]
fn a_method_herdr_does_not_know_is_a_remote_error_though_its_reply_has_an_empty_id() {
    let herdr = answering_fake();
    let client = HerdrSocketClient::new(herdr.socket_path());
    let outcome = request(&client, "no.such.method", &Map::new(), LONG_TIMEOUT);
    let expected_text = "herdr: invalid_request: invalid request: unknown variant `no.such.method`";
    assert_eq!(
        outcome.failure(),
        (expected_text.to_string(), HerdrErrorCode::RemoteError)
    );
}

#[test]
fn a_remote_errors_text_is_cut_to_its_cap_and_never_inside_a_character() {
    let code = "pane_not_found";
    let code_prefix = format!("{code}: ");
    let long_message = "y".repeat(LONG_REMOTE_MESSAGE_CHARS);
    let kept_long_message = "y".repeat(HERDR_ERROR_MESSAGE_MAX_CHARS - code_prefix.len());
    // Its first emoji, two UTF-16 code units, starts at the last kept one, so it is left out whole.
    let filler_before_emoji = "z".repeat(HERDR_ERROR_MESSAGE_MAX_CHARS - 1 - code_prefix.len());
    let split_pair_message = format!("{filler_before_emoji}{}", "\u{1F600}".repeat(10));
    let cases = [
        (long_message, kept_long_message),
        (split_pair_message, filler_before_emoji),
    ];
    for (remote_message, kept_message) in cases {
        let remote_error = json!({"code": code, "message": remote_message});
        let herdr = FakeHerdr::start(Behaviour::answering(&[], &[(PING_METHOD, remote_error)]));
        let expected_text = format!("herdr: {code_prefix}{kept_message}…");
        assert_eq!(
            ping(&herdr, LONG_TIMEOUT).failure(),
            (expected_text, HerdrErrorCode::RemoteError)
        );
    }
}

#[test]
fn a_malformed_reply_is_malformed_and_names_what_was_wrong() {
    type ReplyLine = fn(&str) -> Vec<u8>;
    let cases: [(&str, ReplyLine); 8] = [
        ("not UTF-8", |_| vec![0xff, 0xfe]),
        ("not JSON", |_| b"not json".to_vec()),
        ("not an object", |_| b"[1, 2]".to_vec()),
        ("not the id of the request", |_| {
            br#"{"id":"cockpit:other","result":{"type":"pong"}}"#.to_vec()
        }),
        ("an empty id on a result", |_| {
            br#"{"id":"","result":{"type":"pong"}}"#.to_vec()
        }),
        ("neither result nor error", |id| {
            json!({"id": id}).to_string().into_bytes()
        }),
        ("a result that is not an object", |id| {
            json!({"id": id, "result": 5}).to_string().into_bytes()
        }),
        ("an error without a string code and message", |id| {
            json!({"id": id, "error": "nope"}).to_string().into_bytes()
        }),
    ];
    for (reason, reply_line) in cases {
        let herdr = FakeHerdr::start(Behaviour::Replies(reply_line));
        assert_eq!(
            ping(&herdr, LONG_TIMEOUT).failure(),
            (
                format!("herdr: malformed reply: {reason}"),
                HerdrErrorCode::Malformed
            )
        );
    }
}

/// A reply line to `request_id` of exactly `byte_count` bytes, by a padding in its result.
fn padded_reply_line(request_id: &str, byte_count: usize) -> Vec<u8> {
    let line_with = |padding: String| {
        json!({"id": request_id, "result": {"type": "pong", "padding": padding}})
            .to_string()
            .into_bytes()
    };
    let unpadded_byte_count = line_with(String::new()).len();
    line_with("x".repeat(byte_count - unpadded_byte_count))
}

#[test]
fn a_reply_of_exactly_the_cap_is_read_whole() {
    let herdr = FakeHerdr::start(Behaviour::Replies(|id| {
        padded_reply_line(id, HERDR_REPLY_MAX_BYTES)
    }));
    let client = HerdrSocketClient::new(herdr.socket_path());
    let Padding(TextOrNull(padding)) = client
        .request(PING_METHOD, &Map::new(), LONG_TIMEOUT)
        .unwrap();
    let padding = padding.unwrap();
    assert!(padding.len() > HERDR_REPLY_MAX_BYTES - 100);
    assert!(padding.bytes().all(|byte| byte == b'x'));
}

#[test]
fn one_byte_over_the_cap_is_malformed_at_once_with_no_newline_or_end_in_sight() {
    let herdr = FakeHerdr::start(Behaviour::StreamsWithoutEnd {
        byte_count: HERDR_REPLY_MAX_BYTES + 1,
    });
    let outcome = ping(&herdr, LONG_TIMEOUT);
    assert_eq!(
        outcome.failure(),
        (
            "herdr: reply too large".to_string(),
            HerdrErrorCode::Malformed
        )
    );
    herdr.wait_for_client_to_close();
}

#[test]
fn a_server_that_closes_without_a_reply_is_malformed() {
    let herdr = FakeHerdr::start(Behaviour::ClosesWithoutReply);
    let expected_text = "herdr: connection closed before a reply";
    assert_eq!(
        ping(&herdr, LONG_TIMEOUT).failure(),
        (expected_text.to_string(), HerdrErrorCode::Malformed)
    );
}

#[test]
fn closing_the_client_fails_a_request_in_flight_and_every_later_one_as_closed() {
    let herdr = FakeHerdr::start(Behaviour::Silent);
    let client = HerdrSocketClient::new(herdr.socket_path());
    let closed = ("herdr: closed".to_string(), HerdrErrorCode::Closed);
    let in_flight_outcome = thread::scope(|scope| {
        let in_flight =
            scope.spawn(|| request(&client, SNAPSHOT_METHOD, &Map::new(), LONG_TIMEOUT));
        herdr.wait_for_request();
        client.close();
        client.close();
        in_flight.join().unwrap()
    });
    assert_eq!(in_flight_outcome.failure(), closed);
    in_flight_outcome.assert_sooner_than(LONG_TIMEOUT);
    let later_outcome = request(&client, SNAPSHOT_METHOD, &Map::new(), LONG_TIMEOUT);
    assert_eq!(later_outcome.failure(), closed);
    herdr.wait_for_client_to_close();
    assert_eq!(
        herdr.connection_count(),
        1,
        "a request after close never connects"
    );
}

// What blocking sockets add.

#[test]
fn a_reply_that_arrives_in_pieces_is_read_whole() {
    let herdr = FakeHerdr::start(Behaviour::RepliesInPieces {
        result: pong(),
        piece_byte_count: 7,
        pause: Duration::from_millis(2),
    });
    let outcome = ping(&herdr, LONG_TIMEOUT);
    assert_eq!(outcome.result, Ok(WholeResult(object(pong()))));
}

/// One deadline covers every read: a herdr that sends something inside each read's own wait, and
/// never finishes, is still out of time when the request is.
#[test]
fn a_reply_that_drips_past_the_deadline_times_out_at_the_deadline() {
    let herdr = FakeHerdr::start(Behaviour::RepliesInPieces {
        result: json!({"padding": "x".repeat(1000)}),
        piece_byte_count: 1,
        pause: SHORT_TIMEOUT / 10,
    });
    ping(&herdr, SHORT_TIMEOUT).assert_timed_out_at(SHORT_TIMEOUT);
}

/// A herdr that listens and reads nothing holds up the request's own writes, once its buffer is
/// full: the deadline covers those too.
#[test]
fn a_request_nobody_reads_times_out_at_the_deadline() {
    let config_home = FakeConfigHome::new();
    let _listener = UnixListener::bind(config_home.socket_path()).unwrap();
    let client = HerdrSocketClient::new(config_home.socket_path());
    request(&client, PING_METHOD, &large_params(), SHORT_TIMEOUT)
        .assert_timed_out_at(SHORT_TIMEOUT);
}

/// A herdr that hangs accepts no connection, and once its queue of them is full a connect waits:
/// the deadline covers that too.
#[test]
fn a_connect_to_a_full_queue_times_out_at_the_deadline() {
    let (config_home, _listener, _queued_connection) = full_queue();
    let client = HerdrSocketClient::new(config_home.socket_path());
    request(&client, PING_METHOD, &Map::new(), SHORT_TIMEOUT).assert_timed_out_at(SHORT_TIMEOUT);
}

/// A request closed while it waits to connect was closed, though its connect failed too.
#[test]
fn closing_the_client_fails_a_request_waiting_to_connect_as_closed() {
    let (config_home, listener, _queued_connection) = full_queue();
    let client = HerdrSocketClient::new(config_home.socket_path());
    let outcome = thread::scope(|scope| {
        let waiting = scope.spawn(|| request(&client, PING_METHOD, &Map::new(), LONG_TIMEOUT));
        thread::sleep(SHORT_TIMEOUT);
        client.close();
        // Refuses the connection that waits.
        drop(listener);
        waiting.join().unwrap()
    });
    assert_eq!(
        outcome.failure(),
        ("herdr: closed".to_string(), HerdrErrorCode::Closed)
    );
}

/// A herdr that reads a long request slowly makes room for a part of it within each write's wait:
/// the request is still out of time at its deadline.
#[test]
fn a_request_read_slowly_times_out_at_the_deadline() {
    let herdr = FakeHerdr::start(Behaviour::SilentAfterSlowRead {
        pause_before: Duration::ZERO,
        pause_between: 2 * SHORT_TIMEOUT / 5,
    });
    let client = HerdrSocketClient::new(herdr.socket_path());
    // Read whole at that pace, it would take over two seconds.
    let params = params_with_padding(4 * LARGE_REQUEST_PADDING_BYTES);
    request(&client, PING_METHOD, &params, SHORT_TIMEOUT).assert_timed_out_at(SHORT_TIMEOUT);
}

/// The time a request spends being sent is not given back to its reply.
#[test]
fn the_reply_waits_only_for_what_the_send_left_of_the_time() {
    let timeout = Duration::from_millis(800);
    let pause_before = timeout * 3 / 4;
    let herdr = FakeHerdr::start(Behaviour::SilentAfterSlowRead {
        pause_before,
        pause_between: Duration::ZERO,
    });
    let client = HerdrSocketClient::new(herdr.socket_path());
    let outcome = request(&client, PING_METHOD, &large_params(), timeout);
    assert_eq!(outcome.failure().1, HerdrErrorCode::Timeout);
    assert!(outcome.elapsed >= timeout, "took {:?}", outcome.elapsed);
    outcome.assert_sooner_than(pause_before + timeout);
}

/// No socket can be bound at a path longer than an address holds, so herdr is not there.
#[test]
fn a_path_too_long_for_a_socket_is_no_socket() {
    let long_path = PathBuf::from(format!("/{}", "a".repeat(150)));
    let client = HerdrSocketClient::new(long_path.clone());
    let outcome = request(&client, PING_METHOD, &Map::new(), LONG_TIMEOUT);
    let expected_text = format!("herdr: no socket at {}", long_path.display());
    assert_eq!(outcome.failure(), (expected_text, HerdrErrorCode::NoSocket));
}

/// A client holds no connection of a request that is over, however it ended.
#[test]
fn a_settled_request_leaves_no_connection_behind() {
    let herdr = answering_fake();
    let client = HerdrSocketClient::new(herdr.socket_path());
    for method in [PING_METHOD, PROCESS_INFO_METHOD, SNAPSHOT_METHOD] {
        let _ = request(&client, method, &Map::new(), LONG_TIMEOUT);
    }
    assert!(client.locked_connections().in_flight.is_empty());
}
