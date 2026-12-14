// The checks queue the nested harness's replay service serves (`start --replay --checks fixture`) on a PRIVATE message
// bus: nested/checksServer.js's ChecksServer, the class the tests' double is, over the run's checks fixture file
// (nested/checksFileGate.js), given the extension's own lib/checksProtocol.js and lib/checksHour.js as the replay
// service gives them. The replay service calls the server's tick right after each Sample it sends (its wiring is read
// as text in nestedHarness.test.js, since the service runs at import); here a row calls the tick itself. Run only by
// run-private-bus.js under `dbus-run-session`, never by run.js. Every connection is opened by privateBus.js's
// openPrivateBusConnection, which refuses anything but the private bus.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {openPrivateBusConnection} from './privateBus.js';
import {callMethod} from './busCalls.js';
import {MOVING_HOUR, READ_MINUTE_USEC, makeChecks} from './checksFixtures.js';
import {removeTree} from './fixtureTrees.js';
import {ChecksFileGate} from './nested/checksFileGate.js';
import {ChecksServer} from './nested/checksServer.js';
import {isSameChecks} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksHour.js';
import * as checksProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

const OBJECT_PATH = checksProtocol.CHECKS_OBJECT_PATH;
const INTERFACE_NAME = checksProtocol.CHECKS_INTERFACE_NAME;
const SERVICE_STARTED_AT_USEC = 1_794_000_000_000_000;
const PUBLISHED_AT_USEC = 1_794_000_002_000_000;
const MICROSECONDS_PER_MINUTE = 60_000_000;
const CHECKS = makeChecks();
const CHANGED_CHECKS = makeChecks({waitingCount: 17});
/** CHECKS read again a minute later, with nothing new in them: only time has passed. */
const CHECKS_A_MINUTE_LATER = makeChecks({
    hour: `${MOVING_HOUR.slice(1)}r`, hourLastMinuteUsec: READ_MINUTE_USEC + MICROSECONDS_PER_MINUTE,
});
const FIXTURE_FILE_NAME = 'checks-fixture.json';
/** The modification times a row gives the file, in whole seconds: each write names its own. */
const FIRST_MODIFIED_SECONDS = 1_794_000_000;
const MODIFIED_ATTRIBUTE = 'time::modified';
const MODIFIED_MICROSECONDS_ATTRIBUTE = 'time::modified-usec';

/**
 * Writes the fixture file with a modification time of the row's choosing, so a row says when the time changed.
 *
 * @param {string} filePath - The file.
 * @param {string} fileText - What it holds.
 * @param {number} modifiedSeconds - Its modification time, in whole seconds.
 * @returns {void}
 */
function writeFixture(filePath, fileText, modifiedSeconds) {
    GLib.file_set_contents(filePath, fileText);
    const file = Gio.File.new_for_path(filePath);
    file.set_attribute_uint64(MODIFIED_ATTRIBUTE, modifiedSeconds, Gio.FileQueryInfoFlags.NONE, null);
    file.set_attribute_uint32(MODIFIED_MICROSECONDS_ATTRIBUTE, 0, Gio.FileQueryInfoFlags.NONE, null);
}

/**
 * Runs a row with the server exported over a fixture file of its own, a caller beside it, and the changes the caller
 * hears; takes it all down after.
 *
 * @param {(fixture: object) => Promise<void>} body - The row; gets `server`, `gate`, `fixturePath`, `problems` (what
 *     the gate logged), `changes` (each ChecksChanged parsed), and `call(methodName)`, which calls one of Checks1's
 *     methods from the caller and resolves to GetChecks's state parsed, or null for the others.
 * @param {string} firstFixtureText - The file's text before the server starts.
 * @returns {Promise<void>}
 */
async function withServedFixture(body, firstFixtureText) {
    const fixtureDirectoryPath = GLib.dir_make_tmp('resource-pulse-replay-checks-XXXXXX');
    const fixturePath = GLib.build_filenamev([fixtureDirectoryPath, FIXTURE_FILE_NAME]);
    const serviceConnection = openPrivateBusConnection();
    const callerConnection = openPrivateBusConnection();
    let server = null;
    let subscriptionId = null;
    try {
        writeFixture(fixturePath, firstFixtureText, FIRST_MODIFIED_SECONDS);
        const problems = [];
        const gate = new ChecksFileGate(fixturePath, problem => problems.push(problem));
        server = new ChecksServer({checksProtocol, isSameChecks}, gate, serviceConnection,
            {serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, nowRealUsec: () => PUBLISHED_AT_USEC});
        const changes = [];
        subscriptionId = callerConnection.signal_subscribe(serviceConnection.get_unique_name(), INTERFACE_NAME,
            checksProtocol.CHECKS_CHANGED_SIGNAL_NAME, OBJECT_PATH, null, Gio.DBusSignalFlags.NONE,
            (...signalArguments) => {
                const [changedText] = signalArguments.at(-1).deepUnpack();
                changes.push(checksProtocol.parseChecksChangedPayload(changedText));
            });
        const call = async methodName => {
            const reply = await callMethod(callerConnection, {destination: serviceConnection.get_unique_name(),
                objectPath: OBJECT_PATH, interfaceName: INTERFACE_NAME, methodName});
            if (methodName !== checksProtocol.GET_CHECKS_METHOD_NAME)
                return null;
            const [stateText] = reply.deepUnpack();
            return checksProtocol.parseChecksStatePayload(stateText);
        };
        await body({server, gate, fixturePath, problems, changes, call});
    } finally {
        if (subscriptionId !== null)
            callerConnection.signal_unsubscribe(subscriptionId);
        server?.destroy();
        for (const connection of [callerConnection, serviceConnection]) {
            if (!connection.is_closed())
                connection.close_sync(null);
        }
        removeTree(fixtureDirectoryPath);
    }
}

/**
 * Lets the signals already sent reach the caller: a call made after them is answered after them.
 *
 * @param {(methodName: string) => Promise<object|null>} call - withServedFixture's.
 * @returns {Promise<void>}
 */
async function settleSignals(call) {
    await call(checksProtocol.GET_CHECKS_METHOD_NAME);
}

test('replay checks on a private bus: with no watch a GetChecks reads the fixture file for its answer, in the ' +
    'extension\'s own payload; a tick with no watch looks at nothing, and a rewrite sends nothing', () =>
    withServedFixture(async ({server, gate, fixturePath, changes, call}) => {
        const looks = [];
        const unwatchedTicks = 3;
        for (let tickIndex = 0; tickIndex < unwatchedTicks; tickIndex++)
            server.tick();
        looks.push([gate.lookCount, gate.fileReadCount]);
        const firstState = await call(checksProtocol.GET_CHECKS_METHOD_NAME);
        looks.push([gate.lookCount, gate.fileReadCount]);
        writeFixture(fixturePath, JSON.stringify(CHANGED_CHECKS), FIRST_MODIFIED_SECONDS + 1);
        server.tick();
        looks.push([gate.lookCount, gate.fileReadCount]);
        const secondState = await call(checksProtocol.GET_CHECKS_METHOD_NAME);
        looks.push([gate.lookCount, gate.fileReadCount]);
        assertEqual({looks, firstState, secondState, changes}, {
            looks: [[0, 0], [1, 1], [1, 1], [2, 2]],
            firstState: {protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: null,
                checks: checksProtocol.parseChecks(CHECKS)},
            secondState: {protocol: 1, serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: null,
                checks: checksProtocol.parseChecks(CHANGED_CHECKS)},
            changes: [],
        });
    }, JSON.stringify(CHECKS)));

test('replay checks on a private bus: the first watch reads the file; each watched tick looks at its time and reads ' +
    'it again only when that time changed (new text under the old time is not read); one ChecksChanged a real ' +
    'difference, none when only a minute has passed, none for a tick with nothing new', () =>
    withServedFixture(async ({server, gate, fixturePath, changes, call}) => {
        const looks = [];
        await call(checksProtocol.WATCH_CHECKS_METHOD_NAME);
        looks.push([gate.lookCount, gate.fileReadCount]);
        server.tick();
        looks.push([gate.lookCount, gate.fileReadCount]);
        // New text, the old time: a look does not read it.
        writeFixture(fixturePath, JSON.stringify(CHANGED_CHECKS), FIRST_MODIFIED_SECONDS);
        server.tick();
        looks.push([gate.lookCount, gate.fileReadCount]);
        // Only a minute has passed in the checks, at a new time: read, and nothing sent.
        writeFixture(fixturePath, JSON.stringify(CHECKS_A_MINUTE_LATER), FIRST_MODIFIED_SECONDS + 1);
        server.tick();
        looks.push([gate.lookCount, gate.fileReadCount]);
        // A real difference at a new time: read, and one change sent; the ticks after it send nothing more.
        writeFixture(fixturePath, JSON.stringify(CHANGED_CHECKS), FIRST_MODIFIED_SECONDS + 2);
        server.tick();
        server.tick();
        server.tick();
        looks.push([gate.lookCount, gate.fileReadCount]);
        await settleSignals(call);
        assertEqual({looks, changes}, {
            looks: [[1, 1], [2, 1], [3, 1], [4, 2], [7, 3]],
            changes: [{publishedAtUsec: PUBLISHED_AT_USEC, checks: checksProtocol.parseChecks(CHANGED_CHECKS)}],
        });
    }, JSON.stringify(CHECKS)));

test('replay checks on a private bus: a fixture of null serves no checks; a rewrite to checks sends them, and one to ' +
    'text that is not a checks object keeps them, logged once, its time not taken as read; a file taken away keeps ' +
    'them too, logged once, and with no time to look at is read again at every tick', () =>
    withServedFixture(async ({server, gate, fixturePath, problems, changes, call}) => {
        await call(checksProtocol.WATCH_CHECKS_METHOD_NAME);
        const firstState = await call(checksProtocol.GET_CHECKS_METHOD_NAME);
        writeFixture(fixturePath, JSON.stringify(CHECKS), FIRST_MODIFIED_SECONDS + 1);
        server.tick();
        writeFixture(fixturePath, '[1, 2]', FIRST_MODIFIED_SECONDS + 2);
        server.tick();
        server.tick();
        const readsAfterBadText = gate.fileReadCount;
        const problemsAfterBadText = problems.length;
        // The file taken away: its time cannot be read (the look's stat fails), nor can the file.
        Gio.File.new_for_path(fixturePath).delete(null);
        const ticksWithNoFile = 2;
        for (let tickIndex = 0; tickIndex < ticksWithNoFile; tickIndex++)
            server.tick();
        const readsAfterNoFile = gate.fileReadCount;
        const lastState = await call(checksProtocol.GET_CHECKS_METHOD_NAME);
        await settleSignals(call);
        assertEqual({
            firstChecks: firstState.checks, lastChecks: lastState.checks, changes, problemsAfterBadText,
            readsAfterBadText, readsAfterNoFile, problemCount: problems.length,
            isLastProblemTheMissingFile: problems.at(-1).startsWith(`cannot read ${fixturePath}:`),
        }, {
            firstChecks: null, lastChecks: checksProtocol.parseChecks(CHECKS),
            changes: [{publishedAtUsec: PUBLISHED_AT_USEC, checks: checksProtocol.parseChecks(CHECKS)}],
            problemsAfterBadText: 1, readsAfterBadText: 4, readsAfterNoFile: 4 + ticksWithNoFile, problemCount: 2,
            isLastProblemTheMissingFile: true,
        });
    }, 'null'));
