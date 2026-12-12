//! A fake herdr on a unix socket in a temporary config home. It speaks herdr's framing as measured
//! on herdr 0.9.1: it answers only a request line that ends in a newline and holds a string `id`, a
//! string `method` and an object `params`, with one reply line, and then closes. A request it
//! cannot read gets an `invalid_request` error with an empty id, as herdr's does. So a client that
//! does not speak herdr's protocol fails these rows.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use std::{env, fs, process};

use serde_json::{json, Map, Value};

use crate::sessions::herdr_protocol::herdr_socket_path;

/// How long a row waits for something the fake is about to see.
const WAIT_LIMIT: Duration = Duration::from_secs(5);
/// How often it looks.
const POLL_INTERVAL: Duration = Duration::from_millis(2);

/// How much of a request a slow fake reads at a time.
const SLOW_READ_BYTES: usize = 32 * 1024;

/// The number in the next config home's name.
static NEXT_CONFIG_HOME_NUMBER: AtomicUsize = AtomicUsize::new(0);

/// A temporary config home holding an empty `herdr` directory, removed on drop.
pub(super) struct FakeConfigHome(PathBuf);

impl FakeConfigHome {
    /// A fresh one. Its name is short: a socket's whole path has room for 107 bytes.
    pub(super) fn new() -> FakeConfigHome {
        let number = NEXT_CONFIG_HOME_NUMBER.fetch_add(1, Ordering::Relaxed);
        let path = env::temp_dir().join(format!("rp-herdr-{}-{number}", process::id()));
        let config_home = FakeConfigHome(path);
        fs::create_dir_all(config_home.socket_path().parent().unwrap()).unwrap();
        config_home
    }

    /// Where the client looks for herdr's socket in it.
    pub(super) fn socket_path(&self) -> PathBuf {
        herdr_socket_path(&self.0)
    }
}

impl Drop for FakeConfigHome {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// How a fake answers a connection.
pub(super) enum Behaviour {
    /// Answers as herdr does, from the methods it knows.
    Answers {
        results_by_method: HashMap<String, Value>,
        errors_by_method: HashMap<String, Value>,
    },
    /// Sends the line this gives for the request's id, and a newline, whatever was asked.
    Replies(fn(&str) -> Vec<u8>),
    /// Answers with a result, a few bytes at a time.
    RepliesInPieces {
        result: Value,
        piece_byte_count: usize,
        pause: Duration,
    },
    /// Reads the request and never answers.
    Silent,
    /// Waits, then reads the request, pausing after each [`SLOW_READ_BYTES`] of it, and never
    /// answers.
    SilentAfterSlowRead {
        pause_before: Duration,
        pause_between: Duration,
    },
    /// Reads the request and closes without answering.
    ClosesWithoutReply,
    /// Sends this many bytes and no newline, then holds the connection open.
    StreamsWithoutEnd { byte_count: usize },
    /// Closes each connection at once, reading nothing: a client still writing finds it broken.
    ClosesOnAccept,
    /// Closes each connection with its request unread, all but a byte: the kernel then resets it.
    ClosesWithRequestUnread,
}

impl Behaviour {
    /// Answers the methods of `results` and `errors`, and knows no other.
    pub(super) fn answering(results: &[(&str, Value)], errors: &[(&str, Value)]) -> Behaviour {
        let by_method = |answers: &[(&str, Value)]| {
            answers
                .iter()
                .map(|(method, answer)| (method.to_string(), answer.clone()))
                .collect()
        };
        Behaviour::Answers {
            results_by_method: by_method(results),
            errors_by_method: by_method(errors),
        }
    }
}

/// What the fake saw.
#[derive(Default)]
struct Seen {
    request_lines: Mutex<Vec<String>>,
    connection_count: AtomicUsize,
    /// Connections the client closed while the fake still held them open.
    client_closed_count: AtomicUsize,
}

/// A fake herdr that listens until dropped.
pub(super) struct FakeHerdr {
    config_home: FakeConfigHome,
    seen: Arc<Seen>,
    is_stopping: Arc<AtomicBool>,
    accepting_thread: Option<JoinHandle<()>>,
}

impl FakeHerdr {
    /// Starts one, each connection answered on a thread of its own.
    pub(super) fn start(behaviour: Behaviour) -> FakeHerdr {
        let config_home = FakeConfigHome::new();
        let listener = UnixListener::bind(config_home.socket_path()).unwrap();
        let seen = Arc::new(Seen::default());
        let is_stopping = Arc::new(AtomicBool::new(false));
        let accepting_thread = thread::spawn({
            let (seen, is_stopping) = (Arc::clone(&seen), Arc::clone(&is_stopping));
            move || accept_connections(&listener, &Arc::new(behaviour), &seen, &is_stopping)
        });
        FakeHerdr {
            config_home,
            seen,
            is_stopping,
            accepting_thread: Some(accepting_thread),
        }
    }

    /// Where it listens.
    pub(super) fn socket_path(&self) -> PathBuf {
        self.config_home.socket_path()
    }

    /// Each request line it read, without its newline.
    pub(super) fn received_lines(&self) -> Vec<String> {
        self.seen.request_lines.lock().unwrap().clone()
    }

    /// How many connections it accepted.
    pub(super) fn connection_count(&self) -> usize {
        self.seen.connection_count.load(Ordering::SeqCst)
    }

    /// Waits until it has read a request.
    pub(super) fn wait_for_request(&self) {
        wait_until("a request", || !self.received_lines().is_empty());
    }

    /// Waits until a client has closed a connection it held open.
    pub(super) fn wait_for_client_to_close(&self) {
        wait_until("the client's close", || {
            self.seen.client_closed_count.load(Ordering::SeqCst) > 0
        });
    }
}

impl Drop for FakeHerdr {
    /// Ends the accepting thread, by a connection that wakes it.
    fn drop(&mut self) {
        self.is_stopping.store(true, Ordering::SeqCst);
        let _ = UnixStream::connect(self.socket_path());
        if let Some(accepting_thread) = self.accepting_thread.take() {
            let _ = accepting_thread.join();
        }
    }
}

/// Waits until `is_met`; panics, naming what was awaited, when it is not in time.
fn wait_until(awaited: &str, is_met: impl Fn() -> bool) {
    let started_at = Instant::now();
    while !is_met() {
        assert!(started_at.elapsed() < WAIT_LIMIT, "{awaited} never came");
        thread::sleep(POLL_INTERVAL);
    }
}

/// Accepts connections until the fake stops.
fn accept_connections(
    listener: &UnixListener,
    behaviour: &Arc<Behaviour>,
    seen: &Arc<Seen>,
    is_stopping: &AtomicBool,
) {
    for connection in listener.incoming() {
        if is_stopping.load(Ordering::SeqCst) {
            return;
        }
        seen.connection_count.fetch_add(1, Ordering::SeqCst);
        let (behaviour, seen) = (Arc::clone(behaviour), Arc::clone(seen));
        thread::spawn(move || serve_connection(connection.unwrap(), &behaviour, &seen));
    }
}

/// Serves one connection, which closes as this returns. A write that fails is the client's having
/// closed first, which the row itself judges.
fn serve_connection(mut connection: UnixStream, behaviour: &Behaviour, seen: &Seen) {
    match behaviour {
        Behaviour::ClosesOnAccept => return,
        Behaviour::ClosesWithRequestUnread => {
            let _ = connection.read_exact(&mut [0]);
            return;
        }
        Behaviour::SilentAfterSlowRead {
            pause_before,
            pause_between,
        } => {
            thread::sleep(*pause_before);
            let mut piece = vec![0; SLOW_READ_BYTES];
            // Ends when the client closes.
            while connection.read(&mut piece).is_ok_and(|count| count > 0) {
                thread::sleep(*pause_between);
            }
            return;
        }
        _ => {}
    }
    let mut lines = BufReader::new(connection.try_clone().unwrap());
    let mut request_line = String::new();
    let _ = lines.read_line(&mut request_line);
    let Some(request_line) = request_line.strip_suffix('\n') else {
        return;
    };
    seen.request_lines
        .lock()
        .unwrap()
        .push(request_line.to_string());
    match behaviour {
        Behaviour::Answers {
            results_by_method,
            errors_by_method,
        } => {
            let reply = herdr_reply_to(request_line, results_by_method, errors_by_method);
            let _ = connection.write_all(format!("{reply}\n").as_bytes());
        }
        Behaviour::Replies(reply_line) => {
            let mut reply = reply_line(&request_id_of(request_line));
            reply.push(b'\n');
            let _ = connection.write_all(&reply);
        }
        Behaviour::RepliesInPieces {
            result,
            piece_byte_count,
            pause,
        } => {
            let reply = json!({"id": request_id_of(request_line), "result": result});
            for piece in format!("{reply}\n").as_bytes().chunks(*piece_byte_count) {
                if connection.write_all(piece).is_err() {
                    return;
                }
                thread::sleep(*pause);
            }
        }
        Behaviour::Silent => hold_until_client_closes(&mut lines, seen),
        Behaviour::StreamsWithoutEnd { byte_count } => {
            let _ = connection.write_all(&vec![b'x'; *byte_count]);
            hold_until_client_closes(&mut lines, seen);
        }
        Behaviour::ClosesWithoutReply
        | Behaviour::ClosesOnAccept
        | Behaviour::ClosesWithRequestUnread
        | Behaviour::SilentAfterSlowRead { .. } => {}
    }
}

/// Holds a connection open until the client closes it, and counts that close. A client that closes
/// with a reply unread resets the connection, which ends the read too.
fn hold_until_client_closes(lines: &mut BufReader<UnixStream>, seen: &Seen) {
    let _ = lines.read_to_end(&mut Vec::new());
    seen.client_closed_count.fetch_add(1, Ordering::SeqCst);
}

/// The id of a request line.
fn request_id_of(request_line: &str) -> String {
    let request: Value = serde_json::from_str(request_line).unwrap();
    request["id"].as_str().unwrap().to_string()
}

/// herdr's reply to a request line, given the methods this fake knows.
fn herdr_reply_to(
    request_line: &str,
    results_by_method: &HashMap<String, Value>,
    errors_by_method: &HashMap<String, Value>,
) -> Value {
    let unreadable = |reason: String| {
        let message = format!("invalid request: {reason}");
        json!({"id": "", "error": {"code": "invalid_request", "message": message}})
    };
    let request: Map<String, Value> = match serde_json::from_str(request_line) {
        Ok(request) => request,
        Err(error) => return unreadable(error.to_string()),
    };
    let text_field = |name: &str| request.get(name).and_then(Value::as_str);
    let Some(request_id) = text_field("id") else {
        return unreadable("missing or non-string field `id`".to_string());
    };
    let Some(method) = text_field("method") else {
        return unreadable("missing or non-string field `method`".to_string());
    };
    if !request.get("params").is_some_and(Value::is_object) {
        return unreadable("missing or non-object field `params`".to_string());
    }
    if let Some(error) = errors_by_method.get(method) {
        return json!({"id": request_id, "error": error});
    }
    match results_by_method.get(method) {
        Some(result) => json!({"id": request_id, "result": result}),
        None => unreadable(format!("unknown variant `{method}`")),
    }
}
