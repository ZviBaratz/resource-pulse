//! The checks' face without their bus (the tests' `ChecksServiceDouble`, in
//! `gnome-shell/tests/checksDouble.js`, does the same in gjs): it keeps the checks read last, says
//! whether a new reading changed them by the extension's own rule (`isSameChecks`), writes the
//! text of `GetChecks` and of `ChecksChanged`, and counts the checks watches by sender. Reading the
//! gate, answering calls and sending signals belong to the program.

use crate::checks::published_checks::PublishedChecks;
use crate::checks::published_checks_text::push_published_checks;
use crate::checks::same_checks::is_same_checks;
use crate::constants::CHECKS_PROTOCOL_VERSION;
use crate::json_text::{push_integer, push_null, ObjectWriter};
use crate::watch_counts::WatchCounts;

/// The checks as their clients are to know them.
#[derive(Debug)]
pub struct ChecksFace {
    service_started_at_usec: u64,
    /// Real time of the latest `ChecksChanged`; `None` before the first.
    latest_published_at_usec: Option<u64>,
    /// The checks read last; `None` before any read, as for checks that could not be read.
    checks_read_last: Option<PublishedChecks>,
    /// The checks watches held, by sender.
    pub(crate) watches: WatchCounts,
}

/// A `ChecksChanged` to send.
#[derive(Debug, PartialEq, Eq)]
pub struct ChecksChange {
    /// The JSON it carries.
    pub payload_text: String,
    /// The real time in it.
    pub published_at_usec: u64,
}

impl ChecksFace {
    /// A face for a service that started at `service_started_at_usec` (real time, microseconds),
    /// with nothing read and no watch.
    pub fn new(service_started_at_usec: u64) -> ChecksFace {
        ChecksFace {
            service_started_at_usec,
            latest_published_at_usec: None,
            checks_read_last: None,
            watches: WatchCounts::default(),
        }
    }

    /// Whether any checks watch is held.
    pub fn is_watched(&self) -> bool {
        self.watches.total() > 0
    }

    /// `GetChecks`' JSON (`buildChecksStatePayload`): the protocol, the start time, the real time of
    /// the latest `ChecksChanged`, and the checks read last.
    pub fn state_text(&self) -> String {
        let mut text = String::new();
        let mut object = ObjectWriter::open(&mut text);
        object.key("protocol");
        push_integer(object.text, CHECKS_PROTOCOL_VERSION);
        object.key("serviceStartedAtUsec");
        push_integer(object.text, self.service_started_at_usec);
        object.key("latestPublishedAtUsec");
        match self.latest_published_at_usec {
            Some(published_at_usec) => push_integer(object.text, published_at_usec),
            None => push_null(object.text),
        }
        object.key("checks");
        push_published_checks(object.text, self.checks_read_last.as_ref());
        object.close();
        text
    }

    /// Keeps a reading as the checks read last, sending nothing: the first watch's, a `GetChecks`'
    /// while none is held, and a fixture's at the start.
    pub fn keep_reading(&mut self, checks: Option<PublishedChecks>) {
        self.checks_read_last = checks;
    }

    /// Takes a tick's reading at the real time `published_at_usec`, and keeps it as the checks
    /// read last. Returns the `ChecksChanged` to send then, or `None` when only time has passed
    /// since the checks read before (`isSameChecks`).
    pub fn take_reading(
        &mut self,
        checks: Option<PublishedChecks>,
        published_at_usec: u64,
    ) -> Option<ChecksChange> {
        let is_same = is_same_checks(self.checks_read_last.as_ref(), checks.as_ref());
        self.checks_read_last = checks;
        if is_same {
            return None;
        }
        Some(ChecksChange {
            payload_text: changed_payload(self.checks_read_last.as_ref(), published_at_usec),
            published_at_usec,
        })
    }

    /// Records that the `ChecksChanged` of this real time was sent.
    pub fn record_published(&mut self, published_at_usec: u64) {
        self.latest_published_at_usec = Some(published_at_usec);
    }
}

/// `ChecksChanged`'s JSON (`buildChecksChangedPayload`): the real time it is sent, and the checks.
fn changed_payload(checks: Option<&PublishedChecks>, published_at_usec: u64) -> String {
    let mut text = String::new();
    let mut object = ObjectWriter::open(&mut text);
    object.key("publishedAtUsec");
    push_integer(object.text, published_at_usec);
    object.key("checks");
    push_published_checks(object.text, checks);
    object.close();
    text
}

#[cfg(test)]
mod tests;
