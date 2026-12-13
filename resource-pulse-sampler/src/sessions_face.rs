//! The sessions' face without their bus (the tests' `SessionsServiceDouble`, in
//! `gnome-shell/tests/sessionsDouble.js`, does the same in gjs): it keeps the latest sessions, says
//! whether a sample changed them, writes the text of `GetSessions` and of `SessionsChanged`, and
//! counts the sessions watches by sender. Answering calls and sending signals belong to the
//! program.

use crate::constants::SESSIONS_PROTOCOL_VERSION;
use crate::json_text::{push_integer, push_null, ObjectWriter};
use crate::sessions::sessions_json::text_without_sample_time;
use crate::watch_counts::WatchCounts;

/// The sessions as their clients are to know them.
#[derive(Debug)]
pub struct SessionsFace {
    service_started_at_usec: u64,
    /// Real time of the latest `SessionsChanged`; `None` before the first.
    latest_published_at_usec: Option<u64>,
    /// The latest sample's source, as its JSON text; `None` before the first.
    latest_source_text: Option<String>,
    /// The sessions watches held, by sender.
    pub(crate) watches: WatchCounts,
}

/// A `SessionsChanged` to send.
#[derive(Debug, PartialEq, Eq)]
pub struct SessionsChange {
    /// The JSON it carries.
    pub payload_text: String,
    /// The real time in it.
    pub published_at_usec: u64,
}

impl SessionsFace {
    /// A face for a service that started at `service_started_at_usec` (real time, microseconds),
    /// with no sample and no watch.
    pub fn new(service_started_at_usec: u64) -> SessionsFace {
        SessionsFace {
            service_started_at_usec,
            latest_published_at_usec: None,
            latest_source_text: None,
            watches: WatchCounts::default(),
        }
    }

    /// `GetSessions`' JSON (`buildSessionsStatePayload`): the start time, the real time of the
    /// latest `SessionsChanged`, and the latest source.
    pub fn state_text(&self) -> String {
        let mut text = String::new();
        let mut object = ObjectWriter::open(&mut text);
        object.key("protocol");
        push_integer(object.text, SESSIONS_PROTOCOL_VERSION);
        object.key("serviceStartedAtUsec");
        push_integer(object.text, self.service_started_at_usec);
        object.key("latestPublishedAtUsec");
        match self.latest_published_at_usec {
            Some(published_at_usec) => push_integer(object.text, published_at_usec),
            None => push_null(object.text),
        }
        object.key("sessions");
        match &self.latest_source_text {
            Some(source_text) => object.text.push_str(source_text),
            None => push_null(object.text),
        }
        object.close();
        text
    }

    /// Takes a sample's source, by its JSON text, at the real time `published_at_usec`. Returns the
    /// `SessionsChanged` to send then, or `None` when nothing but the time of the sample differs
    /// from the one before.
    pub fn take_source_text(
        &mut self,
        source_text: String,
        published_at_usec: u64,
    ) -> Option<SessionsChange> {
        let is_changed = self
            .latest_source_text
            .as_deref()
            .is_none_or(|latest_text| {
                text_without_sample_time(latest_text) != text_without_sample_time(&source_text)
            });
        if !is_changed {
            self.latest_source_text = Some(source_text);
            return None;
        }
        Some(self.replace_source_text(source_text, published_at_usec))
    }

    /// Takes a source, by its JSON text, at the real time `published_at_usec`, its caller having
    /// found that it changed the sessions (a fixture compares its own). Returns the
    /// `SessionsChanged` to send then.
    pub fn replace_source_text(
        &mut self,
        source_text: String,
        published_at_usec: u64,
    ) -> SessionsChange {
        let change = SessionsChange {
            payload_text: changed_payload(&source_text, published_at_usec),
            published_at_usec,
        };
        self.latest_source_text = Some(source_text);
        change
    }

    /// Records that the `SessionsChanged` of this real time was sent.
    pub fn record_published(&mut self, published_at_usec: u64) {
        self.latest_published_at_usec = Some(published_at_usec);
    }
}

/// `SessionsChanged`'s JSON (`buildSessionsChangedPayload`): the real time it is sent, and the
/// source.
fn changed_payload(source_text: &str, published_at_usec: u64) -> String {
    let mut text = String::new();
    let mut object = ObjectWriter::open(&mut text);
    object.key("publishedAtUsec");
    push_integer(object.text, published_at_usec);
    object.key("sessions");
    object.text.push_str(source_text);
    object.close();
    text
}

#[cfg(test)]
mod tests;
