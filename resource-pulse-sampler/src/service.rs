//! The service's face without its bus: the part of the service that has no D-Bus in it (the tests'
//! `ResourcePulseServiceDouble`, in `gnome-shell/tests/serviceDouble.js`, does the same in gjs). It
//! numbers the publishes, remembers the real time of the latest one, writes the text of `Sample`
//! and of `GetState`, and holds the detail watches by sender ([`WatchCounts`]), which say when "any
//! watch held" changes: the sampler hears only changes. Exporting the object, answering calls and
//! following senders' names belong to the program.

use crate::history::RingBuffer;
use crate::payload::{sample_payload, state_payload, PublishedState};
use crate::pressure_history::PressureHistories;
use crate::sampler::{Publish, Sampler, Snapshot};
use crate::watch_counts::WatchCounts;

/// The service's bookkeeping, without a bus (the double's `_sequence`, `_latestSampledAtUsec`,
/// `_watchCountBySender` and `_serviceStartedAtUsec`, which were the gjs service's).
#[derive(Debug)]
pub struct ServiceFace {
    service_started_at_usec: u64,
    /// The sequence of the latest Sample numbered; 0 before the first.
    sequence: u64,
    /// Real time of the latest publish; `None` before the first.
    latest_sampled_at_usec: Option<u64>,
    /// The detail watches held, by sender.
    pub(crate) detail_watches: WatchCounts,
}

impl ServiceFace {
    /// A face for a service that started at `service_started_at_usec` (real time, microseconds),
    /// with no publish and no watch.
    pub fn new(service_started_at_usec: u64) -> ServiceFace {
        ServiceFace {
            service_started_at_usec,
            sequence: 0,
            latest_sampled_at_usec: None,
            detail_watches: WatchCounts::default(),
        }
    }

    /// Numbers a publish from 1 and returns the Sample's JSON (`_emitSample`), recording
    /// `real_usec` as the real time of the latest publish. The sequence moves on even if sending the
    /// text then fails, so a client sees the gap.
    pub fn next_sample(&mut self, publish: &Publish, real_usec: u64) -> String {
        self.sequence = self.sequence.saturating_add(1);
        self.latest_sampled_at_usec = Some(real_usec);
        sample_payload(publish, self.sequence, real_usec)
    }

    /// `GetState`'s JSON (`_buildStatePayload`): the sampler's latest snapshot and its histories,
    /// the start time, the real time of the latest publish and the current sequence.
    pub fn state_text(&self, sampler: &Sampler) -> String {
        self.state_text_from_parts(
            sampler.latest_snapshot(),
            sampler.cpu_history(),
            sampler.memory_history(),
            sampler.pressure_histories(),
        )
    }

    /// `GetState`'s JSON from the parts the sampler holds: what `state_text` writes, for a caller
    /// (a row) that has a snapshot and histories without a sampler.
    pub(crate) fn state_text_from_parts(
        &self,
        snapshot: Option<&Snapshot>,
        cpu_history: &RingBuffer,
        memory_history: &RingBuffer,
        pressure_histories: &PressureHistories,
    ) -> String {
        state_payload(&PublishedState {
            snapshot,
            cpu_history,
            memory_history,
            pressure_histories,
            service_started_at_usec: self.service_started_at_usec,
            latest_sampled_at_usec: self.latest_sampled_at_usec,
            sequence: self.sequence,
        })
    }
}

#[cfg(test)]
mod tests;
