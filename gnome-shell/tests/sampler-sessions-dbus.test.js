// The Claude Code sessions the compiled sampler (resource-pulse-sampler/) serves on a PRIVATE message bus: when it
// starts sampling them, what GetSessions answers, whose watches pace it, when it sends SessionsChanged, what
// FocusSession asks of herdr and answers, and that the double the extension's rows rest on answers as it does. Run only
// by run-sampler-program.js under `dbus-run-session`, as sampler-program-dbus.test.js, whose header says what holds for
// every row.
//
// Each row's program reads the sessions of a home that does not exist and asks a herdr of the row's own
// (fakeHerdrSocket.js) under a config home of the row's own: never the user's, whose config home spawnProgram replaces
// for every other copy too. It ticks fast, so a watched sample comes every fifth tick and another every thirtieth, as
// at the shipped pace.
//
// The rows of --sessions-fixture start the program on a fixture file of the row's own, the cockpit service's fixture
// mode's shape, beside the same listening herdr, which it must never ask.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {assertEqual} from './harness.js';
import {callResourcePulseMethod, closeConnection} from './busCalls.js';
import {FakeHerdrSocket} from './fakeHerdrSocket.js';
import {removeTree} from './fixtureTrees.js';
import {deskAgent} from './herdrDesk.js';
import {openPrivateBusConnection, waitUntil} from './privateBus.js';
import {delay, test} from './programRowSupport.js';
import {
    FIXTURE_ROOT_PATH, PROGRAM_EXIT_TIMEOUT_MS, TICK_INTERVAL_FLAG, spawnProgram, stopProgram, waitForFreeName,
    watchBusName, withServingProgram,
} from './samplerProgramLauncher.js';
import {startSessionsRecord} from './sessionsCalls.js';
import {
    assertSessionsDoubleGaveWhatProgramGave, awaitProgram, recordSessionsExchange, replaySessionsExchange,
} from './sessionsConformance.js';
import {
    COCKPIT_FOCUS_ERROR, parseFocusSessionReply,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {
    DBUS_CALL_TIMEOUT_MS, HERDR_SOCKET_RELATIVE_PATH, SESSIONS_UNWATCHED_INTERVAL_SECONDS,
    SESSIONS_WATCHED_INTERVAL_SECONDS,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {
    UNWATCH_DETAIL_METHOD_NAME, WATCH_DETAIL_METHOD_NAME,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/protocol.js';
import {
    GET_SESSIONS_METHOD_NAME, SESSIONS_FOCUS_SESSION_METHOD_NAME, UNWATCH_SESSIONS_METHOD_NAME,
    WATCH_SESSIONS_METHOD_NAME, parseSessionsStatePayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';

const FAST_TICK_INTERVAL_MS = 20;
/** Ticks from one sample to the next while nobody watches, at any pace. */
const UNWATCHED_INTERVAL_TICKS = 30;
/** Long enough for two unwatched samples, and for some ten watched ones. */
const QUIET_WAIT_MS = 2 * UNWATCHED_INTERVAL_TICKS * FAST_TICK_INTERVAL_MS;
const CONFIG_HOME_VARIABLE = 'XDG_CONFIG_HOME';
const DIRECTORY_MODE = 0o700;
const MILLISECONDS_PER_MINUTE = 60_000;
const MICROSECONDS_PER_MILLISECOND = 1000;
/** A minute this near its end is let pass, so that a row starts in one minute and its wait ends in the next. */
const LEAST_MS_BEFORE_MINUTE = 3000;
/** How long past a minute's start its sample is waited for. */
const AFTER_MINUTE_MS = 1000;
/** The cockpit fixtures' stat lines, a file for each process, named by its pid. */
const PROC_STAT_FIXTURE_DIRECTORY = GLib.build_filenamev(
    [GLib.path_get_dirname(FIXTURE_ROOT_PATH), 'cockpit', 'proc-stat']);
const HERDR_SERVER_PID = 2001;
/** Its client, the client's shell and that shell's terminal: what may own herdr's window, nearest first. */
const HERDR_WINDOW_PIDS = Object.freeze([3003, 3002, 3001]);
/** A desk agent at work with no `need_since`: nothing of its row counts time but its state history. */
const WORKING_AGENT = {agentIndex: 4, paneNumber: 1, sessionNumber: 1, openedAtSeconds: 0};
const SESSIONS_FIXTURE_FLAG = '--sessions-fixture';
/** The nested harness's cockpit fixture, whose sessions and focus reply the fixture rows serve. */
const NESTED_COCKPIT_FIXTURE_PATH = GLib.build_filenamev(
    [GLib.path_get_dirname(FIXTURE_ROOT_PATH), 'cockpit', 'nested-state.json']);
const SESSIONS_FIXTURE_FILE_NAME = 'cockpit-fixture.json';
/** Ticks a rewrite is given to be seen, and then given to send nothing more. */
const FIXTURE_LOOK_TICKS = 10;
const FIXTURE_LOOK_WAIT_MS = FIXTURE_LOOK_TICKS * FAST_TICK_INTERVAL_MS;

/**
 * Runs a row against the program and a herdr of the row's own with one session on its desk, and takes both down.
 *
 * @param {(fixture: object) => Promise<void>} body - The row; gets withServingProgram's fixture and `herdr`.
 * @param {string} [fsRootPath] - The root the program reads /proc and /sys under.
 * @returns {Promise<void>}
 */
async function withServedSessions(body, fsRootPath = FIXTURE_ROOT_PATH, extraArguments = []) {
    const configHomePath = GLib.dir_make_tmp('resource-pulse-sessions-XXXXXX');
    let herdr = null;
    try {
        const socketPath = GLib.build_filenamev([configHomePath, HERDR_SOCKET_RELATIVE_PATH]);
        GLib.mkdir_with_parents(GLib.path_get_dirname(socketPath), DIRECTORY_MODE);
        herdr = new FakeHerdrSocket(socketPath, [{...deskAgent(WORKING_AGENT), agent_status: 'working'}]);
        const servedHerdr = herdr;
        await withServingProgram([TICK_INTERVAL_FLAG, String(FAST_TICK_INTERVAL_MS), ...extraArguments],
            fixture => body({...fixture, herdr: servedHerdr}), fsRootPath,
            {[CONFIG_HOME_VARIABLE]: configHomePath});
    } finally {
        herdr?.stop();
        removeTree(configHomePath);
    }
}

/**
 * Writes a fixture file in place, as the nested harness rewrites its own: a temporary file renamed over it.
 *
 * @param {string} fixturePath - The fixture file.
 * @param {object} fixture - What it is to hold.
 * @returns {void}
 */
function writeFixtureFile(fixturePath, fixture) {
    GLib.file_set_contents(fixturePath, JSON.stringify(fixture, null, 2));
}

/**
 * Runs a row as withServedSessions does, with the program serving the sessions from a fixture file: the nested
 * harness's own at first.
 *
 * @param {(fixture: object) => Promise<void>} body - The row; gets withServedSessions' fixture, `fixturePath` and
 *     `cockpitFixture`, what the file holds at the start.
 * @returns {Promise<void>}
 */
async function withFixtureServedSessions(body) {
    const fixtureDirectoryPath = GLib.dir_make_tmp('resource-pulse-sessions-fixture-XXXXXX');
    try {
        const fixturePath = GLib.build_filenamev([fixtureDirectoryPath, SESSIONS_FIXTURE_FILE_NAME]);
        const [, fixtureBytes] = GLib.file_get_contents(NESTED_COCKPIT_FIXTURE_PATH);
        const cockpitFixture = JSON.parse(new TextDecoder().decode(fixtureBytes));
        writeFixtureFile(fixturePath, cockpitFixture);
        await withServedSessions(fixture => body({...fixture, fixturePath, cockpitFixture}), FIXTURE_ROOT_PATH,
            [SESSIONS_FIXTURE_FLAG, fixturePath]);
    } finally {
        removeTree(fixtureDirectoryPath);
    }
}

/**
 * @param {object} sessionsSource - A sessions source, as a fixture holds it.
 * @returns {object|null} What a client parses of it, as GetSessions would carry it.
 */
function parsedSessionsOf(sessionsSource) {
    const statePayload = {protocol: 1, serviceStartedAtUsec: 0, latestPublishedAtUsec: null, sessions: sessionsSource};
    return parseSessionsStatePayload(JSON.stringify(statePayload)).sessions;
}

/**
 * Makes a directory of links to a directory's entries.
 *
 * @param {string} sourcePath - The directory.
 * @param {string} linksPath - The directory to make.
 * @returns {void}
 */
function linkEveryEntry(sourcePath, linksPath) {
    GLib.mkdir_with_parents(linksPath, DIRECTORY_MODE);
    const directory = Gio.File.new_for_path(sourcePath)
        .enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    for (const fileInfo of directory) {
        const entryName = fileInfo.get_name();
        Gio.File.new_for_path(GLib.build_filenamev([linksPath, entryName]))
            .make_symbolic_link(GLib.build_filenamev([sourcePath, entryName]), null);
    }
}

/**
 * Runs a row as withServedSessions does, on a machine where a herdr client runs in a shell in a terminal: the fixture
 * root, with the cockpit fixtures' processes in its /proc.
 *
 * @param {(fixture: object) => Promise<void>} body - The row, as withServedSessions takes it.
 * @returns {Promise<void>}
 */
async function withHerdrClientRunning(body) {
    const fsRootPath = GLib.dir_make_tmp('resource-pulse-herdr-client-XXXXXX');
    try {
        const procPath = GLib.build_filenamev([fsRootPath, 'proc']);
        linkEveryEntry(GLib.build_filenamev([FIXTURE_ROOT_PATH, 'proc']), procPath);
        for (const pid of [HERDR_SERVER_PID, ...HERDR_WINDOW_PIDS]) {
            const processPath = GLib.build_filenamev([procPath, String(pid)]);
            GLib.mkdir_with_parents(processPath, DIRECTORY_MODE);
            Gio.File.new_for_path(GLib.build_filenamev([processPath, 'stat']))
                .make_symbolic_link(GLib.build_filenamev([PROC_STAT_FIXTURE_DIRECTORY, String(pid)]), null);
        }
        await withServedSessions(body, fsRootPath);
    } finally {
        removeTree(fsRootPath);
    }
}

/**
 * @param {SessionsRecord} record - A client's record.
 * @returns {number[]} The seconds to the next sample each SessionsChanged gave, in order.
 */
function changedIntervals(record) {
    return record.changes.map(change => change.sessions.intervalSeconds);
}

/** @returns {number} Milliseconds of real time until the next minute starts. */
function millisecondsToNextMinute() {
    const nowRealMs = Math.floor(GLib.get_real_time() / MICROSECONDS_PER_MILLISECOND);
    return MILLISECONDS_PER_MINUTE - nowRealMs % MILLISECONDS_PER_MINUTE;
}

test('program: herdr is asked nothing until a client asks for the sessions; GetSessions then answers null sessions ' +
    'at once, and the sample it began after', () =>
    withServedSessions(async ({ownerName, openClient, herdr}) => {
        const client = openClient();
        const record = await startSessionsRecord(client, ownerName);
        await record.call(UNWATCH_SESSIONS_METHOD_NAME);
        await delay(QUIET_WAIT_MS);
        const snapshotCountBeforeAsk = herdr.snapshotCount;
        const atFirstAsk = parseSessionsStatePayload(await record.call(GET_SESSIONS_METHOD_NAME));
        await awaitProgram('send its first sample', () => record.changes.length > 0);
        const [change] = record.changes;
        const afterSample = parseSessionsStatePayload(await record.call(GET_SESSIONS_METHOD_NAME));
        record.stop();
        assertEqual({
            snapshotCountBeforeAsk,
            atFirstAsk: {...atFirstAsk, serviceStartedAtUsec: Number.isInteger(atFirstAsk.serviceStartedAtUsec)},
            sessionCount: change.sessions.rows.length,
            intervalSeconds: change.sessions.intervalSeconds,
            latestPublishedAtUsec: afterSample.latestPublishedAtUsec,
            rows: afterSample.sessions.rows,
        }, {
            snapshotCountBeforeAsk: 0,
            atFirstAsk: {protocol: 1, serviceStartedAtUsec: true, latestPublishedAtUsec: null, sessions: null},
            sessionCount: 1,
            intervalSeconds: SESSIONS_UNWATCHED_INTERVAL_SECONDS,
            latestPublishedAtUsec: change.publishedAtUsec,
            rows: change.sessions.rows,
        });
    }));

test('program: sessions watches are counted for each caller: the watched pace lasts until the last one ends', () =>
    withServedSessions(async ({ownerName, openClient}) => {
        const listenerRecord = await startSessionsRecord(openClient(), ownerName);
        const otherRecord = await startSessionsRecord(openClient(), ownerName);
        for (const record of [listenerRecord, listenerRecord, otherRecord])
            await record.call(WATCH_SESSIONS_METHOD_NAME);
        await awaitProgram('take the watches', () => listenerRecord.changes.length > 0);
        // One of the listener's two, then both of the other's and one it does not hold.
        await listenerRecord.call(UNWATCH_SESSIONS_METHOD_NAME);
        await otherRecord.call(UNWATCH_SESSIONS_METHOD_NAME);
        await otherRecord.call(UNWATCH_SESSIONS_METHOD_NAME);
        await delay(QUIET_WAIT_MS);
        const intervalsWhileHeld = [...new Set(changedIntervals(listenerRecord))];
        await listenerRecord.call(UNWATCH_SESSIONS_METHOD_NAME);
        await awaitProgram('sample at the unwatched pace',
            () => changedIntervals(listenerRecord).at(-1) === SESSIONS_UNWATCHED_INTERVAL_SECONDS);
        listenerRecord.stop();
        otherRecord.stop();
        assertEqual(intervalsWhileHeld, [SESSIONS_WATCHED_INTERVAL_SECONDS]);
    }));

test('program: a caller that disconnects loses its sessions watches, a detail watch it ended before notwithstanding',
    () => withServedSessions(async ({ownerName, openClient}) => {
        const listenerRecord = await startSessionsRecord(openClient(), ownerName);
        const watcher = openClient();
        const watcherRecord = await startSessionsRecord(watcher, ownerName);
        await callResourcePulseMethod(watcher, WATCH_DETAIL_METHOD_NAME);
        await watcherRecord.call(WATCH_SESSIONS_METHOD_NAME);
        await watcherRecord.call(WATCH_SESSIONS_METHOD_NAME);
        await callResourcePulseMethod(watcher, UNWATCH_DETAIL_METHOD_NAME);
        await awaitProgram('take the watches', () => listenerRecord.changes.length > 0);
        watcherRecord.stop();
        await closeConnection(watcher);
        await awaitProgram('sample at the unwatched pace',
            () => changedIntervals(listenerRecord).at(-1) === SESSIONS_UNWATCHED_INTERVAL_SECONDS);
        listenerRecord.stop();
        assertEqual(changedIntervals(listenerRecord)[0], SESSIONS_WATCHED_INTERVAL_SECONDS);
    }));

test('program: samples that change nothing drawn send nothing, and a new minute sends one, its state histories a ' +
    'cell longer', () =>
    withServedSessions(async ({ownerName, openClient, herdr}) => {
        if (millisecondsToNextMinute() < LEAST_MS_BEFORE_MINUTE)
            await delay(LEAST_MS_BEFORE_MINUTE);
        const record = await startSessionsRecord(openClient(), ownerName);
        await record.call(WATCH_SESSIONS_METHOD_NAME);
        await awaitProgram('send its first sample', () => record.changes.length > 0);
        const snapshotCountAtFirstChange = herdr.snapshotCount;
        await delay(millisecondsToNextMinute() + AFTER_MINUTE_MS);
        record.stop();
        const [first, atMinute] = record.changes;
        const rowsWithoutHistory = change => change?.sessions.rows.map(row => ({...row, stateHistory: null}));
        const historyOf = change => change?.sessions.rows[0].stateHistory;
        assertEqual({
            changeCount: record.changes.length,
            didSampleOn: herdr.snapshotCount - snapshotCountAtFirstChange > 1,
            histories: [historyOf(first), historyOf(atMinute)],
            rowsAtMinute: rowsWithoutHistory(atMinute),
        }, {
            changeCount: 2,
            didSampleOn: true,
            histories: ['w', 'ww'],
            rowsAtMinute: rowsWithoutHistory(first),
        });
    }));

test('program: FocusSession has herdr focus the session\'s workspace, then its pane, names the windows that may show ' +
    'herdr, and answers a code when herdr refuses, is not there, or the session is unknown', () =>
    withHerdrClientRunning(async ({ownerName, openClient, herdr}) => {
        const record = await startSessionsRecord(openClient(), ownerName);
        const focus = async sessionId => parseFocusSessionReply(
            await record.call(SESSIONS_FOCUS_SESSION_METHOD_NAME, new GLib.Variant('(s)', [sessionId])));
        await record.call(GET_SESSIONS_METHOD_NAME);
        await awaitProgram('send its first sample', () => record.changes.length > 0);
        const [{id, workspaceId, paneId}] = record.changes[0].sessions.rows;
        const focusedReply = await focus(id);
        const focusRequests = herdr.focusRequests.splice(0);
        const unknownReply = await focus(`${id}x`);
        const requestCountForUnknown = herdr.focusRequests.length;
        herdr.focusError = {code: 'workspace_not_found', message: 'workspace not found'};
        const refusedReply = await focus(id);
        herdr.stop();
        const unreachableReply = await focus(id);
        record.stop();
        const failureReply = error => ({focused: false, windowPid: null, error, windowPidCandidates: []});
        assertEqual({
            focusedReply, focusRequests, unknownReply, requestCountForUnknown, refusedReply, unreachableReply,
        }, {
            focusedReply: {focused: true, windowPid: null, error: null, windowPidCandidates: HERDR_WINDOW_PIDS},
            focusRequests: [
                {method: 'workspace.focus', params: {workspace_id: workspaceId}},
                {method: 'pane.focus', params: {pane_id: paneId}},
            ],
            unknownReply: failureReply(COCKPIT_FOCUS_ERROR.UNKNOWN_SESSION),
            requestCountForUnknown: 0,
            refusedReply: failureReply(COCKPIT_FOCUS_ERROR.HERDR_REJECTED),
            unreachableReply: failureReply(COCKPIT_FOCUS_ERROR.HERDR_UNREACHABLE),
        });
    }));

test('program: a FocusSession asked while a sample waits for a herdr that went silent is answered herdr-unreachable ' +
    'within the client\'s time limit, and not after that sample', () =>
    withServedSessions(async ({ownerName, openClient, herdr}) => {
        const record = await startSessionsRecord(openClient(), ownerName);
        await record.call(WATCH_SESSIONS_METHOD_NAME);
        await awaitProgram('send its first sample', () => record.changes.length > 0);
        const [{id, workspaceId}] = record.changes[0].sessions.rows;
        herdr.isSilent = true;
        const snapshotCountBeforeSilence = herdr.snapshotCount;
        await awaitProgram('ask the silent herdr for a sample', () => herdr.snapshotCount > snapshotCountBeforeSilence);
        const focusedAtUsec = GLib.get_monotonic_time();
        const reply = parseFocusSessionReply(
            await record.call(SESSIONS_FOCUS_SESSION_METHOD_NAME, new GLib.Variant('(s)', [id])));
        const answeredAfterMs = (GLib.get_monotonic_time() - focusedAtUsec) / MICROSECONDS_PER_MILLISECOND;
        record.stop();
        assertEqual({
            reply,
            isInTime: answeredAfterMs < DBUS_CALL_TIMEOUT_MS,
            focusRequests: herdr.focusRequests,
            // No sample was asked for since: the one that waited was waiting still.
            snapshotCountSinceSilence: herdr.snapshotCount - snapshotCountBeforeSilence,
        }, {
            reply: {
                focused: false, windowPid: null, error: COCKPIT_FOCUS_ERROR.HERDR_UNREACHABLE, windowPidCandidates: [],
            },
            isInTime: true,
            focusRequests: [{method: 'workspace.focus', params: {workspace_id: workspaceId}}],
            snapshotCountSinceSilence: 1,
        });
    }));

test('conformance: the sessions double, fed the program\'s own sessions, gives a client exactly what the program gave',
    () => withHerdrClientRunning(async ({ownerName, openClient, herdr}) => {
        const programEntries = await recordSessionsExchange(openClient(), ownerName, herdr);
        const doubleResult = await replaySessionsExchange(programEntries);
        assertSessionsDoubleGaveWhatProgramGave(programEntries, doubleResult);
    }));

test('program: with --sessions-fixture, GetSessions has the file\'s sessions at once, every FocusSession gets its ' +
    'focusReply, a rewrite sends one SessionsChanged, one that no longer reads keeps the last until the file reads ' +
    'again, and the listening herdr is asked nothing', () =>
    withFixtureServedSessions(async ({ownerName, openClient, herdr, fixturePath, cockpitFixture}) => {
        const record = await startSessionsRecord(openClient(), ownerName);
        await record.call(WATCH_SESSIONS_METHOD_NAME);
        const atStart = parseSessionsStatePayload(await record.call(GET_SESSIONS_METHOD_NAME));
        const focus = async sessionId => parseFocusSessionReply(
            await record.call(SESSIONS_FOCUS_SESSION_METHOD_NAME, new GLib.Variant('(s)', [sessionId])));
        const focusReplies = [await focus(atStart.sessions?.rows[0]?.id ?? ''), await focus('no-such-session')];
        await delay(FIXTURE_LOOK_WAIT_MS);
        const changeCountUnwritten = record.changes.length;
        const {sessions} = cockpitFixture.state.sources;
        const rewrittenSessions = {...sessions, sampledAtUsec: sessions.sampledAtUsec + 1, herdrRunning: false};
        const rewrittenFixture = {
            ...cockpitFixture, state: {...cockpitFixture.state, sources: {sessions: rewrittenSessions}},
        };
        writeFixtureFile(fixturePath, rewrittenFixture);
        await awaitProgram('send the rewritten sessions', () => record.changes.length > 0);
        await delay(FIXTURE_LOOK_WAIT_MS);
        GLib.file_set_contents(fixturePath, '{"state":');
        await delay(FIXTURE_LOOK_WAIT_MS);
        const afterUnreadable = parseSessionsStatePayload(await record.call(GET_SESSIONS_METHOD_NAME));
        // A file that reads again is served again: the program went on looking after the reading that failed.
        const recoveredSessions = {...rewrittenSessions, sampledAtUsec: rewrittenSessions.sampledAtUsec + 1};
        writeFixtureFile(fixturePath, {
            ...rewrittenFixture, state: {...rewrittenFixture.state, sources: {sessions: recoveredSessions}},
        });
        await awaitProgram('send the sessions of the file that reads again', () => record.changes.length > 1);
        record.stop();
        assertEqual({
            atStart: atStart.sessions,
            latestPublishedAtStart: atStart.latestPublishedAtUsec,
            focusReplies,
            changeCountUnwritten,
            changes: record.changes.map(change => change.sessions),
            afterUnreadable: afterUnreadable.sessions,
            herdrConnectionCount: herdr.connectionCount,
        }, {
            atStart: parsedSessionsOf(sessions),
            latestPublishedAtStart: null,
            focusReplies: [cockpitFixture.focusReply, cockpitFixture.focusReply],
            changeCountUnwritten: 0,
            changes: [parsedSessionsOf(rewrittenSessions), parsedSessionsOf(recoveredSessions)],
            afterUnreadable: parsedSessionsOf(rewrittenSessions),
            herdrConnectionCount: 0,
        });
    }));

test('program: a --sessions-fixture that cannot be served at the start exits 1 and never owns the name', async () => {
    const fixtureDirectoryPath = GLib.dir_make_tmp('resource-pulse-sessions-fixture-XXXXXX');
    const watcherConnection = openPrivateBusConnection();
    let didOwnName = false;
    const watch = watchBusName(watcherConnection, () => {
        didOwnName = true;
    });
    try {
        await waitForFreeName(watch);
        const missingPath = GLib.build_filenamev([fixtureDirectoryPath, SESSIONS_FIXTURE_FILE_NAME]);
        const malformedPath = GLib.build_filenamev([fixtureDirectoryPath, 'malformed.json']);
        writeFixtureFile(malformedPath, {state: {sources: {}}, focusReply: {}});
        const exitStatuses = [];
        for (const fixturePath of [missingPath, malformedPath]) {
            const program = spawnProgram([SESSIONS_FIXTURE_FLAG, fixturePath]);
            try {
                await waitUntil(() => program.hasExited, PROGRAM_EXIT_TIMEOUT_MS);
                exitStatuses.push(program.exitStatus);
            } finally {
                await stopProgram(program);
            }
        }
        assertEqual({exitStatuses, didOwnName}, {exitStatuses: [1, 1], didOwnName: false});
    } finally {
        watch.stop();
        await closeConnection(watcherConnection);
        removeTree(fixtureDirectoryPath);
    }
});
