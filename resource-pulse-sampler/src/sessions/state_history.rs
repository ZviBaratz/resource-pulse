//! An hour of each Claude session's state, a cell a minute, as a session row publishes it in its
//! `stateHistory`; a minute in which the session waited on you records blocked's letter, whatever
//! herdr's state. Ported from the extension's `lib/sessionStateHistory.js`.
//!
//! - A cell is the state at the minute's last sample: a sample in the same minute as a session's
//!   last cell overwrites that cell.
//! - A minute with no sample repeats the cell before it. So a sample n minutes after the last adds
//!   n - 1 repeats, then its own cell; a gap longer than the hour gives
//!   [`SESSION_STATE_HISTORY_CELLS`] - 1 repeats and the new cell.
//! - The wall clock set back (a sample's minute before the session's last cell) overwrites the last
//!   cell and adds nothing, so nothing already recorded moves.
//! - A session the sample does not hold is forgotten: a session closed and reopened later starts
//!   empty.
//! - A minute is wall-clock time, not monotonic, because the history is drawn against "now": the
//!   monotonic clock stops during a suspend.

use std::collections::HashMap;

use crate::constants::SESSION_STATE_HISTORY_CELLS;
use crate::insertion_ordered_map::InsertionOrderedMap;

/// Microseconds in a minute.
const MICROSECONDS_PER_MINUTE: f64 = 60e6;

/// A session's state, as a row's `state` and the sessions source's `counts` name it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionState {
    /// Claude is working.
    Working,
    /// It waits on you.
    Blocked,
    /// It is idle.
    Idle,
    /// It finished its turn.
    Done,
    /// herdr does not say, or says something not listed here.
    Unknown,
}

impl SessionState {
    /// Every state, in the order `SESSION_STATES` lists them.
    pub const ALL: [SessionState; 5] = [
        SessionState::Working,
        SessionState::Blocked,
        SessionState::Idle,
        SessionState::Done,
        SessionState::Unknown,
    ];

    /// The state's name, as the JSON writes it.
    pub fn name(self) -> &'static str {
        match self {
            SessionState::Working => "working",
            SessionState::Blocked => "blocked",
            SessionState::Idle => "idle",
            SessionState::Done => "done",
            SessionState::Unknown => "unknown",
        }
    }

    /// The state a name gives: the one of that name, unknown for a name not listed or none.
    pub fn from_name(name: Option<&str>) -> SessionState {
        SessionState::ALL
            .into_iter()
            .find(|state| Some(state.name()) == name)
            .unwrap_or(SessionState::Unknown)
    }

    /// The state's letter in a state history (`SESSION_STATE_HISTORY_LETTERS`).
    pub fn letter(self) -> char {
        match self {
            SessionState::Working => 'w',
            SessionState::Blocked => 'b',
            SessionState::Idle => 'i',
            SessionState::Done => 'd',
            SessionState::Unknown => 'u',
        }
    }
}

/// A wall-clock time's minute (`minuteIndexOfUsec`): whole minutes since the epoch, rounded down.
/// A time beyond what an `i64` of minutes holds is held to its ends, and one that is not a number
/// is minute 0. In the JavaScript a `NaN` minute adds a cell, and so does the sample after it,
/// whatever their minutes. No real clock comes near either.
pub fn minute_index_of_usec(usec: f64) -> i64 {
    // A float-to-integer cast saturates, and gives 0 for NaN.
    (usec / MICROSECONDS_PER_MINUTE).floor() as i64
}

/// One session's history so far: its cells, the oldest first, and the minute of the last.
#[derive(Debug, Clone, PartialEq, Eq)]
struct History {
    letters: String,
    last_minute_index: i64,
}

impl History {
    /// A history of one cell.
    fn first(minute_index: i64, letter: char) -> Self {
        Self {
            letters: letter.to_string(),
            last_minute_index: minute_index,
        }
    }

    /// The history with a sample at `minute_index` recorded (`historyWithSample`).
    fn with_sample(mut self, minute_index: i64, letter: char) -> Self {
        let last_letter = self.letters.pop();
        if minute_index <= self.last_minute_index {
            self.letters.push(letter);
            return self;
        }
        let Some(last_letter) = last_letter else {
            return Self::first(minute_index, letter);
        };
        self.letters.push(last_letter);
        let minutes_since_last = minute_index.saturating_sub(self.last_minute_index);
        let longest_repeat = SESSION_STATE_HISTORY_CELLS - 1;
        // Capped before anything is built, so a clock that jumped far ahead costs an hour of cells.
        let missed_minute_count = usize::try_from(minutes_since_last - 1)
            .unwrap_or(longest_repeat)
            .min(longest_repeat);
        self.letters
            .extend(std::iter::repeat_n(last_letter, missed_minute_count));
        self.letters.push(letter);
        let excess_cell_count = self
            .letters
            .len()
            .saturating_sub(SESSION_STATE_HISTORY_CELLS);
        self.letters.drain(..excess_cell_count);
        self.last_minute_index = minute_index;
        self
    }
}

/// Each session's state over the last hour, by session key.
#[derive(Debug, Clone, Default)]
pub struct SessionStateHistory {
    /// Each session's history by session key, in the order the sessions were first recorded.
    histories: Vec<(String, History)>,
}

impl SessionStateHistory {
    /// An empty history: no session yet.
    pub fn new() -> Self {
        Self::default()
    }

    /// Records one sample: each session's state at its minute (`record`). Sessions the sample does
    /// not hold are forgotten; a session kept keeps its place, and a new one comes after, in the
    /// sample's order.
    pub fn record(
        &mut self,
        minute_index: i64,
        state_by_session_key: &InsertionOrderedMap<SessionState>,
    ) {
        let mut kept_histories = HashMap::new();
        let mut kept_session_keys = Vec::new();
        for (session_key, history) in std::mem::take(&mut self.histories) {
            if state_by_session_key.get(&session_key).is_some() {
                kept_session_keys.push(session_key.clone());
                kept_histories.insert(session_key, history);
            }
        }
        let mut new_session_keys = Vec::new();
        for (session_key, state) in state_by_session_key.iter() {
            let letter = state.letter();
            let history = match kept_histories.remove(session_key) {
                Some(history) => history.with_sample(minute_index, letter),
                None => {
                    new_session_keys.push(session_key.to_string());
                    History::first(minute_index, letter)
                }
            };
            kept_histories.insert(session_key.to_string(), history);
        }
        for session_key in kept_session_keys.into_iter().chain(new_session_keys) {
            if let Some(history) = kept_histories.remove(&session_key) {
                self.histories.push((session_key, history));
            }
        }
    }

    /// Each session's cells, the oldest first, by session key, in the order the sessions were
    /// first recorded (`lettersBySessionKey`).
    pub fn letters_by_session_key(&self) -> impl Iterator<Item = (&str, &str)> {
        self.histories
            .iter()
            .map(|(session_key, history)| (session_key.as_str(), history.letters.as_str()))
    }

    /// One session's cells, the oldest first; `None` for a session not recorded.
    pub fn letters_of(&self, session_key: &str) -> Option<&str> {
        self.histories
            .iter()
            .find(|(recorded_key, _)| recorded_key == session_key)
            .map(|(_, history)| history.letters.as_str())
    }
}

#[cfg(test)]
mod tests;
