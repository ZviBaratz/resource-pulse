// What the sampler (resource-pulse-sampler/) and the extension say to each other about the Claude Code sessions on the
// session bus: io.github.zvibaratz.ResourcePulse.Sessions1, served under the sampler's own bus name
// (io.github.zvibaratz.ResourcePulse1) on its own object (/io/github/zvibaratz/ResourcePulse1), beside ResourcePulse1.
// The names, the interface, and the JSON in its strings. Pure: no Gio and no Shell import, so the extension and the
// tests' double load it, and it runs under plain gjs.
//
// The sessions object is the very object Cockpit1 sends as its sessions source, and a FocusSession reply is Cockpit1's
// reply: each has one reader, lib/cockpitProtocol.js's parseSessionsSource and parseFocusSessionReply, so a session row
// reads the same whichever service sent it. The builders here run the sessions object through that reader before they
// stringify, so the secrets allowlist of lib/cockpitProtocol.js holds on this interface too: a field no reader lists
// never leaves the service.
//
// Version skew is the normal state, as in lib/protocol.js, and wider here: a sampler from before Sessions1 serves no
// part of it, and the bus refuses each of its calls with one of SESSIONS_REFUSAL_ERROR_NAMES, which a client reads as
// "this sampler serves no sessions", never as a fault. Within Sessions1 the JSON is additive only, and the parsers are
// the reader's half of that promise:
// - a field the reader does not know is ignored, at any depth;
// - a field that is missing, or not of its type, is null for that field alone, and the sessions object reads as
//   lib/cockpitProtocol.js's parseSessionsSource reads it (its own rules for its rows);
// - text that is not JSON, or JSON that is not an object, parses to null as a whole.
// A breaking change needs a new interface, Sessions2, served beside this one.
import {countOrNull, finiteNumberOrNull, parseJsonObject} from './jsonFields.js';
import {parseSessionsSource} from './cockpitProtocol.js';
import {RESOURCE_PULSE_BUS_NAME, RESOURCE_PULSE_OBJECT_PATH} from './protocol.js';

/** The `protocol` field of GetSessions's JSON. Within Sessions1 it stays 1: changes there are additive. */
export const SESSIONS_PROTOCOL_VERSION = 1;
/** The D-Bus interface the sampler serves the sessions on. */
export const SESSIONS_INTERFACE_NAME = 'io.github.zvibaratz.ResourcePulse.Sessions1';
/** The well-known session bus name that serves it: the sampler's own, so no new name is owned for it. */
export const SESSIONS_BUS_NAME = RESOURCE_PULSE_BUS_NAME;
/** Where it is served: the sampler's one object, which also carries ResourcePulse1. */
export const SESSIONS_OBJECT_PATH = RESOURCE_PULSE_OBJECT_PATH;
/** The method a client calls for the sessions as they are now. */
export const GET_SESSIONS_METHOD_NAME = 'GetSessions';
/** The method a client calls while something that draws the sessions is seen. */
export const WATCH_SESSIONS_METHOD_NAME = 'WatchSessions';
/** The method that ends one WatchSessions. */
export const UNWATCH_SESSIONS_METHOD_NAME = 'UnwatchSessions';
/** The method a click on a session row calls, to bring that session's herdr pane to the front. */
export const SESSIONS_FOCUS_SESSION_METHOD_NAME = 'FocusSession';
/** The signal the sampler sends when the sessions object changed, never on a timer with nothing new. */
export const SESSIONS_CHANGED_SIGNAL_NAME = 'SessionsChanged';
/** The SessionsChanged signal's parameters as a GLib.Variant type: one string, the changed JSON. */
export const SESSIONS_CHANGED_SIGNAL_SIGNATURE = '(s)';
/**
 * The D-Bus errors a sampler from before Sessions1 answers each of its calls with: UnknownMethod, with "No such
 * interface" in its text, as the sampler answers a call to any interface it does not serve, and UnknownInterface, which
 * a GDBus server answers for an interface its object does not have. Each means "no Sessions1 here", never a fault; any
 * other failure is one.
 */
export const SESSIONS_REFUSAL_ERROR_NAMES = Object.freeze([
    'org.freedesktop.DBus.Error.UnknownMethod',
    'org.freedesktop.DBus.Error.UnknownInterface',
]);
/**
 * The interface, for Gio.DBusExportedObject.wrapJSObject on a serving side (the tests' double); the extension's client
 * (samplerSessionsClient.js, on serviceLink.js) calls and subscribes by the names above:
 * - GetSessions() → s: the sessions JSON (buildSessionsStatePayload);
 * - WatchSessions() and UnwatchSessions(): a caller holds a watch while something that draws the sessions is seen; the
 *   sampler counts them per caller and drops a caller's watches when its name vanishes;
 * - FocusSession(s sessionId) → s: the reply JSON (lib/cockpitProtocol.js buildFocusSessionReply), its error a code
 *   from COCKPIT_FOCUS_ERROR_CODES;
 * - SessionsChanged(s): the changed JSON (buildSessionsChangedPayload), once per change of the sessions object.
 */
export const SESSIONS_INTERFACE_XML = `<node>
  <interface name="${SESSIONS_INTERFACE_NAME}">
    <method name="${GET_SESSIONS_METHOD_NAME}">
      <arg name="sessions" type="s" direction="out"/>
    </method>
    <method name="${WATCH_SESSIONS_METHOD_NAME}"/>
    <method name="${UNWATCH_SESSIONS_METHOD_NAME}"/>
    <method name="${SESSIONS_FOCUS_SESSION_METHOD_NAME}">
      <arg name="sessionId" type="s" direction="in"/>
      <arg name="reply" type="s" direction="out"/>
    </method>
    <signal name="${SESSIONS_CHANGED_SIGNAL_NAME}">
      <arg name="changed" type="s"/>
    </signal>
  </interface>
</node>`;

/**
 * @typedef {object} SessionsState
 * @property {number|null} serviceStartedAtUsec - Real time the sampler started, in microseconds.
 * @property {number|null} latestPublishedAtUsec - Real time of the latest SessionsChanged, in microseconds; null before
 *     the first.
 * @property {object|null} sessions - The sessions object, as lib/cockpitProtocol.js parseSessionsSource reads it; null
 *     before the sampler's first sessions sample.
 */

/**
 * The JSON GetSessions returns: everything a client needs to draw the sessions from scratch. The sessions object goes
 * through its reader first, so a field no reader lists is not written.
 *
 * The top-level numbers (protocol and the two times) are written before the sessions on purpose, as
 * lib/cockpitProtocol.js buildCockpitStatePayload writes them before its sources: a reader of gdbus's text that looks
 * for them with a pattern reads the part before "sessions" only, so a field of the same name nested in a row is never
 * mistaken for one of them.
 *
 * @param {object} state - The sampler's state.
 * @param {number} state.serviceStartedAtUsec - Real time the sampler started, in microseconds.
 * @param {number|null} state.latestPublishedAtUsec - Real time of the latest SessionsChanged, in microseconds; null
 *     before the first.
 * @param {object|null} state.sessions - The latest sessions object; null before the first sample.
 * @returns {string} The JSON, with `protocol` set to SESSIONS_PROTOCOL_VERSION.
 */
export function buildSessionsStatePayload(state) {
    return JSON.stringify({protocol: SESSIONS_PROTOCOL_VERSION, ...readSessionsState(state)});
}

/**
 * The JSON of one SessionsChanged signal: the sessions object that changed, through its reader first, so a field no
 * reader lists is not written.
 *
 * @param {object} changed - One change.
 * @param {number} changed.publishedAtUsec - Real time of the publish, in microseconds.
 * @param {object|null} changed.sessions - The new sessions object.
 * @returns {string} The JSON, its fields in the order publishedAtUsec, sessions.
 */
export function buildSessionsChangedPayload(changed) {
    return JSON.stringify(readSessionsChanged(changed));
}

/**
 * Reads GetSessions's JSON, skew-tolerantly (see the file header).
 *
 * @param {*} text - The JSON text.
 * @returns {({protocol: number|null} & SessionsState)|null} The state, or null for text that is not a JSON object.
 */
export function parseSessionsStatePayload(text) {
    const payload = parseJsonObject(text);
    if (payload === null)
        return null;
    return {protocol: countOrNull(payload.protocol), ...readSessionsState(payload)};
}

/**
 * Reads a SessionsChanged signal's JSON, skew-tolerantly (see the file header).
 *
 * @param {*} text - The JSON text.
 * @returns {{publishedAtUsec: number|null, sessions: object|null}|null} The change, or null for text that is not a
 *     JSON object. `sessions` is null when the JSON carries none, or none its reader accepts.
 */
export function parseSessionsChangedPayload(text) {
    const payload = parseJsonObject(text);
    return payload === null ? null : readSessionsChanged(payload);
}

/**
 * Reads the fields GetSessions's JSON and the state the builder is given share, so both go through the same readers.
 *
 * @param {object} state - The state to read: a parsed payload, or the sampler's state.
 * @returns {SessionsState} Every field of its type or null.
 */
function readSessionsState(state) {
    return {
        serviceStartedAtUsec: finiteNumberOrNull(state.serviceStartedAtUsec),
        latestPublishedAtUsec: finiteNumberOrNull(state.latestPublishedAtUsec),
        sessions: parseSessionsSource(state.sessions),
    };
}

/**
 * Reads the fields a SessionsChanged's JSON and the change the builder is given share.
 *
 * @param {object} changed - The change to read: a parsed payload, or the sampler's change.
 * @returns {{publishedAtUsec: number|null, sessions: object|null}} Every field of its type or null.
 */
function readSessionsChanged(changed) {
    return {
        publishedAtUsec: finiteNumberOrNull(changed.publishedAtUsec),
        sessions: parseSessionsSource(changed.sessions),
    };
}
