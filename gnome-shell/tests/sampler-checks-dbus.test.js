// The checks queue the compiled sampler (resource-pulse-sampler/) serves on a PRIVATE message bus (Checks1, on its
// own object): what GetChecks answers and when it reads the gate, whose watches are counted and dropped, which ticks
// send ChecksChanged and where in the tick, that a watch held and ticking starts no thread, that the double the
// extension's rows rest on answers as it does, and the same served from a fixture file (--checks-fixture). Run only by
// run-sampler-program.js under `dbus-run-session`, as sampler-program-dbus.test.js, whose header says what holds for
// every row.
//
// Each row's program finds a checks-gate of the row's own (checksGateFiles.js): its runtime and state directories are
// given in place of any the runner has, so no row reads the live gate's files. Its tickets' processes are not under
// the fixture root, so no check names a session, and no session is ever sampled for them. It ticks fast, so a row's
// waits are a fraction of a second.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {assertEqual} from './harness.js';
import {closeConnection} from './busCalls.js';
import {startChecksRecord, CHANGED_ENTRY, SAMPLE_ENTRY} from './checksCalls.js';
import {
    assertChecksDoubleGaveWhatProgramGave, recordChecksExchange, replayChecksExchange,
} from './checksConformance.js';
import {makeChecks} from './checksFixtures.js';
import {TemporaryGate} from './checksGateFiles.js';
import {removeTree} from './fixtureTrees.js';
import {openPrivateBusConnection, waitUntil} from './privateBus.js';
import {delay, test} from './programRowSupport.js';
import {
    FIXTURE_ROOT_PATH, PROGRAM_EXIT_TIMEOUT_MS, TICK_INTERVAL_FLAG, spawnProgram, stopProgram, waitForFreeName,
    watchBusName, withServingProgram,
} from './samplerProgramLauncher.js';
import {awaitProgram} from './sessionsConformance.js';
import {
    GET_CHECKS_METHOD_NAME, UNWATCH_CHECKS_METHOD_NAME, WATCH_CHECKS_METHOD_NAME, buildChecksStatePayload, parseChecks,
    parseChecksStatePayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

const FAST_TICK_INTERVAL_MS = 20;
/** Some ten fast ticks: what a row gives the program to send what it must not. */
const QUIET_WAIT_MS = 10 * FAST_TICK_INTERVAL_MS;
const MICROSECONDS_PER_MINUTE = 60_000_000;
const MICROSECONDS_PER_SECOND = 1_000_000;
/** The other machine of the rows that add one, as its file is named. */
const MACHINE_NAME = 'build-box';
/** How long before the rows' other machine was first heard from its job started, in seconds. */
const MACHINE_JOB_AGE_SECONDS = 240;
const CHECKS_FIXTURE_FLAG = '--checks-fixture';
const CHECKS_FIXTURE_FILE_NAME = 'checks-fixture.json';
/** A credential's shape the guard refuses (nameGuard.test.js's GitHub token), in a label. */
const LABEL_WITH_TOKEN = `deploy ghp_${'A1'.repeat(18)}`;
/** The folder of a process's threads, one entry each. */
const PROC_PATH = '/proc';
const TASK_FOLDER_NAME = 'task';

/**
 * Runs a row against the program over a gate of the row's own, and takes both down.
 *
 * @param {(fixture: object) => Promise<void>} body - The row; gets withServingProgram's fixture, `gate` and
 *     `writeTicket(label, reason)`, which writes a ticket that arrived a minute after the one before.
 * @param {string[]} [extraArguments] - The program's arguments after the tick interval.
 * @returns {Promise<void>}
 */
async function withServedChecks(body, extraArguments = []) {
    const gate = new TemporaryGate();
    const startedAtUsec = GLib.get_real_time();
    let minutesBeforeStart = 10;
    const writeTicket = (label, reason = `waiting for memory: ${label}`) => {
        const arrivalUsec = startedAtUsec - minutesBeforeStart * MICROSECONDS_PER_MINUTE;
        const pid = 4100 + minutesBeforeStart;
        minutesBeforeStart--;
        return gate.writeTicket({arrivalUsec, pid, label, reason});
    };
    try {
        await withServingProgram([TICK_INTERVAL_FLAG, String(FAST_TICK_INTERVAL_MS), ...extraArguments],
            fixture => body({...fixture, gate, writeTicket}), FIXTURE_ROOT_PATH, gate.environment);
    } finally {
        gate.remove();
    }
}

/**
 * @param {string} processId - A process's pid.
 * @returns {number} How many threads it has, from its task folder's entries.
 */
function threadCountOf(processId) {
    const taskFolder = Gio.File.new_for_path(GLib.build_filenamev([PROC_PATH, processId, TASK_FOLDER_NAME]));
    return [...taskFolder.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null)].length;
}

test('program: GetChecks with no watch reads the gate for its answer, in lib/checksProtocol.js\'s own text, each ' +
    'label guarded; WatchChecks and UnwatchChecks answer nothing, an unwatch with none held included', () =>
    withServedChecks(async ({ownerName, openClient, writeTicket}) => {
        writeTicket('npm test');
        writeTicket(LABEL_WITH_TOKEN);
        const record = await startChecksRecord(openClient(), ownerName);
        const stateText = await record.call(GET_CHECKS_METHOD_NAME);
        const state = parseChecksStatePayload(stateText);
        const watchReplies = [
            await record.call(WATCH_CHECKS_METHOD_NAME),
            await record.call(UNWATCH_CHECKS_METHOD_NAME),
            await record.call(UNWATCH_CHECKS_METHOD_NAME),
        ];
        record.stop();
        const guardedLabel = parseChecks({waiting: [{label: LABEL_WITH_TOKEN}]}).waiting[0].label;
        assertEqual({
            isBuildersText: buildChecksStatePayload(state) === stateText,
            protocol: state.protocol,
            latestPublishedAtUsec: state.latestPublishedAtUsec,
            isGateInstalled: state.checks.isGateInstalled,
            runningCount: state.checks.running.length,
            waiting: state.checks.waiting.map(({label, sessionId, sessionName}) => ({label, sessionId, sessionName})),
            waitingCount: state.checks.waitingCount,
            hold: {waitsOn: state.checks.hold?.waitsOn, reason: state.checks.hold?.reason},
            watchReplies,
            changeCount: record.changes.length,
        }, {
            isBuildersText: true,
            protocol: 1,
            latestPublishedAtUsec: null,
            isGateInstalled: true,
            runningCount: 0,
            waiting: [
                {label: 'npm test', sessionId: null, sessionName: null},
                {label: guardedLabel, sessionId: null, sessionName: null},
            ],
            waitingCount: 2,
            hold: {waitsOn: 'memory', reason: 'waiting for memory: npm test'},
            watchReplies: [null, null, null],
            changeCount: 0,
        });
    }));

test('program: checks watches are counted for each caller, and a caller that disconnects loses its own', () =>
    withServedChecks(async ({ownerName, openClient, writeTicket}) => {
        writeTicket('npm test');
        const listener = await startChecksRecord(openClient(), ownerName);
        const holderConnection = openClient();
        const holder = await startChecksRecord(holderConnection, ownerName);
        const other = await startChecksRecord(openClient(), ownerName);
        for (const record of [holder, holder, other])
            await record.call(WATCH_CHECKS_METHOD_NAME);
        // One of the holder's two, then the other's one and one it does not hold.
        await holder.call(UNWATCH_CHECKS_METHOD_NAME);
        await other.call(UNWATCH_CHECKS_METHOD_NAME);
        await other.call(UNWATCH_CHECKS_METHOD_NAME);
        writeTicket('cargo test');
        await awaitProgram('send the ticket added while one watch is held', () => listener.changes.length > 0);
        holder.stop();
        await closeConnection(holderConnection);
        await delay(QUIET_WAIT_MS);
        writeTicket('pre-commit');
        await delay(QUIET_WAIT_MS);
        const answered = parseChecksStatePayload(await listener.call(GET_CHECKS_METHOD_NAME));
        listener.stop();
        other.stop();
        assertEqual({
            changedCounts: listener.changes.map(change => change.checks.waitingCount),
            answeredCount: answered.checks.waitingCount,
        }, {
            changedCounts: [2],
            answeredCount: 3,
        });
    }));

test('program: while a watch is held, a ticket touched or a later ticket rewritten sends nothing, and a ticket added ' +
    'sends one ChecksChanged right after the Sample of its tick', () =>
    withServedChecks(async ({ownerName, openClient, writeTicket, gate}) => {
        const headTicketPath = writeTicket('npm test');
        writeTicket('cargo test', 'waiting for its turn');
        const record = await startChecksRecord(openClient(), ownerName, {isSampleRecorded: true});
        await record.call(WATCH_CHECKS_METHOD_NAME);
        await delay(QUIET_WAIT_MS);
        gate.touchTicket(headTicketPath);
        await delay(QUIET_WAIT_MS);
        const laterTicket = GLib.path_get_basename(writeTicket('pre-commit'));
        await awaitProgram('send the added ticket', () => record.changes.length > 0);
        // The same ticket again, its reason (never published for a ticket after the first) rewritten.
        const [arrivalText, pidText] = laterTicket.split('-');
        gate.writeTicket({arrivalUsec: Number(arrivalText), pid: Number(pidText), label: 'pre-commit',
            reason: 'waiting for its turn, again'});
        await delay(QUIET_WAIT_MS);
        record.stop();
        const kinds = record.kinds;
        const changedIndex = kinds.indexOf(CHANGED_ENTRY);
        assertEqual({
            changedCounts: record.changes.map(change => change.checks.waitingCount),
            kindBeforeChange: kinds[changedIndex - 1],
        }, {
            changedCounts: [3],
            kindBeforeChange: SAMPLE_ENTRY,
        });
    }));

test('program: while a watch is held, another machine\'s file added sends one ChecksChanged with the machine in it, ' +
    'its figures coarse; the same file rewritten by its link with only its times and its load from 6.2 to 6.3 moved ' +
    'sends nothing', () =>
    withServedChecks(async ({ownerName, openClient, writeTicket, gate}) => {
        writeTicket('npm test');
        const record = await startChecksRecord(openClient(), ownerName);
        await record.call(WATCH_CHECKS_METHOD_NAME);
        await delay(QUIET_WAIT_MS);
        const heardAtSeconds = Math.floor(GLib.get_real_time() / MICROSECONDS_PER_SECOND);
        const jobStartedAtSeconds = heardAtSeconds - MACHINE_JOB_AGE_SECONDS;
        gate.writeMachine({name: MACHINE_NAME, checkedAtSeconds: heardAtSeconds, load1: 6.2, jobStartedAtSeconds});
        await awaitProgram('send the added machine', () => record.changes.length > 0);
        await delay(QUIET_WAIT_MS);
        gate.writeMachine({name: MACHINE_NAME, checkedAtSeconds: heardAtSeconds + 1, load1: 6.3, jobStartedAtSeconds});
        await delay(QUIET_WAIT_MS);
        record.stop();
        const describe = ({name, isAnswering, lastAnswerAtUsec, load, availableMemoryGib, jobs}) =>
            ({name, isAnswering, lastAnswerAtUsec, load, availableMemoryGib, jobLabels: jobs.map(job => job.label)});
        assertEqual(record.changes.map(change => change.checks.machines.map(describe)), [[{
            name: MACHINE_NAME, isAnswering: true, lastAnswerAtUsec: null, load: 6, availableMemoryGib: 21,
            jobLabels: ['vitest'],
        }]]);
    }));

test('program: with no watch held, ticks send nothing as the gate changes; GetChecks then reads it for its answer', () =>
    withServedChecks(async ({ownerName, openClient, writeTicket}) => {
        writeTicket('npm test');
        const record = await startChecksRecord(openClient(), ownerName);
        const firstCount = parseChecksStatePayload(await record.call(GET_CHECKS_METHOD_NAME)).checks.waitingCount;
        writeTicket('cargo test');
        await delay(QUIET_WAIT_MS);
        const laterCount = parseChecksStatePayload(await record.call(GET_CHECKS_METHOD_NAME)).checks.waitingCount;
        record.stop();
        assertEqual({firstCount, changeCount: record.changes.length, laterCount},
            {firstCount: 1, changeCount: 0, laterCount: 2});
    }));

test('program: a checks watch held and ticking starts no thread: the program has as many as with none', () =>
    withServedChecks(async ({program, ownerName, openClient, writeTicket}) => {
        writeTicket('npm test');
        await delay(QUIET_WAIT_MS);
        const threadsUnwatched = threadCountOf(program.processId);
        const record = await startChecksRecord(openClient(), ownerName);
        await record.call(WATCH_CHECKS_METHOD_NAME);
        writeTicket('cargo test');
        await awaitProgram('send the added ticket', () => record.changes.length > 0);
        await delay(QUIET_WAIT_MS);
        const threadsWatched = threadCountOf(program.processId);
        record.stop();
        assertEqual({threadsWatched}, {threadsWatched: threadsUnwatched});
    }));

test('conformance: the checks double, fed the program\'s own checks, gives the extension\'s client exactly what the ' +
    'program gave', async () => {
    let programResult = null;
    await withServedChecks(async ({openClient, gate}) => {
        programResult = await recordChecksExchange(openClient(), gate);
    });
    const doubleResult = await replayChecksExchange(programResult);
    assertChecksDoubleGaveWhatProgramGave(programResult, doubleResult);
});

test('program: with --checks-fixture, GetChecks has the file\'s checks at once, labels guarded; a rewrite sends one ' +
    'ChecksChanged, null included; and the gate beside it is never served', async () => {
    const fixtureDirectoryPath = GLib.dir_make_tmp('resource-pulse-checks-fixture-XXXXXX');
    const fixturePath = GLib.build_filenamev([fixtureDirectoryPath, CHECKS_FIXTURE_FILE_NAME]);
    const fixtureChecks = makeChecks({latest: {label: LABEL_WITH_TOKEN, endedAtUsec: 1}});
    const rewrittenChecks = makeChecks({waitingCount: 17});
    try {
        GLib.file_set_contents(fixturePath, JSON.stringify(fixtureChecks));
        await withServedChecks(async ({ownerName, openClient, writeTicket}) => {
            writeTicket('npm test');
            const record = await startChecksRecord(openClient(), ownerName);
            await record.call(WATCH_CHECKS_METHOD_NAME);
            const stateText = await record.call(GET_CHECKS_METHOD_NAME);
            const atStart = parseChecksStatePayload(stateText);
            await delay(QUIET_WAIT_MS);
            const changeCountUnwritten = record.changes.length;
            GLib.file_set_contents(fixturePath, JSON.stringify(rewrittenChecks));
            await awaitProgram('send the rewritten checks', () => record.changes.length > 0);
            GLib.file_set_contents(fixturePath, 'null');
            await awaitProgram('send the checks of a file holding null', () => record.changes.length > 1);
            await delay(QUIET_WAIT_MS);
            record.stop();
            const expectedText = buildChecksStatePayload({
                serviceStartedAtUsec: atStart.serviceStartedAtUsec, latestPublishedAtUsec: null,
                checks: parseChecks(fixtureChecks),
            });
            assertEqual({
                isExpectedText: stateText === expectedText,
                latestLabel: atStart.checks.latest.label,
                changeCountUnwritten,
                changes: record.changes.map(change => change.checks),
            }, {
                isExpectedText: true,
                latestLabel: parseChecks(fixtureChecks).latest.label,
                changeCountUnwritten: 0,
                changes: [parseChecks(rewrittenChecks), null],
            });
        }, [CHECKS_FIXTURE_FLAG, fixturePath]);
    } finally {
        removeTree(fixtureDirectoryPath);
    }
});

test('program: a --checks-fixture that cannot be served at the start exits 1 and never owns the name', async () => {
    const fixtureDirectoryPath = GLib.dir_make_tmp('resource-pulse-checks-fixture-XXXXXX');
    const watcherConnection = openPrivateBusConnection();
    let didOwnName = false;
    const watch = watchBusName(watcherConnection, () => {
        didOwnName = true;
    });
    try {
        await waitForFreeName(watch);
        const missingPath = GLib.build_filenamev([fixtureDirectoryPath, CHECKS_FIXTURE_FILE_NAME]);
        const malformedPath = GLib.build_filenamev([fixtureDirectoryPath, 'malformed.json']);
        GLib.file_set_contents(malformedPath, '[1]');
        const exitStatuses = [];
        for (const fixturePath of [missingPath, malformedPath]) {
            const program = spawnProgram([CHECKS_FIXTURE_FLAG, fixturePath]);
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
