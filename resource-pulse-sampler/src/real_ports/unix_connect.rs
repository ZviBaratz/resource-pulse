//! Connecting to herdr's unix socket by a deadline. The standard library's connect takes no
//! timeout, and a unix connect does wait: while a program that listens and no longer accepts, as a
//! hung herdr does, has a full queue of connections. The kernel bounds that wait by the socket's
//! send timeout (socket(7), `SO_SNDTIMEO`), which has to be set before the connect.

use std::ffi::c_int;
use std::io;
use std::mem::{self, offset_of};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::net::UnixStream;
use std::path::Path;

use super::herdr_client::{is_wait_over, Deadline};
use super::os_error_reason;
use crate::gio_texts;
use crate::sessions::herdr_protocol::{HerdrErrorCode, HerdrFailure};

/// A unix socket's address, and how many bytes of it count.
struct UnixAddress {
    address: libc::sockaddr_un,
    byte_count: libc::socklen_t,
}

/// Connects to the socket at `socket_path`, waiting until `deadline` at most.
///
/// Fails with [`HerdrErrorCode::NoSocket`] when nothing is at the path, with
/// [`HerdrErrorCode::Timeout`] at the deadline, and with [`HerdrErrorCode::ConnectRefused`] for
/// anything else.
pub(super) fn connect_before(
    socket_path: &Path,
    deadline: &Deadline,
) -> Result<UnixStream, HerdrFailure> {
    // No socket can be bound at a path an address cannot hold, so nothing is there.
    let unix_address =
        unix_address_of(socket_path).ok_or_else(|| no_socket_failure(socket_path))?;
    let connection = new_unix_socket().map_err(|error| connect_failure(socket_path, &error))?;
    loop {
        let remaining = deadline.remaining()?;
        let connected = connection
            .set_write_timeout(Some(remaining))
            .and_then(|()| connect_once(&connection, &unix_address));
        match connected {
            Ok(()) => return Ok(connection),
            Err(error) if is_wait_over(&error) => {}
            Err(error) => return Err(connect_failure(socket_path, &error)),
        }
    }
}

/// The address of `socket_path`; `None` for a path too long for one, or holding a NUL byte, which
/// would end it early.
fn unix_address_of(socket_path: &Path) -> Option<UnixAddress> {
    let path_bytes = socket_path.as_os_str().as_bytes();
    // SAFETY: a sockaddr_un is integers alone, for which all zeroes is a valid value.
    let mut address: libc::sockaddr_un = unsafe { mem::zeroed() };
    address.sun_family = libc::AF_UNIX as libc::sa_family_t;
    // One byte is kept for the NUL that ends the path.
    let has_room = path_bytes.len() < address.sun_path.len();
    if !has_room || path_bytes.contains(&0) {
        return None;
    }
    for (address_byte, &path_byte) in address.sun_path.iter_mut().zip(path_bytes) {
        *address_byte = path_byte as libc::c_char;
    }
    let byte_count = offset_of!(libc::sockaddr_un, sun_path) + path_bytes.len() + 1;
    Some(UnixAddress {
        address,
        byte_count: libc::socklen_t::try_from(byte_count).ok()?,
    })
}

/// A new unix stream socket, connected to nothing, which no program this one starts inherits.
fn new_unix_socket() -> io::Result<UnixStream> {
    // SAFETY: socket takes no pointer; its result is checked below.
    let descriptor: c_int =
        unsafe { libc::socket(libc::AF_UNIX, libc::SOCK_STREAM | libc::SOCK_CLOEXEC, 0) };
    if descriptor < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the descriptor was just opened, and nothing else holds it or will close it.
    let owned_descriptor = unsafe { OwnedFd::from_raw_fd(descriptor) };
    Ok(UnixStream::from(owned_descriptor))
}

/// One connect(2): refused, interrupted or timed out, the socket is as it was and can connect again.
fn connect_once(connection: &UnixStream, unix_address: &UnixAddress) -> io::Result<()> {
    let address_pointer: *const libc::sockaddr_un = &unix_address.address;
    // SAFETY: the descriptor is open for as long as `connection` is borrowed, and the pointer is to
    // a sockaddr_un of at least `byte_count` bytes, borrowed for the whole call, which only reads it.
    let status = unsafe {
        libc::connect(
            connection.as_raw_fd(),
            address_pointer.cast::<libc::sockaddr>(),
            unix_address.byte_count,
        )
    };
    if status == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

/// The failure of a path nothing is at.
fn no_socket_failure(socket_path: &Path) -> HerdrFailure {
    HerdrFailure::new(
        HerdrErrorCode::NoSocket,
        format!("no socket at {}", socket_path.display()),
    )
}

/// The failure a connect's error is, other than a wait that ended.
fn connect_failure(socket_path: &Path, error: &io::Error) -> HerdrFailure {
    if error.raw_os_error() == Some(libc::ENOENT) {
        return no_socket_failure(socket_path);
    }
    let reason = gio_texts::socket_connect_failure(&os_error_reason(error));
    HerdrFailure::new(
        HerdrErrorCode::ConnectRefused,
        format!("cannot connect to {}: {reason}", socket_path.display()),
    )
}
