//! The client of herdr's API socket (`HerdrSocketClient` in the extension's
//! `service/herdrSocket.js`), with blocking sockets: one connection for each request, and one
//! deadline over the whole of it, so a herdr that hangs, or answers a byte at a time, fails the
//! request instead of holding its caller. It starts no thread and no timer: each wait is a socket's
//! own timeout, set to the time that remains.

use std::io::{self, ErrorKind, Read, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde_json::{Map, Value};

use super::os_error_reason;
use super::unix_connect::connect_before;
use crate::constants::HERDR_REPLY_MAX_BYTES;
use crate::gio_texts;
use crate::sessions::herdr_protocol::{
    request_line, result_from_reply_line, HerdrErrorCode, HerdrFailure, LINE_TERMINATOR,
};
use crate::sessions::json_fields::ObjectFields;
use crate::sessions::ports::HerdrRequester;

/// Every request id this program sends is this prefix, the extension's client's, and a number never
/// used twice by the process.
const REQUEST_ID_PREFIX: &str = "cockpit:";
/// The most bytes asked of the socket per read: a desk's snapshot, about 90 KB, takes two.
const READ_CHUNK_BYTES: usize = 64 * 1024;
/// The most bytes given to the socket per write. The kernel splits a larger one into buffers, and
/// lets each wait the whole of the socket's timeout, so one write could outlast the deadline; with
/// the default send buffer (socket(7), `wmem_default`), this much is one buffer.
const WRITE_CHUNK_BYTES: usize = 16 * 1024;
/// The longest a reply is read to: the longest line, and the newline that ends it.
const REPLY_READ_LIMIT_BYTES: usize = HERDR_REPLY_MAX_BYTES + 1;

/// The number in the next request's id.
static NEXT_REQUEST_NUMBER: AtomicU64 = AtomicU64::new(1);

/// When a request must be over: `timeout` after `started_at`.
pub(super) struct Deadline {
    started_at: Instant,
    timeout: Duration,
}

impl Deadline {
    /// The deadline of a request that starts now and may take `timeout`.
    pub(super) fn after(timeout: Duration) -> Deadline {
        Deadline {
            started_at: Instant::now(),
            timeout,
        }
    }

    /// The time that remains, never zero; the request's failure once none does.
    pub(super) fn remaining(&self) -> Result<Duration, HerdrFailure> {
        let remaining = self.timeout.saturating_sub(self.started_at.elapsed());
        if remaining.is_zero() {
            let timeout_ms = self.timeout.as_millis();
            return Err(HerdrFailure::new(
                HerdrErrorCode::Timeout,
                format!("timed out after {timeout_ms} ms"),
            ));
        }
        Ok(remaining)
    }
}

/// Whether a socket call ended without an outcome, by its timeout or a signal: the deadline says
/// whether to make it again.
pub(super) fn is_wait_over(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
    )
}

/// The connections of the requests in flight, and whether the client is closed.
#[derive(Default)]
struct ClientConnections {
    is_closed: bool,
    in_flight: Vec<Arc<UnixStream>>,
}

/// A client of herdr's API socket. Requests may be made from several threads at once, each on its
/// own connection, and [`HerdrSocketClient::close`] from any.
pub struct HerdrSocketClient {
    socket_path: PathBuf,
    connections: Mutex<ClientConnections>,
}

impl HerdrSocketClient {
    /// A client of the socket at `socket_path`
    /// ([`herdr_socket_path`](crate::sessions::herdr_protocol::herdr_socket_path) of the config
    /// home). It opens nothing yet: each request connects on its own.
    pub fn new(socket_path: PathBuf) -> HerdrSocketClient {
        HerdrSocketClient {
            socket_path,
            connections: Mutex::default(),
        }
    }

    /// Fails every request in flight as [`HerdrErrorCode::Closed`], and every later one without
    /// connecting. Safe to call again. A request still waiting to connect, which only a herdr that
    /// accepts no connection makes it do, fails so once its connect ends, at its deadline at the
    /// latest.
    pub fn close(&self) {
        let mut connections = self.locked_connections();
        connections.is_closed = true;
        for connection in &connections.in_flight {
            // The peer may have closed it already, and then there is nothing left to end.
            let _ = connection.shutdown(Shutdown::Both);
        }
    }

    /// The connections, locked. No code that holds the lock can panic, so a poisoned one still
    /// holds a whole value.
    fn locked_connections(&self) -> MutexGuard<'_, ClientConnections> {
        self.connections
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Fails as [`HerdrErrorCode::Closed`] once the client is closed.
    fn check_open(&self) -> Result<(), HerdrFailure> {
        if self.locked_connections().is_closed {
            Err(closed_failure())
        } else {
            Ok(())
        }
    }

    /// Takes a connection in among those [`HerdrSocketClient::close`] ends, until what this
    /// returns is dropped.
    fn register(&self, connection: UnixStream) -> Result<InFlightConnection<'_>, HerdrFailure> {
        let connection = Arc::new(connection);
        let mut connections = self.locked_connections();
        if connections.is_closed {
            return Err(closed_failure());
        }
        connections.in_flight.push(Arc::clone(&connection));
        Ok(InFlightConnection {
            client: self,
            connection,
        })
    }
}

impl HerdrRequester for HerdrSocketClient {
    /// See [`HerdrRequester::request`]. The connection is closed by the time this returns.
    fn request<Reply: ObjectFields>(
        &self,
        method: &str,
        params: &Map<String, Value>,
        timeout: Duration,
    ) -> Result<Reply, HerdrFailure> {
        self.check_open()?;
        let request_number = NEXT_REQUEST_NUMBER.fetch_add(1, Ordering::Relaxed);
        let request_id = format!("{REQUEST_ID_PREFIX}{request_number}");
        let request_line = request_line(&request_id, method, params)?;
        let deadline = Deadline::after(timeout);
        let connected = connect_before(&self.socket_path, &deadline);
        // However the connect ended, a client closed meanwhile is what failed the request.
        self.check_open()?;
        let connection = self.register(connected?)?;
        let reply_line = send_request_line(&connection.connection, &request_line, &deadline)
            .and_then(|()| read_reply_line(&connection.connection, &deadline));
        drop(connection);
        // A connection that close() ended reads as one herdr ended: the client says which it was.
        self.check_open()?;
        result_from_reply_line(&reply_line?, &request_id)
    }
}

/// A connection of a request in flight, which its client ends when it is closed; taken out of the
/// client, and closed, when dropped.
struct InFlightConnection<'client> {
    client: &'client HerdrSocketClient,
    connection: Arc<UnixStream>,
}

impl Drop for InFlightConnection<'_> {
    fn drop(&mut self) {
        self.client
            .locked_connections()
            .in_flight
            .retain(|in_flight| !Arc::ptr_eq(in_flight, &self.connection));
    }
}

/// The failure of a request abandoned by, or made after, [`HerdrSocketClient::close`].
fn closed_failure() -> HerdrFailure {
    HerdrFailure::new(HerdrErrorCode::Closed, "closed")
}

/// Writes the whole request line, in as many writes as it takes.
fn send_request_line(
    mut connection: &UnixStream,
    request_line: &str,
    deadline: &Deadline,
) -> Result<(), HerdrFailure> {
    let mut unsent_bytes = request_line.as_bytes();
    while !unsent_bytes.is_empty() {
        let remaining = deadline.remaining()?;
        let next_bytes = unsent_bytes
            .get(..WRITE_CHUNK_BYTES)
            .unwrap_or(unsent_bytes);
        let sent = connection
            .set_write_timeout(Some(remaining))
            .and_then(|()| connection.write(next_bytes));
        match sent {
            Ok(sent_byte_count) => {
                unsent_bytes = unsent_bytes.get(sent_byte_count..).unwrap_or_default();
            }
            Err(error) if is_wait_over(&error) => {}
            Err(error) => {
                let reason = gio_texts::socket_send_failure(&os_error_reason(&error));
                return Err(HerdrFailure::new(
                    HerdrErrorCode::ConnectRefused,
                    format!("cannot send the request: {reason}"),
                ));
            }
        }
    }
    Ok(())
}

/// Reads herdr's one reply line, without its newline, or everything before the end of the stream if
/// herdr closed without one. A line longer than [`HERDR_REPLY_MAX_BYTES`] fails as soon as the cap
/// is passed, with no wait for its newline or the end, and no more than the cap and one byte of it
/// is ever held.
fn read_reply_line(
    mut connection: &UnixStream,
    deadline: &Deadline,
) -> Result<Vec<u8>, HerdrFailure> {
    let mut reply = Vec::new();
    while reply.len() < REPLY_READ_LIMIT_BYTES {
        let remaining = deadline.remaining()?;
        let held_byte_count = reply.len();
        let chunk_byte_count = READ_CHUNK_BYTES.min(REPLY_READ_LIMIT_BYTES - held_byte_count);
        reply.resize(held_byte_count + chunk_byte_count, 0);
        let free_space = reply.get_mut(held_byte_count..).unwrap_or_default();
        let read = connection
            .set_read_timeout(Some(remaining))
            .and_then(|()| connection.read(free_space));
        let read_byte_count = match read {
            Ok(0) => {
                reply.truncate(held_byte_count);
                return whole_reply_at_end_of_stream(reply);
            }
            Ok(read_byte_count) => read_byte_count,
            Err(error) if is_wait_over(&error) => 0,
            Err(error) => return Err(read_failure(&error)),
        };
        reply.truncate(held_byte_count + read_byte_count);
        let new_bytes = reply.get(held_byte_count..).unwrap_or_default();
        let newline_index = new_bytes
            .iter()
            .position(|&byte| char::from(byte) == LINE_TERMINATOR);
        if let Some(newline_index) = newline_index {
            // Anything after the newline is not part of the reply; herdr sends nothing more.
            reply.truncate(held_byte_count + newline_index);
            return Ok(reply);
        }
    }
    Err(HerdrFailure::new(
        HerdrErrorCode::Malformed,
        "reply too large",
    ))
}

/// What a reply is once herdr closed the connection with no newline sent.
fn whole_reply_at_end_of_stream(reply: Vec<u8>) -> Result<Vec<u8>, HerdrFailure> {
    if reply.is_empty() {
        return Err(HerdrFailure::new(
            HerdrErrorCode::Malformed,
            "connection closed before a reply",
        ));
    }
    Ok(reply)
}

/// The failure of a reply that could not be read.
fn read_failure(error: &io::Error) -> HerdrFailure {
    let reason = gio_texts::socket_receive_failure(&os_error_reason(error));
    HerdrFailure::new(
        HerdrErrorCode::Malformed,
        format!("cannot read the reply: {reason}"),
    )
}

#[cfg(test)]
mod tests;
