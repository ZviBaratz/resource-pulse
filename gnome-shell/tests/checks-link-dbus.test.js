// The checks queue between the sampler and the extension on a PRIVATE message bus: the double that defines what the
// sampler is to serve (checksDouble.js), and samplerChecksClient.js with its real link against it, and against a
// sampler from before Checks1 (serviceDouble.js's ResourcePulse1 alone on the object). Run only by run-private-bus.js
// under `dbus-run-session`, never by run.js. Every connection is opened by privateBus.js's openPrivateBusConnection,
// which refuses anything but the private bus.
import Gio from 'gi://Gio';
import {test, assertEqual} from './harness.js';
import {openPrivateBusConnection, waitUntil} from './privateBus.js';
import {
    CALL_TIMEOUT_MS, INTROSPECTABLE_INTERFACE_NAME, INTROSPECT_METHOD, STRING_REPLY_TYPE, callMethod,
    closeConnection, describeInterface,
} from './busCalls.js';
import {ChecksServiceDouble, FakeChecksGate} from './checksDouble.js';
import {MOVING_HOUR, READ_MINUTE_USEC, makeChecks} from './checksFixtures.js';
import {FakeSampler} from './fakeSampler.js';
import {ResourcePulseServiceDouble} from './serviceDouble.js';
import {
    CHECKS_INTERFACE_XML, parseChecksChangedPayload, parseChecksStatePayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';
import {RateLimitedLogger} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {SamplerChecksClient} from '../extensions/resource-pulse@zvibaratz.github.io/samplerChecksClient.js';

const BUS_NAME = 'io.github.zvibaratz.ResourcePulse1';
const OBJECT_PATH = '/io/github/zvibaratz/ResourcePulse1';
const INTERFACE_NAME = 'io.github.zvibaratz.ResourcePulse.Checks1';
const GET = 'GetChecks';
const WATCH = 'WatchChecks';
const UNWATCH = 'UnwatchChecks';
const SERVICE_STARTED_AT_USEC = 1_794_000_000_000_000;
const PUBLISHED_AT_USEC = 1_794_000_002_000_000;
const MICROSECONDS_PER_MINUTE = 60_000_000;
const CHECKS = makeChecks();
const CHANGED_CHECKS = makeChecks({waitingCount: 17});
/** CHECKS read again a minute later, with nothing new in them. */
const CHECKS_A_MINUTE_LATER = makeChecks({
    hour: `${MOVING_HOUR.slice(1)}r`, hourLastMinuteUsec: READ_MINUTE_USEC + MICROSECONDS_PER_MINUTE,
});

/**
 * Runs a row with a place for what it opens, and closes it all after, the last opened first.
 *
 * @param {(scope: {open: () => Gio.DBusConnection, onEnd: (release: () => void) => void}) => Promise<void>} body -
 *     The row: open() gives a connection to the private bus, onEnd takes what to run at the end.
 * @returns {Promise<void>}
 */
async function withScope(body) {
    const connections = [];
    const releases = [];
    try {
        await body({
            open: () => {
                const connection = openPrivateBusConnection();
                connections.push(connection);
                return connection;
            },
            onEnd: release => releases.push(release),
        });
    } finally {
        for (const release of releases.reverse())
            release();
        for (const connection of connections) {
            if (!connection.is_closed())
                connection.close_sync(null);
        }
    }
}

/**
 * Exports the double on a connection of its own.
 *
 * @param {object} scope - withScope's.
 * @param {FakeChecksGate} gate - The gate it reads.
 * @returns {{connection: Gio.DBusConnection, service: ChecksServiceDouble}} The double and where it is.
 */
function serveChecks(scope, gate) {
    const connection = scope.open();
    const service = new ChecksServiceDouble(gate, connection,
        {serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, nowRealUsec: () => PUBLISHED_AT_USEC});
    scope.onEnd(() => service.destroy());
    return {connection, service};
}

/**
 * Owns the sampler's bus name on a connection until the row ends, or until it is released.
 *
 * @param {object} scope - withScope's.
 * @param {Gio.DBusConnection} connection - The owner.
 * @returns {Promise<() => void>} Releases the name.
 */
async function ownSamplerName(scope, connection) {
    let isOwned = false;
    let ownerId = Gio.bus_own_name_on_connection(connection, BUS_NAME, Gio.BusNameOwnerFlags.NONE, () => {
        isOwned = true;
    }, null);
    const release = () => {
        if (ownerId !== null)
            Gio.bus_unown_name(ownerId);
        ownerId = null;
    };
    scope.onEnd(release);
    await waitUntil(() => isOwned, CALL_TIMEOUT_MS);
    return release;
}

/**
 * Makes a client with its real link on a connection of its own.
 *
 * @param {object} scope - withScope's.
 * @returns {{client: SamplerChecksClient, logged: string[], toldCounts: Array<number|null>}} toldCounts has the
 *     checks waiting at each telling, null for no checks held.
 */
function followChecks(scope) {
    const logged = [];
    const toldCounts = [];
    const client = new SamplerChecksClient(scope.open(), {
        errorLog: new RateLimitedLogger({nowUsec: () => SERVICE_STARTED_AT_USEC, write: line => logged.push(line)}),
        onChecksChanged: () => toldCounts.push(client.checks?.waitingCount ?? null),
    });
    scope.onEnd(() => client.destroy());
    return {client, logged, toldCounts};
}

/**
 * Calls one of the double's methods.
 *
 * @param {Gio.DBusConnection} connection - The caller.
 * @param {Gio.DBusConnection} serviceConnection - Where the double is.
 * @param {string} methodName - The method.
 * @returns {Promise<GLib.Variant>} Its reply.
 */
function callChecks(connection, serviceConnection, methodName) {
    return callMethod(connection, {destination: serviceConnection.get_unique_name(), objectPath: OBJECT_PATH,
        interfaceName: INTERFACE_NAME, methodName});
}

test('checks double on a private bus: it exports Checks1 as lib/checksProtocol.js describes it', () =>
    withScope(async scope => {
        const {connection: serviceConnection} = serveChecks(scope, new FakeChecksGate(CHECKS));
        const introspection = await callMethod(scope.open(), {
            destination: serviceConnection.get_unique_name(), objectPath: OBJECT_PATH,
            interfaceName: INTROSPECTABLE_INTERFACE_NAME, methodName: INTROSPECT_METHOD, replyType: STRING_REPLY_TYPE,
        });
        const [servedXml] = introspection.deepUnpack();
        const [served, described] = [servedXml, CHECKS_INTERFACE_XML].map(xml =>
            describeInterface(Gio.DBusNodeInfo.new_for_xml(xml).lookup_interface(INTERFACE_NAME)));
        assertEqual(served, described);
    }));

test('checks double on a private bus: with no watch the gate is read for a GetChecks alone; with one, at the ' +
    'watch and at each tick, and GetChecks answers the last of these', () => withScope(async scope => {
    const gate = new FakeChecksGate(CHECKS);
    const {connection: serviceConnection, service} = serveChecks(scope, gate);
    const caller = scope.open();
    const readCounts = [];
    service.tick();
    readCounts.push(gate.readCount);
    const reply = await callChecks(caller, serviceConnection, GET);
    readCounts.push(gate.readCount);
    await callChecks(caller, serviceConnection, WATCH);
    readCounts.push(gate.readCount);
    service.tick();
    await callChecks(caller, serviceConnection, GET);
    readCounts.push(gate.readCount);
    await callChecks(caller, serviceConnection, UNWATCH);
    service.tick();
    readCounts.push(gate.readCount);
    const [stateText] = reply.deepUnpack();
    assertEqual([readCounts, parseChecksStatePayload(stateText)], [[0, 1, 2, 3, 3],
        {protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: null, checks: CHECKS}]);
}));

test('checks double on a private bus: a tick sends a change once, whole, and nothing when only a minute has ' +
    'passed; GetChecks then answers that change and when it was sent', () =>
    withScope(async scope => {
        const gate = new FakeChecksGate(CHECKS);
        const {connection: serviceConnection, service} = serveChecks(scope, gate);
        const caller = scope.open();
        const changes = [];
        const subscriptionId = caller.signal_subscribe(serviceConnection.get_unique_name(), INTERFACE_NAME,
            'ChecksChanged', OBJECT_PATH, null, Gio.DBusSignalFlags.NONE, (...signalArguments) => {
                const [changedText] = signalArguments.at(-1).deepUnpack();
                changes.push(parseChecksChangedPayload(changedText));
            });
        scope.onEnd(() => caller.signal_unsubscribe(subscriptionId));
        await callChecks(caller, serviceConnection, WATCH);
        for (const checks of [CHECKS, CHECKS_A_MINUTE_LATER, CHANGED_CHECKS, CHANGED_CHECKS]) {
            gate.checks = checks;
            service.tick();
        }
        const reply = await callChecks(caller, serviceConnection, GET);
        const [stateText] = reply.deepUnpack();
        assertEqual([changes, parseChecksStatePayload(stateText)], [
            [{publishedAtUsec: PUBLISHED_AT_USEC, checks: CHANGED_CHECKS}],
            {protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: PUBLISHED_AT_USEC,
                checks: CHANGED_CHECKS},
        ]);
    }));

test('checks double on a private bus: watches are counted per caller, an unwatch drops only the caller\'s own, and a ' +
    'caller that leaves the bus leaves none', () => withScope(async scope => {
    const {connection: serviceConnection, service} = serveChecks(scope, new FakeChecksGate(CHECKS));
    const [staying, leaving] = [scope.open(), scope.open()];
    const watchCounts = [];
    for (const [caller, methodName] of [[staying, WATCH], [leaving, WATCH], [leaving, WATCH], [staying, UNWATCH],
        [staying, UNWATCH], [staying, WATCH]]) {
        await callChecks(caller, serviceConnection, methodName);
        watchCounts.push(service.watchCount);
    }
    await closeConnection(leaving);
    await waitUntil(() => service.watchCount === 1, CALL_TIMEOUT_MS);
    assertEqual([watchCounts, service.watchCount], [[1, 2, 3, 2, 2, 3], 1]);
}));

test('checks double on a private bus: a gate that cannot be read is sent as null checks, once', () =>
    withScope(async scope => {
        const gate = new FakeChecksGate(CHECKS);
        const {connection: serviceConnection, service} = serveChecks(scope, gate);
        const {client, toldCounts} = followChecks(scope);
        client.setWatchWanted(true);
        await ownSamplerName(scope, serviceConnection);
        await waitUntil(() => toldCounts.length === 1, CALL_TIMEOUT_MS);
        gate.checks = null;
        service.tick();
        service.tick();
        gate.checks = CHANGED_CHECKS;
        service.tick();
        await waitUntil(() => toldCounts.length === 3, CALL_TIMEOUT_MS);
        assertEqual([toldCounts, client.isAbsent], [[18, null, 17], false]);
    }));

test('checks link on a private bus: seen, the client watches and reads, takes each change, and lets the watch ' +
    'go when covered and when destroyed', () => withScope(async scope => {
    const gate = new FakeChecksGate(CHECKS);
    const {connection: serviceConnection, service} = serveChecks(scope, gate);
    const {client, logged, toldCounts} = followChecks(scope);
    client.setWatchWanted(true);
    await ownSamplerName(scope, serviceConnection);
    await waitUntil(() => toldCounts.length === 1, CALL_TIMEOUT_MS);
    const watchCounts = [service.watchCount];
    gate.checks = CHANGED_CHECKS;
    service.tick();
    await waitUntil(() => toldCounts.length === 2, CALL_TIMEOUT_MS);
    client.setWatchWanted(false);
    await waitUntil(() => service.watchCount === 0, CALL_TIMEOUT_MS);
    watchCounts.push(service.watchCount);
    client.setWatchWanted(true);
    await waitUntil(() => toldCounts.length === 3, CALL_TIMEOUT_MS);
    watchCounts.push(service.watchCount);
    client.destroy();
    await waitUntil(() => service.watchCount === 0, CALL_TIMEOUT_MS);
    watchCounts.push(service.watchCount);
    assertEqual([watchCounts, toldCounts, service.calledMethodNames, logged],
        [[1, 0, 1, 0], [18, 17, 17], [WATCH, GET, UNWATCH, WATCH, GET, UNWATCH], []]);
}));

test('checks link on a private bus: a sampler from before Checks1 is no tile and no line in the journal; one that ' +
    'serves it, taking the name over, is read', () => withScope(async scope => {
    const olderConnection = scope.open();
    const olderSampler = new ResourcePulseServiceDouble(new FakeSampler(), olderConnection, {logWriter: () => {}});
    scope.onEnd(() => olderSampler.destroy());
    const releaseName = await ownSamplerName(scope, olderConnection);
    const {client, logged, toldCounts} = followChecks(scope);
    client.setWatchWanted(true);
    await waitUntil(() => toldCounts.length === 1, CALL_TIMEOUT_MS);
    const outcomes = [[client.isAbsent, client.isWatchHeld, client.checks]];
    releaseName();
    const {connection: serviceConnection, service} = serveChecks(scope, new FakeChecksGate(CHECKS));
    await ownSamplerName(scope, serviceConnection);
    await waitUntil(() => toldCounts.length === 2, CALL_TIMEOUT_MS);
    outcomes.push([client.isAbsent, client.isWatchHeld, client.checks]);
    assertEqual([outcomes, service.watchCount, logged], [[[true, false, null], [false, true, CHECKS]], 1, []]);
}));
