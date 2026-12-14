//! Watches held, counted by the caller that holds them (a bus's unique name). The detail watches,
//! the sessions watches and the checks watches each have a count of their own.

use std::collections::HashMap;

/// What a watch call did, for the caller to act on: whether the sampler is to be told, and what the
/// sender held before and after, so a first watch and a last unwatch can be told from the others.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WatchChange {
    /// Whether "any watch is held" changed, which is when the gjs service told the sampler
    /// (`setDetailWatched`), as the tests' double still does. Only the watch rows in
    /// `service/tests.rs` read it (a watch, an unwatch, a caller that vanishes, most of them
    /// mirroring `service-dbus.test.js`'s): the program's loop tells the sampler by level instead,
    /// whenever the count's sign differs from what the sampler last took
    /// (`tell_sampler_if_watched_changed`), so the rows keep the face's arithmetic equal to the
    /// double's.
    pub any_watch_changed: bool,
    /// Whether the sender holds a watch after the call.
    pub sender_has_watches: bool,
    /// Whether the sender held a watch before the call.
    pub sender_had_watches: bool,
}

/// The watches of one kind, by the sender's unique name; a sender holding none has no entry.
#[derive(Debug, Default)]
pub struct WatchCounts {
    count_by_sender: HashMap<String, u64>,
}

impl WatchCounts {
    /// Counts one more watch for a sender (`_addWatch`).
    pub fn add(&mut self, sender: &str) -> WatchChange {
        let state_before = self.state_of(sender);
        let senders_count = self.count_by_sender.entry(sender.to_string()).or_insert(0);
        *senders_count = senders_count.saturating_add(1);
        self.change_since(sender, state_before)
    }

    /// Counts one watch fewer for a sender (`_removeWatch`). A sender holding none is left alone:
    /// no change, and not an error.
    pub fn remove(&mut self, sender: &str) -> WatchChange {
        let state_before = self.state_of(sender);
        match self.count_by_sender.get_mut(sender) {
            Some(senders_count) if *senders_count > 1 => {
                *senders_count = senders_count.saturating_sub(1);
            }
            Some(_) => {
                self.count_by_sender.remove(sender);
            }
            None => {}
        }
        self.change_since(sender, state_before)
    }

    /// Forgets every watch of a sender whose connection closed (`_onSenderVanished`).
    pub fn drop_sender(&mut self, sender: &str) -> WatchChange {
        let state_before = self.state_of(sender);
        self.count_by_sender.remove(sender);
        self.change_since(sender, state_before)
    }

    /// Whether a sender holds a watch now.
    pub fn is_held_by(&self, sender: &str) -> bool {
        self.count_by_sender.contains_key(sender)
    }

    /// Watches held now, across every sender.
    pub fn total(&self) -> u64 {
        self.count_by_sender
            .values()
            .fold(0, |total, count| total.saturating_add(*count))
    }

    /// What is held before a call: whether any watch is, and whether this sender holds one.
    fn state_of(&self, sender: &str) -> WatchState {
        WatchState {
            is_any_watch_held: !self.count_by_sender.is_empty(),
            does_sender_hold_watch: self.is_held_by(sender),
        }
    }

    /// What a call changed, against what was held before it.
    fn change_since(&self, sender: &str, state_before: WatchState) -> WatchChange {
        let state_after = self.state_of(sender);
        WatchChange {
            any_watch_changed: state_before.is_any_watch_held != state_after.is_any_watch_held,
            sender_has_watches: state_after.does_sender_hold_watch,
            sender_had_watches: state_before.does_sender_hold_watch,
        }
    }
}

/// What the watch counts say at one moment.
#[derive(Debug, Clone, Copy)]
struct WatchState {
    is_any_watch_held: bool,
    does_sender_hold_watch: bool,
}
