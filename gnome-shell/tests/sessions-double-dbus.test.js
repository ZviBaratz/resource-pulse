// The test double of the sampler's sessions (sessionsDouble.js) on a PRIVATE message bus, with a fake sessions
// sampler, alone: what it exports, what it answers and when it sends SessionsChanged, how it counts watches, and how a
// sampler from before Sessions1 (serviceDouble.js's ResourcePulse1 alone on the object) refuses the interface. Run only
// by run-private-bus.js under `dbus-run-session`, never by run.js. Every connection is opened by privateBus.js's
// openPrivateBusConnection, which refuses anything but the private bus, and every call goes to the double's unique
// name: nothing here owns a bus name.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {openPrivateBusConnection, waitUntil} from './privateBus.js';
import {
    BUS_DAEMON_INTERFACE_NAME, BUS_DAEMON_NAME, BUS_DAEMON_OBJECT_PATH, INTROSPECTABLE_INTERFACE_NAME,
    INTROSPECT_METHOD, callMethod, describeInterface,
} from './busCalls.js';
import {FakeSampler} from './fakeSampler.js';
import {ResourcePulseServiceDouble} from './serviceDouble.js';
import {FAKE_SAMPLER_WINDOW_PID_CANDIDATES, FakeSessionsSampler, SessionsServiceDouble} from './sessionsDouble.js';
import {parseFocusSessionReply} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {
    SESSIONS_INTERFACE_XML, SESSIONS_REFUSAL_ERROR_NAMES, parseSessionsChangedPayload, parseSessionsStatePayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';

const CALL_TIMEOUT_MS = 2000;
/** How long a row waits for a signal, or for a vanished caller's watches to drop: these rows' own bound. */
const BUS_ROUND_TRIP_TIMEOUT_MS = 2000;
const SERVICE_STARTED_AT_USEC = 1_794_000_000_000_000;
const PUBLISHED_AT_USEC = 1_794_000_002_000_000;
/** The wire names, written out rather than imported, so a renamed constant fails here instead of moving with it. */
const SESSIONS_OBJECT_PATH = '/io/github/zvibaratz/ResourcePulse1';
const SESSIONS_INTERFACE_NAME = 'io.github.zvibaratz.ResourcePulse.Sessions1';
const GET_SESSIONS_METHOD = 'GetSessions';
const WATCH_SESSIONS_METHOD = 'WatchSessions';
const UNWATCH_SESSIONS_METHOD = 'UnwatchSessions';
const FOCUS_SESSION_METHOD = 'FocusSession';
const SESSIONS_CHANGED_SIGNAL = 'SessionsChanged';
/** The bus daemon's method that says whether a name has an owner: NameHasOwner(s name) → (b). */
const NAME_HAS_OWNER_METHOD = 'NameHasOwner';
const RESOURCE_PULSE_BUS_NAME = 'io.github.zvibaratz.ResourcePulse1';
const ONE_STRING_SIGNATURE = '(s)';
const ONE_STRING_REPLY_TYPE = new GLib.VariantType(ONE_STRING_SIGNATURE);
const FOCUSABLE_SESSION_ID = 'wS:p1';
const UNKNOWN_SESSION_ID = 'wS:p99';
const UNKNOWN_SESSION_ERROR = 'unknown-session';

/** A sessions object as the sampler stamps it, its fields in the reader's order so a round trip compares equal. */
const SESSIONS = {
    sampledAtUsec: 1_794_000_001_000_000,
    intervalSeconds: 60,
    herdrRunning: true,
    totalMemoryBytes: 700_000_000,
    counts: {working: 0, blocked: 1, idle: 0, done: 0, unknown: 0},
    waitingCount: 1,
    rows: [{
        id: FOCUSABLE_SESSION_ID, name: 'sampler-desk', state: 'blocked', idleSeconds: 30, idleFromProcessAge: false,
        memoryBytes: 700_000_000, workspaceId: 'wS', paneId: 'p1', account: 'account-s', contextPercent: 12,
        stateHistory: 'wwwbbb', isWaitingOnYou: true, waitedSeconds: 30, ask: 'Proceed?',
    }],
};
/** The same sessions sampled again a minute later, nothing else changed. */
const RESAMPLED_SESSIONS = {...SESSIONS, sampledAtUsec: 1_794_000_061_000_000};
/** The sessions of a minute later still, their state history a cell longer. */
const SESSIONS_A_MINUTE_ON = {
    ...SESSIONS, sampledAtUsec: 1_794_000_121_000_000, rows: [{...SESSIONS.rows[0], stateHistory: 'wwwbbbb'}],
};

/**
 * Closes the connections a row opened that are still open.
 *
 * @param {Gio.DBusConnection[]} connections - The connections.
 * @returns {void}
 */
function closeConnections(connections) {
    for (const connection of connections) {
        if (!connection.is_closed())
            connection.close_sync(null);
    }
}

/**
 * Exports a SessionsServiceDouble for a fake sessions sampler on its own connection, runs a row against it, and
 * closes every connection the row opened whatever happens.
 *
 * @param {(fixture: object) => Promise<void>} body - The row; gets {sampler, service, serviceName, openClient}.
 * @returns {Promise<void>}
 */
async function withSessionsDouble(body) {
    const sampler = new FakeSessionsSampler();
    const serviceConnection = openPrivateBusConnection();
    const clientConnections = [];
    let service = null;
    try {
        service = new SessionsServiceDouble(sampler, serviceConnection,
            {serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, nowRealUsec: () => PUBLISHED_AT_USEC, logWriter: () => {}});
        await body({
            sampler,
            service,
            serviceName: serviceConnection.get_unique_name(),
            openClient: () => {
                const clientConnection = openPrivateBusConnection();
                clientConnections.push(clientConnection);
                return clientConnection;
            },
        });
    } finally {
        service?.destroy();
        closeConnections([...clientConnections, serviceConnection]);
    }
}

/**
 * Calls a method on a connection's unique name and resolves with how it ended.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @param {object} call - The call.
 * @param {string} call.destination - The callee's unique name.
 * @param {string} call.interfaceName - The method's interface.
 * @param {string} call.methodName - The method.
 * @param {GLib.Variant|null} [call.parameters] - Its arguments.
 * @param {GLib.VariantType|null} [call.replyType] - The reply's type, or null for any.
 * @returns {Promise<{reply: GLib.Variant|null, errorName: string|null}>} The reply, or the remote error's name.
 */
function callOnce(connection, {destination, interfaceName, methodName, parameters = null, replyType = null}) {
    return new Promise(resolve => {
        connection.call(destination, SESSIONS_OBJECT_PATH, interfaceName, methodName, parameters, replyType,
            Gio.DBusCallFlags.NONE, CALL_TIMEOUT_MS, null, (callingConnection, result) => {
                try {
                    resolve({reply: callingConnection.call_finish(result), errorName: null});
                } catch (error) {
                    const isRemoteError = error instanceof GLib.Error && Gio.DBusError.is_remote_error(error);
                    resolve({reply: null, errorName: isRemoteError ? Gio.DBusError.get_remote_error(error) : 'local'});
                }
            });
    });
}

/**
 * Calls a method of Sessions1 on the double.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @param {string} serviceName - The double's unique name.
 * @param {string} methodName - The method.
 * @param {GLib.Variant|null} [parameters] - Its arguments.
 * @returns {Promise<{reply: GLib.Variant|null, errorName: string|null}>} How it ended.
 */
function callSessionsMethod(connection, serviceName, methodName, parameters = null) {
    return callOnce(connection, {destination: serviceName, interfaceName: SESSIONS_INTERFACE_NAME, methodName,
        parameters});
}

/**
 * The one string a reply carries.
 *
 * @param {{reply: GLib.Variant|null}} answer - How a call ended.
 * @returns {string|null} The string; null for a failed call.
 */
function replyText(answer) {
    if (answer.reply === null)
        return null;
    const [text] = answer.reply.deepUnpack();
    return text;
}

/**
 * Asks the bus daemon whether a well-known name has an owner.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @param {string} busName - The name.
 * @returns {Promise<boolean>} True when somebody owns it.
 */
async function isBusNameOwned(connection, busName) {
    const reply = await callMethod(connection, {
        destination: BUS_DAEMON_NAME, objectPath: BUS_DAEMON_OBJECT_PATH, interfaceName: BUS_DAEMON_INTERFACE_NAME,
        methodName: NAME_HAS_OWNER_METHOD, parameters: new GLib.Variant(ONE_STRING_SIGNATURE, [busName]),
    });
    const [isOwned] = reply.deepUnpack();
    return isOwned;
}

/**
 * Collects the SessionsChanged signals a connection receives from the double, parsed.
 *
 * @param {Gio.DBusConnection} connection - The listener.
 * @param {string} serviceName - The double's unique name.
 * @returns {{changes: object[], stop: () => void}} The changes so far, and a way to unsubscribe.
 */
function collectSessionsChanged(connection, serviceName) {
    const changes = [];
    const subscriptionId = connection.signal_subscribe(serviceName, SESSIONS_INTERFACE_NAME, SESSIONS_CHANGED_SIGNAL,
        SESSIONS_OBJECT_PATH, null, Gio.DBusSignalFlags.NONE, (...signalArguments) => {
            const [changedText] = signalArguments.at(-1).deepUnpack();
            changes.push(parseSessionsChangedPayload(changedText));
        });
    return {changes, stop: () => connection.signal_unsubscribe(subscriptionId)};
}

test('sessions double on a private bus: it exports Sessions1 as lib/sessionsProtocol.js describes it, on the ' +
    'sampler\'s object, and owns no name', () =>
    withSessionsDouble(async ({serviceName, openClient}) => {
        const client = openClient();
        const introspection = await callOnce(client, {
            destination: serviceName, interfaceName: INTROSPECTABLE_INTERFACE_NAME, methodName: INTROSPECT_METHOD,
            replyType: ONE_STRING_REPLY_TYPE,
        });
        const servedNode = Gio.DBusNodeInfo.new_for_xml(replyText(introspection));
        const describedNode = Gio.DBusNodeInfo.new_for_xml(SESSIONS_INTERFACE_XML);
        assertEqual({
            served: describeInterface(servedNode.lookup_interface(SESSIONS_INTERFACE_NAME)),
            isSamplerNameOwned: await isBusNameOwned(client, RESOURCE_PULSE_BUS_NAME),
        }, {
            served: describeInterface(describedNode.lookup_interface(SESSIONS_INTERFACE_NAME)),
            isSamplerNameOwned: false,
        });
    }));

test('sessions double on a private bus: GetSessions answers protocol 1, the start time and null before any ' +
    'publish; a publish is one SessionsChanged and GetSessions then answers it with its time; a publish that changes ' +
    'nothing sends none', () =>
    withSessionsDouble(async ({sampler, service, serviceName, openClient}) => {
        const client = openClient();
        const beforePublish = parseSessionsStatePayload(
            replyText(await callSessionsMethod(client, serviceName, GET_SESSIONS_METHOD)));
        const collected = collectSessionsChanged(client, serviceName);
        try {
            // A round trip, so the subscription is in place on the bus before anything is published.
            await callSessionsMethod(client, serviceName, GET_SESSIONS_METHOD);
            sampler.publish(SESSIONS);
            sampler.publish({...SESSIONS});
            sampler.publish(RESAMPLED_SESSIONS);
            const afterQuietSample = parseSessionsStatePayload(
                replyText(await callSessionsMethod(client, serviceName, GET_SESSIONS_METHOD)));
            sampler.publish(SESSIONS_A_MINUTE_ON);
            const isSecondChangeSeen = await waitUntil(() => collected.changes.length >= 2, BUS_ROUND_TRIP_TIMEOUT_MS);
            // Anything sent before this answer has arrived once it has.
            const afterPublish = parseSessionsStatePayload(
                replyText(await callSessionsMethod(client, serviceName, GET_SESSIONS_METHOD)));
            assertEqual({
                beforePublish, afterQuietSample: afterQuietSample.sessions, isSecondChangeSeen,
                changes: collected.changes, afterPublish,
                calledMethodNames: service.calledMethodNames,
            }, {
                beforePublish: {
                    protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: null,
                    sessions: null,
                },
                afterQuietSample: RESAMPLED_SESSIONS,
                isSecondChangeSeen: true,
                changes: [
                    {publishedAtUsec: PUBLISHED_AT_USEC, sessions: SESSIONS},
                    {publishedAtUsec: PUBLISHED_AT_USEC, sessions: SESSIONS_A_MINUTE_ON},
                ],
                afterPublish: {
                    protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC,
                    latestPublishedAtUsec: PUBLISHED_AT_USEC, sessions: SESSIONS_A_MINUTE_ON,
                },
                calledMethodNames: Array(4).fill(GET_SESSIONS_METHOD),
            });
        } finally {
            collected.stop();
        }
    }));

test('sessions double on a private bus: watches are counted per caller, a caller\'s unwatch drops only its own, ' +
    'and a caller whose connection closes loses all of its; the sampler hears true once and false once', () =>
    withSessionsDouble(async ({sampler, service, serviceName, openClient}) => {
        const firstClient = openClient();
        const secondClient = openClient();
        await callSessionsMethod(firstClient, serviceName, WATCH_SESSIONS_METHOD);
        await callSessionsMethod(firstClient, serviceName, WATCH_SESSIONS_METHOD);
        await callSessionsMethod(secondClient, serviceName, WATCH_SESSIONS_METHOD);
        const countWhileThree = service.watchCount;
        const secondUnwatch = await callSessionsMethod(secondClient, serviceName, UNWATCH_SESSIONS_METHOD);
        const extraUnwatch = await callSessionsMethod(secondClient, serviceName, UNWATCH_SESSIONS_METHOD);
        const countAfterUnwatch = service.watchCount;
        firstClient.close_sync(null);
        const isDropped = await waitUntil(() => service.watchCount === 0, BUS_ROUND_TRIP_TIMEOUT_MS);
        assertEqual({
            countWhileThree, unwatchErrors: [secondUnwatch.errorName, extraUnwatch.errorName], countAfterUnwatch,
            isDropped, sessionsWatchedCalls: sampler.sessionsWatchedCalls,
        }, {
            countWhileThree: 3, unwatchErrors: [null, null], countAfterUnwatch: 2, isDropped: true,
            sessionsWatchedCalls: [true, false],
        });
    }));

test('sessions double on a private bus: FocusSession answers the sampler\'s reply, a known row\'s window ' +
    'candidates and an unknown row\'s code', () =>
    withSessionsDouble(async ({sampler, serviceName, openClient}) => {
        sampler.publish(SESSIONS);
        const client = openClient();
        const knownAnswer = await callSessionsMethod(client, serviceName, FOCUS_SESSION_METHOD,
            new GLib.Variant(ONE_STRING_SIGNATURE, [FOCUSABLE_SESSION_ID]));
        const unknownAnswer = await callSessionsMethod(client, serviceName, FOCUS_SESSION_METHOD,
            new GLib.Variant(ONE_STRING_SIGNATURE, [UNKNOWN_SESSION_ID]));
        assertEqual({
            knownReply: parseFocusSessionReply(replyText(knownAnswer)),
            unknownReply: parseFocusSessionReply(replyText(unknownAnswer)),
            focusSessionCalls: sampler.focusSessionCalls,
        }, {
            knownReply: {
                focused: true, windowPid: null, error: null, windowPidCandidates: FAKE_SAMPLER_WINDOW_PID_CANDIDATES,
            },
            unknownReply: {focused: false, windowPid: null, error: UNKNOWN_SESSION_ERROR, windowPidCandidates: []},
            focusSessionCalls: [FOCUSABLE_SESSION_ID, UNKNOWN_SESSION_ID],
        });
    }));

test('a sampler from before Sessions1 on a private bus (ResourcePulse1 alone on its object): each Sessions1 call is ' +
    'refused with one of SESSIONS_REFUSAL_ERROR_NAMES, which the extension reads as no sessions served', async () => {
    const sampler = new FakeSampler();
    const serviceConnection = openPrivateBusConnection();
    const clientConnection = openPrivateBusConnection();
    let service = null;
    try {
        service = new ResourcePulseServiceDouble(sampler, serviceConnection, {logWriter: () => {}});
        const serviceName = serviceConnection.get_unique_name();
        const focusParameters = new GLib.Variant(ONE_STRING_SIGNATURE, [FOCUSABLE_SESSION_ID]);
        const answers = [
            await callSessionsMethod(clientConnection, serviceName, GET_SESSIONS_METHOD),
            await callSessionsMethod(clientConnection, serviceName, WATCH_SESSIONS_METHOD),
            await callSessionsMethod(clientConnection, serviceName, UNWATCH_SESSIONS_METHOD),
            await callSessionsMethod(clientConnection, serviceName, FOCUS_SESSION_METHOD, focusParameters),
        ];
        const errorNames = answers.map(answer => answer.errorName);
        assertEqual({
            areRefusals: errorNames.map(errorName => SESSIONS_REFUSAL_ERROR_NAMES.includes(errorName)),
            isOneName: new Set(errorNames).size === 1,
        }, {areRefusals: [true, true, true, true], isOneName: true}, `the error names: ${errorNames.join(', ')}`);
    } finally {
        service?.destroy();
        closeConnections([clientConnection, serviceConnection]);
    }
});
