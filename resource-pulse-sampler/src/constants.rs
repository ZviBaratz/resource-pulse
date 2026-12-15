//! The sampler's constants, in two groups.
//!
//! The first group is what both languages hold: each is named as `lib/constants.js`,
//! `lib/protocol.js`, `lib/cockpitProtocol.js`, `lib/sessionsProtocol.js` or `lib/checksProtocol.js`
//! names it, `--print-constants` prints it, and the state table's `sampler-constants.js` rows compare
//! each one with the JavaScript, so neither side can change one alone. One of them,
//! `HERDR_REPLY_MAX_BYTES`, has a value of its own in each language, and its row holds both. The
//! second group is the sampler's own: no JavaScript reads them, so they are neither printed nor
//! compared, and this module is their only definition.

// What both languages hold.

/// Seconds between CPU, memory and pressure samples.
pub const SAMPLE_INTERVAL_SECONDS: u64 = 2;
/// Seconds between per-app scans while a detail watch is held.
pub const APP_SCAN_INTERVAL_SECONDS: u64 = 20;
/// Samples kept for the card's history.
pub const CARD_HISTORY_SAMPLES: u64 = 150;
/// Pressure percentages at which the meter's bands change.
pub const PRESSURE_BAND_THRESHOLDS_PERCENT: [u64; 3] = [10, 25, 50];
/// Microseconds before a repeated error is logged again.
pub const ERROR_LOG_REPEAT_INTERVAL_USEC: u64 = 600_000_000;
/// Prefix of every line the service logs.
pub const LOG_PREFIX: &str = "resource-pulse:";

/// Version of the D-Bus protocol the Sample and GetState payloads follow.
pub const PROTOCOL_VERSION: u64 = 1;
/// The service's well-known bus name.
pub const RESOURCE_PULSE_BUS_NAME: &str = "io.github.zvibaratz.ResourcePulse1";
/// The service's interface name (the same as its bus name).
pub const RESOURCE_PULSE_INTERFACE_NAME: &str = RESOURCE_PULSE_BUS_NAME;
/// The service's object path.
pub const RESOURCE_PULSE_OBJECT_PATH: &str = "/io/github/zvibaratz/ResourcePulse1";
/// Method that returns the whole state.
pub const GET_STATE_METHOD_NAME: &str = "GetState";
/// Method that starts a detail watch.
pub const WATCH_DETAIL_METHOD_NAME: &str = "WatchDetail";
/// Method that ends a detail watch.
pub const UNWATCH_DETAIL_METHOD_NAME: &str = "UnwatchDetail";
/// Signal that carries each sample.
pub const SAMPLE_SIGNAL_NAME: &str = "Sample";
/// Version of the JSON the sessions interface's payloads follow (`lib/sessionsProtocol.js`, as the
/// six after it).
pub const SESSIONS_PROTOCOL_VERSION: u64 = 1;
/// The interface the sessions are served on, beside the program's own, on the same object.
pub const SESSIONS_INTERFACE_NAME: &str = "io.github.zvibaratz.ResourcePulse.Sessions1";
/// Method that returns the sessions as they are now.
pub const GET_SESSIONS_METHOD_NAME: &str = "GetSessions";
/// Method that starts a sessions watch.
pub const WATCH_SESSIONS_METHOD_NAME: &str = "WatchSessions";
/// Method that ends a sessions watch.
pub const UNWATCH_SESSIONS_METHOD_NAME: &str = "UnwatchSessions";
/// Method that brings a session's herdr pane to the front.
pub const SESSIONS_FOCUS_SESSION_METHOD_NAME: &str = "FocusSession";
/// Signal that carries the sessions when they changed.
pub const SESSIONS_CHANGED_SIGNAL_NAME: &str = "SessionsChanged";
/// Version of the JSON the checks interface's payloads follow (`lib/checksProtocol.js`, as the seven
/// after it).
pub const CHECKS_PROTOCOL_VERSION: u64 = 1;
/// The interface the machine's checks queue is served on, beside the program's own, on the same
/// object.
pub const CHECKS_INTERFACE_NAME: &str = "io.github.zvibaratz.ResourcePulse.Checks1";
/// Method that returns the checks as they are now.
pub const GET_CHECKS_METHOD_NAME: &str = "GetChecks";
/// Method that starts a checks watch.
pub const WATCH_CHECKS_METHOD_NAME: &str = "WatchChecks";
/// Method that ends a checks watch.
pub const UNWATCH_CHECKS_METHOD_NAME: &str = "UnwatchChecks";
/// Signal that carries the checks when they changed.
pub const CHECKS_CHANGED_SIGNAL_NAME: &str = "ChecksChanged";
/// The most characters (code points) of a check's label; a longer one is cut, its last character
/// the cut mark.
pub const CHECKS_LABEL_MAX_CHARS: usize = COCKPIT_NAME_MAX_CHARS;
/// The most characters (code points) of the gate's own sentence for what holds the queue.
pub const CHECKS_REASON_MAX_CHARS: usize = 300;
/// What a check's label or the gate's reason that was cut ends with.
pub const CUT_MARK: char = '…';
/// The most waiting checks listed, the first in the gate's order; the waiting count counts them all.
pub const CHECKS_WAITING_MOST_LISTED: usize = 40;
/// The most other machines listed, the first by their file's name.
pub const CHECKS_MACHINES_MOST_LISTED: usize = 8;
/// The most jobs listed for one machine, the earliest started first.
pub const CHECKS_MACHINE_JOBS_MOST_LISTED: usize = 16;
/// How many minutes the queue's last hour holds, a letter a minute.
pub const CHECKS_HOUR_CELLS: u64 = 60;
/// The hour's letters, one a minute.
pub const CHECKS_HOUR_LETTERS: ChecksHourLetters = ChecksHourLetters {
    quiet: '.',
    ran: 'r',
    ended: 'e',
};
/// How many minutes a session row's state history holds at most: an hour
/// (`lib/cockpitProtocol.js`).
pub const SESSION_STATE_HISTORY_CELLS: usize = 60;
/// The longest name a session row publishes, in characters (code points) (`lib/constants.js`, as the
/// three after it).
pub const COCKPIT_NAME_MAX_CHARS: usize = 64;
/// What a session row publishes in place of a name or a text it may not show.
pub const COCKPIT_REDACTED_NAME: &str = "—";
/// The longest herdr workspace or pane id a session row publishes, in characters.
pub const COCKPIT_ID_MAX_CHARS: usize = 128;
/// The longest row id published, in characters: a workspace id, a colon and a pane id.
pub const COCKPIT_SESSION_ID_MAX_CHARS: usize = 2 * COCKPIT_ID_MAX_CHARS + 1;
/// Seconds between samples of the sessions while a client watches them.
pub const SESSIONS_WATCHED_INTERVAL_SECONDS: u64 = 10;
/// Seconds between samples of the sessions while none does.
pub const SESSIONS_UNWATCHED_INTERVAL_SECONDS: u64 = 60;
/// How many times longer both are while the machine runs on battery.
pub const BATTERY_CADENCE_MULTIPLIER: u64 = 3;
/// herdr's API socket's path under the user's config home (`XDG_CONFIG_HOME`).
pub const HERDR_SOCKET_RELATIVE_PATH: &str = "herdr/herdr.sock";
/// Milliseconds herdr has to answer one request: connect, send and the reply together.
pub const HERDR_REQUEST_TIMEOUT_MS: u64 = 2000;
/// Milliseconds herdr has to answer each of the two requests that focus a session (its workspace,
/// then its pane): short enough that both fit under the client's [`DBUS_CALL_TIMEOUT_MS`].
pub const HERDR_FOCUS_REQUEST_TIMEOUT_MS: u64 = 750;
/// Milliseconds left, after the two focus requests and under [`DBUS_CALL_TIMEOUT_MS`], for the scan
/// for the window to raise and the bus's round trips.
pub const FOCUS_SESSION_REPLY_MARGIN_MS: u64 = 400;
/// Most processes of one chain of parents followed from a herdr client to its terminal's window.
pub const PROCESS_ANCESTOR_MAX_DEPTH: usize = 16;
/// Most pids of windows that may show herdr a `FocusSession` reply carries.
pub const FOCUS_WINDOW_PID_CANDIDATES_MAX: usize = 64;
/// Milliseconds the extension waits for any D-Bus reply.
pub const DBUS_CALL_TIMEOUT_MS: u64 = 2000;
/// Most UTF-16 code units of herdr's own error text a failure's message carries; the rest is cut.
pub const HERDR_ERROR_MESSAGE_MAX_CHARS: usize = 200;
/// Longest reply line, in bytes, the herdr client reads; a longer one fails the request as soon as
/// the cap is passed. The one value the two languages hold differently, on purpose: the cockpit
/// service takes 8 MiB, and this program's unit is held to 16 MiB (`MemoryHigh`), which such a reply
/// and what is read of it could reach. A snapshot of a desk of 42 sessions is about 90 KB.
pub const HERDR_REPLY_MAX_BYTES: usize = 1024 * 1024;
/// Fragments of the paths that may be listed and stat'ed but never opened: a path holding one is
/// refused before it is opened ([`crate::sessions::stat_only_paths`]).
pub const STAT_ONLY_PATH_FRAGMENTS: [&str; 3] = ["/.aws/", "/.ssh/", "/.credentials"];

// The sampler's own.

/// Seconds between per-app scans with no detail watch held: a baseline, so a reveal never starts
/// from nothing.
pub const APP_SCAN_UNWATCHED_INTERVAL_SECONDS: u64 = 60;
/// Percentage points CPU busy must rise above its value at the last scan to set off a burst scan.
pub const BURST_CPU_RISE_POINTS: u64 = 15;
/// Ticks after a watch-start or burst scan during which no burst scan may start.
pub const BURST_COOLDOWN_TICKS: u64 = 2;
/// Ticks after a watch-start or burst scan during which a watch starting does not scan at once.
pub const REVEAL_SCAN_COOLDOWN_TICKS: u64 = 2;
/// Shortest window, in seconds, a CPU ranking may cover. Over less, a scan ranks noise: a watch
/// start that soon after the last scan does not scan (the client already has that ranking), and a
/// warm-up due that soon waits a tick.
pub const MIN_CPU_RANKING_WINDOW_SECONDS: u64 = 1;
/// Unit suffixes of the cgroup leaves the app scan leaves out. Such units (mounts, sockets, swap,
/// automounts, paths, timers, devices) never host an app process, and skipping them is the scan's
/// main cost lever: on a typical laptop they were 64 of 171 leaves.
pub const APP_SCAN_SKIPPED_UNIT_SUFFIXES: [&str; 7] = [
    ".mount",
    ".socket",
    ".swap",
    ".automount",
    ".path",
    ".timer",
    ".device",
];
/// `memory.current` above which an app scan also reads a cgroup's `memory.stat` to subtract its
/// page cache (64 MiB). A leaf at or under it ranks by `memory.current` as it is: too small to top
/// the ranking, so not worth a third read.
pub const APP_MEMORY_STAT_MIN_BYTES: u64 = 64 * 1024 * 1024;
/// A CPU whose capacity is at least this fraction of the maximum is a performance core.
pub const PERFORMANCE_CAPACITY_RATIO: f64 = 0.9;
/// Name of the CPU-only pseudo-entry for the root cgroup's CPU no scanned parent slice accounts
/// for.
pub const KERNEL_LABEL: &str = "kernel";
/// Name of the CPU-only pseudo-entry for units that started and ended between two scans.
pub const SHORT_JOBS_LABEL: &str = "short jobs";
/// Display names for service units whose own name reads badly, as (unit name without its suffix,
/// display name).
pub const UNIT_DISPLAY_ALIASES: [(&str, &str); 2] = [
    ("herdr-server", "herdr agents"),
    ("org.gnome.Shell", "GNOME Shell"),
];
/// Most apps the sampler publishes in each app ranking (by CPU, by memory). The cockpit's apps card draws
/// the first `APPS_CARD_ROW_LIMIT` of each (`lib/constants.js`).
pub const APP_RANKING_LENGTH: u64 = 10;

/// Renders a list of numbers as compact JSON.
fn json_number_list(numbers: &[u64]) -> String {
    let rendered: Vec<String> = numbers.iter().map(u64::to_string).collect();
    format!("[{}]", rendered.join(","))
}

/// Renders a list of plain texts (no quote, backslash or control character) as compact JSON.
fn json_text_list(texts: &[&str]) -> String {
    let rendered: Vec<String> = texts.iter().map(|text| format!("\"{text}\"")).collect();
    format!("[{}]", rendered.join(","))
}

/// The letters of the queue's last hour, one a minute (`CHECKS_HOUR_LETTERS`'s keys).
pub struct ChecksHourLetters {
    /// A minute in which nothing ran.
    pub quiet: char,
    /// A minute in which a check ran and none ended.
    pub ran: char,
    /// A minute in which a check ended.
    pub ended: char,
}

/// The hour's letters as `CHECKS_HOUR_LETTERS` is written in compact JSON: an object of the three,
/// in the JavaScript's key order.
fn checks_hour_letters_json() -> String {
    let letter_entries = [
        ("quiet", CHECKS_HOUR_LETTERS.quiet),
        ("ran", CHECKS_HOUR_LETTERS.ran),
        ("ended", CHECKS_HOUR_LETTERS.ended),
    ]
    .map(|(key, letter)| format!("\"{key}\":\"{letter}\""));
    format!("{{{}}}", letter_entries.join(","))
}

/// One `NAME=value` line per constant both languages hold, for `--print-constants`: a scalar and a
/// string as they are, a list as compact JSON.
pub fn constant_lines() -> Vec<String> {
    vec![
        format!("SAMPLE_INTERVAL_SECONDS={SAMPLE_INTERVAL_SECONDS}"),
        format!("APP_SCAN_INTERVAL_SECONDS={APP_SCAN_INTERVAL_SECONDS}"),
        format!("CARD_HISTORY_SAMPLES={CARD_HISTORY_SAMPLES}"),
        format!(
            "PRESSURE_BAND_THRESHOLDS_PERCENT={}",
            json_number_list(&PRESSURE_BAND_THRESHOLDS_PERCENT)
        ),
        format!("ERROR_LOG_REPEAT_INTERVAL_USEC={ERROR_LOG_REPEAT_INTERVAL_USEC}"),
        format!("LOG_PREFIX={LOG_PREFIX}"),
        format!("PROTOCOL_VERSION={PROTOCOL_VERSION}"),
        format!("RESOURCE_PULSE_BUS_NAME={RESOURCE_PULSE_BUS_NAME}"),
        format!("RESOURCE_PULSE_INTERFACE_NAME={RESOURCE_PULSE_INTERFACE_NAME}"),
        format!("RESOURCE_PULSE_OBJECT_PATH={RESOURCE_PULSE_OBJECT_PATH}"),
        format!("GET_STATE_METHOD_NAME={GET_STATE_METHOD_NAME}"),
        format!("WATCH_DETAIL_METHOD_NAME={WATCH_DETAIL_METHOD_NAME}"),
        format!("UNWATCH_DETAIL_METHOD_NAME={UNWATCH_DETAIL_METHOD_NAME}"),
        format!("SAMPLE_SIGNAL_NAME={SAMPLE_SIGNAL_NAME}"),
        format!("SESSIONS_PROTOCOL_VERSION={SESSIONS_PROTOCOL_VERSION}"),
        format!("SESSIONS_INTERFACE_NAME={SESSIONS_INTERFACE_NAME}"),
        format!("GET_SESSIONS_METHOD_NAME={GET_SESSIONS_METHOD_NAME}"),
        format!("WATCH_SESSIONS_METHOD_NAME={WATCH_SESSIONS_METHOD_NAME}"),
        format!("UNWATCH_SESSIONS_METHOD_NAME={UNWATCH_SESSIONS_METHOD_NAME}"),
        format!("SESSIONS_FOCUS_SESSION_METHOD_NAME={SESSIONS_FOCUS_SESSION_METHOD_NAME}"),
        format!("SESSIONS_CHANGED_SIGNAL_NAME={SESSIONS_CHANGED_SIGNAL_NAME}"),
        format!("CHECKS_PROTOCOL_VERSION={CHECKS_PROTOCOL_VERSION}"),
        format!("CHECKS_INTERFACE_NAME={CHECKS_INTERFACE_NAME}"),
        format!("GET_CHECKS_METHOD_NAME={GET_CHECKS_METHOD_NAME}"),
        format!("WATCH_CHECKS_METHOD_NAME={WATCH_CHECKS_METHOD_NAME}"),
        format!("UNWATCH_CHECKS_METHOD_NAME={UNWATCH_CHECKS_METHOD_NAME}"),
        format!("CHECKS_CHANGED_SIGNAL_NAME={CHECKS_CHANGED_SIGNAL_NAME}"),
        format!("CHECKS_LABEL_MAX_CHARS={CHECKS_LABEL_MAX_CHARS}"),
        format!("CHECKS_REASON_MAX_CHARS={CHECKS_REASON_MAX_CHARS}"),
        format!("CUT_MARK={CUT_MARK}"),
        format!("CHECKS_WAITING_MOST_LISTED={CHECKS_WAITING_MOST_LISTED}"),
        format!("CHECKS_MACHINES_MOST_LISTED={CHECKS_MACHINES_MOST_LISTED}"),
        format!("CHECKS_MACHINE_JOBS_MOST_LISTED={CHECKS_MACHINE_JOBS_MOST_LISTED}"),
        format!("CHECKS_HOUR_CELLS={CHECKS_HOUR_CELLS}"),
        format!("CHECKS_HOUR_LETTERS={}", checks_hour_letters_json()),
        format!("SESSION_STATE_HISTORY_CELLS={SESSION_STATE_HISTORY_CELLS}"),
        format!("COCKPIT_NAME_MAX_CHARS={COCKPIT_NAME_MAX_CHARS}"),
        format!("COCKPIT_REDACTED_NAME={COCKPIT_REDACTED_NAME}"),
        format!("COCKPIT_ID_MAX_CHARS={COCKPIT_ID_MAX_CHARS}"),
        format!("COCKPIT_SESSION_ID_MAX_CHARS={COCKPIT_SESSION_ID_MAX_CHARS}"),
        format!("SESSIONS_WATCHED_INTERVAL_SECONDS={SESSIONS_WATCHED_INTERVAL_SECONDS}"),
        format!("SESSIONS_UNWATCHED_INTERVAL_SECONDS={SESSIONS_UNWATCHED_INTERVAL_SECONDS}"),
        format!("BATTERY_CADENCE_MULTIPLIER={BATTERY_CADENCE_MULTIPLIER}"),
        format!("HERDR_SOCKET_RELATIVE_PATH={HERDR_SOCKET_RELATIVE_PATH}"),
        format!("HERDR_REQUEST_TIMEOUT_MS={HERDR_REQUEST_TIMEOUT_MS}"),
        format!("HERDR_FOCUS_REQUEST_TIMEOUT_MS={HERDR_FOCUS_REQUEST_TIMEOUT_MS}"),
        format!("FOCUS_SESSION_REPLY_MARGIN_MS={FOCUS_SESSION_REPLY_MARGIN_MS}"),
        format!("PROCESS_ANCESTOR_MAX_DEPTH={PROCESS_ANCESTOR_MAX_DEPTH}"),
        format!("FOCUS_WINDOW_PID_CANDIDATES_MAX={FOCUS_WINDOW_PID_CANDIDATES_MAX}"),
        format!("DBUS_CALL_TIMEOUT_MS={DBUS_CALL_TIMEOUT_MS}"),
        format!("HERDR_ERROR_MESSAGE_MAX_CHARS={HERDR_ERROR_MESSAGE_MAX_CHARS}"),
        format!("HERDR_REPLY_MAX_BYTES={HERDR_REPLY_MAX_BYTES}"),
        format!(
            "STAT_ONLY_PATH_FRAGMENTS={}",
            json_text_list(&STAT_ONLY_PATH_FRAGMENTS)
        ),
    ]
}

#[cfg(test)]
mod tests;
