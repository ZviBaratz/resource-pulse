// The sessions' conformance exchange: a client puts the same calls to the compiled sampler and to the tests' double
// (sessionsDouble.js), and is sent the same texts by both, byte for byte. The gjs rows of the extension's sessions
// client rest on that double, so what they hold is only as true as this.
// - The program's side runs first, against a fake herdr. Its sessions change when a watch starts and ends (the seconds
//   to the next sample are part of them) and when the desk does, and samples that change nothing but their time come in
//   between.
// - The double's side replays the program's record (SessionsRecord): its fake sampler publishes the very sessions the
//   program sent, or answered, then the same call is put to it. So a SessionsChanged the program sent must come from
//   the double too, and sessions that only a GetSessions carried, which the program held for no change, must send
//   none.
// The time of each SessionsChanged is the program's, given to the double as its clock: no other publish may ask for it.
// So are the windows a FocusSession names; which sessions there are to focus, the double knows from the sessions it was
// given. It registers no rows.
import GLib from 'gi://GLib';

import {assertEqual} from './harness.js';
import {openPrivateBusConnection, waitUntil} from './privateBus.js';
import {MISSING_METHOD_NAME, awaitBusRoundTrip, closeConnection} from './busCalls.js';
import {CHANGED_ENTRY, REPLY_ENTRY, startSessionsRecord} from './sessionsCalls.js';
import {FakeSessionsSampler, SessionsServiceDouble} from './sessionsDouble.js';
import {
    SESSIONS_UNWATCHED_INTERVAL_SECONDS, SESSIONS_WATCHED_INTERVAL_SECONDS,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {parseFocusSessionReply} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {
    GET_SESSIONS_METHOD_NAME, SESSIONS_FOCUS_SESSION_METHOD_NAME, UNWATCH_SESSIONS_METHOD_NAME,
    WATCH_SESSIONS_METHOD_NAME,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';

/** How long the exchange waits for a change or a sample: each comes within a fraction of a second at its ticks. */
const CHANGE_TIMEOUT_MS = 10_000;
/** Samples after a change that must bring nothing, before the sessions are asked for again. */
const QUIET_SAMPLE_COUNT = 3;
/** Times a quiet sample is asked for: a minute that began at one leaves the next, a moment later, quiet. */
const QUIET_SAMPLE_TRIES_MAX = 2;
const CHANGED_AGENT_STATUS = 'done';
const ONE_STRING_SIGNATURE = '(s)';
const UNKNOWN_SESSION_ID = 'no-such-session';

/** A call whose arguments are not the method's. */
const INVALID_ARGS_ERROR_NAME = 'org.freedesktop.DBus.Error.InvalidArgs';

/**
 * @param {string} text - A string.
 * @returns {GLib.Variant} A call's arguments: that string alone.
 */
function oneString(text) {
    return new GLib.Variant(ONE_STRING_SIGNATURE, [text]);
}

/**
 * Waits for a condition on what the program did.
 *
 * @param {string} description - What is waited for, for the error.
 * @param {() => boolean} isDone - The condition.
 * @returns {Promise<void>}
 * @throws {Error} When it does not hold in time.
 */
export async function awaitProgram(description, isDone) {
    if (!await waitUntil(isDone, CHANGE_TIMEOUT_MS))
        throw new Error(`the program did not ${description} within ${CHANGE_TIMEOUT_MS} ms`);
}

/**
 * Puts the exchange to the program and records it.
 *
 * @param {Gio.DBusConnection} connection - The client.
 * @param {string} ownerName - The program's unique name.
 * @param {FakeHerdrSocket} herdr - The herdr the program asks (fakeHerdrSocket.js).
 * @returns {Promise<object[]>} The record's entries, in the order they arrived.
 */
export async function recordSessionsExchange(connection, ownerName, herdr) {
    const record = await startSessionsRecord(connection, ownerName);
    const latestChange = () => record.changes.at(-1)?.sessions ?? null;
    try {
        await record.call(GET_SESSIONS_METHOD_NAME);
        await awaitProgram('send its first sample', () => latestChange() !== null);
        await record.call(GET_SESSIONS_METHOD_NAME);
        await record.call(WATCH_SESSIONS_METHOD_NAME);
        await awaitProgram('take the watch',
            () => latestChange().intervalSeconds === SESSIONS_WATCHED_INTERVAL_SECONDS);
        herdr.agents[0].agent_status = CHANGED_AGENT_STATUS;
        await awaitProgram('send the changed session', () => latestChange().counts[CHANGED_AGENT_STATUS] === 1);
        for (let tryNumber = 1; tryNumber <= QUIET_SAMPLE_TRIES_MAX; tryNumber++) {
            const snapshotCountBefore = herdr.snapshotCount;
            await awaitProgram('go on sampling', () => herdr.snapshotCount > snapshotCountBefore + QUIET_SAMPLE_COUNT);
            const answeredSessions = JSON.parse(await record.call(GET_SESSIONS_METHOD_NAME)).sessions;
            if (answeredSessions.sampledAtUsec !== latestChange().sampledAtUsec)
                break;
        }
        await record.call(WATCH_SESSIONS_METHOD_NAME);
        await record.call(UNWATCH_SESSIONS_METHOD_NAME);
        await record.call(UNWATCH_SESSIONS_METHOD_NAME);
        await awaitProgram('drop the watch',
            () => latestChange().intervalSeconds === SESSIONS_UNWATCHED_INTERVAL_SECONDS);
        await record.call(UNWATCH_SESSIONS_METHOD_NAME);
        await record.call(GET_SESSIONS_METHOD_NAME, oneString('an argument it does not take'));
        await record.call(SESSIONS_FOCUS_SESSION_METHOD_NAME);
        await record.call(SESSIONS_FOCUS_SESSION_METHOD_NAME, oneString(UNKNOWN_SESSION_ID));
        await record.call(SESSIONS_FOCUS_SESSION_METHOD_NAME, oneString(latestChange().rows[0].id));
        await record.call(MISSING_METHOD_NAME);
        await record.call(GET_SESSIONS_METHOD_NAME);
    } finally {
        record.stop();
    }
    return record.entries;
}

/**
 * Puts a program's exchange to the double: its sessions, then its calls, in its order.
 *
 * @param {object[]} programEntries - From recordSessionsExchange.
 * @returns {Promise<{entries: object[], sessionsWatchedCalls: boolean[]}>} What the double's client was sent, and what
 *     the double told its sampler of the watches.
 */
export async function replaySessionsExchange(programEntries) {
    const payloads = programEntries.map(entry => entry.text === null ? null : JSON.parse(entry.text));
    const sampler = new FakeSessionsSampler();
    const serviceConnection = openPrivateBusConnection();
    const clientConnection = openPrivateBusConnection();
    let publishedAtUsec = null;
    let double = null;
    let record = null;
    try {
        double = new SessionsServiceDouble(sampler, serviceConnection, {
            serviceStartedAtUsec: payloads.find(payload => payload !== null).serviceStartedAtUsec,
            nowRealUsec: () => {
                if (publishedAtUsec === null)
                    throw new Error('the double sent a SessionsChanged the program did not');
                return publishedAtUsec;
            },
            logWriter: line => printerr(line),
        });
        record = await startSessionsRecord(clientConnection, serviceConnection.get_unique_name());
        for (const [index, entry] of programEntries.entries()) {
            const payload = payloads[index];
            publishedAtUsec = payload?.publishedAtUsec ?? null;
            if (payload?.sessions)
                sampler.publish(payload.sessions);
            if (entry.kind === REPLY_ENTRY) {
                if (entry.call === SESSIONS_FOCUS_SESSION_METHOD_NAME && entry.text !== null)
                    sampler.windowPidCandidates = parseFocusSessionReply(entry.text).windowPidCandidates;
                await record.call(entry.call, entry.parameters);
            } else {
                // The signal left before this round trip's answer, so it has arrived once that has.
                await awaitBusRoundTrip(serviceConnection);
                await awaitBusRoundTrip(clientConnection);
            }
        }
        return {entries: record.entries, sessionsWatchedCalls: sampler.sessionsWatchedCalls};
    } finally {
        record?.stop();
        double?.destroy();
        for (const connection of [clientConnection, serviceConnection])
            await closeConnection(connection);
    }
}

/**
 * Asserts that both sides gave the client the same, and that the exchange held what it is for.
 *
 * @param {object[]} programEntries - From recordSessionsExchange.
 * @param {{entries: object[], sessionsWatchedCalls: boolean[]}} doubleResult - From replaySessionsExchange.
 * @returns {void}
 */
export function assertSessionsDoubleGaveWhatProgramGave(programEntries, doubleResult) {
    assertEqual(doubleResult.entries, programEntries);
    const isFocusReply = entry => entry.call === SESSIONS_FOCUS_SESSION_METHOD_NAME;
    const entriesWithText = programEntries.filter(entry => entry.text !== null);
    const payloads = entriesWithText.filter(entry => !isFocusReply(entry)).map(entry => JSON.parse(entry.text));
    const focusReplies = entriesWithText.filter(isFocusReply).map(entry => parseFocusSessionReply(entry.text));
    const sampledTimes = payloads.filter(payload => payload.sessions !== null)
        .map(payload => payload.sessions.sampledAtUsec);
    const changedTimes = programEntries.filter(entry => entry.kind === CHANGED_ENTRY)
        .map(entry => JSON.parse(entry.text).sessions.sampledAtUsec);
    const paces = programEntries.filter(entry => entry.kind === CHANGED_ENTRY)
        .map(entry => JSON.parse(entry.text).sessions.intervalSeconds === SESSIONS_WATCHED_INTERVAL_SECONDS);
    assertEqual({
        firstSessions: payloads[0].sessions,
        isAnyQuietSampleAnswered: sampledTimes.some(sampledTime => !changedTimes.includes(sampledTime)),
        // The program's samples tell of the watch by their pace; the double tells its sampler of it.
        watchedPaces: paces.filter((isWatched, index) => isWatched !== paces[index - 1]),
        focusErrors: focusReplies.map(reply => reply.error),
        areWindowsNamed: focusReplies.at(-1).windowPidCandidates.length > 0,
        errorNames: programEntries.filter(entry => entry.errorName !== null).map(entry => entry.errorName),
    }, {
        firstSessions: null,
        isAnyQuietSampleAnswered: true,
        watchedPaces: [false, ...doubleResult.sessionsWatchedCalls],
        focusErrors: ['unknown-session', null],
        areWindowsNamed: true,
        errorNames: [INVALID_ARGS_ERROR_NAME, INVALID_ARGS_ERROR_NAME, 'org.freedesktop.DBus.Error.UnknownMethod'],
    });
}
