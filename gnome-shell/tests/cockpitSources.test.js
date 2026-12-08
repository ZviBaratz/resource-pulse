// The cockpit's three sources (service/sources/) and their scheduler (service/cockpitSources.js), with every IO
// faked: hand-driven timeouts and clock, a fake herdr client, fake file readers and listings, a fake NetworkManager
// proxy, a fake mount monitor. A few rows exercise the real IO defaults on a temp dir. Every herdr reply and /proc
// text here is synthetic, in the shapes measured on herdr 0.9.1.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
    FAKE_CLAUDE_SESSIONS_FOLDER, FAKE_HOME, sessionFilePath, sessionFileText,
} from './claudeSessionFileTexts.js';
import {fakeFileSystem, notFoundError} from './fakeFileSystem.js';
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as cockpitSources from '../extensions/resource-pulse@zvibaratz.github.io/service/cockpitSources.js';
import * as sessionsSource from '../extensions/resource-pulse@zvibaratz.github.io/service/sources/sessions.js';
import * as networkSource from '../extensions/resource-pulse@zvibaratz.github.io/service/sources/network.js';
import * as mountsSource from '../extensions/resource-pulse@zvibaratz.github.io/service/sources/mounts.js';
import * as sourceIo from '../extensions/resource-pulse@zvibaratz.github.io/service/sources/sourceIo.js';
import * as constants from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import * as cockpitProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import * as cockpitStaleness from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitStaleness.js';

const MICROSECONDS_PER_SECOND = 1e6;
/** The fake wall clock's start: a plausible epoch time, in microseconds. */
const FAKE_START_USEC = 1_800_000_000 * MICROSECONDS_PER_SECOND;
const SECONDS_PER_HOUR = 3600;
const SOURCE_NAMES = ['sessions', 'network', 'mounts'];
const FAKE_CONFIG_HOME = `${FAKE_HOME}/.config`;
const CLAUDE_PROJECTS_ROOT = `${FAKE_HOME}/.claude/projects`;
const CLAUTH_PROFILES_ROOT = `${FAKE_HOME}/.clauth/profiles`;
const SSH_SOCKETS_DIRECTORY = `${FAKE_HOME}/.ssh/sockets`;
const PROC_NET_ROUTE_PATH = '/proc/net/route';
const PROC_STAT_PATH = '/proc/stat';
/** The boot time /proc/stat's btime line gives in the rows, in seconds since the epoch. */
const FAKE_BOOT_TIME_SECONDS = 1_799_990_000;
/** The clock ticks per second the source assumes for /proc/<pid>/stat's starttime. */
const CLOCK_TICKS_PER_SECOND = 100;
const SNAPSHOT_METHOD = 'session.snapshot';
const PROCESS_INFO_METHOD = 'pane.process_info';
const BYTES_PER_KIB = 1024;
const HERDR_TIMEOUT_MESSAGE = 'herdr: no reply within 2000 ms';
const ROUTE_TABLE_HEADER = 'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT';
/** A route table with a default route over a tunnel interface, so the VPN reads as up. */
const TUNNEL_ROUTE_TABLE = [
    ROUTE_TABLE_HEADER,
    'enp0s1\t00000000\t0100A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0',
    'tun0\t00000000\t00000000\t0001\t0\t0\t50\t00000000\t0\t0\t0',
].join('\n');
const NETWORK_MANAGER_OWNER = ':1.7';
/** NMConnectivityState FULL. */
const NM_CONNECTIVITY_FULL = 4;
const WIRED_CONNECTION_TYPE = '802-3-ethernet';
const GIB = 1024 ** 3;
const TEMP_DIRECTORY_TEMPLATE = 'cockpit-sources-test-XXXXXX';
/** What the secret files the refusal row plants hold: a row fails if it ever reads back. */
const PLANTED_SECRET_TEXT = 'planted-secret-text';
// The stat-only files the refusal rows plant under a fake home, built from parts so no guarded path is written whole
// in this file: a file in each stat-only directory, a Claude credential, and a host's local dotfile, `~/.<name>.local`.
const SECRET_DIRECTORY_FILES = [['.aws', 'credentials'], ['.ssh', 'id_ed25519'], ['.claude', '.credentials.json']];
const LOCAL_SUFFIX = '.local';
const LOCAL_DOTFILE_NAME = `.anything${LOCAL_SUFFIX}`;
/** Local dotfile names beyond lowercase letters: uppercase, underscore, hyphen and a digit; and an inner dot. */
const LOCAL_DOTFILE_UNUSUAL_NAMES = [`.Foo_bar-1${LOCAL_SUFFIX}`, `.foo.bar${LOCAL_SUFFIX}`];
/**
 * A local dotfile is refused wherever a path holds it, as the fragments are: deeper in the tree, and as a prefix; and
 * whatever characters its name holds.
 */
const LOCAL_DOTFILE_ELSEWHERE_RELATIVE_PATHS = [
    `dev/${LOCAL_DOTFILE_NAME}`, `${LOCAL_DOTFILE_NAME}.bak`, ...LOCAL_DOTFILE_UNUSUAL_NAMES,
];
/** Paths under the home that name `.local` and are read: a `.local` file that is not a dotfile, and the directory. */
const READABLE_LOCAL_RELATIVE_PATHS = [`.config/x${LOCAL_SUFFIX}`, `${LOCAL_SUFFIX}/state/notes.json`];

/**
 * Resolves after the main loop has run every pending microtask and one idle pass, so the promises a fired timeout
 * started have settled.
 *
 * @returns {Promise<void>} Settles on the next low-priority idle.
 */
function settle() {
    return new Promise(resolve => GLib.idle_add(GLib.PRIORITY_LOW, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

/**
 * A hand-driven wall clock and the timeouts on it: advanceSeconds fires each due timeout in time order. Its monotonic
 * reading moves with it, counted from zero, so a row that mixes the two clocks up reads a different time.
 */
class FakeClock {
    constructor() {
        this.nowUsec = FAKE_START_USEC;
        this.monotonicNowUsec = () => this.nowUsec - FAKE_START_USEC;
        this._timersById = new Map();
        this._nextTimerId = 1;
        this.timeouts = {
            addSeconds: (intervalSeconds, callback) => this._addSeconds(intervalSeconds, callback),
            remove: timerId => this._remove(timerId),
        };
    }

    /**
     * @param {number} intervalSeconds - Seconds until the callback, and between calls while it continues.
     * @param {() => boolean} callback - Returns GLib.SOURCE_CONTINUE or GLib.SOURCE_REMOVE.
     * @returns {number} The timer id.
     */
    _addSeconds(intervalSeconds, callback) {
        const timerId = this._nextTimerId++;
        this._timersById.set(timerId,
            {intervalSeconds, callback, dueUsec: this.nowUsec + intervalSeconds * MICROSECONDS_PER_SECOND});
        return timerId;
    }

    /**
     * @param {number} timerId - An id _addSeconds returned.
     * @returns {void}
     * @throws {Error} For an id that is not pending, as GLib.source_remove warns of one.
     */
    _remove(timerId) {
        if (!this._timersById.delete(timerId))
            throw new Error(`removed timer ${timerId}, which is not pending`);
    }

    /** @returns {number[]} The intervals of the pending timers, smallest first. */
    pendingIntervalsSeconds() {
        return [...this._timersById.values()].map(timer => timer.intervalSeconds).sort((a, b) => a - b);
    }

    /**
     * Moves the clock forward, firing every timer that falls due on the way, earliest first (ties by id), and
     * settling after each.
     *
     * @param {number} seconds - How far to move; may be fractional.
     * @returns {Promise<void>} Settles once the clock reached the end and everything fired has settled.
     */
    async advanceSeconds(seconds) {
        const endUsec = this.nowUsec + seconds * MICROSECONDS_PER_SECOND;
        // GLib runs pending promise jobs before any timeout fires: so does the fake.
        await settle();
        for (;;) {
            const dueTimers = [...this._timersById].filter(([, timer]) => timer.dueUsec <= endUsec);
            if (dueTimers.length === 0)
                break;
            dueTimers.sort(([firstId, first], [secondId, second]) =>
                first.dueUsec - second.dueUsec || firstId - secondId);
            const [[timerId, timer]] = dueTimers;
            this.nowUsec = timer.dueUsec;
            const shouldContinue = timer.callback();
            if (shouldContinue === GLib.SOURCE_CONTINUE && this._timersById.has(timerId))
                timer.dueUsec += timer.intervalSeconds * MICROSECONDS_PER_SECOND;
            else
                this._timersById.delete(timerId);
            // Settling twice lets a sample's promise chain (sample, stamp, listeners) run out between two firings.
            await settle();
            await settle();
        }
        this.nowUsec = endUsec;
        await settle();
    }
}

/** The timing a real source writes before the scheduler stamps over it. */
const PLACEHOLDER_TIMING = {sampledAtUsec: 0, intervalSeconds: 0};

/**
 * @param {string} name - One of SOURCE_NAMES.
 * @param {number} sampleNumber - Which sample of the source this is, from 1.
 * @returns {object} A reader-valid source object of that name, with the placeholder timing a real source writes.
 */
function sourceObjectFor(name, sampleNumber) {
    if (name === 'sessions') {
        const counts = Object.fromEntries(cockpitProtocol.SESSION_STATES.map(state => [state, 0]));
        return {...PLACEHOLDER_TIMING, herdrRunning: true, totalMemoryBytes: sampleNumber, counts, rows: []};
    }
    if (name === 'network') {
        return {
            ...PLACEHOLDER_TIMING,
            uplink: {kind: 'wired', connectivity: 'full', wifiEnabled: false},
            vpn: {isUp: false, interfaceName: null},
            sshMasterCount: sampleNumber,
        };
    }
    return {...PLACEHOLDER_TIMING, rows: [{mountPoint: `/media/disk${sampleNumber}`, label: 'disk', kind: 'removable',
        filesystemType: 'vfat', freeBytes: null, totalBytes: null}]};
}

/**
 * A fake source: counts its sample() calls in `calls[name]`, resolves a fresh object each time (unless the row
 * swaps sample), records its watchChanges callback and its destroy calls.
 *
 * @param {string} name - Its name.
 * @param {Object<string, number>} calls - Sample counts by source name.
 * @returns {object} The fake.
 */
function countingSource(name, calls) {
    return {
        name,
        destroyCount: 0,
        onChange: null,
        sample: async () => {
            calls[name]++;
            return sourceObjectFor(name, calls[name]);
        },
        watchChanges(onChange) {
            this.onChange = onChange;
        },
        destroy() {
            this.destroyCount++;
        },
    };
}

/**
 * The scheduler over three counting sources on a fake clock.
 *
 * @param {object} [options] - The setup.
 * @param {boolean} [options.watched] - Whether a client watches the cockpit (set before start).
 * @param {boolean} [options.onBattery] - What isOnBattery answers (a row may change `power.onBattery` later).
 * @returns {object} `{sources, clock, calls, fakeSources, loggedLines, power}`.
 */
function fakeSetup({watched = false, onBattery = false} = {}) {
    const clock = new FakeClock();
    const calls = Object.fromEntries(SOURCE_NAMES.map(name => [name, 0]));
    const fakeSources = SOURCE_NAMES.map(name => countingSource(name, calls));
    const loggedLines = [];
    const power = {onBattery};
    const sources = new cockpitSources.CockpitSources({
        sources: fakeSources,
        timeouts: clock.timeouts,
        nowUsec: () => clock.nowUsec,
        monotonicNowUsec: clock.monotonicNowUsec,
        isOnBattery: () => power.onBattery,
        logWriter: line => loggedLines.push(line),
    });
    sources.setWatched(watched);
    return {sources, clock, calls, fakeSources, loggedLines, power};
}

/**
 * @param {string} code - One of HERDR_ERROR_CODES.
 * @param {string} message - The message, starting 'herdr: '.
 * @returns {Error} A rejection as service/herdrSocket.js gives one.
 */
function herdrError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

test('cockpitSources: each source samples at its own interval, and watched sessions sample at 10 s', async () => {
    const {sources, clock, calls} = fakeSetup({watched: true});
    sources.start();
    await clock.advanceSeconds(60);
    assertEqual(calls, {sessions: 7, network: 7, mounts: 3});
    sources.destroy();
});

test('cockpitSources: unwatched sessions sample at 60 s', async () => {
    const {sources, clock, calls} = fakeSetup({watched: false});
    sources.start();
    await clock.advanceSeconds(120);
    assertEqual(calls.sessions, 3);
    sources.destroy();
});

test('cockpitSources: unwatched, network samples at 60 s and mounts at 120 s, and the objects carry those intervals',
    async () => {
    const {sources, clock, calls} = fakeSetup({watched: false});
    sources.start();
    await clock.advanceSeconds(240);
    assertEqual(calls, {sessions: 5, network: 5, mounts: 3});
    assertEqual([sources.sourcesByName.network.intervalSeconds, sources.sourcesByName.mounts.intervalSeconds],
        [60, 120]);
    assertEqual(clock.pendingIntervalsSeconds(), [60, 60, 120]);
    sources.destroy();
});

test('cockpitSources: on battery every interval triples, and the objects carry the tripled interval', async () => {
    const {sources, clock, calls} = fakeSetup({watched: true, onBattery: true});
    sources.start();
    await clock.advanceSeconds(90);
    assertEqual(calls, {sessions: 4, network: 4, mounts: 2});
    assertEqual(sources.sourcesByName.sessions.intervalSeconds, 30);
    assertEqual(sources.sourcesByName.mounts.intervalSeconds, 90);
    sources.destroy();
});

test('cockpitSources: going on battery takes effect at the next firing, which samples at the new interval',
    async () => {
    const {sources, clock, calls, power} = fakeSetup({watched: true});
    sources.start();
    await clock.advanceSeconds(5);
    power.onBattery = true;
    await clock.advanceSeconds(5);
    assertEqual(sources.sourcesByName.network.intervalSeconds, 30, 'the sample at 10 s carries the next wait');
    await clock.advanceSeconds(29);
    assertEqual(calls.network, 2, 'nothing between 10 s and 40 s');
    await clock.advanceSeconds(1);
    assertEqual(calls.network, 3);
    assertEqual(clock.pendingIntervalsSeconds(), [30, 30, 90]);
    sources.destroy();
});

test('cockpitSources: a source that rejects keeps its last object and does not stop the others', async () => {
    const clock = new FakeClock();
    const loggedLines = [];
    const failingSessions = {
        name: 'sessions',
        sample: () => Promise.reject(herdrError('timeout', HERDR_TIMEOUT_MESSAGE)),
        watchChanges() {},
        destroy() {},
    };
    const okNetwork = countingSource('network', {network: 0});
    const sources = new cockpitSources.CockpitSources({
        sources: [failingSessions, okNetwork], timeouts: clock.timeouts, nowUsec: () => clock.nowUsec,
        monotonicNowUsec: clock.monotonicNowUsec, isOnBattery: () => false, logWriter: line => loggedLines.push(line),
    });
    sources.start();
    await settle();
    await settle();
    assertEqual(sources.sourcesByName.network.uplink.kind, 'wired');
    assertEqual(sources.sourcesByName.sessions, null);
    assertEqual(loggedLines, [`cockpit: sessions: ${HERDR_TIMEOUT_MESSAGE}`]);
    await clock.advanceSeconds(60);
    assertEqual(loggedLines.length, 1, 'the same failure is rate-limited per source');
    sources.destroy();
});

test('cockpitSources: a rejection after a success keeps the earlier object, its stamp included', async () => {
    const {sources, clock, fakeSources} = fakeSetup({watched: true});
    sources.start();
    await settle();
    await settle();
    const firstSessions = sources.sourcesByName.sessions;
    fakeSources[0].sample = () => Promise.reject(herdrError('timeout', HERDR_TIMEOUT_MESSAGE));
    await clock.advanceSeconds(10);
    assertEqual(sources.sourcesByName.sessions, firstSessions);
    assertEqual(sources.sourcesByName.sessions.sampledAtUsec, FAKE_START_USEC);
    sources.destroy();
});

test('cockpitSources: a pending sample is skipped when its interval comes again, never queued', async () => {
    const {sources, clock, calls, fakeSources} = fakeSetup({watched: true});
    let resolveSample = null;
    fakeSources[0].sample = () => {
        calls.sessions++;
        return new Promise(resolve => {
            resolveSample = resolve;
        });
    };
    sources.start();
    await clock.advanceSeconds(25);
    assertEqual(calls.sessions, 1, 'the 10 s and 20 s firings found the first sample pending');
    resolveSample(sourceObjectFor('sessions', 1));
    await settle();
    await settle();
    assertEqual(calls.sessions, 1, 'nothing ran when it settled');
    assertEqual(sources.sourcesByName.sessions.totalMemoryBytes, 1);
    const pendingAgain = sources.sampleNow('sessions');
    assertEqual(calls.sessions, 2, 'sampleNow starts one when none is pending');
    assertEqual(sources.sampleNow('sessions') === pendingAgain, true, 'and hands back the pending one when one is');
    assertEqual(calls.sessions, 2);
    resolveSample(sourceObjectFor('sessions', 2));
    const sampledObject = await pendingAgain;
    assertEqual(sampledObject.totalMemoryBytes, 2);
    sources.destroy();
});

test('cockpitSources: a signal samples its source at once, once per cooldown, with one sample at its end', async () => {
    const {sources, clock, calls, fakeSources} = fakeSetup({watched: true});
    sources.start();
    await settle();
    assertEqual(calls.network, 1);
    const networkFake = fakeSources[1];
    networkFake.onChange();
    await settle();
    assertEqual(calls.network, 2, 'the first signal samples at once');
    await clock.advanceSeconds(0.5);
    networkFake.onChange();
    networkFake.onChange();
    await settle();
    assertEqual(calls.network, 2, 'signals inside the cooldown do not sample at once');
    // GLib's timeouts are whole seconds, so the 1.5 s left of the cooldown rounds up to 2: the sample comes at 2.5 s.
    await clock.advanceSeconds(1.9);
    assertEqual(calls.network, 2, 'not before the cooldown ends');
    await clock.advanceSeconds(0.1);
    assertEqual(calls.network, 3, 'they give one sample when the cooldown ends');
    networkFake.onChange();
    await settle();
    assertEqual(calls.network, 3, 'that sample starts a cooldown of its own');
    await clock.advanceSeconds(2);
    assertEqual(calls.network, 4);
    await clock.advanceSeconds(5);
    assertEqual(calls.network, 4, 'and nothing more before the interval');
    assertEqual(calls.sessions, 1, 'another source is not sampled by the signal');
    sources.destroy();
});

test('cockpitSources: a signal while its sample is pending gives one trailing sample once that one settles',
    async () => {
    const {sources, clock, calls, fakeSources} = fakeSetup({watched: true});
    const networkFake = fakeSources[1];
    const resolveNetworkSamples = [];
    networkFake.sample = () => {
        calls.network++;
        return new Promise(resolve => resolveNetworkSamples.push(resolve));
    };
    sources.start();
    await settle();
    networkFake.onChange();
    networkFake.onChange();
    await settle();
    assertEqual(calls.network, 1, 'the signals neither start a sample nor fold into the pending one');
    await clock.advanceSeconds(1);
    assertEqual(calls.network, 1, 'the timer finds the sample still pending');
    networkFake.onChange();
    resolveNetworkSamples[0](sourceObjectFor('network', 1));
    await settle();
    await settle();
    assertEqual(calls.network, 2, 'the trailing sample starts as soon as the pending one settles');
    resolveNetworkSamples[1](sourceObjectFor('network', 2));
    await clock.advanceSeconds(8.5);
    assertEqual(calls.network, 2, 'one trailing sample, however many signals came while it waited');
    assertEqual(sources.sourcesByName.network.sshMasterCount, 2);
    sources.destroy();
});

test('cockpitSources: the signal cooldown runs on the monotonic clock, so a wall clock set back does not stretch it',
    async () => {
    const clock = new FakeClock();
    const calls = {network: 0};
    const networkFake = countingSource('network', calls);
    let wallClockStepUsec = 0;
    const sources = new cockpitSources.CockpitSources({
        sources: [networkFake], timeouts: clock.timeouts, nowUsec: () => clock.nowUsec + wallClockStepUsec,
        monotonicNowUsec: clock.monotonicNowUsec, isOnBattery: () => false, logWriter: () => {},
    });
    sources.start();
    await settle();
    networkFake.onChange();
    await settle();
    assertEqual(calls.network, 2, 'the first signal samples at once');
    await clock.advanceSeconds(3);
    wallClockStepUsec = -SECONDS_PER_HOUR * MICROSECONDS_PER_SECOND;
    networkFake.onChange();
    await settle();
    assertEqual(calls.network, 3, 'three seconds later the cooldown is over, though the wall clock went back an hour');
    sources.destroy();
});

test('cockpitSources: a source whose watchChanges throws is logged; it and the sources after it are still scheduled',
    async () => {
    const {sources, clock, calls, fakeSources, loggedLines} = fakeSetup({watched: true});
    fakeSources[0].watchChanges = () => {
        throw new Error('no monitor');
    };
    sources.start();
    await clock.advanceSeconds(60);
    assertEqual(calls, {sessions: 7, network: 7, mounts: 3});
    assertEqual(loggedLines, ['cockpit: sessions: watchChanges: no monitor']);
    fakeSources[1].onChange();
    await settle();
    assertEqual(calls.network, 8, 'a source after it still has its signal');
    sources.destroy();
});

test('cockpitSources: the listener fires only for a changed source, with its name and the latest objects', async () => {
    const {sources, clock, fakeSources} = fakeSetup({watched: true});
    const sameNetworkObject = sourceObjectFor('network', 1);
    fakeSources[1].sample = async () => JSON.parse(JSON.stringify(sameNetworkObject));
    const listenerCalls = [];
    sources.addListener((changedSourceNames, sourcesByName) =>
        listenerCalls.push({changedSourceNames, networkCount: sourcesByName.network?.sshMasterCount ?? null}));
    sources.start();
    await settle();
    await settle();
    const networkCalls = () => listenerCalls.filter(call => call.changedSourceNames.includes('network'));
    assertEqual(networkCalls(), [{changedSourceNames: ['network'], networkCount: 1}]);
    await clock.advanceSeconds(10);
    assertEqual(networkCalls().length, 1, 'the same object under a new sampledAtUsec is no change');
    sameNetworkObject.sshMasterCount = 4;
    await clock.advanceSeconds(10);
    assertEqual(networkCalls().length, 2);
    assertEqual(networkCalls()[1].networkCount, 4);
    sources.destroy();
});

test('cockpitSources: a removed listener is not called; one that throws is logged and the next still runs',
    async () => {
    const {sources, clock, loggedLines} = fakeSetup({watched: true});
    const removedCalls = [];
    const keptCalls = [];
    const removedId = sources.addListener(names => removedCalls.push(names));
    sources.addListener(() => {
        throw new Error('listener bug');
    });
    sources.addListener(names => keptCalls.push(names));
    sources.removeListener(removedId);
    sources.start();
    await clock.advanceSeconds(1);
    assertEqual(removedCalls, []);
    assertEqual(keptCalls.flat().sort(), [...SOURCE_NAMES].sort());
    assertEqual(loggedLines.some(line => line.startsWith('cockpit: listener failed: listener bug')), true);
    sources.destroy();
});

test('cockpitSources: becoming watched samples at once every source whose interval it shortens, each stamped with ' +
    'its watched interval, and reschedules each from the watch', async () => {
    const {sources, clock, calls} = fakeSetup({watched: false});
    sources.start();
    await clock.advanceSeconds(30);
    assertEqual(calls, {sessions: 1, network: 1, mounts: 1});
    sources.setWatched(true);
    await settle();
    assertEqual(calls, {sessions: 2, network: 2, mounts: 2}, 'becoming watched samples every source at once');
    const stampOf = name => [sources.sourcesByName[name].sampledAtUsec, sources.sourcesByName[name].intervalSeconds];
    assertEqual([stampOf('sessions'), stampOf('network'), stampOf('mounts')],
        [[clock.nowUsec, 10], [clock.nowUsec, 10], [clock.nowUsec, 30]],
        'each watched sample is stamped now, under its watched interval');
    await clock.advanceSeconds(9);
    assertEqual(calls, {sessions: 2, network: 2, mounts: 2}, 'nothing more before the watched intervals');
    await clock.advanceSeconds(1);
    assertEqual(calls, {sessions: 3, network: 3, mounts: 2},
        'sessions and network sample 10 s after the watch, not 60 s after start');
    await clock.advanceSeconds(20);
    assertEqual(calls.mounts, 3, 'mounts samples 30 s after the watch, not 120 s after start');
    sources.destroy();
});

test('cockpitSources: watched again inside the signal cooldown, sessions sample nothing at once: one sample per ' +
    'cooldown, the one owed coming as the cooldown ends', async () => {
    const {sources, clock, calls} = fakeSetup({watched: false});
    sources.start();
    await clock.advanceSeconds(30);
    sources.setWatched(true);
    await settle();
    assertEqual(calls.sessions, 2, 'the first watch samples at once');
    await clock.advanceSeconds(0.5);
    sources.setWatched(false);
    await clock.advanceSeconds(0.5);
    sources.setWatched(true);
    await settle();
    assertEqual(calls.sessions, 2, 'a watch inside the cooldown samples nothing at once');
    await clock.advanceSeconds(0.9);
    assertEqual(calls.sessions, 2, 'nor before the cooldown ends');
    // The 1 s left of the cooldown is GLib's whole second already: the sample it owes comes 2 s after the first.
    await clock.advanceSeconds(0.1);
    assertEqual(calls.sessions, 3, 'the cooldown\'s end gives the one sample it owes');
    sources.destroy();
});

test('cockpitSources: becoming unwatched (longer intervals) samples nothing, and reschedules sessions and network ' +
    '60 s and mounts 120 s from then', async () => {
    const {sources, clock, calls} = fakeSetup({watched: true});
    sources.start();
    await clock.advanceSeconds(25);
    assertEqual(calls, {sessions: 3, network: 3, mounts: 1});
    sources.setWatched(false);
    await settle();
    assertEqual(calls, {sessions: 3, network: 3, mounts: 1}, 'unwatching samples nothing');
    await clock.advanceSeconds(59);
    assertEqual(calls, {sessions: 3, network: 3, mounts: 1});
    await clock.advanceSeconds(1);
    assertEqual(calls, {sessions: 4, network: 4, mounts: 1}, 'sessions and network sample 60 s after the unwatch');
    await clock.advanceSeconds(60);
    assertEqual(calls, {sessions: 5, network: 5, mounts: 2}, 'mounts samples 120 s after the unwatch');
    sources.destroy();
});

test('cockpitSources: a sequence: watched for one sample, covered 40 s, then revealed, samples at the ' +
    'reveal, so the next Sample\'s pull finds a fresh stamp under the watched interval, never "no data since"',
    async () => {
    const {sources, clock} = fakeSetup({watched: false});
    sources.start();
    await clock.advanceSeconds(300);
    sources.setWatched(true);
    await clock.advanceSeconds(4);
    sources.setWatched(false);
    await clock.advanceSeconds(36);
    sources.setWatched(true);
    await clock.advanceSeconds(15);
    sources.setWatched(false);
    await clock.advanceSeconds(40);
    const revealedAtUsec = clock.nowUsec;
    sources.setWatched(true);
    await settle();
    const sessionsAtReveal = sources.sourcesByName.sessions;
    await clock.advanceSeconds(2);
    const nextSampleFreshness = cockpitStaleness.sourceFreshness({
        sampledAtUsec: sources.sourcesByName.sessions.sampledAtUsec,
        intervalSeconds: sources.sourcesByName.sessions.intervalSeconds, nowRealUsec: clock.nowUsec,
        lastPullRequestedAtUsec: null, lastPullCompletedAtUsec: null,
    });
    assertEqual({
        stampSecondsBeforeReveal: (revealedAtUsec - sessionsAtReveal.sampledAtUsec) / MICROSECONDS_PER_SECOND,
        intervalSeconds: sessionsAtReveal.intervalSeconds, nextSampleFreshness,
    }, {
        stampSecondsBeforeReveal: 0, intervalSeconds: 10,
        nextSampleFreshness: {isStale: false, shouldPull: false, ageSeconds: 2},
    });
    sources.destroy();
});

test('cockpitSources: destroy removes every timer, destroys every source once, and silences a pending sample',
    async () => {
    const {sources, clock, calls, fakeSources} = fakeSetup({watched: true});
    let resolveSample = null;
    fakeSources[2].sample = () => {
        calls.mounts++;
        return new Promise(resolve => {
            resolveSample = resolve;
        });
    };
    const listenerCalls = [];
    sources.addListener(names => listenerCalls.push(...names));
    sources.start();
    await settle();
    fakeSources[1].onChange();
    await clock.advanceSeconds(0.5);
    fakeSources[1].onChange();
    sources.destroy();
    assertEqual(clock.pendingIntervalsSeconds(), [], 'the interval timers and the cooldown timer are gone');
    assertEqual(fakeSources.map(fake => fake.destroyCount), [1, 1, 1]);
    resolveSample(sourceObjectFor('mounts', 1));
    await settle();
    assertEqual(listenerCalls.includes('mounts'), false, 'a sample settling after destroy reaches no listener');
    assertEqual(sources.sourcesByName.mounts, null, 'and is not kept');
    sources.destroy();
    assertEqual(fakeSources.map(fake => fake.destroyCount), [1, 1, 1], 'destroy twice is safe');
});

test('cockpitSources: a source with no cadence, or a name given twice, is refused at construction', () => {
    const constructionError = sourceNames => {
        const calls = Object.fromEntries(sourceNames.map(name => [name, 0]));
        try {
            new cockpitSources.CockpitSources({sources: sourceNames.map(name => countingSource(name, calls)),
                timeouts: new FakeClock().timeouts, nowUsec: () => FAKE_START_USEC, isOnBattery: () => false,
                logWriter: () => {}});
        } catch (error) {
            return error.message;
        }
        return null;
    };
    assertEqual([constructionError(['weather']), constructionError(['network', 'network']), constructionError([])], [
        'cockpit: the source named weather has no cadence', 'cockpit: the source named network is given twice', null,
    ]);
});

test('cockpitSources: the cadence constants and the stat-only fragments hold their values', () => {
    assertEqual([
        constants.SESSIONS_WATCHED_INTERVAL_SECONDS, constants.SESSIONS_UNWATCHED_INTERVAL_SECONDS,
        constants.NETWORK_WATCHED_INTERVAL_SECONDS, constants.NETWORK_UNWATCHED_INTERVAL_SECONDS,
        constants.MOUNTS_WATCHED_INTERVAL_SECONDS, constants.MOUNTS_UNWATCHED_INTERVAL_SECONDS,
        constants.BATTERY_CADENCE_MULTIPLIER, constants.SOURCE_SIGNAL_COOLDOWN_SECONDS,
    ], [10, 60, 10, 60, 30, 120, 3, 2]);
    assertEqual(constants.STAT_ONLY_PATH_FRAGMENTS, ['/.aws/', '/.ssh/', '/.credentials']);
});

/**
 * A fake herdr client answering session.snapshot and pane.process_info from tables, recording each request.
 *
 * @param {object} replies - What it answers.
 * @param {object} [replies.snapshot] - The `snapshot` of session.snapshot's result.
 * @param {Error} [replies.snapshotError] - Rejects session.snapshot with this instead.
 * @param {Object<string, object>} [replies.processInfoByPaneId] - The `process_info` of each pane; a pane missing
 *     here is a `pane_not_found` remote error.
 * @returns {{request: Function, requests: Array<{method: string, params: object}>}} The fake.
 */
function fakeHerdrClient({snapshot, snapshotError = null, processInfoByPaneId = {}}) {
    const requests = [];
    return {
        requests,
        request(method, params = {}) {
            requests.push({method, params});
            if (method === SNAPSHOT_METHOD)
                return snapshotError
                    ? Promise.reject(snapshotError) : Promise.resolve({type: 'session_snapshot', snapshot});
            if (method === PROCESS_INFO_METHOD && Object.hasOwn(processInfoByPaneId, params.pane_id))
                return Promise.resolve({type: 'pane_process_info', process_info: processInfoByPaneId[params.pane_id]});
            return Promise.reject(herdrError('remote-error', 'herdr: pane_not_found: pane not found'));
        },
        close() {},
    };
}

/**
 * @param {object} fields - The agent's own fields.
 * @returns {object} A claude agent of herdr's snapshot, in the live shape.
 */
function claudeAgent({paneId, workspaceId, sessionId, status, cwd, tokens = {}}) {
    return {
        agent: 'claude', agent_session: {agent: 'claude', kind: 'session', source: 'hook', value: sessionId},
        agent_status: status, cwd, focused: false, foreground_cwd: cwd, pane_id: paneId, revision: 1,
        state_change_seq: 1, tab_id: `${workspaceId}:t1`, terminal_id: `term-${paneId}`, terminal_title: 'claude',
        terminal_title_stripped: 'claude', tokens, workspace_id: workspaceId,
    };
}

/**
 * @param {number} pid - The claude process's pid.
 * @param {object} identity - How herdr reports the process.
 * @param {string[]} identity.argv - Its argv.
 * @param {string} identity.name - Its name (the kernel's comm).
 * @param {string} cwd - Its cwd.
 * @returns {object} A pane's process_info with an MCP server and the claude process in the foreground, in the live
 *     shape.
 */
function processInfoWithClaude(pid, {argv, name}, cwd) {
    return {
        pane_id: 'unused', shell_pid: pid - 1, foreground_process_group_id: pid,
        foreground_processes: [
            {pid: pid + 1, name: 'node', argv: ['node', 'mcp-server.js'], cmdline: 'node mcp-server.js', cwd},
            {pid, name, argv, cmdline: argv.join(' '), cwd},
        ],
    };
}

/**
 * @param {number} pid - A pid; also its process group, as a job's leader has. Its session is its shell's, pid - 1
 *     (processInfoWithClaude's shell_pid), so the two fields differ as they do live.
 * @param {number} startTicks - Its start time, in clock ticks after boot.
 * @param {object} [condition] - Its condition.
 * @param {number} [condition.foregroundGroupId] - Its terminal's foreground process group (tpgid); the process's own
 *     group (it is in the foreground) unless given.
 * @param {string} [condition.state] - Its state's letter; S, sleeping, unless given.
 * @returns {string} A /proc/<pid>/stat line whose command holds spaces and a parenthesis, as a renamed process can.
 */
function procPidStatText(pid, startTicks, {foregroundGroupId = pid, state = 'S'} = {}) {
    const shellSessionId = pid - 1;
    // Fields 3 to 21 (state, ppid, pgrp, session, tty_nr, tpgid, ...), then starttime (field 22), then the rest.
    const fieldsBeforeStartTime = [state, String(shellSessionId), String(pid), String(shellSessionId), '34816',
        String(foregroundGroupId),
        '4194560', '100', '0', '0', '0', '50', '10', '0', '0', '20', '0', '12', '0'];
    return `${pid} (claude (x) y) ${fieldsBeforeStartTime.join(' ')} ${startTicks} 1000000 2000 18446744073709551615\n`;
}

/**
 * @param {number} residentKib - VmRSS.
 * @param {number} swapKib - VmSwap.
 * @returns {string} A /proc/<pid>/status text.
 */
function procPidStatusText(residentKib, swapKib) {
    return `Name:\tclaude\nVmRSS:\t ${residentKib} kB\nVmSwap:\t ${swapKib} kB\nThreads:\t12\n`;
}

/**
 * A fake file system whose home has Claude Code's sessions folder, with no file in it unless the tables name some: the
 * sessions of most rows have none, and are read from herdr, /proc and their transcripts alone.
 *
 * @param {object} [tables] - fakeFileSystem's tables. Its directories are completed in place, so a row can go on
 *     changing them.
 * @returns {object} fakeFileSystem's result.
 */
function sessionsFileSystem(tables = {}) {
    const directories = tables.directories ?? {};
    directories[FAKE_CLAUDE_SESSIONS_FOLDER] ??= [];
    return fakeFileSystem({...tables, directories});
}

/**
 * The sessions fixture: three claude agents and one codex agent. p1's transcript sits at the exact path; p2's
 * transcript is found only under a clauth profile's runtime projects; p3 has no transcript, so its idle age comes from
 * its process start time; its process is a versioned binary.
 *
 * @returns {object} `{herdrClient, fileSystem, nowUsec}`.
 */
function sessionsFixture() {
    const nowUsec = FAKE_START_USEC;
    const snapshot = {
        version: '0.9.1', protocol: 22, agents: [
            claudeAgent({paneId: 'p1', workspaceId: 'w1', sessionId: 'sess-one', status: 'working',
                cwd: '/home/tester/dev/home-sync', tokens: {acct: 'account-a', ctx_ok: '▅ 62%'}}),
            claudeAgent({paneId: 'p2', workspaceId: 'w2', sessionId: 'sess-two', status: 'idle',
                cwd: '/home/tester/dev/reports'}),
            claudeAgent({paneId: 'p3', workspaceId: 'w2', sessionId: 'sess-three', status: 'blocked',
                cwd: '/home/tester/dev/teammate'}),
            {...claudeAgent({paneId: 'p4', workspaceId: 'w1', sessionId: 'sess-codex', status: 'working', cwd: '/'}),
                agent: 'codex'},
        ],
        workspaces: [
            {workspace_id: 'w1', label: 'Home sync', number: 1, active_tab_id: 'w1:t1'},
            {workspace_id: 'w2', label: 'Reports', number: 2, active_tab_id: 'w2:t1'},
        ],
    };
    const herdrClient = fakeHerdrClient({
        snapshot,
        // Each pane's process is Claude by one of the sessions source's rules only: its name, its argv[0]'s basename,
        // its versioned binary's path.
        processInfoByPaneId: {
            p1: processInfoWithClaude(1001, {argv: ['node', '/opt/claude-code/cli.js'], name: 'claude'},
                '/home/tester/dev/home-sync'),
            p2: processInfoWithClaude(1002, {argv: ['/usr/local/bin/claude'], name: 'node'},
                '/home/tester/dev/reports'),
            p3: processInfoWithClaude(1003, {argv: ['/home/tester/.local/share/claude/versions/2.1.251'],
                name: '2.1.251'}, '/home/tester/dev/teammate'),
        },
    });
    const p3StartTicks = 500 * CLOCK_TICKS_PER_SECOND;
    const fileSystem = sessionsFileSystem({
        files: {
            '/proc/1001/status': procPidStatusText(3 * GIB / BYTES_PER_KIB, 0),
            '/proc/1002/status': procPidStatusText(GIB / BYTES_PER_KIB, GIB / BYTES_PER_KIB),
            '/proc/1003/status': procPidStatusText(GIB / 2 / BYTES_PER_KIB, 0),
            '/proc/1003/stat': procPidStatText(1003, p3StartTicks),
            [PROC_STAT_PATH]: `cpu  1 2 3 4\nintr 1\nbtime ${FAKE_BOOT_TIME_SECONDS}\nprocesses 5\n`,
        },
        mtimesUsec: {
            [`${CLAUDE_PROJECTS_ROOT}/-home-tester-dev-home-sync/sess-one.jsonl`]:
                nowUsec - 30 * MICROSECONDS_PER_SECOND,
            [`${CLAUTH_PROFILES_ROOT}/account-b/runtime-ab12/projects/-elsewhere/sess-two.jsonl`]:
                nowUsec - 600 * MICROSECONDS_PER_SECOND,
        },
        directories: {
            [CLAUDE_PROJECTS_ROOT]: ['-home-tester-dev-home-sync', '-other'],
            [CLAUTH_PROFILES_ROOT]: ['account-a', 'account-b'],
            [`${CLAUTH_PROFILES_ROOT}/account-a`]: ['settings.json'],
            [`${CLAUTH_PROFILES_ROOT}/account-b`]: ['runtime-ab12', 'settings.json'],
            [`${CLAUTH_PROFILES_ROOT}/account-b/runtime-ab12/projects`]: ['-elsewhere'],
        },
    });
    return {herdrClient, fileSystem, nowUsec, p3StartedAtUsec:
        (FAKE_BOOT_TIME_SECONDS + p3StartTicks / CLOCK_TICKS_PER_SECOND) * MICROSECONDS_PER_SECOND};
}

/**
 * @param {object} fixture - sessionsFixture's result, or the same shape.
 * @param {object} [extra] - More dependencies (a logWriter).
 * @returns {object} A SessionsSource over the fixture's fakes.
 */
function sessionsSourceOver({herdrClient, fileSystem, nowUsec}, extra = {}) {
    return new sessionsSource.SessionsSource({
        herdrClient, configHome: FAKE_CONFIG_HOME, homeDirectory: FAKE_HOME,
        readFile: path => fileSystem.readFile(path), statFile: path => fileSystem.statFile(path),
        statListedFile: path => fileSystem.statFile(path),
        listDirectory: path => fileSystem.listDirectory(path), nowUsec: () => nowUsec,
        // No real full collection in the rows; the collection rows pass their own.
        collectGarbage: () => {}, ...extra,
    });
}

test('SessionsSource: a sample builds the rows from the snapshot, transcripts and /proc, reader-valid; a row is named ' +
    'by its workspace label',
    async () => {
    const fixture = sessionsFixture();
    const source = sessionsSourceOver(fixture);
    assertEqual(source.name, 'sessions');
    const sessions = await source.sample();
    assertEqual(cockpitProtocol.parseSessionsSource(sessions), sessions, 'the reader keeps every field');
    assertEqual(sessions.herdrRunning, true);
    assertEqual(sessions.rows.map(row => [row.id, row.name, row.state, row.memoryBytes, row.idleSeconds,
        row.idleFromProcessAge]), [
        ['w1:p1', 'Home sync', 'working', 3 * GIB, 30, false],
        ['w2:p2', 'Reports', 'idle', 2 * GIB, 600, false],
        ['w2:p3', 'Reports', 'blocked', GIB / 2, Math.floor((fixture.nowUsec - fixture.p3StartedAtUsec) / 1e6), true],
    ]);
    assertEqual(sessions.rows[0].account, 'account-a');
    assertEqual(sessions.totalMemoryBytes, 5.5 * GIB);
    assertEqual(sessions.counts, {working: 1, blocked: 1, idle: 1, done: 0, unknown: 0});
    assertEqual(fixture.herdrClient.requests.map(request => [request.method, request.params.pane_id ?? null]), [
        [SNAPSHOT_METHOD, null], [PROCESS_INFO_METHOD, 'p1'], [PROCESS_INFO_METHOD, 'p2'], [PROCESS_INFO_METHOD, 'p3'],
    ], 'one snapshot, then one process_info per claude agent, in order');
});

test('SessionsSource: each directory is listed at most once per full sample, and listed again by the next',
    async () => {
    const fixture = {...sessionsFixture(), clock: {monotonicUsec: FAKE_MONOTONIC_START_USEC}};
    const source = sessionsSourceOver(fixture, {monotonicUsec: () => fixture.clock.monotonicUsec});
    await source.sample();
    const firstSampleListings = [...fixture.fileSystem.listedPaths];
    assertEqual(firstSampleListings.length, new Set(firstSampleListings).size, firstSampleListings.join(' '));
    assertEqual(firstSampleListings.includes(CLAUDE_PROJECTS_ROOT), true);
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(fixture.fileSystem.listedPaths.slice(firstSampleListings.length), firstSampleListings,
        'a second sample lists again: no listing is cached across samples');
});

test('SessionsSource: a transcript at the exact path, named by the claude process\'s cwd, needs no search',
    async () => {
        const snapshot = {
            agents: [claudeAgent({paneId: 'p1', workspaceId: 'w1', sessionId: 'sess-one', status: 'working',
                cwd: '/home/tester/dev/home-sync/subdirectory'})],
            workspaces: [],
        };
        const herdrClient = fakeHerdrClient({snapshot, processInfoByPaneId: {
            p1: processInfoWithClaude(1001, {argv: ['claude'], name: 'claude'}, '/home/tester/dev/home-sync'),
        }});
        const fileSystem = sessionsFileSystem({
            files: {'/proc/1001/status': procPidStatusText(1024, 0)},
            mtimesUsec: {[`${CLAUDE_PROJECTS_ROOT}/-home-tester-dev-home-sync/sess-one.jsonl`]:
                FAKE_START_USEC - 30 * MICROSECONDS_PER_SECOND},
            directories: {[CLAUDE_PROJECTS_ROOT]: ['-home-tester-dev-home-sync']},
        });
        const sessions = await sessionsSourceOver({herdrClient, fileSystem, nowUsec: FAKE_START_USEC}).sample();
        assertEqual(sessions.rows[0].idleSeconds, 30);
        assertEqual(fileSystem.listedPaths, [FAKE_CLAUDE_SESSIONS_FOLDER], 'the session files alone are listed');
    });

test('SessionsSource: the socket absent is herdrRunning false with no rows and no error', async () => {
    const fileSystem = sessionsFileSystem({});
    const herdrClient = fakeHerdrClient({snapshotError: herdrError('no-socket', 'herdr: no socket at /x/herdr.sock')});
    const loggedLines = [];
    const source = sessionsSourceOver({herdrClient, fileSystem, nowUsec: FAKE_START_USEC},
        {logWriter: line => loggedLines.push(line)});
    const sessions = await source.sample();
    assertEqual(sessions.herdrRunning, false);
    assertEqual(sessions.rows, []);
    assertEqual(sessions.totalMemoryBytes, null);
    assertEqual(sessions.counts, {working: 0, blocked: 0, idle: 0, done: 0, unknown: 0});
    assertEqual(cockpitProtocol.parseSessionsSource(sessions), sessions);
    assertEqual([fileSystem.readPaths, fileSystem.listedPaths, fileSystem.statPaths], [[], [], []]);
    assertEqual(loggedLines, [], 'herdr not running is not an error');
});

test('SessionsSource: a refused connection is herdr not running, logged once per interval', async () => {
    const fileSystem = sessionsFileSystem({});
    const refusedError = herdrError('connect-refused', 'herdr: cannot connect to /x/herdr.sock: Connection refused');
    const herdrClient = fakeHerdrClient({snapshotError: refusedError});
    const loggedLines = [];
    const source = sessionsSourceOver({herdrClient, fileSystem, nowUsec: FAKE_START_USEC},
        {logWriter: line => loggedLines.push(line)});
    const sessions = await source.sample();
    await source.sample();
    assertEqual([sessions.herdrRunning, sessions.rows.length], [false, 0]);
    assertEqual(loggedLines.length, 1);
    assertEqual(loggedLines[0].startsWith('cockpit: sessions: herdr: connect-refused'), true, loggedLines[0]);
});

test('SessionsSource: any other herdr failure rejects the sample, for the scheduler to log', async () => {
    const herdrClient = fakeHerdrClient({snapshotError: herdrError('timeout', HERDR_TIMEOUT_MESSAGE)});
    const source = sessionsSourceOver({herdrClient, fileSystem: sessionsFileSystem({}), nowUsec: FAKE_START_USEC});
    let rejection = null;
    await source.sample().catch(error => {
        rejection = error;
    });
    assertEqual(rejection?.code, 'timeout');
});

test('SessionsSource: a pid with no claude process gives memoryBytes null and keeps the row', async () => {
    const snapshot = {
        agents: [
            claudeAgent({paneId: 'p1', workspaceId: 'w1', sessionId: 's1', status: 'idle', cwd: '/srv/a'}),
            claudeAgent({paneId: 'p2', workspaceId: 'w1', sessionId: 's2', status: 'idle', cwd: '/srv/b'}),
            claudeAgent({paneId: 'p3', workspaceId: 'w1', sessionId: 's3', status: 'done', cwd: '/srv/c'}),
        ],
        workspaces: [],
    };
    const herdrClient = fakeHerdrClient({
        snapshot,
        processInfoByPaneId: {
            // p1: only a shell in the foreground; p2: a claude pid whose /proc entry is gone; p3: no reply (closed).
            p1: {pane_id: 'p1', shell_pid: 10, foreground_process_group_id: 10,
                foreground_processes: [{pid: 10, name: 'zsh', argv: ['-zsh'], cmdline: '-zsh', cwd: '/srv/a'}]},
            p2: processInfoWithClaude(2002, {argv: ['claude'], name: 'claude'}, '/srv/b'),
        },
    });
    const fileSystem = sessionsFileSystem({files: {[PROC_STAT_PATH]: `btime ${FAKE_BOOT_TIME_SECONDS}\n`}});
    const sessions = await sessionsSourceOver({herdrClient, fileSystem, nowUsec: FAKE_START_USEC}).sample();
    assertEqual(sessions.rows.map(row => [row.paneId, row.memoryBytes, row.idleSeconds]),
        [['p1', null, null], ['p2', null, null], ['p3', null, null]]);
    assertEqual(fileSystem.readPaths.filter(path => path.startsWith('/proc/10/')), [],
        'a shell is never read as the session');
    assertEqual(cockpitProtocol.parseSessionsSource(sessions), sessions);
});

test('SessionsSource: nothing under ~/.ssh or ~/.aws is opened; without session files, reads are /proc only',
    async () => {
    const fixture = sessionsFixture();
    await sessionsSourceOver(fixture).sample();
    const unexpectedReads = fixture.fileSystem.readPaths.filter(path => !path.startsWith('/proc/'));
    assertEqual(unexpectedReads, []);
    assertEqual(fixture.fileSystem.readPaths.some(path => path.endsWith('.jsonl')), false, 'transcripts are stat only');
});

/** Start ticks of the processes the remembered-process rows plant: any value; only whether it changes matters. */
const FIRST_START_TICKS = 4000;
/** The remembered-process fixture's monotonic clock at its start, in microseconds: any value, not 0. */
const FAKE_MONOTONIC_START_USEC = 5 * MICROSECONDS_PER_SECOND;
const LATER_START_TICKS = 9000;

/**
 * The remembered-process rows' fixture: one claude agent per pane id, each pane's claude process with a live
 * /proc/<pid>/stat and status. The file table and the process_info table are returned so a row can change them
 * between samples, as a process exiting or starting would.
 *
 * @param {string[]} paneIds - The panes, each with a claude agent; pane i's claude pid is 1001 + i.
 * @returns {object} `{herdrClient, fileSystem, files, processInfoByPaneId, snapshot, clock}`; clock.nowUsec and
 *     clock.monotonicUsec are read by the source at each sample.
 */
function rememberedProcessFixture(paneIds) {
    const snapshot = {
        agents: paneIds.map(paneId => claudeAgent({paneId, workspaceId: 'w1', sessionId: `sess-${paneId}`,
            status: 'working', cwd: `/srv/${paneId}`})),
        workspaces: [],
    };
    const processInfoByPaneId = {};
    const files = {[PROC_STAT_PATH]: `btime ${FAKE_BOOT_TIME_SECONDS}\n`};
    paneIds.forEach((paneId, index) => {
        const pid = 1001 + index;
        processInfoByPaneId[paneId] = processInfoWithClaude(pid, {argv: ['claude'], name: 'claude'}, `/srv/${paneId}`);
        files[`/proc/${pid}/stat`] = procPidStatText(pid, FIRST_START_TICKS);
        files[`/proc/${pid}/status`] = procPidStatusText(1024, 0);
    });
    const herdrClient = fakeHerdrClient({snapshot, processInfoByPaneId});
    const fileSystem = sessionsFileSystem({files});
    const clock = {nowUsec: FAKE_START_USEC, monotonicUsec: FAKE_MONOTONIC_START_USEC};
    return {herdrClient, fileSystem, files, processInfoByPaneId, snapshot, clock};
}

/**
 * @param {object} fixture - rememberedProcessFixture's result.
 * @returns {object} A SessionsSource over it, reading the fixture's clock at each call.
 */
function rememberingSourceOver(fixture) {
    return sessionsSourceOver(fixture, {
        nowUsec: () => fixture.clock.nowUsec, monotonicUsec: () => fixture.clock.monotonicUsec,
    });
}

/**
 * Moves a fixture's monotonic clock on by SESSION_FACTS_MAX_AGE_SECONDS, so that the next sample reads every
 * session's facts again rather than taking the snapshot alone.
 *
 * @param {{clock: {monotonicUsec: number}}} fixture - A fixture with a hand-driven monotonic clock.
 * @returns {void}
 */
function ageTheFacts(fixture) {
    fixture.clock.monotonicUsec += sessionsSource.SESSION_FACTS_MAX_AGE_SECONDS * MICROSECONDS_PER_SECOND;
}

/**
 * @param {object} herdrClient - A fakeHerdrClient.
 * @param {number} fromIndex - The first request to name.
 * @returns {string[]} The panes whose process_info was asked from that request on, in order.
 */
function panesAskedSince(herdrClient, fromIndex) {
    return herdrClient.requests.slice(fromIndex)
        .filter(request => request.method === PROCESS_INFO_METHOD)
        .map(request => request.params.pane_id);
}

test('SessionsSource: a pane\'s claude process is asked of herdr once and remembered while that process lives',
    async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const requestsAfterFirstSample = fixture.herdrClient.requests.length;
    fixture.files['/proc/1002/status'] = procPidStatusText(2048, 0);
    ageTheFacts(fixture);
    const sessions = await source.sample();
    assertEqual(fixture.herdrClient.requests.slice(requestsAfterFirstSample).map(request => request.method),
        [SNAPSHOT_METHOD], 'the second sample asks herdr for the snapshot only');
    const memoryBytesOfPane = paneId => sessions.rows.find(row => row.paneId === paneId)?.memoryBytes;
    assertEqual([memoryBytesOfPane('p1'), memoryBytesOfPane('p2')], [1024 * 1024, 2048 * 1024],
        'the remembered pid still names each row\'s memory, read anew by the next full sample');
    // No transcript exists, so the idle age is the process's: now (1_800_000_000 s) less boot (1_799_990_000 s) and
    // the start time (FIRST_START_TICKS = 4000 ticks = 40 s).
    assertEqual(sessions.rows.map(row => [row.idleSeconds, row.idleFromProcessAge]), [[9960, true], [9960, true]],
        'the remembered start time still gives the idle age');
});

test('SessionsSource: herdr is asked again for a pane whose remembered process left its terminal\'s foreground',
    async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const requestsAfterFirstSample = fixture.herdrClient.requests.length;
    // p1's claude was suspended to its shell (pid 999's group holds the terminal); it lives, with its start time.
    fixture.files['/proc/1001/stat'] = procPidStatText(1001, FIRST_START_TICKS, {foregroundGroupId: 999});
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsAfterFirstSample), ['p1']);
});

test('SessionsSource: herdr is asked again for a pane whose remembered process exited or whose pid now names another',
    async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2', 'p3']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const requestsAfterFirstSample = fixture.herdrClient.requests.length;
    // p1's claude exited and a new one runs as pid 2001; p2's pid was reused by a later process; p3 is unchanged.
    delete fixture.files['/proc/1001/stat'];
    delete fixture.files['/proc/1001/status'];
    fixture.processInfoByPaneId.p1 = processInfoWithClaude(2001, {argv: ['claude'], name: 'claude'}, '/srv/p1');
    fixture.files['/proc/2001/stat'] = procPidStatText(2001, LATER_START_TICKS);
    fixture.files['/proc/2001/status'] = procPidStatusText(4096, 0);
    fixture.files['/proc/1002/stat'] = procPidStatText(1002, LATER_START_TICKS);
    ageTheFacts(fixture);
    const sessions = await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsAfterFirstSample), ['p1', 'p2']);
    assertEqual(sessions.rows.find(row => row.paneId === 'p1').memoryBytes, 4096 * 1024,
        'the new answer\'s pid names the row');
});

test('SessionsSource: a process whose start time cannot be read is not remembered, so herdr is asked again',
    async () => {
    const fixture = rememberedProcessFixture(['p1']);
    // The claude process exited between herdr's answer and the read of its stat line.
    delete fixture.files['/proc/1001/stat'];
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const requestsAfterFirstSample = fixture.herdrClient.requests.length;
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsAfterFirstSample), ['p1']);
});

test('SessionsSource: a pane with only its shell in the foreground is asked again at each full sample, which still ' +
    'resolves', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    // p1's claude exited; its shell holds the terminal.
    fixture.processInfoByPaneId.p1 = {pane_id: 'p1', shell_pid: 900, foreground_process_group_id: 900,
        foreground_processes: [{pid: 900, name: 'zsh', argv: ['-zsh'], cmdline: '-zsh', cwd: '/srv/p1'}]};
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const requestsAfterFirstSample = fixture.herdrClient.requests.length;
    ageTheFacts(fixture);
    const sessions = await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsAfterFirstSample), ['p1']);
    assertEqual(sessions.rows.find(row => row.paneId === 'p1')?.memoryBytes, null);
});

/**
 * @param {object} fixture - rememberedProcessFixture's result.
 * @returns {{reads: number, stats: number, listings: number, requests: number}} How much IO the fixture has seen.
 */
function ioCounts(fixture) {
    return {
        reads: fixture.fileSystem.readPaths.length, stats: fixture.fileSystem.statPaths.length,
        listings: fixture.fileSystem.listedPaths.length, requests: fixture.herdrClient.requests.length,
    };
}

/**
 * @param {object} sessions - A sessions source object.
 * @param {string} paneId - A pane.
 * @returns {object|undefined} The pane's row.
 */
function rowOfPane(sessions, paneId) {
    return sessions.rows.find(row => row.paneId === paneId);
}

test('SessionsSource: a sample younger than SESSION_FACTS_MAX_AGE_SECONDS (25) after a full one takes the snapshot ' +
    'and lists the session files alone: no /proc read, stat or process_info', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const countsAfterFullSample = ioCounts(fixture);
    fixture.clock.monotonicUsec += (sessionsSource.SESSION_FACTS_MAX_AGE_SECONDS - 1) * MICROSECONDS_PER_SECOND;
    await source.sample();
    const countsAfterTick = ioCounts(fixture);
    assertEqual({
        factsMaxAgeSeconds: sessionsSource.SESSION_FACTS_MAX_AGE_SECONDS,
        tickIo: {
            reads: countsAfterTick.reads - countsAfterFullSample.reads,
            stats: countsAfterTick.stats - countsAfterFullSample.stats,
            listings: countsAfterTick.listings - countsAfterFullSample.listings,
        },
        tickRequests: fixture.herdrClient.requests.slice(countsAfterFullSample.requests).map(request => request.method),
    }, {factsMaxAgeSeconds: 25, tickIo: {reads: 0, stats: 0, listings: 1}, tickRequests: [SNAPSHOT_METHOD]});
});

test('SessionsSource: a snapshot tick takes state, account and context from the snapshot, and keeps each session\'s ' +
    'idle age and memory from the last full sample', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const source = rememberingSourceOver(fixture);
    const fullSessions = await source.sample();
    fixture.snapshot.agents[0] = {...fixture.snapshot.agents[0], agent_status: 'blocked',
        tokens: {acct: 'account-b', ctx_warn: '▆ 81%'}};
    fixture.files['/proc/1001/status'] = procPidStatusText(4096, 0);
    fixture.clock.nowUsec += 10 * MICROSECONDS_PER_SECOND;
    fixture.clock.monotonicUsec += 10 * MICROSECONDS_PER_SECOND;
    const tickSessions = await source.sample();
    const shownFields = row => ({state: row.state, account: row.account, contextPercent: row.contextPercent,
        idleSeconds: row.idleSeconds, memoryBytes: row.memoryBytes});
    assertEqual([shownFields(rowOfPane(fullSessions, 'p1')), shownFields(rowOfPane(tickSessions, 'p1'))], [
        {state: 'working', account: null, contextPercent: null, idleSeconds: 9960, memoryBytes: 1024 * 1024},
        {state: 'blocked', account: 'account-b', contextPercent: 81, idleSeconds: 9960, memoryBytes: 1024 * 1024},
    ]);
});

test('SessionsSource: the sample once the facts are SESSION_FACTS_MAX_AGE_SECONDS old reads them all again', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    fixture.files['/proc/1001/status'] = procPidStatusText(4096, 0);
    fixture.clock.nowUsec += 30 * MICROSECONDS_PER_SECOND;
    ageTheFacts(fixture);
    const sessions = await source.sample();
    assertEqual([rowOfPane(sessions, 'p1').memoryBytes, rowOfPane(sessions, 'p1').idleSeconds], [4096 * 1024, 9990],
        'memory read anew, and the idle age counted to now');
});

test('SessionsSource: a snapshot that shows a Claude session with no facts yet reads every session\'s facts at once',
    async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const requestsAfterFullSample = fixture.herdrClient.requests.length;
    fixture.snapshot.agents.push(claudeAgent({paneId: 'p2', workspaceId: 'w1', sessionId: 'sess-p2', status: 'working',
        cwd: '/srv/p2'}));
    fixture.processInfoByPaneId.p2 = processInfoWithClaude(1002, {argv: ['claude'], name: 'claude'}, '/srv/p2');
    fixture.files['/proc/1002/stat'] = procPidStatText(1002, FIRST_START_TICKS);
    fixture.files['/proc/1002/status'] = procPidStatusText(2048, 0);
    fixture.clock.monotonicUsec += 10 * MICROSECONDS_PER_SECOND;
    const sessions = await source.sample();
    assertEqual({asked: panesAskedSince(fixture.herdrClient, requestsAfterFullSample),
        p2Memory: rowOfPane(sessions, 'p2')?.memoryBytes}, {asked: ['p2'], p2Memory: 2048 * 1024});
});

test('SessionsSource: a pane whose Claude session changed (a new session id) reads every session\'s facts at once',
    async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const countsAfterFullSample = ioCounts(fixture);
    fixture.snapshot.agents[0] = {...fixture.snapshot.agents[0],
        agent_session: {agent: 'claude', kind: 'session', source: 'hook', value: 'sess-p1-second'}};
    fixture.clock.monotonicUsec += 10 * MICROSECONDS_PER_SECOND;
    await source.sample();
    assertEqual(ioCounts(fixture).reads > countsAfterFullSample.reads, true, 'the facts were read again');
});

test('SessionsSource: a pane gone from the snapshot leaves the rows at the next snapshot tick', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    fixture.snapshot.agents = fixture.snapshot.agents.filter(agent => agent.pane_id !== 'p1');
    fixture.clock.monotonicUsec += 10 * MICROSECONDS_PER_SECOND;
    const sessions = await source.sample();
    assertEqual(sessions.rows.map(row => row.paneId), ['p2']);
});

test('SessionsSource: a snapshot tick that changes nothing drawn resolves the same object but for its sampledAtUsec, ' +
    'so the scheduler publishes nothing', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    const {sampledAtUsec: _fullSampledAtUsec, ...fullFields} = await source.sample();
    fixture.clock.nowUsec += 10 * MICROSECONDS_PER_SECOND;
    fixture.clock.monotonicUsec += 10 * MICROSECONDS_PER_SECOND;
    const {sampledAtUsec: _tickSampledAtUsec, ...tickFields} = await source.sample();
    assertEqual(JSON.stringify(tickFields), JSON.stringify(fullFields));
});

test('SessionsSource: herdr not running forgets the facts, so the next sample reads them all again', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const herdrRequest = fixture.herdrClient.request;
    const source = rememberingSourceOver(fixture);
    await source.sample();
    fixture.herdrClient.request = () => Promise.reject(herdrError('no-socket', 'herdr: no socket at /x/herdr.sock'));
    const notRunning = await source.sample();
    fixture.herdrClient.request = herdrRequest;
    const countsBeforeReturn = ioCounts(fixture);
    fixture.clock.monotonicUsec += MICROSECONDS_PER_SECOND;
    await source.sample();
    assertEqual([notRunning.herdrRunning, ioCounts(fixture).reads > countsBeforeReturn.reads], [false, true]);
});

/** A minute of the clocks, in microseconds: the state history's cell. */
const MINUTE_USEC = 60 * MICROSECONDS_PER_SECOND;

/**
 * @param {object} sessions - A sessions source.
 * @returns {Object<string, string|null>} Each row's state history, by its pane.
 */
function stateHistoriesByPane(sessions) {
    return Object.fromEntries(sessions.rows.map(row => [row.paneId, row.stateHistory]));
}

/**
 * Moves a fixture's wall and monotonic clocks on together.
 *
 * @param {{clock: {nowUsec: number, monotonicUsec: number}}} fixture - A fixture with hand-driven clocks.
 * @param {number} usec - How far.
 * @returns {void}
 */
function moveClocks(fixture, usec) {
    fixture.clock.nowUsec += usec;
    fixture.clock.monotonicUsec += usec;
}

/**
 * @param {object} fixture - rememberedProcessFixture's result.
 * @param {string} paneId - A pane of its snapshot.
 * @param {string} status - The agent's new herdr status.
 * @returns {void}
 */
function setAgentStatus(fixture, paneId, status) {
    const agentIndex = fixture.snapshot.agents.findIndex(agent => agent.pane_id === paneId);
    fixture.snapshot.agents[agentIndex] = {...fixture.snapshot.agents[agentIndex], agent_status: status};
}

test('SessionsSource: each row carries its state history, a cell a minute: a snapshot tick overwrites the current ' +
    'minute\'s cell, and the next minute\'s sample adds one', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    const first = stateHistoriesByPane(await source.sample());
    setAgentStatus(fixture, 'p1', 'blocked');
    moveClocks(fixture, 10 * MICROSECONDS_PER_SECOND);
    const tick = stateHistoriesByPane(await source.sample());
    setAgentStatus(fixture, 'p1', 'working');
    moveClocks(fixture, MINUTE_USEC);
    const nextMinute = stateHistoriesByPane(await source.sample());
    assertEqual({first, tick, nextMinute},
        {first: {p1: 'w', p2: 'w'}, tick: {p1: 'b', p2: 'w'}, nextMinute: {p1: 'bw', p2: 'ww'}});
});

/**
 * @param {object} fixture - rememberedProcessFixture's result.
 * @param {string} paneId - A pane of its snapshot.
 * @param {Object<string, string>} tokens - The agent's new sidebar tokens.
 * @returns {void}
 */
function setAgentTokens(fixture, paneId, tokens) {
    const agentIndex = fixture.snapshot.agents.findIndex(agent => agent.pane_id === paneId);
    fixture.snapshot.agents[agentIndex] = {...fixture.snapshot.agents[agentIndex], tokens};
}

test('SessionsSource: a minute in which a session idle to herdr waited on you by need_since records the waiting ' +
    'letter, and the source counts it waiting; once need_since goes, the next minute records idle\'s', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    setAgentStatus(fixture, 'p1', 'idle');
    const nowSeconds = Math.floor(fixture.clock.nowUsec / MICROSECONDS_PER_SECOND);
    setAgentTokens(fixture, 'p1', {need_since: String(nowSeconds - 30)});
    const asked = await source.sample();
    setAgentTokens(fixture, 'p1', {});
    moveClocks(fixture, MINUTE_USEC);
    const answered = await source.sample();
    assertEqual([asked, answered].map(sessions => [stateHistoriesByPane(sessions), sessions.waitingCount]),
        [[{p1: 'b', p2: 'w'}, 1], [{p1: 'bi', p2: 'ww'}, 0]]);
});

test('SessionsSource: a Claude restarted in its pane (a new session id) keeps its row\'s id and starts a new state ' +
    'history', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    moveClocks(fixture, MINUTE_USEC);
    const before = (await source.sample()).rows[0];
    fixture.snapshot.agents[0] = {...fixture.snapshot.agents[0],
        agent_session: {agent: 'claude', kind: 'session', source: 'hook', value: 'sess-p1-second'}};
    moveClocks(fixture, MINUTE_USEC);
    const after = (await source.sample()).rows[0];
    assertEqual([[before.id, before.stateHistory], [after.id, after.stateHistory]], [['w1:p1', 'ww'], ['w1:p1', 'w']]);
});

test('SessionsSource: herdr not running keeps the state histories: when it answers again a session still there goes ' +
    'on, its missed minutes repeating its last cell, and a session gone is forgotten', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const herdrRequest = fixture.herdrClient.request;
    const source = rememberingSourceOver(fixture);
    await source.sample();
    fixture.herdrClient.request = () => Promise.reject(herdrError('no-socket', 'herdr: no socket at /x/herdr.sock'));
    moveClocks(fixture, MINUTE_USEC);
    const notRunning = await source.sample();
    moveClocks(fixture, MINUTE_USEC);
    await source.sample();
    fixture.herdrClient.request = herdrRequest;
    fixture.snapshot.agents = fixture.snapshot.agents.filter(agent => agent.pane_id !== 'p2');
    setAgentStatus(fixture, 'p1', 'idle');
    moveClocks(fixture, MINUTE_USEC);
    const back = stateHistoriesByPane(await source.sample());
    fixture.snapshot.agents.push(claudeAgent({paneId: 'p2', workspaceId: 'w1', sessionId: 'sess-p2', status: 'done',
        cwd: '/srv/p2'}));
    moveClocks(fixture, MINUTE_USEC);
    const p2Again = stateHistoriesByPane(await source.sample()).p2;
    assertEqual({notRunningRows: notRunning.rows, back, p2Again},
        {notRunningRows: [], back: {p1: 'wwwi'}, p2Again: 'd'});
});

test('SessionsSource: a sample that rejects records no cell: the next one repeats the cell before for its minute',
    async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const herdrRequest = fixture.herdrClient.request;
    const source = rememberingSourceOver(fixture);
    await source.sample();
    setAgentStatus(fixture, 'p1', 'blocked');
    fixture.herdrClient.request = (method, params) => method === PROCESS_INFO_METHOD
        ? Promise.reject(herdrError('timeout', HERDR_TIMEOUT_MESSAGE)) : herdrRequest(method, params);
    fixture.files['/proc/1001/stat'] = procPidStatText(1001, LATER_START_TICKS);
    moveClocks(fixture, MINUTE_USEC);
    let rejection = null;
    await source.sample().catch(error => {
        rejection = error.message;
    });
    fixture.herdrClient.request = herdrRequest;
    setAgentStatus(fixture, 'p1', 'working');
    moveClocks(fixture, MINUTE_USEC);
    assertEqual({rejection, history: (await source.sample()).rows[0].stateHistory},
        {rejection: HERDR_TIMEOUT_MESSAGE, history: 'www'});
});

test('SessionsSource: a snapshot tick that crosses into a new minute resolves a changed object, one cell longer, ' +
    'where nothing else changed', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    fixture.clock.nowUsec += 50 * MICROSECONDS_PER_SECOND;
    const source = rememberingSourceOver(fixture);
    const {sampledAtUsec: _fullSampledAtUsec, ...fullFields} = await source.sample();
    moveClocks(fixture, 15 * MICROSECONDS_PER_SECOND);
    const {sampledAtUsec: _tickSampledAtUsec, ...tickFields} = await source.sample();
    const withoutHistories = fields => JSON.stringify({...fields,
        rows: fields.rows.map(({stateHistory: _stateHistory, ...row}) => row)});
    assertEqual({
        isOtherwiseUnchanged: withoutHistories(tickFields) === withoutHistories(fullFields),
        histories: [fullFields.rows[0].stateHistory, tickFields.rows[0].stateHistory],
    }, {isOtherwiseUnchanged: true, histories: ['w', 'ww']});
});

/** How long ago the session-file rows' statuses began, and their transcripts were touched, at the fixture's start. */
const FILE_STATUS_AGE_SECONDS = 250_000;
const TRANSCRIPT_AGE_SECONDS = 600;

/**
 * rememberedProcessFixture's desk with Claude Code's session files: one a pane, written by the pane's claude process,
 * and each session's transcript at its exact path.
 *
 * @param {Object<string, string>} statusByPaneId - Each pane, and what its session's file says it does; null for a
 *     session without a file.
 * @returns {object} rememberedProcessFixture's result, with `mtimesUsec`, `directories` and
 *     `writeSessionFile(paneId, changes)`, which writes a pane's file with other fields at a new modification time.
 */
function sessionFilesFixture(statusByPaneId) {
    const paneIds = Object.keys(statusByPaneId);
    const fixture = rememberedProcessFixture(paneIds);
    const {files, snapshot, clock} = fixture;
    const transcriptMtimeUsec = FAKE_START_USEC - TRANSCRIPT_AGE_SECONDS * MICROSECONDS_PER_SECOND;
    const mtimesUsec = Object.fromEntries(paneIds.map(paneId =>
        [`${CLAUDE_PROJECTS_ROOT}/-srv-${paneId}/sess-${paneId}.jsonl`, transcriptMtimeUsec]));
    const directories = {[FAKE_CLAUDE_SESSIONS_FOLDER]: []};
    let fileMtimeUsec = FAKE_START_USEC;
    const writeSessionFile = (paneId, changes) => {
        const pid = 1001 + paneIds.indexOf(paneId);
        const statusSinceMs = (clock.nowUsec / MICROSECONDS_PER_SECOND - FILE_STATUS_AGE_SECONDS) * 1000;
        files[sessionFilePath(pid)] = sessionFileText({pid, sessionId: `sess-${paneId}`, startTicks: FIRST_START_TICKS,
            cwd: `/srv/${paneId}`, statusSinceMs, ...changes});
        mtimesUsec[sessionFilePath(pid)] = fileMtimeUsec++;
        if (!directories[FAKE_CLAUDE_SESSIONS_FOLDER].includes(`${pid}.json`))
            directories[FAKE_CLAUDE_SESSIONS_FOLDER].push(`${pid}.json`);
    };
    for (const [paneId, status] of Object.entries(statusByPaneId)) {
        if (status !== null)
            writeSessionFile(paneId, {status});
    }
    return {...fixture, snapshot, mtimesUsec, directories, writeSessionFile,
        fileSystem: fakeFileSystem({files, mtimesUsec, directories})};
}

/**
 * @param {object} fixture - A fixture with a recording file system.
 * @param {object} since - ioCounts' result before the sample.
 * @returns {{read: string[], stat: string[], listed: string[], asked: string[]}} What the fixture has seen since: the
 *     paths read, stat'ed and listed, and the panes herdr was asked about.
 */
function ioSince(fixture, since) {
    const {readPaths, statPaths, listedPaths} = fixture.fileSystem;
    return {read: readPaths.slice(since.reads), stat: statPaths.slice(since.stats),
        listed: listedPaths.slice(since.listings), asked: panesAskedSince(fixture.herdrClient, since.requests)};
}

test('SessionsSource: a session at rest with a file is read from it: its process without asking herdr, its idle age ' +
    'without its transcript', async () => {
    const fixture = sessionFilesFixture({p1: 'idle'});
    const sessions = await rememberingSourceOver(fixture).sample();
    const filePath = sessionFilePath(1001);
    assertEqual([rowOfPane(sessions, 'p1').idleSeconds, rowOfPane(sessions, 'p1').memoryBytes],
        [FILE_STATUS_AGE_SECONDS, 1024 * BYTES_PER_KIB]);
    assertEqual(ioSince(fixture, {reads: 0, stats: 0, listings: 0, requests: 0}), {
        read: [filePath, '/proc/1001/stat', '/proc/1001/status'], stat: [filePath],
        listed: [FAKE_CLAUDE_SESSIONS_FOLDER],
        asked: [],
    });
});

test('SessionsSource: a full sample that finds nothing changed lists and stats the session files and reads each ' +
    'process\'s memory, and nothing else', async () => {
    const fixture = sessionFilesFixture({p1: 'idle', p2: 'shell'});
    const source = rememberingSourceOver(fixture);
    await source.sample();
    const before = ioCounts(fixture);
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(ioSince(fixture, before), {read: ['/proc/1001/status', '/proc/1002/status'],
        stat: [sessionFilePath(1001), sessionFilePath(1002)], listed: [FAKE_CLAUDE_SESSIONS_FOLDER], asked: []});
});

test('SessionsSource: a busy session\'s idle age is its transcript\'s, found by its file\'s cwd', async () => {
    const fixture = sessionFilesFixture({p1: 'busy'});
    // herdr's cwd for the pane is another: only the file's names the transcript's project.
    fixture.snapshot.agents[0].cwd = '/srv/elsewhere';
    const sessions = await rememberingSourceOver(fixture).sample();
    assertEqual([rowOfPane(sessions, 'p1').idleSeconds, fixture.fileSystem.listedPaths],
        [TRANSCRIPT_AGE_SECONDS, [FAKE_CLAUDE_SESSIONS_FOLDER]]);
});

test('SessionsSource: a session that begins to wait by its file alone waits on you at the next snapshot tick, which ' +
    'reads that one file', async () => {
    const fixture = sessionFilesFixture({p1: 'busy', p2: 'idle'});
    const source = rememberingSourceOver(fixture);
    const fullSessions = await source.sample();
    const before = ioCounts(fixture);
    fixture.writeSessionFile('p1', {status: 'waiting', waitingFor: 'permission prompt',
        statusSinceMs: fixture.clock.nowUsec / 1000});
    const tickSessions = await source.sample();
    const waitingFactsOfPane = (sessions, paneId) => {
        const {state, isWaitingOnYou, waitedSeconds, waitingFor = null, stateHistory} = rowOfPane(sessions, paneId);
        return [state, isWaitingOnYou, waitedSeconds, waitingFor, stateHistory];
    };
    assertEqual([waitingFactsOfPane(fullSessions, 'p1'), waitingFactsOfPane(tickSessions, 'p1'),
        waitingFactsOfPane(tickSessions, 'p2')],
    [['working', false, null, null, 'w'], ['working', true, 0, 'permission prompt', 'b'],
        ['working', false, null, null, 'w']]);
    assertEqual([ioSince(fixture, before).read, ioSince(fixture, before).asked], [[sessionFilePath(1001)], []]);
});

test('SessionsSource: a session that goes back to work between full samples is idle since then, not since its file ' +
    'was last at rest', async () => {
    const fixture = sessionFilesFixture({p1: 'idle'});
    const source = rememberingSourceOver(fixture);
    await source.sample();
    fixture.writeSessionFile('p1', {status: 'busy', statusSinceMs: fixture.clock.nowUsec / 1000});
    assertEqual(rowOfPane(await source.sample(), 'p1').idleSeconds, 0);
});

test('SessionsSource: a session without a file, beside others that have one, is read as if there were none: herdr is ' +
    'asked for its process, and its transcript stat\'ed', async () => {
    const fixture = sessionFilesFixture({p1: 'idle', p2: null, p3: 'idle'});
    const sessions = await rememberingSourceOver(fixture).sample();
    assertEqual([sessions.rows.map(row => [row.paneId, row.idleSeconds, row.memoryBytes > 0]).sort(),
        panesAskedSince(fixture.herdrClient, 0)],
    [[['p1', FILE_STATUS_AGE_SECONDS, true], ['p2', TRANSCRIPT_AGE_SECONDS, true],
        ['p3', FILE_STATUS_AGE_SECONDS, true]], ['p2']]);
});

test('SessionsSource: a file whose process exited, or whose pid names another process now, is not believed: its ' +
    'session is read without it in the same sample, and at the ticks after it', async () => {
    const exited = sessionFilesFixture({p1: 'waiting'});
    const exitedSource = rememberingSourceOver(exited);
    const beforeExit = rowOfPane(await exitedSource.sample(), 'p1').isWaitingOnYou;
    delete exited.files['/proc/1001/status'];
    delete exited.files['/proc/1001/stat'];
    ageTheFacts(exited);
    const afterExit = rowOfPane(await exitedSource.sample(), 'p1');
    const atNextTick = rowOfPane(await exitedSource.sample(), 'p1');
    const reused = sessionFilesFixture({p1: 'waiting'});
    reused.files['/proc/1001/stat'] = procPidStatText(1001, LATER_START_TICKS);
    const reusedRow = rowOfPane(await rememberingSourceOver(reused).sample(), 'p1');
    assertEqual({beforeExit, afterExit: [afterExit.isWaitingOnYou, afterExit.idleSeconds, afterExit.memoryBytes],
        isWaitingAtNextTick: atNextTick.isWaitingOnYou,
        asked: [panesAskedSince(exited.herdrClient, 0), panesAskedSince(reused.herdrClient, 0)],
        reused: [reusedRow.isWaitingOnYou, reusedRow.idleSeconds]},
    {beforeExit: true, afterExit: [false, TRANSCRIPT_AGE_SECONDS, null], isWaitingAtNextTick: false,
        asked: [['p1'], ['p1']], reused: [false, TRANSCRIPT_AGE_SECONDS]});
});

test('SessionsSource: a session resumed after a crash, before a full sample finds the crashed process gone, is read ' +
    'from its new file at once', async () => {
    const fixture = sessionFilesFixture({p1: 'idle'});
    const source = rememberingSourceOver(fixture);
    const beforeCrash = rowOfPane(await source.sample(), 'p1').isWaitingOnYou;
    delete fixture.files['/proc/1001/status'];
    delete fixture.files['/proc/1001/stat'];
    const resumedPath = sessionFilePath(2001);
    fixture.files['/proc/2001/stat'] = procPidStatText(2001, LATER_START_TICKS);
    fixture.files['/proc/2001/status'] = procPidStatusText(1024, 0);
    fixture.files[resumedPath] = sessionFileText({pid: 2001, sessionId: 'sess-p1', startTicks: LATER_START_TICKS,
        cwd: '/srv/p1', status: 'waiting', statusSinceMs: fixture.clock.nowUsec / 1000});
    fixture.mtimesUsec[resumedPath] = FAKE_START_USEC;
    fixture.directories[FAKE_CLAUDE_SESSIONS_FOLDER].push('2001.json');
    const afterResume = rowOfPane(await source.sample(), 'p1').isWaitingOnYou;
    assertEqual([beforeCrash, afterResume], [false, true]);
});

test('SessionsSource: a process that exited and is not reaped yet is gone: its file is believed neither at the full ' +
    'sample nor at the ticks after it', async () => {
    const fixture = sessionFilesFixture({p1: 'waiting'});
    const source = rememberingSourceOver(fixture);
    const isWaitingPerSample = [rowOfPane(await source.sample(), 'p1').isWaitingOnYou];
    fixture.files['/proc/1001/stat'] = procPidStatText(1001, FIRST_START_TICKS, {state: 'Z'});
    fixture.files['/proc/1001/status'] = 'Name:\tclaude\nState:\tZ (zombie)\n';
    ageTheFacts(fixture);
    for (let sampleNumber = 0; sampleNumber < 3; sampleNumber++)
        isWaitingPerSample.push(rowOfPane(await source.sample(), 'p1').isWaitingOnYou);
    assertEqual(isWaitingPerSample, [true, false, false, false]);
});

test('SessionsSource: two panes of one session, as when it is resumed while it still runs, are each read from their ' +
    'own process, not from the session\'s files', async () => {
    const fixture = sessionFilesFixture({p1: 'idle', p2: 'waiting'});
    fixture.files['/proc/1002/status'] = procPidStatusText(5000, 0);
    const [firstAgent, secondAgent] = fixture.snapshot.agents;
    secondAgent.agent_session = firstAgent.agent_session;
    fixture.writeSessionFile('p2', {status: 'waiting', sessionId: 'sess-p1'});
    const readPanes = sessions => ['p1', 'p2'].map(paneId => rowOfPane(sessions, paneId))
        .map(row => [row.memoryBytes / BYTES_PER_KIB, row.isWaitingOnYou]);
    const withTwoFiles = readPanes(await rememberingSourceOver(fixture).sample());
    // The second process's file is gone, and herdr still shows two panes: the one file is the first pane's alone.
    fixture.directories[FAKE_CLAUDE_SESSIONS_FOLDER] = ['1001.json'];
    const withOneFile = readPanes(await rememberingSourceOver(fixture).sample());
    assertEqual({withTwoFiles, withOneFile},
        {withTwoFiles: [[1024, false], [5000, false]], withOneFile: [[1024, false], [5000, false]]});
});

test('SessionsSource: a session whose file goes between full samples has its facts read again at once, so its age is ' +
    'never unknown; the sample after that is a tick again', async () => {
    const fixture = sessionFilesFixture({p1: 'idle'});
    const source = rememberingSourceOver(fixture);
    const withFile = rowOfPane(await source.sample(), 'p1').idleSeconds;
    fixture.directories[FAKE_CLAUDE_SESSIONS_FOLDER] = [];
    const withoutFile = rowOfPane(await source.sample(), 'p1').idleSeconds;
    const beforeTick = ioCounts(fixture);
    const atNextTick = rowOfPane(await source.sample(), 'p1').idleSeconds;
    assertEqual([withFile, withoutFile, atNextTick, ioSince(fixture, beforeTick).read],
        [FILE_STATUS_AGE_SECONDS, TRANSCRIPT_AGE_SECONDS, TRANSCRIPT_AGE_SECONDS, []]);
});

test('SessionsSource: a session whose file dates no status, and which has no transcript, is as old as its process, ' +
    'flagged as that', async () => {
    const fixture = sessionFilesFixture({p1: 'idle'});
    fixture.writeSessionFile('p1', {status: 'idle', statusSinceMs: undefined});
    delete fixture.mtimesUsec[`${CLAUDE_PROJECTS_ROOT}/-srv-p1/sess-p1.jsonl`];
    const row = rowOfPane(await rememberingSourceOver(fixture).sample(), 'p1');
    // Now (1_800_000_000 s) less boot (1_799_990_000 s) and FIRST_START_TICKS (4000 ticks, 40 s).
    assertEqual([row.idleSeconds, row.idleFromProcessAge], [9960, true]);
});

test('SessionsSource: a full sample herdr rejects midway leaves no facts behind: the next reads them all', async () => {
    const fixture = sessionFilesFixture({p1: 'idle', p2: null});
    const source = rememberingSourceOver(fixture);
    const {request} = fixture.herdrClient;
    fixture.herdrClient.request = method => method === PROCESS_INFO_METHOD
        ? Promise.reject(Object.assign(new Error('no answer'), {code: 'timeout'}))
        : request.call(fixture.herdrClient, method, {});
    const rejection = await source.sample().then(() => null, error => error.message);
    fixture.herdrClient.request = request;
    const {rows} = await source.sample();
    const readFacts = rows.map(row => [row.paneId, row.idleSeconds, row.memoryBytes / BYTES_PER_KIB]);
    assertEqual([rejection, readFacts], ['no answer',
        [['p1', FILE_STATUS_AGE_SECONDS, 1024], ['p2', TRANSCRIPT_AGE_SECONDS, 1024]]]);
});

test('SessionsSource: with no claude agent in the snapshot the session files are not looked at', async () => {
    const fixture = sessionFilesFixture({p1: 'idle'});
    fixture.snapshot.agents = [];
    await rememberingSourceOver(fixture).sample();
    assertEqual([fixture.fileSystem.listedPaths, fixture.fileSystem.statPaths], [[], []]);
});

test('SessionsSource: a transcript outside its exact path is searched for once and then found where it was; one that ' +
    'moved again is searched for again', async () => {
    const fixture = sessionFilesFixture({p1: 'busy'});
    const moveTranscript = (fromProject, toProject) => {
        const pathIn = project => `${CLAUDE_PROJECTS_ROOT}/${project}/sess-p1.jsonl`;
        fixture.mtimesUsec[pathIn(toProject)] = fixture.mtimesUsec[pathIn(fromProject)];
        delete fixture.mtimesUsec[pathIn(fromProject)];
    };
    fixture.directories[CLAUDE_PROJECTS_ROOT] = ['-a', '-moved', '-moved-again', '-srv-p1'];
    moveTranscript('-srv-p1', '-moved');
    const source = rememberingSourceOver(fixture);
    const searchesPerSample = [];
    const idleSecondsPerSample = [];
    for (const moveBefore of [() => {}, () => {}, () => moveTranscript('-moved', '-moved-again'), () => {}]) {
        moveBefore();
        const before = ioCounts(fixture);
        idleSecondsPerSample.push(rowOfPane(await source.sample(), 'p1').idleSeconds);
        searchesPerSample.push(ioSince(fixture, before).listed.filter(path => path === CLAUDE_PROJECTS_ROOT).length);
        ageTheFacts(fixture);
    }
    assertEqual([searchesPerSample, idleSecondsPerSample], [[1, 0, 1, 0], new Array(4).fill(TRANSCRIPT_AGE_SECONDS)]);
    // A session that left the snapshot is forgotten: back in it, its transcript is searched for again.
    const {agents} = fixture.snapshot;
    fixture.snapshot.agents = [];
    await source.sample();
    ageTheFacts(fixture);
    fixture.snapshot.agents = agents;
    const beforeReturn = ioCounts(fixture);
    await source.sample();
    assertEqual(ioSince(fixture, beforeReturn).listed.includes(CLAUDE_PROJECTS_ROOT), true,
        'forgotten with its session');
});

test('SessionsSource: a remembered answer is asked again once it is PROCESS_INFO_MAX_AGE_SECONDS old', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const source = rememberingSourceOver(fixture);
    const maxAgeUsec = sessionsSource.PROCESS_INFO_MAX_AGE_SECONDS * MICROSECONDS_PER_SECOND;
    await source.sample();
    const askedAtUsec = fixture.clock.nowUsec;
    fixture.clock.nowUsec = askedAtUsec + maxAgeUsec - MICROSECONDS_PER_SECOND;
    const requestsBeforeYoungSample = fixture.herdrClient.requests.length;
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsBeforeYoungSample), [], 'a second short of the age');
    fixture.clock.nowUsec = askedAtUsec + maxAgeUsec;
    const requestsBeforeOldSample = fixture.herdrClient.requests.length;
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsBeforeOldSample), ['p1'], 'at the age');
});

test('SessionsSource: a remembered answer is asked again when the wall clock went back', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const source = rememberingSourceOver(fixture);
    await source.sample();
    fixture.clock.nowUsec -= MICROSECONDS_PER_SECOND;
    const requestsBeforeSample = fixture.herdrClient.requests.length;
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsBeforeSample), ['p1']);
});

test('SessionsSource: a pane gone from the snapshot is forgotten, so its return is asked of herdr again', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const source = rememberingSourceOver(fixture);
    const bothAgents = fixture.snapshot.agents;
    await source.sample();
    fixture.snapshot.agents = bothAgents.filter(agent => agent.pane_id !== 'p1');
    ageTheFacts(fixture);
    await source.sample();
    fixture.snapshot.agents = bothAgents;
    const requestsBeforeReturn = fixture.herdrClient.requests.length;
    ageTheFacts(fixture);
    await source.sample();
    assertEqual(panesAskedSince(fixture.herdrClient, requestsBeforeReturn), ['p1']);
});

test('SessionsSource: garbage is collected after a sample\'s herdr requests, at most once per ' +
    'GARBAGE_COLLECTION_INTERVAL_SECONDS', async () => {
    const fixture = rememberedProcessFixture(['p1', 'p2']);
    const monotonic = {usec: 5 * MICROSECONDS_PER_SECOND};
    const intervalUsec = sessionsSource.GARBAGE_COLLECTION_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
    const requestCountAtEachCollection = [];
    const source = sessionsSourceOver(fixture, {
        nowUsec: () => fixture.clock.nowUsec, monotonicUsec: () => monotonic.usec,
        collectGarbage: () => requestCountAtEachCollection.push(fixture.herdrClient.requests.length),
    });
    // The first sample asks the snapshot and both panes (3 requests), each later one the snapshot only.
    await source.sample();
    monotonic.usec += intervalUsec - MICROSECONDS_PER_SECOND;
    await source.sample();
    monotonic.usec += MICROSECONDS_PER_SECOND;
    await source.sample();
    assertEqual(requestCountAtEachCollection, [3, 5],
        'after the first sample, not a second short of the interval, then at the interval');
});

test('SessionsSource: once per COMPILED_CODE_DROP_INTERVAL_SECONDS the collection due is the one that drops compiled ' +
    'code, counted from the first collection, then from the last drop', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const monotonic = {usec: 5 * MICROSECONDS_PER_SECOND};
    const dropSeconds = sessionsSource.COMPILED_CODE_DROP_INTERVAL_SECONDS;
    const collectionSeconds = sessionsSource.GARBAGE_COLLECTION_INTERVAL_SECONDS;
    let collected = 'nothing';
    const source = sessionsSourceOver(fixture, {
        nowUsec: () => fixture.clock.nowUsec, monotonicUsec: () => monotonic.usec,
        collectGarbage: () => {
            collected = 'garbage';
        },
        collectGarbageAndCode: () => {
            collected = 'garbage and code';
        },
    });
    const steps = [
        [dropSeconds, 'garbage', 'the first, a whole interval after the source was made'],
        [dropSeconds - 1, 'garbage', 'a second short of the interval'],
        [1, 'nothing', 'the interval has passed, but no collection is due'],
        [collectionSeconds - 1, 'garbage and code', 'the first collection due after it'],
        [1, 'nothing', 'the drop was a collection, so the next is not due'],
        [collectionSeconds - 1, 'garbage', 'the next one due'],
        [dropSeconds - collectionSeconds - 1, 'garbage', 'a second short of an interval after the drop'],
        [collectionSeconds, 'garbage and code', 'the first collection due after that'],
        [dropSeconds, 'garbage and code', 'exactly an interval after the last drop'],
    ];
    for (const [advanceSeconds, expected, when] of steps) {
        monotonic.usec += advanceSeconds * MICROSECONDS_PER_SECOND;
        collected = 'nothing';
        await source.sample();
        assertEqual(collected, expected, when);
    }
});

test('SessionsSource: a collection that drops compiled code and throws is logged, and the next one is an ordinary one',
    async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const monotonic = {usec: 0};
    const loggedLines = [];
    const collections = [];
    const source = sessionsSourceOver(fixture, {
        nowUsec: () => fixture.clock.nowUsec, monotonicUsec: () => monotonic.usec,
        logWriter: line => loggedLines.push(line), collectGarbage: () => collections.push('garbage'),
        collectGarbageAndCode: () => {
            throw new Error('no idle source');
        },
    });
    await source.sample();
    monotonic.usec += sessionsSource.COMPILED_CODE_DROP_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
    const sessions = await source.sample();
    monotonic.usec += sessionsSource.GARBAGE_COLLECTION_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
    await source.sample();
    assertEqual(sessions.rows.map(row => row.paneId), ['p1']);
    assertEqual(collections, ['garbage', 'garbage']);
    assertEqual(loggedLines, ['cockpit: sessions: garbage collection failed: no idle source']);
});

test('SessionsSource: a collection that throws is logged, and the sample still resolves with its rows', async () => {
    const fixture = rememberedProcessFixture(['p1']);
    const loggedLines = [];
    const source = sessionsSourceOver(fixture, {
        nowUsec: () => fixture.clock.nowUsec, monotonicUsec: () => 0, logWriter: line => loggedLines.push(line),
        collectGarbage: () => {
            throw new Error('collector broke');
        },
    });
    const sessions = await source.sample();
    assertEqual(sessions.rows.map(row => row.paneId), ['p1']);
    assertEqual(loggedLines.length, 1, loggedLines.join(' | '));
    assertEqual(loggedLines[0].startsWith('cockpit: sessions: garbage collection failed: '), true, loggedLines[0]);
});

test('SessionsSource: a sample that rejects still collects the garbage when a collection is due', async () => {
    const collections = [];
    const herdrClient = fakeHerdrClient({snapshotError: herdrError('timeout', HERDR_TIMEOUT_MESSAGE)});
    const source = sessionsSourceOver({herdrClient, fileSystem: sessionsFileSystem({}), nowUsec: FAKE_START_USEC},
        {monotonicUsec: () => 0, collectGarbage: () => collections.push('collected')});
    let rejection = null;
    await source.sample().catch(error => {
        rejection = error;
    });
    assertEqual([rejection?.code, collections], ['timeout', ['collected']]);
});

/** A fake NetworkManager proxy: a name owner, cached properties, and the g-properties-changed signal. */
class FakeNetworkManagerProxy {
    /**
     * @param {object} state - What it reports.
     * @param {string|null} state.nameOwner - NetworkManager's unique name; null when it is not running.
     * @param {Object<string, GLib.Variant>} state.properties - Cached properties by name.
     */
    constructor({nameOwner, properties}) {
        this._nameOwner = nameOwner;
        this._properties = properties;
        this.handlersById = new Map();
        this._nextHandlerId = 1;
    }

    /** @returns {string|null} The name owner. */
    get_name_owner() {
        return this._nameOwner;
    }

    /**
     * @param {string} propertyName - A property.
     * @returns {GLib.Variant|null} Its cached value.
     */
    get_cached_property(propertyName) {
        return this._properties[propertyName] ?? null;
    }

    /**
     * @param {string} signalName - Only 'g-properties-changed' is emitted.
     * @param {Function} handler - The handler.
     * @returns {number} The handler id.
     */
    connect(signalName, handler) {
        const handlerId = this._nextHandlerId++;
        this.handlersById.set(handlerId, {signalName, handler});
        return handlerId;
    }

    /**
     * @param {number} handlerId - An id connect returned.
     * @returns {void}
     */
    disconnect(handlerId) {
        if (!this.handlersById.delete(handlerId))
            throw new Error(`disconnected handler ${handlerId}, which is not connected`);
    }

    /**
     * Emits g-properties-changed as GDBusProxy does on PropertiesChanged.
     *
     * @param {string[]} changedNames - Properties whose new values came with the signal.
     * @param {string[]} invalidatedNames - Properties invalidated without a value.
     * @returns {void}
     */
    emitPropertiesChanged(changedNames, invalidatedNames = []) {
        const changedValues = Object.fromEntries(changedNames.map(name => [name, new GLib.Variant('s', 'changed')]));
        const changedProperties = new GLib.Variant('a{sv}', changedValues);
        for (const {signalName, handler} of this.handlersById.values()) {
            if (signalName === 'g-properties-changed')
                handler(this, changedProperties, invalidatedNames);
        }
    }
}

/** @returns {FakeNetworkManagerProxy} NetworkManager running, on a wired uplink with full connectivity. */
function wiredNetworkManager() {
    return new FakeNetworkManagerProxy({
        nameOwner: NETWORK_MANAGER_OWNER,
        properties: {
            PrimaryConnection: new GLib.Variant('o', '/org/freedesktop/NetworkManager/ActiveConnection/3'),
            PrimaryConnectionType: new GLib.Variant('s', WIRED_CONNECTION_TYPE),
            Connectivity: new GLib.Variant('u', NM_CONNECTIVITY_FULL),
            WirelessEnabled: new GLib.Variant('b', false),
        },
    });
}

/**
 * @param {object} options - The fakes.
 * @param {object} options.networkManagerProxy - The proxy.
 * @param {object} options.fileSystem - fakeFileSystem's result.
 * @returns {object} A NetworkSource over them.
 */
function networkSourceOver({networkManagerProxy, fileSystem}) {
    return new networkSource.NetworkSource({
        networkManagerProxy, homeDirectory: FAKE_HOME,
        readFile: path => fileSystem.readFile(path), listDirectory: path => fileSystem.listDirectory(path),
    });
}

test('NetworkSource: a sample reads the uplink, the tunnel and the ssh masters, reader-valid', async () => {
    const fileSystem = fakeFileSystem({
        files: {[PROC_NET_ROUTE_PATH]: TUNNEL_ROUTE_TABLE},
        directories: {[SSH_SOCKETS_DIRECTORY]: ['0123abcd', '4567ef01']},
    });
    const source = networkSourceOver({networkManagerProxy: wiredNetworkManager(), fileSystem});
    assertEqual(source.name, 'network');
    const network = await source.sample();
    assertEqual(cockpitProtocol.parseNetworkSource(network), network, 'the reader keeps every field');
    assertEqual([network.uplink, network.vpn, network.sshMasterCount], [
        {kind: 'wired', connectivity: 'full', wifiEnabled: false}, {isUp: true, interfaceName: 'tun0'}, 2,
    ]);
});

test('NetworkSource: ~/.ssh/sockets is listed and never opened; missing dir is 0 masters', async () => {
    const fileSystem = fakeFileSystem({
        files: {[PROC_NET_ROUTE_PATH]: ROUTE_TABLE_HEADER},
        directories: {[SSH_SOCKETS_DIRECTORY]: ['a1', 'b2', 'c3']},
    });
    const source = networkSourceOver({networkManagerProxy: wiredNetworkManager(), fileSystem});
    assertEqual((await source.sample()).sshMasterCount, 3);
    assertEqual(fileSystem.listedPaths, [SSH_SOCKETS_DIRECTORY]);
    assertEqual(fileSystem.readPaths, [PROC_NET_ROUTE_PATH], 'the one file opened is /proc/net/route');
    const withoutSockets = fakeFileSystem({files: {[PROC_NET_ROUTE_PATH]: ROUTE_TABLE_HEADER}});
    const network = await networkSourceOver({networkManagerProxy: wiredNetworkManager(), fileSystem: withoutSockets})
        .sample();
    assertEqual(network.sshMasterCount, 0);
    assertEqual(withoutSockets.readPaths, [PROC_NET_ROUTE_PATH]);
});

test('NetworkSource: an ssh sockets directory that cannot be listed for another reason is an unknown count',
    async () => {
    const fileSystem = fakeFileSystem({files: {[PROC_NET_ROUTE_PATH]: ROUTE_TABLE_HEADER}});
    fileSystem.listDirectory = path => {
        throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, `${path}: Permission denied`);
    };
    const network = await networkSourceOver({networkManagerProxy: wiredNetworkManager(), fileSystem}).sample();
    assertEqual(network.sshMasterCount, null);
});

test('NetworkSource: NetworkManager absent is an uplink of nulls and no error', async () => {
    const fileSystem = fakeFileSystem({files: {[PROC_NET_ROUTE_PATH]: ROUTE_TABLE_HEADER}});
    const notRunning = new FakeNetworkManagerProxy({nameOwner: null, properties: {}});
    const nullUplink = {kind: null, connectivity: null, wifiEnabled: null};
    assertEqual((await networkSourceOver({networkManagerProxy: notRunning, fileSystem}).sample()).uplink, nullUplink);
    const network = await networkSourceOver({networkManagerProxy: null, fileSystem}).sample();
    assertEqual(network.uplink, nullUplink, 'no proxy at all (no system bus)');
    assertEqual(cockpitProtocol.parseNetworkSource(network), network);
});

test('NetworkSource: only the uplink properties signal a change, and destroy disconnects', () => {
    const networkManagerProxy = wiredNetworkManager();
    const source = networkSourceOver({networkManagerProxy, fileSystem: fakeFileSystem({})});
    let changeCount = 0;
    source.watchChanges(() => changeCount++);
    networkManagerProxy.emitPropertiesChanged(['Metered', 'ActiveConnections']);
    assertEqual(changeCount, 0, 'another property is no change');
    networkManagerProxy.emitPropertiesChanged(['Connectivity']);
    networkManagerProxy.emitPropertiesChanged([], ['PrimaryConnection']);
    networkManagerProxy.emitPropertiesChanged(['WirelessEnabled', 'Devices']);
    assertEqual(changeCount, 3);
    source.destroy();
    assertEqual(networkManagerProxy.handlersById.size, 0);
    source.destroy();
});

/** A fake Gio.UnixMountMonitor: the mounts-changed signal. */
class FakeMountMonitor {
    constructor() {
        this.handlersById = new Map();
        this._nextHandlerId = 1;
    }

    /**
     * @param {string} signalName - The signal.
     * @param {Function} handler - The handler.
     * @returns {number} The handler id.
     */
    connect(signalName, handler) {
        const handlerId = this._nextHandlerId++;
        this.handlersById.set(handlerId, {signalName, handler});
        return handlerId;
    }

    /**
     * @param {number} handlerId - An id connect returned.
     * @returns {void}
     */
    disconnect(handlerId) {
        if (!this.handlersById.delete(handlerId))
            throw new Error(`disconnected handler ${handlerId}, which is not connected`);
    }

    /** @returns {void} Emits mounts-changed. */
    emitMountsChanged() {
        for (const {signalName, handler} of this.handlersById.values()) {
            if (signalName === 'mounts-changed')
                handler(this);
        }
    }
}

/** The mounts the mounts rows list: the root (a local disk), /boot (not a row), a removable disk and a network share. */
const FAKE_MOUNT_ENTRIES = [
    {mountPoint: '/', filesystemType: 'ext4', devicePath: '/dev/nvme0n1p2', label: 'Filesystem root'},
    {mountPoint: '/boot', filesystemType: 'ext4', devicePath: '/dev/nvme0n1p1', label: 'boot'},
    {mountPoint: '/media/tester/USB', filesystemType: 'vfat', devicePath: '/dev/sda1', label: 'USB'},
    {mountPoint: '/mnt/nas', filesystemType: 'nfs4', devicePath: 'nas:/export', label: 'nas'},
];

test('MountsSource: a sample lists the mounts and queries sizes only for the rows, reader-valid', async () => {
    const queriedMountPoints = [];
    const source = new mountsSource.MountsSource({
        mountMonitor: new FakeMountMonitor(),
        listMountEntries: () => FAKE_MOUNT_ENTRIES,
        queryFilesystem: mountPoint => {
            queriedMountPoints.push(mountPoint);
            return Promise.resolve({freeBytes: GIB, totalBytes: 4 * GIB});
        },
    });
    assertEqual(source.name, 'mounts');
    const mounts = await source.sample();
    assertEqual(cockpitProtocol.parseMountsSource(mounts), mounts, 'the reader keeps every field');
    assertEqual(queriedMountPoints.sort(), ['/', '/media/tester/USB', '/mnt/nas']);
    assertEqual(mounts.rows, [
        {mountPoint: '/', label: 'Filesystem root', kind: 'local', filesystemType: 'ext4', freeBytes: GIB,
            totalBytes: 4 * GIB, noSizesReason: null},
        {mountPoint: '/media/tester/USB', label: 'USB', kind: 'removable', filesystemType: 'vfat', freeBytes: GIB,
            totalBytes: 4 * GIB, noSizesReason: null},
        {mountPoint: '/mnt/nas', label: 'nas', kind: 'network', filesystemType: 'nfs4', freeBytes: GIB,
            totalBytes: 4 * GIB, noSizesReason: null},
    ]);
});

test('MountsSource: a filesystem query that fails gives null sizes and the reason query-failed, the row kept',
    async () => {
        const source = new mountsSource.MountsSource({
            mountMonitor: new FakeMountMonitor(),
            listMountEntries: () => FAKE_MOUNT_ENTRIES,
            queryFilesystem: mountPoint => (mountPoint === '/mnt/nas'
                ? Promise.reject(new Error('filesystem query of /mnt/nas: input/output error'))
                : Promise.resolve({freeBytes: GIB, totalBytes: 4 * GIB})),
        });
        const mounts = await source.sample();
        assertEqual(mounts.rows.map(row => [row.mountPoint, row.freeBytes, row.totalBytes, row.noSizesReason]),
            [['/', GIB, 4 * GIB, null], ['/media/tester/USB', GIB, 4 * GIB, null], ['/mnt/nas', null, null,
                'query-failed']]);
        assertEqual(cockpitProtocol.parseMountsSource(mounts), mounts);
    });

test('MountsSource: a query refused with Gio\'s permission denied (as where a directory above the mount point is ' +
    'closed to this user) gives not-permitted; any other Gio error gives query-failed', async () => {
    const source = new mountsSource.MountsSource({
        mountMonitor: new FakeMountMonitor(),
        listMountEntries: () => FAKE_MOUNT_ENTRIES,
        queryFilesystem: mountPoint => {
            if (mountPoint === '/mnt/nas') {
                return Promise.reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED,
                    '/mnt/nas: Permission denied'));
            }
            if (mountPoint === '/media/tester/USB')
                return Promise.reject(notFoundError(mountPoint));
            return Promise.resolve({freeBytes: GIB, totalBytes: 4 * GIB});
        },
    });
    const mounts = await source.sample();
    assertEqual(mounts.rows.map(row => [row.mountPoint, row.noSizesReason]),
        [['/', null], ['/media/tester/USB', 'query-failed'], ['/mnt/nas', 'not-permitted']]);
    assertEqual(cockpitProtocol.parseMountsSource(mounts), mounts);
});

test('MountsSource: Gio\'s not supported (a filesystem with no statfs, or a FUSE daemon answering ENOSYS), a steady ' +
    'state, gives not-reported, not a fault', async () => {
    const source = new mountsSource.MountsSource({
        mountMonitor: new FakeMountMonitor(),
        listMountEntries: () => FAKE_MOUNT_ENTRIES,
        queryFilesystem: mountPoint => (mountPoint === '/mnt/nas'
            ? Promise.reject(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_SUPPORTED,
                '/mnt/nas: Function not implemented'))
            : Promise.resolve({freeBytes: GIB, totalBytes: 4 * GIB})),
    });
    const mounts = await source.sample();
    assertEqual(mounts.rows.map(row => [row.mountPoint, row.freeBytes, row.totalBytes, row.noSizesReason]),
        [['/', GIB, 4 * GIB, null], ['/media/tester/USB', GIB, 4 * GIB, null], ['/mnt/nas', null, null,
            'not-reported']]);
    assertEqual(cockpitProtocol.parseMountsSource(mounts), mounts);
});

test('MountsSource: a query that did not answer in time gives no-answer, and a filesystem that answers with no size ' +
    'gives not-reported', async () => {
    const source = new mountsSource.MountsSource({
        mountMonitor: new FakeMountMonitor(),
        listMountEntries: () => FAKE_MOUNT_ENTRIES,
        queryFilesystem: mountPoint => {
            if (mountPoint === '/mnt/nas')
                return Promise.reject(new mountsSource.FilesystemQueryNoAnswerError('/mnt/nas: no answer'));
            if (mountPoint === '/media/tester/USB')
                return Promise.resolve({freeBytes: null, totalBytes: null});
            return Promise.resolve({freeBytes: GIB, totalBytes: null});
        },
    });
    const mounts = await source.sample();
    assertEqual(mounts.rows.map(row => [row.mountPoint, row.freeBytes, row.totalBytes, row.noSizesReason]), [
        ['/', GIB, null, 'not-reported'],
        ['/media/tester/USB', null, null, 'not-reported'],
        ['/mnt/nas', null, null, 'no-answer'],
    ]);
    assertEqual(cockpitProtocol.parseMountsSource(mounts), mounts);
});

test('MountsSource: mounts-changed signals a change, and destroy disconnects', () => {
    const mountMonitor = new FakeMountMonitor();
    const source = new mountsSource.MountsSource({
        mountMonitor, listMountEntries: () => [], queryFilesystem: () => Promise.resolve(null),
    });
    let changeCount = 0;
    source.watchChanges(() => changeCount++);
    mountMonitor.emitMountsChanged();
    assertEqual(changeCount, 1);
    source.destroy();
    mountMonitor.emitMountsChanged();
    assertEqual([changeCount, mountMonitor.handlersById.size], [1, 0]);
    source.destroy();
});

test('MountsSource through CockpitSources: the free space of / jittering inside a tenth of a GiB sends no Changed, ' +
    'and a move across one sends one', async () => {
    const clock = new FakeClock();
    let rootFreeGibibytes = 100.01;
    const source = new mountsSource.MountsSource({
        mountMonitor: new FakeMountMonitor(),
        listMountEntries: () => [FAKE_MOUNT_ENTRIES[0]],
        queryFilesystem: () => Promise.resolve({freeBytes: Math.round(rootFreeGibibytes * GIB), totalBytes: 500 * GIB}),
    });
    const sources = new cockpitSources.CockpitSources({
        sources: [source], timeouts: clock.timeouts, nowUsec: () => clock.nowUsec,
        monotonicNowUsec: clock.monotonicNowUsec, isOnBattery: () => false, logWriter: () => {},
    });
    const publishedFreeBytes = [];
    sources.addListener((changedSourceNames, sourcesByName) =>
        publishedFreeBytes.push(sourcesByName.mounts.rows[0].freeBytes));
    sources.setWatched(true);
    sources.start();
    await settle();
    await settle();
    for (const jitteredGibibytes of [100.02, 100.04, 100.0101]) {
        rootFreeGibibytes = jitteredGibibytes;
        await clock.advanceSeconds(30);
    }
    const changesAfterJitter = publishedFreeBytes.length;
    rootFreeGibibytes = 100.06;
    await clock.advanceSeconds(30);
    assertEqual({changesAfterJitter, publishedFreeBytes},
        {changesAfterJitter: 1, publishedFreeBytes: [100 * GIB, Math.round(100.1 * GIB)]});
    sources.destroy();
});

/**
 * @returns {string} A fresh temp directory, standing in for a home directory.
 */
function makeTempHome() {
    return GLib.dir_make_tmp(TEMP_DIRECTORY_TEMPLATE);
}

/**
 * @param {string} path - A file to create, with its parent directories.
 * @param {string} text - Its contents.
 * @returns {void}
 */
function plantFile(path, text) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
    GLib.file_set_contents(path, text);
}

/**
 * Removes a temp tree the rows made: files and directories, depth first.
 *
 * @param {string} path - The tree's root.
 * @returns {void}
 */
function removeTree(path) {
    const file = Gio.File.new_for_path(path);
    const fileType = file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if (fileType === Gio.FileType.DIRECTORY) {
        const enumerator = file.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        for (let info = enumerator.next_file(null); info !== null; info = enumerator.next_file(null))
            removeTree(GLib.build_filenamev([path, info.get_name()]));
        enumerator.close(null);
    }
    file.delete(null);
}

/**
 * Plants each path with PLANTED_SECRET_TEXT and reads it back through readFileRefusingSecrets.
 *
 * @param {string[]} paths - Absolute paths.
 * @returns {string[]} Per path, `refusal: <message>` for a StatOnlyPathRefusedError, `other: <message>` for any other
 *     error, `read: <text>` when it was read.
 */
function plantedReadOutcomes(paths) {
    paths.forEach(path => plantFile(path, PLANTED_SECRET_TEXT));
    return paths.map(path => {
        try {
            return `read: ${sourceIo.readFileRefusingSecrets(path)}`;
        } catch (error) {
            const refusalType = error instanceof sourceIo.StatOnlyPathRefusedError ? 'refusal' : 'other';
            return `${refusalType}: ${error.message}`;
        }
    });
}

/**
 * @param {string[]} paths - Absolute paths.
 * @returns {string[]} What plantedReadOutcomes gives for a refused path, for each.
 */
function refusalsOf(paths) {
    return paths.map(path => `refusal: cockpit: refused to open ${path}`);
}

test('readFileRefusingSecrets: every stat-only path is refused, as a StatOnlyPathRefusedError, before it is opened; an ordinary file is read', () => {
    const fakeHome = makeTempHome();
    try {
        const secretPaths = [
            ...SECRET_DIRECTORY_FILES.map(([directoryName, fileName]) => `${fakeHome}/${directoryName}/${fileName}`),
            `${fakeHome}/${LOCAL_DOTFILE_NAME}`,
        ];
        // Typed, so that service/cockpit.js can tell a refusal from a fault (its fixture read catches this alone).
        assertEqual(plantedReadOutcomes(secretPaths), refusalsOf(secretPaths));
        const ordinaryPath = `${fakeHome}/dev/notes.json`;
        plantFile(ordinaryPath, '{"ok": true}');
        assertEqual(sourceIo.readFileRefusingSecrets(ordinaryPath), '{"ok": true}');
        assertEqual(sourceIo.listEntryNames(`${fakeHome}/.ssh`), ['id_ed25519'],
            'listing a stat-only directory is allowed');
    } finally {
        removeTree(fakeHome);
    }
});

test('readFileRefusingSecrets: a local dotfile is refused wherever a path holds it, as the fragments are: deeper in ' +
    'the tree, a copy of one whose name goes on past .local, and one whose name holds more than lowercase letters', () => {
    const fakeHome = makeTempHome();
    try {
        const elsewherePaths = LOCAL_DOTFILE_ELSEWHERE_RELATIVE_PATHS.map(relativePath => `${fakeHome}/${relativePath}`);
        assertEqual(plantedReadOutcomes(elsewherePaths), refusalsOf(elsewherePaths));
    } finally {
        removeTree(fakeHome);
    }
});

test('readFileRefusingSecrets: a .local file that is not a dotfile, and a file under ~/.local/, are read; ~/.local ' +
    'is listed', () => {
    const fakeHome = makeTempHome();
    try {
        const readablePaths = READABLE_LOCAL_RELATIVE_PATHS.map(relativePath => `${fakeHome}/${relativePath}`);
        assertEqual({
            outcomes: plantedReadOutcomes(readablePaths),
            listing: sourceIo.listEntryNames(`${fakeHome}/${LOCAL_SUFFIX}`),
        }, {outcomes: readablePaths.map(() => `read: ${PLANTED_SECRET_TEXT}`), listing: ['state']});
    } finally {
        removeTree(fakeHome);
    }
});

test('sourceIo: listEntryNames names files and directories alike; a stat gives an mtime, null when missing', () => {
    const fakeHome = makeTempHome();
    try {
        plantFile(`${fakeHome}/registry/a.json`, '{}');
        plantFile(`${fakeHome}/registry/sub/b.json`, '{}');
        assertEqual(sourceIo.listEntryNames(`${fakeHome}/registry`).sort(), ['a.json', 'sub']);
        let listingError = null;
        try {
            sourceIo.listEntryNames(`${fakeHome}/missing`);
        } catch (error) {
            listingError = error;
        }
        assertEqual(sourceIo.isNotFoundError(listingError), true);
        let readError = null;
        try {
            sourceIo.readFileRefusingSecrets(`${fakeHome}/missing.json`);
        } catch (error) {
            readError = error;
        }
        assertEqual(sourceIo.isNotFoundError(readError), true, 'a read says it as Gio does, a listing as GLib does');
        let notDirectoryError = null;
        try {
            sourceIo.listEntryNames(`${fakeHome}/registry/a.json`);
        } catch (error) {
            notDirectoryError = error;
        }
        assertEqual({isGLibError: notDirectoryError instanceof GLib.Error,
            isNotFound: sourceIo.isNotFoundError(notDirectoryError)}, {isGLibError: true, isNotFound: false},
        'a file where a directory should be is an error, not a missing directory');
        assertEqual(sourceIo.isNotFoundError(new Error('plain')), false);
        const mtimeUsec = sourceIo.modificationTimeUsecOrNull(`${fakeHome}/registry/a.json`);
        const nowUsec = GLib.get_real_time();
        assertEqual(Number.isInteger(mtimeUsec) && Math.abs(nowUsec - mtimeUsec) < 60 * MICROSECONDS_PER_SECOND, true,
            String(mtimeUsec));
        assertEqual(sourceIo.modificationTimeUsecOrNull(`${fakeHome}/registry/missing.jsonl`), null);
        const danglingLinkPath = `${fakeHome}/registry/dangling.jsonl`;
        Gio.File.new_for_path(danglingLinkPath).make_symbolic_link('missing.jsonl', null);
        assertEqual(sourceIo.modificationTimeUsecOrNull(danglingLinkPath), null,
            'a link to a missing file is a missing file, not the link');
        assertEqual([`${fakeHome}/registry/a.json`, `${fakeHome}/registry/missing.jsonl`]
            .map(sourceIo.listedFileModificationTimeUsecOrNull), [mtimeUsec, null],
        'the stat of a listed file says the same, of one gone since its listing too');
    } finally {
        removeTree(fakeHome);
    }
});

test('mounts: the real filesystem query refuses a second query of a mount point whose first still runs as no ' +
    'answer, and a missing path as some other failure', async () => {
    const queryFilesystem = mountsSource.createFilesystemSizeQuery();
    const firstQuery = queryFilesystem(GLib.get_tmp_dir());
    const rejectionTypes = [];
    const typeOf = error => (error instanceof mountsSource.FilesystemQueryNoAnswerError ? 'no-answer' : 'other');
    await queryFilesystem(GLib.get_tmp_dir()).catch(error => rejectionTypes.push(typeOf(error)));
    await firstQuery;
    await queryFilesystem('/nonexistent-cockpit-mount').catch(error => rejectionTypes.push(typeOf(error)));
    assertEqual(rejectionTypes, ['no-answer', 'other']);
});

// A timeout of 0 ms is due on the main loop's next turn, before a worker thread's answer can be, so the row is
// deterministic.
test('mounts: the real filesystem query, given up at its timeout, rejects as no answer', async () => {
    const queryFilesystem = mountsSource.createFilesystemSizeQuery({timeoutMs: 0});
    let rejection = null;
    await queryFilesystem(GLib.get_tmp_dir()).catch(error => {
        rejection = error;
    });
    assertEqual(rejection instanceof mountsSource.FilesystemQueryNoAnswerError, true, String(rejection));
});

test('mounts: the real filesystem query gives a directory\'s sizes and rejects for a missing path', async () => {
    const queryFilesystem = mountsSource.createFilesystemSizeQuery();
    const sizes = await queryFilesystem(GLib.get_tmp_dir());
    assertEqual(Number.isFinite(sizes.freeBytes) && Number.isFinite(sizes.totalBytes) &&
        sizes.totalBytes >= sizes.freeBytes && sizes.totalBytes > 0, true, JSON.stringify(sizes));
    let rejection = null;
    await queryFilesystem('/nonexistent-cockpit-mount').catch(error => {
        rejection = error;
    });
    assertEqual(rejection !== null, true);
});
