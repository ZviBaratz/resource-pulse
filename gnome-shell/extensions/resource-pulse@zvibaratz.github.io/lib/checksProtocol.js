// What the sampler (resource-pulse-sampler/) and the extension say to each other about the machine's checks queue on
// the session bus: io.github.zvibaratz.ResourcePulse.Checks1, served under the sampler's own bus name
// (io.github.zvibaratz.ResourcePulse1) on its own object (/io/github/zvibaratz/ResourcePulse1), beside ResourcePulse1.
// The checks are the calls of checks-gate (https://github.com/ZviBaratz/checks-gate), which runs a machine's heavy
// checks one after another; the sampler reads the gate's files, and nobody here does. The names, the interface, and
// the JSON in its strings. Pure: no Gio and no Shell import, so the extension and the tests' double load it, and it
// runs under plain gjs.
//
// Version skew is the normal state, as in lib/sessionsProtocol.js: a sampler from before Checks1 serves no part of it,
// and the bus refuses each of its calls with one of CHECKS_REFUSAL_ERROR_NAMES, which a client reads as "no checks
// here", never as a fault. Within Checks1 the JSON is additive only, and the readers are the reader's half of that
// promise:
// - a field the reader does not know is ignored, at any depth;
// - a field that is missing, or not of its type, is null for that field alone; a list that is missing, or not a list,
//   is empty, and an entry of one that is not an object is left out;
// - text that is not JSON, or JSON that is not an object, parses to null as a whole.
// The builders run the checks through the same readers before they stringify, so a field no reader lists never leaves
// the service. Every label, session name and sentence of the gate's goes through lib/nameGuard.js on both sides: a
// label or a sentence is guarded whole, then cut to its limit. A breaking change needs a new interface, Checks2, served
// beside this one.
//
// The checks are those of one queue: the gate on the sampler's own machine. A reader that does not know of other
// machines draws every entry of `running`, `waiting` and `latest`, and every minute of `hour`, as that queue's, so what
// runs elsewhere comes in a list of its own, never among these: `machines`, one entry for each other machine the gate
// keeps a file for (its `machines/` folder, kept by the gate's link to that machine), with what runs there. A reader
// that knows nothing of `machines` ignores it. A machine's figures are sent coarse (its load a whole number, its free
// memory in whole GiB) and its time of last answer only once it has stopped answering, so a machine that answers with
// nothing new changes nothing that has to be sent.
//
// A message carries no age: it carries when each check arrived or started, when nothing has run since and the minute
// its hour was read in, so the passing of time alone changes nothing that has to be sent (lib/checksHour.js's
// isSameChecks), and whoever draws the checks works the ages out (lib/checksTileWords.js).
import {
    booleanOrNull, countOrNull, enumOrNull, finiteNumberOrNull, isPlainObject, nonNegativeNumberOrNull, parseJsonObject,
} from './jsonFields.js';
import {guardDisplayName, guardFreeText} from './nameGuard.js';
import {COCKPIT_NAME_MAX_CHARS, COCKPIT_REDACTED_NAME, COCKPIT_SESSION_ID_MAX_CHARS} from './constants.js';
import {RESOURCE_PULSE_BUS_NAME, RESOURCE_PULSE_OBJECT_PATH} from './protocol.js';
import {SESSIONS_REFUSAL_ERROR_NAMES} from './sessionsProtocol.js';

/** The `protocol` field of GetChecks's JSON. Within Checks1 it stays 1: changes there are additive. */
export const CHECKS_PROTOCOL_VERSION = 1;
/** The D-Bus interface the sampler serves the checks on. */
export const CHECKS_INTERFACE_NAME = 'io.github.zvibaratz.ResourcePulse.Checks1';
/** The well-known session bus name that serves it: the sampler's own, so no new name is owned for it. */
export const CHECKS_BUS_NAME = RESOURCE_PULSE_BUS_NAME;
/** Where it is served: the sampler's one object, which also carries ResourcePulse1. */
export const CHECKS_OBJECT_PATH = RESOURCE_PULSE_OBJECT_PATH;
/** The method a client calls for the checks as they are now. */
export const GET_CHECKS_METHOD_NAME = 'GetChecks';
/** The method a client calls while something that draws the checks is seen. */
export const WATCH_CHECKS_METHOD_NAME = 'WatchChecks';
/** The method that ends one WatchChecks. */
export const UNWATCH_CHECKS_METHOD_NAME = 'UnwatchChecks';
/** The signal the sampler sends when the checks changed, never on a timer with nothing new. */
export const CHECKS_CHANGED_SIGNAL_NAME = 'ChecksChanged';
/** The ChecksChanged signal's parameters as a GLib.Variant type: one string, the changed JSON. */
export const CHECKS_CHANGED_SIGNAL_SIGNATURE = '(s)';
/**
 * The D-Bus errors a sampler from before Checks1 answers each of its calls with: those it refuses any interface it does
 * not serve with. Each means "no Checks1 here", never a fault; any other failure is one.
 */
export const CHECKS_REFUSAL_ERROR_NAMES = SESSIONS_REFUSAL_ERROR_NAMES;
/** The most waiting checks a message lists, the first in the gate's order; `waitingCount` counts them all. */
export const CHECKS_WAITING_MOST_LISTED = 40;
/** The most characters of a check's label; a longer one is cut, its last character CUT_MARK. */
export const CHECKS_LABEL_MAX_CHARS = COCKPIT_NAME_MAX_CHARS;
/** The most characters of the gate's own sentence; a longer one is cut the same way. */
export const CHECKS_REASON_MAX_CHARS = 300;
/** What a text that was cut ends with. */
export const CUT_MARK = '…';
/** The most other machines a message lists, the first by name. */
export const CHECKS_MACHINES_MOST_LISTED = 8;
/** The most jobs a message lists for one machine, the earliest started first. */
export const CHECKS_MACHINE_JOBS_MOST_LISTED = 16;
/** Why another machine would take no check now, as its link tells it: its slots, its load or its memory. */
export const MachineRefusal = Object.freeze({SLOTS: 'slots', LOAD: 'load', MEMORY: 'memory'});
/** Where a check sent to another machine stands, as the program that sent it tells it. */
export const RemoteRunPhase = Object.freeze({
    SENDING: 'sending', PREPARING: 'preparing', RUNNING: 'running', RECONNECTING: 'reconnecting',
});
/** What the first waiting check waits on while nothing runs, as the gate tells it. */
export const ChecksWait = Object.freeze({
    TURN: 'turn', RUN: 'run', MEMORY: 'memory', WINDOW: 'window', UNKNOWN: 'unknown',
});
/** The letter each minute of `hour` is sent as: nothing ran in it, a check ran and none ended, or one ended. */
export const CHECKS_HOUR_LETTERS = Object.freeze({quiet: '.', ran: 'r', ended: 'e'});
/** How many minutes `hour` holds at most: an hour. */
export const CHECKS_HOUR_CELLS = 60;
/**
 * The interface, for Gio.DBusExportedObject.wrapJSObject on a serving side (the tests' double); the extension's client
 * (samplerChecksClient.js, on serviceLink.js) calls and subscribes by the names above:
 * - GetChecks() → s: the checks JSON (buildChecksStatePayload): as last read while any watch is held, and read for
 *   this call alone while none is;
 * - WatchChecks() and UnwatchChecks(): a caller holds a watch while something that draws the checks is seen; the
 *   sampler reads the gate at the first watch, then on its own tick, only while any is held, counts them per caller
 *   and drops a caller's watches when its name vanishes. A client sends WatchChecks first and GetChecks second, so no
 *   change falls between the two;
 * - ChecksChanged(s): the changed JSON (buildChecksChangedPayload), while any watch is held, once per change that
 *   lib/checksHour.js's isSameChecks does not call the same.
 */
export const CHECKS_INTERFACE_XML = `<node>
  <interface name="${CHECKS_INTERFACE_NAME}">
    <method name="${GET_CHECKS_METHOD_NAME}">
      <arg name="checks" type="s" direction="out"/>
    </method>
    <method name="${WATCH_CHECKS_METHOD_NAME}"/>
    <method name="${UNWATCH_CHECKS_METHOD_NAME}"/>
    <signal name="${CHECKS_CHANGED_SIGNAL_NAME}">
      <arg name="changed" type="s"/>
    </signal>
  </interface>
</node>`;

/**
 * @typedef {object} RunningCheck
 * @property {string} label - Its display label, CHECKS_LABEL_MAX_CHARS characters at most; COCKPIT_REDACTED_NAME for
 *     none, or for one the guard refuses.
 * @property {boolean} isExclusive - Whether it runs alone (a measurement); false when not said.
 * @property {number|null} startedAtUsec - Real time it started, in microseconds.
 * @property {number|null} neededMemoryBytes - The memory it asked for.
 * @property {string|null} sessionId - The Claude Code session that queued it, as a session row's `id`, at most
 *     COCKPIT_SESSION_ID_MAX_CHARS characters; null for none, or a longer one.
 * @property {string|null} sessionName - That session's name; null for none.
 */

/**
 * @typedef {object} WaitingCheck
 * @property {string} label - As RunningCheck's.
 * @property {boolean} isExclusive - As RunningCheck's.
 * @property {number|null} arrivedAtUsec - Real time the call arrived, in microseconds: what its wait is counted from.
 * @property {number|null} neededMemoryBytes - As RunningCheck's.
 * @property {string|null} sessionId - As RunningCheck's.
 * @property {string|null} sessionName - As RunningCheck's.
 */

/**
 * @typedef {object} Checks
 * @property {boolean|null} isGateInstalled - Whether checks-gate is there; null when not said.
 * @property {Array<RunningCheck>} running - The checks running now, as the sampler orders them: the one that started
 *     first, first. The gate may run several at once.
 * @property {Array<WaitingCheck>} waiting - The first CHECKS_WAITING_MOST_LISTED waiting, in the gate's order.
 * @property {number|null} waitingCount - How many wait in all.
 * @property {{sinceUsec: number|null, waitsOn: string|null, reason: string|null}|null} hold - Sent whenever nothing
 *     runs and checks wait, from the first moment (how long a pause is a hold is the reader's to say), and null
 *     otherwise. `sinceUsec` is the real time the queue has stood still since, in microseconds: the later of the end of
 *     the last run and the earliest arrival among the checks still waiting. `waitsOn` is what the first check waits on
 *     (a ChecksWait; null for one not said or not known here), and `reason` the gate's own sentence for it, at most
 *     CHECKS_REASON_MAX_CHARS characters.
 * @property {{label: string, endedAtUsec: number|null}|null} latest - The check that ended last.
 * @property {string|null} hour - The last hour, a CHECKS_HOUR_LETTERS letter a minute, the oldest first.
 * @property {number|null} hourLastMinuteUsec - Real time at which the last letter's minute starts, in microseconds.
 * @property {Array<Machine>} machines - The other machines, the first CHECKS_MACHINES_MOST_LISTED by name; empty when
 *     none was added, and from a sampler that does not know of them.
 */

/**
 * @typedef {object} MachineJob
 * @property {string|null} label - What runs, CHECKS_LABEL_MAX_CHARS characters at most; null when the machine cannot
 *     name it (drawn as a slot in use), and COCKPIT_REDACTED_NAME for one the guard refuses.
 * @property {string|null} project - The repository it runs in, the same way.
 * @property {number|null} startedAtUsec - Real time it started, by the machine's clock, in microseconds.
 * @property {boolean|null} isSentByChecks - True for a check sent there through checks, false for work started there
 *     directly; null when not said.
 * @property {string|null} phase - Where a check sent from here stands (a RemoteRunPhase); null for any other job.
 * @property {string|null} sessionId - As RunningCheck's: the session that sent it.
 * @property {string|null} sessionName - As RunningCheck's.
 */

/**
 * @typedef {object} Machine
 * @property {string} name - Its name, as the gate's file is named; COCKPIT_REDACTED_NAME for none, or for one the guard
 *     refuses.
 * @property {boolean|null} isAnswering - Whether it answers now; false once its link has lost it, or has heard nothing
 *     from it for a while.
 * @property {number|null} lastAnswerAtUsec - Real time of its last answer, in microseconds, sent only while it does not
 *     answer; null while it does, or when it never did.
 * @property {boolean|null} isAccepting - Whether it would take a check now.
 * @property {string|null} refusesBecause - Why it would not (a MachineRefusal).
 * @property {number|null} load - Its load over the last minute, a whole number.
 * @property {number|null} loadLimit - The load above which it takes no check.
 * @property {number|null} cpuCount - Its processors.
 * @property {number|null} availableMemoryGib - Its available memory, in whole GiB, rounded down.
 * @property {number|null} slotCount - How many jobs it runs at once.
 * @property {number|null} waitingCount - How many jobs wait for a slot there.
 * @property {Array<MachineJob>} jobs - What runs there, the earliest started first, at most
 *     CHECKS_MACHINE_JOBS_MOST_LISTED.
 */

/**
 * @typedef {object} ChecksState
 * @property {number|null} serviceStartedAtUsec - Real time the sampler started, in microseconds.
 * @property {number|null} latestPublishedAtUsec - Real time of the latest ChecksChanged, in microseconds; null before
 *     the first.
 * @property {Checks|null} checks - The checks; null when the sampler could not read the gate: what is drawn then is no
 *     data, never the checks read before.
 */

/**
 * The JSON GetChecks returns: everything a client needs to draw the checks from scratch. The top-level numbers are
 * written before the checks on purpose, as lib/sessionsProtocol.js's buildSessionsStatePayload writes them.
 *
 * @param {ChecksState} state - The sampler's state.
 * @returns {string} The JSON, with `protocol` set to CHECKS_PROTOCOL_VERSION.
 */
export function buildChecksStatePayload(state) {
    return JSON.stringify({protocol: CHECKS_PROTOCOL_VERSION, ...readChecksState(state)});
}

/**
 * The JSON of one ChecksChanged signal: the checks that changed, whole.
 *
 * @param {object} changed - One change.
 * @param {number} changed.publishedAtUsec - Real time of the publish, in microseconds.
 * @param {Checks} changed.checks - The new checks.
 * @returns {string} The JSON, its fields in the order publishedAtUsec, checks.
 */
export function buildChecksChangedPayload(changed) {
    return JSON.stringify(readChecksChanged(changed));
}

/**
 * Reads GetChecks's JSON, skew-tolerantly (see the file header).
 *
 * @param {*} text - The JSON text.
 * @returns {({protocol: number|null} & ChecksState)|null} The state, or null for text that is not a JSON object.
 */
export function parseChecksStatePayload(text) {
    const payload = parseJsonObject(text);
    if (payload === null)
        return null;
    return {protocol: countOrNull(payload.protocol), ...readChecksState(payload)};
}

/**
 * Reads a ChecksChanged signal's JSON, skew-tolerantly (see the file header).
 *
 * @param {*} text - The JSON text.
 * @returns {{publishedAtUsec: number|null, checks: Checks|null}|null} The change, or null for text that is not a JSON
 *     object. `checks` is null when the JSON carries none that is an object.
 */
export function parseChecksChangedPayload(text) {
    const payload = parseJsonObject(text);
    return payload === null ? null : readChecksChanged(payload);
}

/**
 * Reads a checks object, the one GetChecks and ChecksChanged both carry.
 *
 * @param {*} checks - A parsed JSON value, or the sampler's own checks.
 * @returns {Checks|null} The checks, every field of its type or null; null for a value that is not an object.
 */
export function parseChecks(checks) {
    if (!isPlainObject(checks))
        return null;
    return {
        isGateInstalled: booleanOrNull(checks.isGateInstalled),
        running: readCheckList(checks.running, 'startedAtUsec'),
        waiting: readCheckList(checks.waiting, 'arrivedAtUsec').slice(0, CHECKS_WAITING_MOST_LISTED),
        waitingCount: countOrNull(checks.waitingCount),
        hold: readHold(checks.hold),
        latest: readLatestCheck(checks.latest),
        hour: readHour(checks.hour),
        hourLastMinuteUsec: finiteNumberOrNull(checks.hourLastMinuteUsec),
        machines: readMachineList(checks.machines),
    };
}

/**
 * Reads the fields GetChecks's JSON and the state the builder is given share, so both go through the same readers.
 *
 * @param {object} state - The state to read: a parsed payload, or the sampler's state.
 * @returns {ChecksState} Every field of its type or null.
 */
function readChecksState(state) {
    return {
        serviceStartedAtUsec: finiteNumberOrNull(state.serviceStartedAtUsec),
        latestPublishedAtUsec: finiteNumberOrNull(state.latestPublishedAtUsec),
        checks: parseChecks(state.checks),
    };
}

/**
 * Reads the fields a ChecksChanged's JSON and the change the builder is given share.
 *
 * @param {object} changed - The change to read: a parsed payload, or the sampler's change.
 * @returns {{publishedAtUsec: number|null, checks: Checks|null}} Every field of its type or null.
 */
function readChecksChanged(changed) {
    return {publishedAtUsec: finiteNumberOrNull(changed.publishedAtUsec), checks: parseChecks(changed.checks)};
}

/**
 * Reads a list of checks, running or waiting.
 *
 * @param {*} checkList - A parsed JSON value.
 * @param {string} timeFieldName - The time each carries: startedAtUsec for a running check, arrivedAtUsec for a
 *     waiting one.
 * @returns {Array<RunningCheck|WaitingCheck>} The checks, those that are not objects left out; empty for no list.
 */
function readCheckList(checkList, timeFieldName) {
    if (!Array.isArray(checkList))
        return [];
    return checkList.filter(isPlainObject).map(check => ({
        label: readLabel(check.label),
        isExclusive: booleanOrNull(check.isExclusive) ?? false,
        [timeFieldName]: finiteNumberOrNull(check[timeFieldName]),
        neededMemoryBytes: nonNegativeNumberOrNull(check.neededMemoryBytes),
        sessionId: readSessionId(check.sessionId),
        sessionName: readSessionName(check.sessionName),
    }));
}

/**
 * A text of another program's, guarded whole and then cut, so a secret past the cut redacts it too.
 *
 * @param {string} text - The text.
 * @param {number} mostCharacters - The most characters to keep, CUT_MARK included.
 * @returns {string} The text, cut where it is longer; COCKPIT_REDACTED_NAME for one the guard refuses.
 */
function guardedAndCut(text, mostCharacters) {
    const guardedText = guardFreeText(text);
    const characters = [...guardedText];
    if (characters.length <= mostCharacters)
        return guardedText;
    const keptText = characters.slice(0, mostCharacters - 1).join('');
    return `${keptText}${CUT_MARK}`;
}

/**
 * @param {*} label - A parsed JSON value.
 * @returns {string} The label as it is drawn; COCKPIT_REDACTED_NAME for an empty one, or none.
 */
function readLabel(label) {
    return typeof label === 'string' && label !== ''
        ? guardedAndCut(label, CHECKS_LABEL_MAX_CHARS) : COCKPIT_REDACTED_NAME;
}

/**
 * @param {*} label - A parsed JSON value.
 * @returns {string|null} The label as it is drawn; null for an empty one, or none: a machine that cannot name a job.
 */
function readOptionalLabel(label) {
    return typeof label === 'string' && label !== '' ? guardedAndCut(label, CHECKS_LABEL_MAX_CHARS) : null;
}

/**
 * @param {*} sessionName - A parsed JSON value.
 * @returns {string|null} The session's name, guarded; null for anything but a string.
 */
function readSessionName(sessionName) {
    return typeof sessionName === 'string' ? guardDisplayName(sessionName) : null;
}

/**
 * @param {*} sessionId - A parsed JSON value.
 * @returns {string|null} The session's id; null for anything but a string of 1 to COCKPIT_SESSION_ID_MAX_CHARS
 *     characters (code points).
 */
function readSessionId(sessionId) {
    const isSessionId = typeof sessionId === 'string' && sessionId !== '' &&
        [...sessionId].length <= COCKPIT_SESSION_ID_MAX_CHARS;
    return isSessionId ? sessionId : null;
}

/**
 * Reads what holds the queue.
 *
 * @param {*} hold - A parsed JSON value.
 * @returns {Checks['hold']} The hold, or null for a value that is not an object.
 */
function readHold(hold) {
    if (!isPlainObject(hold))
        return null;
    return {
        sinceUsec: finiteNumberOrNull(hold.sinceUsec),
        waitsOn: enumOrNull(hold.waitsOn, Object.values(ChecksWait)),
        reason: typeof hold.reason === 'string' ? guardedAndCut(hold.reason, CHECKS_REASON_MAX_CHARS) : null,
    };
}

/**
 * Reads the check that ended last.
 *
 * @param {*} latestCheck - A parsed JSON value.
 * @returns {Checks['latest']} The check, or null for a value that is not an object.
 */
function readLatestCheck(latestCheck) {
    if (!isPlainObject(latestCheck))
        return null;
    return {label: readLabel(latestCheck.label), endedAtUsec: finiteNumberOrNull(latestCheck.endedAtUsec)};
}

/**
 * Reads the hour: a letter a minute, the oldest first.
 *
 * @param {*} hour - A parsed JSON value.
 * @returns {string|null} The letters as sent, each one this reader does not know read as a quiet minute's, so the hour
 *     keeps its length, and only the newest CHECKS_HOUR_CELLS of a longer hour; null for anything but a string.
 */
function readHour(hour) {
    if (typeof hour !== 'string')
        return null;
    const knownLetters = Object.values(CHECKS_HOUR_LETTERS);
    return [...hour].slice(-CHECKS_HOUR_CELLS)
        .map(letter => knownLetters.includes(letter) ? letter : CHECKS_HOUR_LETTERS.quiet)
        .join('');
}

/**
 * Reads the other machines.
 *
 * @param {*} machineList - A parsed JSON value.
 * @returns {Array<Machine>} The first CHECKS_MACHINES_MOST_LISTED that are objects; empty for no list.
 */
function readMachineList(machineList) {
    if (!Array.isArray(machineList))
        return [];
    return machineList.filter(isPlainObject).slice(0, CHECKS_MACHINES_MOST_LISTED).map(machine => ({
        name: readLabel(machine.name),
        isAnswering: booleanOrNull(machine.isAnswering),
        lastAnswerAtUsec: finiteNumberOrNull(machine.lastAnswerAtUsec),
        isAccepting: booleanOrNull(machine.isAccepting),
        refusesBecause: enumOrNull(machine.refusesBecause, Object.values(MachineRefusal)),
        load: nonNegativeNumberOrNull(machine.load),
        loadLimit: nonNegativeNumberOrNull(machine.loadLimit),
        cpuCount: countOrNull(machine.cpuCount),
        availableMemoryGib: countOrNull(machine.availableMemoryGib),
        slotCount: countOrNull(machine.slotCount),
        waitingCount: countOrNull(machine.waitingCount),
        jobs: readMachineJobList(machine.jobs),
    }));
}

/**
 * Reads what runs on one machine.
 *
 * @param {*} jobList - A parsed JSON value.
 * @returns {Array<MachineJob>} The first CHECKS_MACHINE_JOBS_MOST_LISTED that are objects; empty for no list.
 */
function readMachineJobList(jobList) {
    if (!Array.isArray(jobList))
        return [];
    return jobList.filter(isPlainObject).slice(0, CHECKS_MACHINE_JOBS_MOST_LISTED).map(job => ({
        label: readOptionalLabel(job.label),
        project: readOptionalLabel(job.project),
        startedAtUsec: finiteNumberOrNull(job.startedAtUsec),
        isSentByChecks: booleanOrNull(job.isSentByChecks),
        phase: enumOrNull(job.phase, Object.values(RemoteRunPhase)),
        sessionId: readSessionId(job.sessionId),
        sessionName: readSessionName(job.sessionName),
    }));
}
