// Where cockpitClient.js takes the sessions from, with its REAL defaults (serviceLink.js's links, as createCockpitLink
// and samplerSessionsClient.js's createSamplerSessionsLink make them) on a PRIVATE message bus. The cockpit service is
// the real service/cockpitDbusService.js over a fake cockpit (a trimmed copy of cockpit-client-dbus.test.js's) that has
// sessions or has none, owning the cockpit's name. The sampler owns its own name, io.github.zvibaratz.ResourcePulse1,
// with ResourcePulse1 on its object (serviceDouble.js over a fake sampler) and, for a sampler that serves the
// sessions, Sessions1 beside it (sessionsDouble.js); a sampler from before Sessions1 exports ResourcePulse1 alone, so
// GDBus refuses every Sessions1 call to it. Run only by run-private-bus.js under `dbus-run-session`, never by run.js.
// Every connection is opened by privateBus.js's openPrivateBusConnection, which refuses anything but the private bus.
// No systemd owns its name here, so the client's StartUnit fails, and it follows whatever owns the names.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {openPrivateBusConnection, waitUntil} from './privateBus.js';
import {PEER_INTERFACE_NAME, PING_METHOD} from './busCalls.js';
import {FakeSampler} from './fakeSampler.js';
import {ResourcePulseServiceDouble} from './serviceDouble.js';
import {FAKE_SAMPLER_WINDOW_PID_CANDIDATES, FakeSessionsSampler, SessionsServiceDouble} from './sessionsDouble.js';
import {CockpitClient, createCockpitLink} from '../extensions/resource-pulse@zvibaratz.github.io/cockpitClient.js';
import {
    createSamplerSessionsLink,
} from '../extensions/resource-pulse@zvibaratz.github.io/samplerSessionsClient.js';
import {CockpitDBusService} from '../extensions/resource-pulse@zvibaratz.github.io/service/cockpitDbusService.js';
import {
    parseCockpitStatePayload, parseFocusSessionReply,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {RateLimitedLogger} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {isSameAsJson} from '../extensions/resource-pulse@zvibaratz.github.io/lib/jsonFields.js';

const BUS_ROUND_TRIP_TIMEOUT_MS = 2000;
const SERVICE_STARTED_AT_USEC = 1_794_000_000_000_000;
const SAMPLED_AT_USEC = 1_794_000_001_000_000;
const RESAMPLED_AT_USEC = 1_794_000_031_000_000;
const PUBLISHED_AT_USEC = 1_794_000_002_000_000;
/** The clock and the journal every double and service of these rows takes: fixed times, and lines dropped. */
const SERVED_SIDE_OPTIONS = Object.freeze({
    serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, nowRealUsec: () => PUBLISHED_AT_USEC, logWriter: () => {},
});
/** The wire names, written out rather than imported, so a renamed constant fails here instead of moving with it. */
const COCKPIT_BUS_NAME = 'io.github.zvibaratz.ResourcePulse.Cockpit1';
const COCKPIT_OBJECT_PATH = '/io/github/zvibaratz/ResourcePulse/Cockpit1';
const COCKPIT_INTERFACE_NAME = COCKPIT_BUS_NAME;
const SAMPLER_BUS_NAME = 'io.github.zvibaratz.ResourcePulse1';
const SAMPLER_OBJECT_PATH = '/io/github/zvibaratz/ResourcePulse1';
const SESSIONS_INTERFACE_NAME = 'io.github.zvibaratz.ResourcePulse.Sessions1';
const GET_STATE_METHOD = 'GetState';
const FOCUS_SESSION_METHOD = 'FocusSession';
const GET_SESSIONS_METHOD = 'GetSessions';
const WATCH_SESSIONS_METHOD = 'WatchSessions';
const UNWATCH_SESSIONS_METHOD = 'UnwatchSessions';
/** The signature of FocusSession's argument and reply, and of GetState's reply: one string. */
const ONE_STRING_SIGNATURE = '(s)';
/** CockpitClientState's values, written out. */
const STARTING = 'starting';
const LIVE = 'live';
const VANISHED = 'vanished';
/** The source the sampler may serve, as COCKPIT_SOURCE_NAMES names it. */
const SESSIONS_SOURCE_NAME = 'sessions';
const COCKPIT_SESSION_ID = 'wC:p1';
const SECOND_COCKPIT_SESSION_ID = 'wB:p1';
const SAMPLER_SESSION_ID = 'wS:p1';
/** The windows the fake cockpit names for a session it focuses: a herdr client, then its terminal. */
const COCKPIT_WINDOW_PID_CANDIDATES = [4242, 4100];
const UNKNOWN_SESSION_REPLY = {focused: false, windowPid: null, error: 'unknown-session', windowPidCandidates: []};
/** What the fake cockpit answers for a session it focused. */
const COCKPIT_FOCUSED_REPLY = {
    focused: true, windowPid: null, error: null, windowPidCandidates: COCKPIT_WINDOW_PID_CANDIDATES,
};
/** What the recorded calls' log lines of the sampler's sessions all name: none is expected in these rows. */
const SAMPLER_LOG_NEEDLE = 'sampler';

/** The layout the cockpit holds, in parseLayout's shape so a round trip compares equal. */
const LAYOUT = {
    monitor: {vendor: 'ACM', product: 'ACME Display 27'},
    groups: [{id: 'machine', caption: 'MACHINE', columns: 2, cards: ['system', 'apps', 'connections', 'sessions']}],
};
const NETWORK_SOURCE = {
    sampledAtUsec: SAMPLED_AT_USEC,
    intervalSeconds: 10,
    uplink: {kind: 'wired', connectivity: 'full', wifiEnabled: false},
    vpn: {isUp: true, interfaceName: 'tun0'},
    sshMasterCount: 2,
};
const MOUNTS_SOURCE = {sampledAtUsec: SAMPLED_AT_USEC, intervalSeconds: 30, rows: []};

/**
 * A sessions object with one row, its fields in the reader's order so a round trip compares equal.
 *
 * @param {object} row - The row's id, name and state.
 * @param {string} row.id - The session's id.
 * @param {string} row.name - Its name.
 * @param {string} row.state - Its state.
 * @param {number} [sampledAtUsec] - The sample's stamp.
 * @returns {object} The sessions object.
 */
function sessionsWithOneRow({id, name, state}, sampledAtUsec = SAMPLED_AT_USEC) {
    const [workspaceId, paneId] = id.split(':');
    const isWaitingOnYou = state === 'blocked';
    return {
        sampledAtUsec,
        intervalSeconds: 60,
        herdrRunning: true,
        totalMemoryBytes: 500_000_000,
        counts: {
            working: state === 'working' ? 1 : 0, blocked: isWaitingOnYou ? 1 : 0, idle: 0, done: 0, unknown: 0,
        },
        waitingCount: isWaitingOnYou ? 1 : 0,
        rows: [{
            id, name, state, idleSeconds: 12, idleFromProcessAge: false, memoryBytes: 500_000_000, workspaceId, paneId,
            account: 'account-a', contextPercent: 21, stateHistory: 'iiiwww', isWaitingOnYou,
            waitedSeconds: isWaitingOnYou ? 12 : null, ask: null,
        }],
    };
}

/** The cockpit service's sessions, where it still samples them. */
const COCKPIT_SESSIONS = sessionsWithOneRow({id: COCKPIT_SESSION_ID, name: 'cockpit-desk', state: 'working'});
/** The cockpit's sessions resampled: the session now waits on you. */
const RESAMPLED_COCKPIT_SESSIONS = sessionsWithOneRow(
    {id: COCKPIT_SESSION_ID, name: 'cockpit-desk', state: 'blocked'}, RESAMPLED_AT_USEC);
/** The sessions of a second cockpit service, the one that takes the cockpit's name over. */
const SECOND_COCKPIT_SESSIONS = sessionsWithOneRow(
    {id: SECOND_COCKPIT_SESSION_ID, name: 'second-desk', state: 'working'});
/** The sampler's sessions. */
const SAMPLER_SESSIONS = sessionsWithOneRow({id: SAMPLER_SESSION_ID, name: 'sampler-desk', state: 'working'});
/** The sampler's sessions resampled: the session now waits on you. */
const RESAMPLED_SAMPLER_SESSIONS = sessionsWithOneRow(
    {id: SAMPLER_SESSION_ID, name: 'sampler-desk', state: 'blocked'}, RESAMPLED_AT_USEC);

/** Stands in for service/cockpit.js's CockpitServiceProcess: the surface the D-Bus face uses, plus a publish(). */
class FakeCockpit {
    /**
     * @param {object|null} sessions - The sessions source the cockpit holds; null for a cockpit without sessions.
     */
    constructor(sessions) {
        this.layout = LAYOUT;
        this.configError = null;
        this._sourcesByName = {sessions, network: NETWORK_SOURCE, mounts: MOUNTS_SOURCE};
        /** @type {boolean[]} Every setWatched argument, in order. */
        this.watchedCalls = [];
        /** @type {string[]} Every id focusSession was asked for, in order. */
        this.focusSessionCalls = [];
        this._listenersById = new Map();
        this._nextListenerId = 1;
    }

    /** @returns {object} Each source's latest object by name: a new object on each read, as the scheduler gives. */
    get sourcesByName() {
        return {...this._sourcesByName};
    }

    /**
     * @param {(changedSourceNames: string[], sourcesByName: object) => void} listener - Called on each publish.
     * @returns {number} An id for removeListener.
     */
    addListener(listener) {
        const listenerId = this._nextListenerId++;
        this._listenersById.set(listenerId, listener);
        return listenerId;
    }

    /**
     * @param {number} listenerId - The id addListener returned.
     * @returns {void}
     */
    removeListener(listenerId) {
        this._listenersById.delete(listenerId);
    }

    /**
     * Records the call.
     *
     * @param {boolean} isWatched - True while any client holds a watch.
     * @returns {void}
     */
    setWatched(isWatched) {
        this.watchedCalls.push(isWatched);
    }

    /**
     * Answers as the real cockpit does for a row it knows or one it does not (any, when it has no sessions).
     *
     * @param {string} sessionId - The session row's id.
     * @returns {Promise<object>} The reply.
     */
    focusSession(sessionId) {
        this.focusSessionCalls.push(sessionId);
        const isKnownSession = this._sourcesByName.sessions?.rows?.some(row => row.id === sessionId) ?? false;
        const reply = isKnownSession
            ? COCKPIT_FOCUSED_REPLY
            : UNKNOWN_SESSION_REPLY;
        return Promise.resolve(reply);
    }

    /**
     * Replaces one source's object and tells every listener it changed, as the cockpit process does.
     *
     * @param {string} sourceName - The source.
     * @param {object|null} sourceObject - Its new object.
     * @returns {void}
     */
    publishSource(sourceName, sourceObject) {
        this._sourcesByName[sourceName] = sourceObject;
        const sourcesByName = {...this._sourcesByName};
        for (const listener of [...this._listenersById.values()])
            listener([sourceName], sourcesByName);
    }
}

/**
 * Owns a name on a connection and waits until the bus says it is owned.
 *
 * @param {Gio.DBusConnection} connection - The owner.
 * @param {string} busName - The well-known name.
 * @returns {Promise<{ownerId: number, isOwned: boolean}>} The id for Gio.bus_unown_name, and whether it was owned in
 *     time.
 */
async function ownName(connection, busName) {
    let isOwned = false;
    const ownerId = Gio.bus_own_name_on_connection(connection, busName, Gio.BusNameOwnerFlags.NONE,
        () => {
            isOwned = true;
        }, null);
    await waitUntil(() => isOwned, BUS_ROUND_TRIP_TIMEOUT_MS);
    return {ownerId, isOwned};
}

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
 * Calls a method and resolves with how it ended, never rejecting.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @param {object} call - The call.
 * @param {string} call.busName - The callee.
 * @param {string} call.objectPath - Its object.
 * @param {string} call.interfaceName - The method's interface.
 * @param {string} call.methodName - The method.
 * @param {GLib.Variant|null} [call.parameters] - Its arguments.
 * @returns {Promise<{reply: GLib.Variant|null, error: Error|null}>} The reply or the failure.
 */
function callAndSettle(connection, {busName, objectPath, interfaceName, methodName, parameters = null}) {
    return new Promise(resolve => {
        connection.call(busName, objectPath, interfaceName, methodName, parameters, null, Gio.DBusCallFlags.NONE,
            BUS_ROUND_TRIP_TIMEOUT_MS, null, (callingConnection, result) => {
                try {
                    resolve({reply: callingConnection.call_finish(result), error: null});
                } catch (error) {
                    resolve({reply: null, error});
                }
            });
    });
}

/**
 * Pings the sampler's name from a connection and waits for the answer. GDBus answers both Ping and a call to an
 * interface its object lacks as it reads them, in order, so once this is answered every Sessions1 call the
 * connection sent the sampler before has been answered too, and its reply handled.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @returns {Promise<boolean>} True once answered; false on an error.
 */
async function roundTripToSampler(connection) {
    const {error} = await callAndSettle(connection, {
        busName: SAMPLER_BUS_NAME, objectPath: SAMPLER_OBJECT_PATH, interfaceName: PEER_INTERFACE_NAME,
        methodName: PING_METHOD,
    });
    return error === null;
}

/**
 * Calls GetState on the cockpit's name from a connection and waits for the answer: every signal the service sent that
 * connection before has then been received, and its handlers run.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @returns {Promise<boolean>} True once answered; false on an error.
 */
async function roundTripToCockpit(connection) {
    const {error} = await callAndSettle(connection, {
        busName: COCKPIT_BUS_NAME, objectPath: COCKPIT_OBJECT_PATH, interfaceName: COCKPIT_INTERFACE_NAME,
        methodName: GET_STATE_METHOD,
    });
    return error === null;
}

/**
 * Records where each call made through a connection's call() goes, and passes the call on unchanged.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @returns {Array<{busName: string, interfaceName: string, methodName: string}>} The calls so far, in order.
 */
function recordCalls(connection) {
    const recordedCalls = [];
    const callThroughConnection = connection.call.bind(connection);
    connection.call = (busName, objectPath, interfaceName, methodName, ...callArguments) => {
        recordedCalls.push({busName, interfaceName, methodName});
        callThroughConnection(busName, objectPath, interfaceName, methodName, ...callArguments);
    };
    return recordedCalls;
}

/**
 * Counts each signal_subscribe made through a connection, and passes each on unchanged. Only calls made from
 * JavaScript are seen: GDBus's own subscriptions (a name watch's) are not.
 *
 * @param {Gio.DBusConnection} connection - The subscriber.
 * @returns {{count: number}} How many so far.
 */
function countSubscriptions(connection) {
    const subscriptionCount = {count: 0};
    const subscribeThroughConnection = connection.signal_subscribe.bind(connection);
    connection.signal_subscribe = (...subscribeArguments) => {
        subscriptionCount.count++;
        return subscribeThroughConnection(...subscribeArguments);
    };
    return subscriptionCount;
}

/**
 * Where each Sessions1 call recorded went, in order.
 *
 * @param {Array<{busName: string, interfaceName: string, methodName: string}>} recordedCalls - recordCalls's list.
 * @param {string} methodName - The Sessions1 method.
 * @returns {string[]} The callee of each such call.
 */
function sessionsCallDestinations(recordedCalls, methodName) {
    return recordedCalls
        .filter(call => call.interfaceName === SESSIONS_INTERFACE_NAME && call.methodName === methodName)
        .map(call => call.busName);
}

/**
 * The sources events that name the sessions, as {names, cause}.
 *
 * @param {object[]} events - A client's events.
 * @returns {Array<{names: string[], cause: string}>} Those events, in order.
 */
function sessionsEventsOf(events) {
    return events
        .filter(event => event.type === 'sources' && event.names.includes(SESSIONS_SOURCE_NAME))
        .map(({names, cause}) => ({names, cause}));
}

/**
 * Waits until a client draws a sessions object.
 *
 * @param {CockpitClient} client - The client.
 * @param {object|null} sessions - The sessions object expected.
 * @returns {Promise<boolean>} True when drawn in time.
 */
function waitForDrawnSessions(client, sessions) {
    return waitUntil(() => isSameAsJson(client.sourcesByName.sessions, sessions), BUS_ROUND_TRIP_TIMEOUT_MS);
}

/**
 * Runs a row on a desk of this row's own on the private bus: it serves cockpits and samplers as the row asks, starts
 * clients with their real defaults, and takes it all down whatever happens (each client destroyed, each name given
 * up, each double destroyed and each connection closed).
 *
 * @param {(desk: object) => Promise<void>} body - The row; gets {clientConnection, serveCockpit, serveSampler,
 *     startClient}: serveCockpit(sessions) and serveSampler({isServingSessions, sessions}) each resolve to a handle
 *     whose release() gives the name up and takes the service down.
 * @returns {Promise<void>}
 */
async function withDesk(body) {
    const connections = [];
    const releases = [];
    const clients = [];
    const openConnection = () => {
        const connection = openPrivateBusConnection();
        connections.push(connection);
        return connection;
    };
    /**
     * Serves a fake cockpit's Cockpit1 under the cockpit's name.
     *
     * @param {object|null} sessions - The cockpit's sessions; null for a cockpit without them.
     * @returns {Promise<object>} {cockpit, service, isNameOwned, release}.
     */
    const serveCockpit = async sessions => {
        const cockpit = new FakeCockpit(sessions);
        const connection = openConnection();
        const service = new CockpitDBusService(cockpit, connection, SERVED_SIDE_OPTIONS);
        const handle = {cockpit, service, isNameOwned: false, ownerId: null, isReleased: false};
        handle.release = () => {
            if (handle.isReleased)
                return;
            handle.isReleased = true;
            if (handle.ownerId !== null)
                Gio.bus_unown_name(handle.ownerId);
            service.destroy();
        };
        releases.push(handle.release);
        const ownership = await ownName(connection, COCKPIT_BUS_NAME);
        handle.ownerId = ownership.ownerId;
        handle.isNameOwned = ownership.isOwned;
        return handle;
    };
    /**
     * Serves a sampler under the sampler's name: ResourcePulse1 always, and Sessions1 beside it when it serves the
     * sessions.
     *
     * @param {object} options - The sampler's kind.
     * @param {boolean} options.isServingSessions - False for a sampler from before Sessions1.
     * @param {object|null} [options.sessions] - The sessions it serves.
     * @returns {Promise<object>} {sessionsSampler, sessionsDouble, uniqueName, isNameOwned, release}; the first two
     *     null for a sampler from before Sessions1.
     */
    const serveSampler = async ({isServingSessions, sessions = null}) => {
        const connection = openConnection();
        const resourcePulseDouble = new ResourcePulseServiceDouble(new FakeSampler(), connection, SERVED_SIDE_OPTIONS);
        const sessionsSampler = isServingSessions ? new FakeSessionsSampler({sessions}) : null;
        const sessionsDouble = isServingSessions
            ? new SessionsServiceDouble(sessionsSampler, connection, SERVED_SIDE_OPTIONS)
            : null;
        const handle = {
            sessionsSampler, sessionsDouble, uniqueName: connection.get_unique_name(),
            isNameOwned: false, ownerId: null, isReleased: false,
        };
        handle.release = () => {
            if (handle.isReleased)
                return;
            handle.isReleased = true;
            if (handle.ownerId !== null)
                Gio.bus_unown_name(handle.ownerId);
            sessionsDouble?.destroy();
            resourcePulseDouble.destroy();
        };
        releases.push(handle.release);
        const ownership = await ownName(connection, SAMPLER_BUS_NAME);
        handle.ownerId = ownership.ownerId;
        handle.isNameOwned = ownership.isOwned;
        return handle;
    };
    /**
     * Starts a client with its real defaults, wanting the Changed subscription as the extension does from enable.
     *
     * @param {Gio.DBusConnection} connection - The client's connection.
     * @param {object} [overrides] - Constructor options to use instead of the real ones.
     * @returns {{client: CockpitClient, events: object[], logged: string[]}} The client, started.
     */
    const startClient = (connection, overrides = {}) => {
        const logged = [];
        const errorLog = new RateLimitedLogger({
            nowUsec: () => GLib.get_monotonic_time(), write: line => logged.push(line),
        });
        const client = new CockpitClient({
            connection,
            errorLog,
            writeInfoLine: () => {},
            ...overrides,
        });
        clients.push(client);
        const events = [];
        client.addListener(event => events.push(event));
        client.setSubscriptionWanted(true);
        client.start();
        return {client, events, logged};
    };
    try {
        await body({clientConnection: openConnection(), serveCockpit, serveSampler, startClient});
    } finally {
        for (const client of clients)
            client.destroy();
        for (const release of releases)
            release();
        closeConnections(connections);
    }
}

test('sessions link on a private bus: a sampler that serves Sessions1, beside a cockpit without sessions: the ' +
    'client draws the sampler\'s sessions, told once as read, and FocusSession goes to the sampler', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler, startClient}) => {
        const sampler = await serveSampler({isServingSessions: true, sessions: SAMPLER_SESSIONS});
        const cockpitService = await serveCockpit(null);
        const {client, events, logged} = startClient(clientConnection);
        const isLive = await waitUntil(() => client.state === LIVE, BUS_ROUND_TRIP_TIMEOUT_MS);
        const isSamplerDrawn = await waitForDrawnSessions(client, SAMPLER_SESSIONS);
        const focusReply = await client.focusSession(SAMPLER_SESSION_ID);
        assertEqual({
            isOwned: [sampler.isNameOwned, cockpitService.isNameOwned], isLive, isSamplerDrawn,
            sessionsEvents: sessionsEventsOf(events), focusReply,
            samplerFocusCalls: sampler.sessionsSampler.focusSessionCalls,
            cockpitFocusCalls: cockpitService.cockpit.focusSessionCalls,
            samplerLines: logged.filter(line => line.includes(SAMPLER_LOG_NEEDLE)),
        }, {
            isOwned: [true, true], isLive: true, isSamplerDrawn: true,
            sessionsEvents: [{names: [SESSIONS_SOURCE_NAME], cause: 'read'}],
            focusReply: {
                focused: true, windowPid: null, error: null, windowPidCandidates: FAKE_SAMPLER_WINDOW_PID_CANDIDATES,
            },
            samplerFocusCalls: [SAMPLER_SESSION_ID], cockpitFocusCalls: [], samplerLines: [],
        });
    }));

test('sessions link on a private bus: a sampler from before Sessions1 (its name owned, Sessions1 not exported, so ' +
    'GDBus refuses), beside a cockpit without sessions: asked once, it is read as serving none, silently; the ' +
    'sessions stay null, and FocusSession answers unknown-session from the cockpit', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler, startClient}) => {
        const recordedCalls = recordCalls(clientConnection);
        const sampler = await serveSampler({isServingSessions: false});
        const cockpitService = await serveCockpit(null);
        const {client, logged} = startClient(clientConnection);
        const isLive = await waitUntil(() => client.state === LIVE, BUS_ROUND_TRIP_TIMEOUT_MS);
        const isAsked = await waitUntil(
            () => sessionsCallDestinations(recordedCalls, GET_SESSIONS_METHOD).length > 0, BUS_ROUND_TRIP_TIMEOUT_MS);
        const isRoundTripDone = await roundTripToSampler(clientConnection);
        const focusReply = await client.focusSession(SAMPLER_SESSION_ID);
        assertEqual({
            isLive, isAsked, isRoundTripDone, sessions: client.sourcesByName.sessions,
            getSessionsDestinations: sessionsCallDestinations(recordedCalls, GET_SESSIONS_METHOD), focusReply,
            cockpitFocusCalls: cockpitService.cockpit.focusSessionCalls,
            samplerLines: logged.filter(line => line.includes(SAMPLER_LOG_NEEDLE)),
        }, {
            isLive: true, isAsked: true, isRoundTripDone: true, sessions: null,
            getSessionsDestinations: [sampler.uniqueName], focusReply: UNKNOWN_SESSION_REPLY,
            cockpitFocusCalls: [SAMPLER_SESSION_ID], samplerLines: [],
        });
    }));

test('sessions link on a private bus: a sampler from before Sessions1, beside a cockpit with sessions: the ' +
    'sessions and FocusSession both come from the cockpit, as before Sessions1', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler, startClient}) => {
        const recordedCalls = recordCalls(clientConnection);
        await serveSampler({isServingSessions: false});
        const cockpitService = await serveCockpit(COCKPIT_SESSIONS);
        const {client, events} = startClient(clientConnection);
        const isCockpitDrawn = await waitForDrawnSessions(client, COCKPIT_SESSIONS);
        const isAsked = await waitUntil(
            () => sessionsCallDestinations(recordedCalls, GET_SESSIONS_METHOD).length > 0, BUS_ROUND_TRIP_TIMEOUT_MS);
        const isRoundTripDone = await roundTripToSampler(clientConnection);
        const focusReply = await client.focusSession(COCKPIT_SESSION_ID);
        assertEqual({
            isCockpitDrawn, isAsked, isRoundTripDone, sessions: client.sourcesByName.sessions,
            sessionsEvents: sessionsEventsOf(events), focusReply,
            cockpitFocusCalls: cockpitService.cockpit.focusSessionCalls,
        }, {
            isCockpitDrawn: true, isAsked: true, isRoundTripDone: true, sessions: COCKPIT_SESSIONS,
            sessionsEvents: [{names: [SESSIONS_SOURCE_NAME, 'network', 'mounts'], cause: 'read'}],
            focusReply: COCKPIT_FOCUSED_REPLY,
            cockpitFocusCalls: [COCKPIT_SESSION_ID],
        });
    }));

test('sessions link on a private bus: an extension from before Sessions1, a client of Cockpit1 alone, reads null ' +
    'sessions and an unknown-session FocusSession from a cockpit without sessions while the sampler serves them, and ' +
    'asks the sampler nothing', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler}) => {
        const sampler = await serveSampler({isServingSessions: true, sessions: SAMPLER_SESSIONS});
        await serveCockpit(null);
        const stateAnswer = await callAndSettle(clientConnection, {
            busName: COCKPIT_BUS_NAME, objectPath: COCKPIT_OBJECT_PATH, interfaceName: COCKPIT_INTERFACE_NAME,
            methodName: GET_STATE_METHOD,
        });
        const focusAnswer = await callAndSettle(clientConnection, {
            busName: COCKPIT_BUS_NAME, objectPath: COCKPIT_OBJECT_PATH, interfaceName: COCKPIT_INTERFACE_NAME,
            methodName: FOCUS_SESSION_METHOD, parameters: new GLib.Variant(ONE_STRING_SIGNATURE, [SAMPLER_SESSION_ID]),
        });
        const [stateText] = stateAnswer.reply?.deepUnpack() ?? [null];
        const [focusText] = focusAnswer.reply?.deepUnpack() ?? [null];
        const cockpitSessions = parseCockpitStatePayload(stateText)?.sources.sessions;
        assertEqual({
            errors: [stateAnswer.error, focusAnswer.error], sessions: cockpitSessions,
            focusReply: parseFocusSessionReply(focusText), samplerCalls: sampler.sessionsDouble.calledMethodNames,
        }, {
            errors: [null, null], sessions: null, focusReply: UNKNOWN_SESSION_REPLY, samplerCalls: [],
        });
    }));

test('sessions link on a private bus: a sampler that serves Sessions1 but has sampled no sessions yet (GetSessions ' +
    'answers null), beside a cockpit with sessions: the cockpit\'s are drawn and focused and nothing more is told, ' +
    'with the sampler\'s answer read (its watch held); its first sessions switch to them, told once (cause changed)', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler, startClient}) => {
        const sampler = await serveSampler({isServingSessions: true, sessions: null});
        const cockpitService = await serveCockpit(COCKPIT_SESSIONS);
        const {client, events} = startClient(clientConnection);
        client.setWatchWanted(true);
        const isLive = await waitUntil(() => client.state === LIVE, BUS_ROUND_TRIP_TIMEOUT_MS);
        // WatchSessions goes out only once the GetSessions answer was applied.
        const isSamplerAnswerRead = await waitUntil(() => sampler.sessionsDouble.watchCount === 1,
            BUS_ROUND_TRIP_TIMEOUT_MS);
        const drawnBeforeFirstSessions = client.sourcesByName.sessions;
        const focusBeforeFirstSessions = await client.focusSession(COCKPIT_SESSION_ID);
        const eventsBeforeFirstSessions = sessionsEventsOf(events);
        sampler.sessionsSampler.publish(SAMPLER_SESSIONS);
        const isSamplerDrawn = await waitForDrawnSessions(client, SAMPLER_SESSIONS);
        const focusAfterFirstSessions = await client.focusSession(SAMPLER_SESSION_ID);
        assertEqual({
            isLive, isSamplerAnswerRead, drawnBeforeFirstSessions, focusBeforeFirstSessions, eventsBeforeFirstSessions,
            isSamplerDrawn, focusAfterFirstSessions, sessionsEvents: sessionsEventsOf(events),
            cockpitFocusCalls: cockpitService.cockpit.focusSessionCalls,
            samplerFocusCalls: sampler.sessionsSampler.focusSessionCalls,
        }, {
            isLive: true, isSamplerAnswerRead: true, drawnBeforeFirstSessions: COCKPIT_SESSIONS,
            focusBeforeFirstSessions: COCKPIT_FOCUSED_REPLY,
            eventsBeforeFirstSessions: [{names: [SESSIONS_SOURCE_NAME, 'network', 'mounts'], cause: 'read'}],
            isSamplerDrawn: true,
            focusAfterFirstSessions: {
                focused: true, windowPid: null, error: null, windowPidCandidates: FAKE_SAMPLER_WINDOW_PID_CANDIDATES,
            },
            sessionsEvents: [
                {names: [SESSIONS_SOURCE_NAME, 'network', 'mounts'], cause: 'read'},
                {names: [SESSIONS_SOURCE_NAME], cause: 'changed'},
            ],
            cockpitFocusCalls: [COCKPIT_SESSION_ID], samplerFocusCalls: [SAMPLER_SESSION_ID],
        });
    }));

test('sessions link on a private bus: a sampler that serves Sessions1 beside a cockpit that still has sessions: the ' +
    'sampler\'s are drawn; a cockpit Changed of its sessions is neither drawn nor told, a SessionsChanged is (cause ' +
    'changed), and FocusSession goes to the sampler', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler, startClient}) => {
        const sampler = await serveSampler({isServingSessions: true, sessions: SAMPLER_SESSIONS});
        const cockpitService = await serveCockpit(COCKPIT_SESSIONS);
        const {client, events} = startClient(clientConnection);
        // A live link on the same connection, subscribed: it seeing the Changed proves the Changed reached the
        // connection.
        const controlSignals = [];
        const control = createCockpitLink(clientConnection, {
            onOwnerChanged: () => {}, onSignal: parameters => controlSignals.push(parameters),
        });
        control.setSubscribed(true);
        try {
            const isLive = await waitUntil(() => client.state === LIVE, BUS_ROUND_TRIP_TIMEOUT_MS);
            const isSamplerDrawn = await waitForDrawnSessions(client, SAMPLER_SESSIONS);
            await roundTripToCockpit(clientConnection);
            const eventCountBeforeChanges = events.length;
            cockpitService.cockpit.publishSource(SESSIONS_SOURCE_NAME, RESAMPLED_COCKPIT_SESSIONS);
            const hasControlSeenChange = await waitUntil(() => controlSignals.length >= 1, BUS_ROUND_TRIP_TIMEOUT_MS);
            const isRoundTripDone = await roundTripToCockpit(clientConnection);
            const drawnAfterCockpitChange = client.sourcesByName.sessions;
            const eventsAfterCockpitChange = events.slice(eventCountBeforeChanges);
            sampler.sessionsSampler.publish(RESAMPLED_SAMPLER_SESSIONS);
            const isSamplerChangeDrawn = await waitForDrawnSessions(client, RESAMPLED_SAMPLER_SESSIONS);
            const focusReply = await client.focusSession(COCKPIT_SESSION_ID);
            assertEqual({
                isLive, isSamplerDrawn, hasControlSeenChange, isRoundTripDone, drawnAfterCockpitChange,
                eventsAfterCockpitChange, isSamplerChangeDrawn,
                eventsAfterChanges: events.slice(eventCountBeforeChanges),
                focusReply, samplerFocusCalls: sampler.sessionsSampler.focusSessionCalls,
                cockpitFocusCalls: cockpitService.cockpit.focusSessionCalls,
            }, {
                isLive: true, isSamplerDrawn: true, hasControlSeenChange: true, isRoundTripDone: true,
                drawnAfterCockpitChange: SAMPLER_SESSIONS, eventsAfterCockpitChange: [], isSamplerChangeDrawn: true,
                eventsAfterChanges: [{type: 'sources', names: [SESSIONS_SOURCE_NAME], cause: 'changed'}],
                focusReply: UNKNOWN_SESSION_REPLY, samplerFocusCalls: [COCKPIT_SESSION_ID], cockpitFocusCalls: [],
            });
        } finally {
            control.destroy();
        }
    }));

test('sessions link on a private bus: the names change owners: the sampler\'s from one before Sessions1 to one that ' +
    'serves it, the cockpit\'s to a second cockpit, then the sampler\'s back to one before Sessions1: the client asks ' +
    'each new sampler once and switches over each time, told as read', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler, startClient}) => {
        const recordedCalls = recordCalls(clientConnection);
        const firstSampler = await serveSampler({isServingSessions: false});
        const firstCockpit = await serveCockpit(COCKPIT_SESSIONS);
        const {client, events} = startClient(clientConnection);
        const isFirstCockpitDrawn = await waitForDrawnSessions(client, COCKPIT_SESSIONS);
        await waitUntil(() => sessionsCallDestinations(recordedCalls, GET_SESSIONS_METHOD).length > 0,
            BUS_ROUND_TRIP_TIMEOUT_MS);
        await roundTripToSampler(clientConnection);
        firstSampler.release();
        const servingSampler = await serveSampler({isServingSessions: true, sessions: SAMPLER_SESSIONS});
        const isSamplerDrawn = await waitForDrawnSessions(client, SAMPLER_SESSIONS);
        firstCockpit.release();
        const isCockpitVanished = await waitUntil(() => client.state === VANISHED, BUS_ROUND_TRIP_TIMEOUT_MS);
        await serveCockpit(SECOND_COCKPIT_SESSIONS);
        const isLiveAgain = await waitUntil(() => client.state === LIVE, BUS_ROUND_TRIP_TIMEOUT_MS);
        const drawnWithSecondCockpit = client.sourcesByName.sessions;
        servingSampler.release();
        const lastSampler = await serveSampler({isServingSessions: false});
        const isSecondCockpitDrawn = await waitForDrawnSessions(client, SECOND_COCKPIT_SESSIONS);
        const focusReply = await client.focusSession(SECOND_COCKPIT_SESSION_ID);
        assertEqual({
            isFirstCockpitDrawn, isSamplerDrawn, isCockpitVanished, isLiveAgain, drawnWithSecondCockpit,
            isSecondCockpitDrawn, focusReply,
            getSessionsDestinations: sessionsCallDestinations(recordedCalls, GET_SESSIONS_METHOD),
            sessionsEvents: sessionsEventsOf(events),
        }, {
            isFirstCockpitDrawn: true, isSamplerDrawn: true, isCockpitVanished: true, isLiveAgain: true,
            drawnWithSecondCockpit: SAMPLER_SESSIONS, isSecondCockpitDrawn: true,
            focusReply: COCKPIT_FOCUSED_REPLY,
            getSessionsDestinations: [firstSampler.uniqueName, servingSampler.uniqueName, lastSampler.uniqueName],
            sessionsEvents: [
                {names: [SESSIONS_SOURCE_NAME, 'network', 'mounts'], cause: 'read'},
                {names: [SESSIONS_SOURCE_NAME], cause: 'read'},
                {names: [SESSIONS_SOURCE_NAME], cause: 'read'},
            ],
        });
    }));

test('sessions link on a private bus: with no cockpit owner ever, the sampler is asked nothing at all, its ' +
    'SessionsChanged is not subscribed to, and the double sees no call, though the client follows the sampler\'s ' +
    'name and wants the subscription and the watch', () =>
    withDesk(async ({clientConnection, serveSampler, startClient}) => {
        const recordedCalls = recordCalls(clientConnection);
        const subscriptions = countSubscriptions(clientConnection);
        const sampler = await serveSampler({isServingSessions: true, sessions: SAMPLER_SESSIONS});
        const samplerOwnerReports = [];
        const createRecordedSessionsLink = (connection, {onOwnerChanged, onSignal}) =>
            createSamplerSessionsLink(connection, {
                onOwnerChanged: nameOwner => {
                    samplerOwnerReports.push(nameOwner);
                    onOwnerChanged(nameOwner);
                },
                onSignal,
            });
        const {client} = startClient(clientConnection, {createSessionsLink: createRecordedSessionsLink});
        client.setWatchWanted(true);
        const isSamplerOwnerSeen = await waitUntil(() => samplerOwnerReports.includes(sampler.uniqueName),
            BUS_ROUND_TRIP_TIMEOUT_MS);
        const isRoundTripDone = await roundTripToSampler(clientConnection);
        assertEqual({
            isSamplerOwnerSeen, isRoundTripDone, state: client.state, sessions: client.sourcesByName.sessions,
            sessionsCalls: recordedCalls.filter(call => call.interfaceName === SESSIONS_INTERFACE_NAME),
            subscriptionCount: subscriptions.count, samplerCalls: sampler.sessionsDouble.calledMethodNames,
            sessionsWatchedCalls: sampler.sessionsSampler.sessionsWatchedCalls,
        }, {
            isSamplerOwnerSeen: true, isRoundTripDone: true, state: STARTING, sessions: null, sessionsCalls: [],
            subscriptionCount: 0, samplerCalls: [], sessionsWatchedCalls: [],
        });
    }));

test('sessions link on a private bus: a watch wanted from the start is sent to the sampler once its sessions are ' +
    'read, held while wanted, and released by destroy() although the connection stays open, as the shell\'s does', () =>
    withDesk(async ({clientConnection, serveCockpit, serveSampler, startClient}) => {
        const sampler = await serveSampler({isServingSessions: true, sessions: SAMPLER_SESSIONS});
        const cockpitService = await serveCockpit(null);
        const {client} = startClient(clientConnection);
        client.setWatchWanted(true);
        const isWatched = await waitUntil(
            () => sampler.sessionsDouble.watchCount === 1 && cockpitService.service.watchCount === 1,
            BUS_ROUND_TRIP_TIMEOUT_MS);
        client.destroy();
        const isReleased = await waitUntil(
            () => sampler.sessionsDouble.watchCount === 0 && cockpitService.service.watchCount === 0,
            BUS_ROUND_TRIP_TIMEOUT_MS);
        assertEqual({
            isWatched, isReleased, samplerCalls: sampler.sessionsDouble.calledMethodNames,
            sessionsWatchedCalls: sampler.sessionsSampler.sessionsWatchedCalls,
            cockpitWatchedCalls: cockpitService.cockpit.watchedCalls, isConnectionOpen: !clientConnection.is_closed(),
        }, {
            isWatched: true, isReleased: true,
            samplerCalls: [GET_SESSIONS_METHOD, WATCH_SESSIONS_METHOD, UNWATCH_SESSIONS_METHOD],
            sessionsWatchedCalls: [true, false], cockpitWatchedCalls: [true, false], isConnectionOpen: true,
        });
    }));
