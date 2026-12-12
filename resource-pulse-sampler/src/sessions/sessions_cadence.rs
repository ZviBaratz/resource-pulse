//! When the sessions are sampled: on some of the program's own ticks, so that they need no timer.
//! Ported from the cockpit service's scheduler (`service/cockpitSources.js`), whose source has a
//! timeout of its own instead.
//!
//! A turn is told by the slots of the tick grid (`tick_schedule.rs`), which follow the monotonic
//! clock, and not by a count of the ticks run: after a stall, the ticks that were skipped have
//! passed for the sessions too.

use crate::constants::{
    BATTERY_CADENCE_MULTIPLIER, SAMPLE_INTERVAL_SECONDS, SESSIONS_UNWATCHED_INTERVAL_SECONDS,
    SESSIONS_WATCHED_INTERVAL_SECONDS,
};

/// On which ticks the sessions have a turn.
#[derive(Debug)]
pub struct SessionsCadence {
    is_watched: bool,
    /// What the power supplies said at the latest turn that was not skipped: a change of power takes effect at the next.
    is_on_battery: bool,
    /// The grid slot of the latest turn, a skipped one included; `None` while the next tick is a
    /// turn, whatever its slot.
    last_turn_slot: Option<u64>,
}

impl SessionsCadence {
    /// A cadence whose first turn is the next tick.
    pub fn new(is_watched: bool) -> SessionsCadence {
        SessionsCadence {
            is_watched,
            is_on_battery: false,
            last_turn_slot: None,
        }
    }

    /// Takes whether any client watches the sessions. Becoming watched makes the next tick a turn,
    /// so that a watcher sees fresh rows; no longer being watched lengthens the
    /// wait, and leaves a turn already owed.
    pub fn set_watched(&mut self, is_watched: bool) {
        if is_watched && !self.is_watched {
            self.last_turn_slot = None;
        }
        self.is_watched = is_watched;
    }

    /// Whether the tick of this grid slot is a turn.
    pub fn is_turn_due(&self, tick_slot: u64) -> bool {
        self.last_turn_slot.is_none_or(|last_turn_slot| {
            tick_slot.saturating_sub(last_turn_slot) >= self.interval_ticks()
        })
    }

    /// Records the turn of this tick, and the power it found. Returns the seconds to the turn after
    /// it at the shipped pace, which the sample taken now publishes.
    pub fn start_turn(&mut self, tick_slot: u64, is_on_battery: bool) -> u64 {
        self.last_turn_slot = Some(tick_slot);
        self.is_on_battery = is_on_battery;
        self.interval_seconds()
    }

    /// Passes over the turn of this tick, which gives no sample. One that becoming watched made is
    /// owed still, and comes at the next tick: a watcher is not to wait an interval for it.
    pub fn skip_turn(&mut self, tick_slot: u64) {
        if self.last_turn_slot.is_some() {
            self.last_turn_slot = Some(tick_slot);
        }
    }

    /// The seconds between two turns as things stand, at the shipped pace.
    fn interval_seconds(&self) -> u64 {
        let mains_interval_seconds = if self.is_watched {
            SESSIONS_WATCHED_INTERVAL_SECONDS
        } else {
            SESSIONS_UNWATCHED_INTERVAL_SECONDS
        };
        if self.is_on_battery {
            mains_interval_seconds * BATTERY_CADENCE_MULTIPLIER
        } else {
            mains_interval_seconds
        }
    }

    /// The ticks between two turns as things stand.
    fn interval_ticks(&self) -> u64 {
        self.interval_seconds() / SAMPLE_INTERVAL_SECONDS
    }
}

#[cfg(test)]
mod tests;
