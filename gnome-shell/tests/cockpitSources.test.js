// The cockpit's two sources (service/sources/) and their scheduler (service/cockpitSources.js), with every IO
// faked: hand-driven timeouts and clocks, fake collections, fake file readers and listings, a fake NetworkManager
// proxy, a fake mount monitor. A few rows exercise the real IO defaults on a temp dir. Every /proc text here is
// synthetic.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {FAKE_HOME} from './claudeSessionFileTexts.js';
import {fakeFileSystem, notFoundError} from './fakeFileSystem.js';
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as cockpitSources from '../extensions/resource-pulse@zvibaratz.github.io/service/cockpitSources.js';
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
const SOURCE_NAMES = ['network', 'mounts'];
const SSH_SOCKETS_DIRECTORY = `${FAKE_HOME}/.ssh/sockets`;
const PROC_NET_ROUTE_PATH = '/proc/net/route';
/** The message of a sample that fails, as a source's rejection carries one. */
const SAMPLE_FAILURE_MESSAGE = 'network: /proc/net/route: Permission denied';
/** The garbage collection's intervals, written out rather than imported, so a changed one fails here. */
const GARBAGE_COLLECTION_INTERVAL_SECONDS = 50;
const COMPILED_CODE_DROP_INTERVAL_SECONDS = 3600;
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
 * Fake collections that record, in `collections`, each one's kind (garbage, or garbage and code) and the monotonic
 * second it ran at.
 *
 * @param {() => number} monotonicNowUsec - The clock the collections are timed on.
 * @returns {{collections: Array<[string, number]>, collectGarbage: () => void, collectGarbageAndCode: () => void}}
 *     The record and the two collections, to hand the scheduler.
 */
function recordedCollections(monotonicNowUsec) {
    const collections = [];
    const record = kind => collections.push([kind, monotonicNowUsec() / MICROSECONDS_PER_SECOND]);
    return {
        collections,
        collectGarbage: () => record('garbage'),
        collectGarbageAndCode: () => record('garbage and code'),
    };
}

/**
 * The scheduler over two counting sources (network and mounts) on a fake clock, with fake collections.
 *
 * @param {object} [options] - The setup.
 * @param {boolean} [options.watched] - Whether a client watches the cockpit (set before start).
 * @param {boolean} [options.onBattery] - What isOnBattery answers (a row may change `power.onBattery` later).
 * @returns {object} `{sources, clock, calls, fakeSources, loggedLines, power, collections}`.
 */
function fakeSetup({watched = false, onBattery = false} = {}) {
    const clock = new FakeClock();
    const calls = Object.fromEntries(SOURCE_NAMES.map(name => [name, 0]));
    const fakeSources = SOURCE_NAMES.map(name => countingSource(name, calls));
    const loggedLines = [];
    const power = {onBattery};
    const {collections, collectGarbage, collectGarbageAndCode} = recordedCollections(clock.monotonicNowUsec);
    const sources = new cockpitSources.CockpitSources({
        sources: fakeSources,
        timeouts: clock.timeouts,
        nowUsec: () => clock.nowUsec,
        monotonicNowUsec: clock.monotonicNowUsec,
        isOnBattery: () => power.onBattery,
        collectGarbage,
        collectGarbageAndCode,
        logWriter: line => loggedLines.push(line),
    });
    sources.setWatched(watched);
    return {sources, clock, calls, fakeSources, loggedLines, power, collections};
}

/**
 * The scheduler over one counting network source, sampled by hand (sampleNow) on a monotonic clock set by hand, for
 * the collection rows.
 *
 * @param {object} [options] - The collections, when a row gives its own.
 * @param {() => void} [options.collectGarbage] - The ordinary collection (default: recorded in `collections`).
 * @param {() => void} [options.collectGarbageAndCode] - The one that drops code (default: recorded).
 * @returns {object} `{sources, monotonic, calls, networkFake, loggedLines, collections}`; `monotonic.usec` is the
 *     clock, which starts at 5 s.
 */
function handSampledSetup(options = {}) {
    const monotonic = {usec: 5 * MICROSECONDS_PER_SECOND};
    const calls = {network: 0};
    const networkFake = countingSource('network', calls);
    const loggedLines = [];
    const recorded = recordedCollections(() => monotonic.usec);
    const sources = new cockpitSources.CockpitSources({
        sources: [networkFake],
        timeouts: new FakeClock().timeouts,
        nowUsec: () => FAKE_START_USEC,
        monotonicNowUsec: () => monotonic.usec,
        isOnBattery: () => false,
        collectGarbage: options.collectGarbage ?? recorded.collectGarbage,
        collectGarbageAndCode: options.collectGarbageAndCode ?? recorded.collectGarbageAndCode,
        logWriter: line => loggedLines.push(line),
    });
    return {sources, monotonic, calls, networkFake, loggedLines, collections: recorded.collections};
}

test('cockpitSources: each source samples at its own interval: watched, network at 10 s and mounts at 30 s',
    async () => {
    const {sources, clock, calls} = fakeSetup({watched: true});
    sources.start();
    await clock.advanceSeconds(60);
    assertEqual(calls, {network: 7, mounts: 3});
    sources.destroy();
});

test('cockpitSources: unwatched, network samples at 60 s and mounts at 120 s, and the objects carry those intervals',
    async () => {
    const {sources, clock, calls} = fakeSetup({watched: false});
    sources.start();
    await clock.advanceSeconds(240);
    assertEqual(calls, {network: 5, mounts: 3});
    assertEqual([sources.sourcesByName.network.intervalSeconds, sources.sourcesByName.mounts.intervalSeconds],
        [60, 120]);
    assertEqual(clock.pendingIntervalsSeconds(), [60, 120]);
    sources.destroy();
});

test('cockpitSources: on battery every interval triples, and the objects carry the tripled interval', async () => {
    const {sources, clock, calls} = fakeSetup({watched: true, onBattery: true});
    sources.start();
    await clock.advanceSeconds(90);
    assertEqual(calls, {network: 4, mounts: 2});
    assertEqual(sources.sourcesByName.network.intervalSeconds, 30);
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
    assertEqual(clock.pendingIntervalsSeconds(), [30, 90]);
    sources.destroy();
});

test('cockpitSources: a source that rejects keeps its last object and does not stop the others', async () => {
    const clock = new FakeClock();
    const loggedLines = [];
    const failingNetwork = {
        name: 'network',
        sample: () => Promise.reject(new Error(SAMPLE_FAILURE_MESSAGE)),
        watchChanges() {},
        destroy() {},
    };
    const okMounts = countingSource('mounts', {mounts: 0});
    const sources = new cockpitSources.CockpitSources({
        sources: [failingNetwork, okMounts], timeouts: clock.timeouts, nowUsec: () => clock.nowUsec,
        monotonicNowUsec: clock.monotonicNowUsec, isOnBattery: () => false, collectGarbage: () => {},
        logWriter: line => loggedLines.push(line),
    });
    sources.start();
    await settle();
    await settle();
    assertEqual(sources.sourcesByName.mounts.rows.length, 1);
    assertEqual(sources.sourcesByName.network, null);
    assertEqual(loggedLines, [`cockpit: network: ${SAMPLE_FAILURE_MESSAGE}`]);
    await clock.advanceSeconds(120);
    assertEqual(loggedLines.length, 1, 'the same failure is rate-limited per source');
    sources.destroy();
});

test('cockpitSources: a rejection after a success keeps the earlier object, its stamp included', async () => {
    const {sources, clock, fakeSources} = fakeSetup({watched: true});
    sources.start();
    await settle();
    await settle();
    const firstNetwork = sources.sourcesByName.network;
    fakeSources[0].sample = () => Promise.reject(new Error(SAMPLE_FAILURE_MESSAGE));
    await clock.advanceSeconds(10);
    assertEqual(sources.sourcesByName.network, firstNetwork);
    assertEqual(sources.sourcesByName.network.sampledAtUsec, FAKE_START_USEC);
    sources.destroy();
});

test('cockpitSources: a pending sample is skipped when its interval comes again, never queued', async () => {
    const {sources, clock, calls, fakeSources} = fakeSetup({watched: true});
    let resolveSample = null;
    fakeSources[0].sample = () => {
        calls.network++;
        return new Promise(resolve => {
            resolveSample = resolve;
        });
    };
    sources.start();
    await clock.advanceSeconds(25);
    assertEqual(calls.network, 1, 'the 10 s and 20 s firings found the first sample pending');
    resolveSample(sourceObjectFor('network', 1));
    await settle();
    await settle();
    assertEqual(calls.network, 1, 'nothing ran when it settled');
    assertEqual(sources.sourcesByName.network.sshMasterCount, 1);
    const pendingAgain = sources.sampleNow('network');
    assertEqual(calls.network, 2, 'sampleNow starts one when none is pending');
    assertEqual(sources.sampleNow('network') === pendingAgain, true, 'and hands back the pending one when one is');
    assertEqual(calls.network, 2);
    resolveSample(sourceObjectFor('network', 2));
    const sampledObject = await pendingAgain;
    assertEqual(sampledObject.sshMasterCount, 2);
    sources.destroy();
});

test('cockpitSources: a signal samples its source at once, once per cooldown, with one sample at its end', async () => {
    const {sources, clock, calls, fakeSources} = fakeSetup({watched: true});
    sources.start();
    await settle();
    assertEqual(calls.network, 1);
    const networkFake = fakeSources[0];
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
    assertEqual(calls.mounts, 1, 'another source is not sampled by the signal');
    sources.destroy();
});

test('cockpitSources: a signal while its sample is pending gives one trailing sample once that one settles',
    async () => {
    const {sources, clock, calls, fakeSources} = fakeSetup({watched: true});
    const networkFake = fakeSources[0];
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
        monotonicNowUsec: clock.monotonicNowUsec, isOnBattery: () => false, collectGarbage: () => {},
        logWriter: () => {},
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
    assertEqual(calls, {network: 7, mounts: 3});
    assertEqual(loggedLines, ['cockpit: network: watchChanges: no monitor']);
    fakeSources[1].onChange();
    await settle();
    assertEqual(calls.mounts, 4, 'a source after it still has its signal');
    sources.destroy();
});

test('cockpitSources: the listener fires only for a changed source, with its name and the latest objects', async () => {
    const {sources, clock, fakeSources} = fakeSetup({watched: true});
    const sameNetworkObject = sourceObjectFor('network', 1);
    fakeSources[0].sample = async () => JSON.parse(JSON.stringify(sameNetworkObject));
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
    assertEqual(calls, {network: 1, mounts: 1});
    sources.setWatched(true);
    await settle();
    assertEqual(calls, {network: 2, mounts: 2}, 'becoming watched samples every source at once');
    const stampOf = name => [sources.sourcesByName[name].sampledAtUsec, sources.sourcesByName[name].intervalSeconds];
    assertEqual([stampOf('network'), stampOf('mounts')], [[clock.nowUsec, 10], [clock.nowUsec, 30]],
        'each watched sample is stamped now, under its watched interval');
    await clock.advanceSeconds(9);
    assertEqual(calls, {network: 2, mounts: 2}, 'nothing more before the watched intervals');
    await clock.advanceSeconds(1);
    assertEqual(calls, {network: 3, mounts: 2}, 'network samples 10 s after the watch, not 60 s after start');
    await clock.advanceSeconds(20);
    assertEqual(calls.mounts, 3, 'mounts samples 30 s after the watch, not 120 s after start');
    sources.destroy();
});

test('cockpitSources: watched again inside the signal cooldown, network samples nothing at once: one sample per ' +
    'cooldown, the one owed coming as the cooldown ends', async () => {
    const {sources, clock, calls} = fakeSetup({watched: false});
    sources.start();
    await clock.advanceSeconds(30);
    sources.setWatched(true);
    await settle();
    assertEqual(calls.network, 2, 'the first watch samples at once');
    await clock.advanceSeconds(0.5);
    sources.setWatched(false);
    await clock.advanceSeconds(0.5);
    sources.setWatched(true);
    await settle();
    assertEqual(calls.network, 2, 'a watch inside the cooldown samples nothing at once');
    await clock.advanceSeconds(0.9);
    assertEqual(calls.network, 2, 'nor before the cooldown ends');
    // The 1 s left of the cooldown is GLib's whole second already: the sample it owes comes 2 s after the first.
    await clock.advanceSeconds(0.1);
    assertEqual(calls.network, 3, 'the cooldown\'s end gives the one sample it owes');
    sources.destroy();
});

test('cockpitSources: becoming unwatched (longer intervals) samples nothing, and reschedules network 60 s and ' +
    'mounts 120 s from then', async () => {
    const {sources, clock, calls} = fakeSetup({watched: true});
    sources.start();
    await clock.advanceSeconds(25);
    assertEqual(calls, {network: 3, mounts: 1});
    sources.setWatched(false);
    await settle();
    assertEqual(calls, {network: 3, mounts: 1}, 'unwatching samples nothing');
    await clock.advanceSeconds(59);
    assertEqual(calls, {network: 3, mounts: 1});
    await clock.advanceSeconds(1);
    assertEqual(calls, {network: 4, mounts: 1}, 'network samples 60 s after the unwatch');
    await clock.advanceSeconds(60);
    assertEqual(calls, {network: 5, mounts: 2}, 'mounts samples 120 s after the unwatch');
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
    const networkAtReveal = sources.sourcesByName.network;
    await clock.advanceSeconds(2);
    const nextSampleFreshness = cockpitStaleness.sourceFreshness({
        sampledAtUsec: sources.sourcesByName.network.sampledAtUsec,
        intervalSeconds: sources.sourcesByName.network.intervalSeconds, nowRealUsec: clock.nowUsec,
        lastPullRequestedAtUsec: null, lastPullCompletedAtUsec: null,
    });
    assertEqual({
        stampSecondsBeforeReveal: (revealedAtUsec - networkAtReveal.sampledAtUsec) / MICROSECONDS_PER_SECOND,
        intervalSeconds: networkAtReveal.intervalSeconds, nextSampleFreshness,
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
    fakeSources[1].sample = () => {
        calls.mounts++;
        return new Promise(resolve => {
            resolveSample = resolve;
        });
    };
    const listenerCalls = [];
    sources.addListener(names => listenerCalls.push(...names));
    sources.start();
    await settle();
    fakeSources[0].onChange();
    await clock.advanceSeconds(0.5);
    fakeSources[0].onChange();
    sources.destroy();
    assertEqual(clock.pendingIntervalsSeconds(), [], 'the interval timers and the cooldown timer are gone');
    assertEqual(fakeSources.map(fake => fake.destroyCount), [1, 1]);
    resolveSample(sourceObjectFor('mounts', 1));
    await settle();
    assertEqual(listenerCalls.includes('mounts'), false, 'a sample settling after destroy reaches no listener');
    assertEqual(sources.sourcesByName.mounts, null, 'and is not kept');
    sources.destroy();
    assertEqual(fakeSources.map(fake => fake.destroyCount), [1, 1], 'destroy twice is safe');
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
    assertEqual([
        constructionError(['weather']), constructionError(['sessions']), constructionError(['network', 'network']),
        constructionError([]),
    ], [
        'cockpit: the source named weather has no cadence', 'cockpit: the source named sessions has no cadence',
        'cockpit: the source named network is given twice', null,
    ]);
});

test('cockpitSources: the cadence constants, the collection intervals and the stat-only fragments hold their values',
    () => {
    assertEqual([
        constants.NETWORK_WATCHED_INTERVAL_SECONDS, constants.NETWORK_UNWATCHED_INTERVAL_SECONDS,
        constants.MOUNTS_WATCHED_INTERVAL_SECONDS, constants.MOUNTS_UNWATCHED_INTERVAL_SECONDS,
        constants.BATTERY_CADENCE_MULTIPLIER, constants.SOURCE_SIGNAL_COOLDOWN_SECONDS,
        cockpitSources.GARBAGE_COLLECTION_INTERVAL_SECONDS, cockpitSources.COMPILED_CODE_DROP_INTERVAL_SECONDS,
    ], [10, 60, 30, 120, 3, 2, GARBAGE_COLLECTION_INTERVAL_SECONDS, COMPILED_CODE_DROP_INTERVAL_SECONDS]);
    assertEqual(constants.STAT_ONLY_PATH_FRAGMENTS, ['/.aws/', '/.ssh/', '/.credentials']);
});

test('cockpitSources: garbage is collected after the first sample, then at most once per ' +
    'GARBAGE_COLLECTION_INTERVAL_SECONDS (50), whichever source\'s sample settles', async () => {
    const {sources, monotonic, collections} = handSampledSetup();
    const collectionSecondsAfterEachSample = [];
    for (const advanceSeconds of [0, GARBAGE_COLLECTION_INTERVAL_SECONDS - 1, 1, 10]) {
        monotonic.usec += advanceSeconds * MICROSECONDS_PER_SECOND;
        await sources.sampleNow('network');
        collectionSecondsAfterEachSample.push(collections.map(([, atSeconds]) => atSeconds));
    }
    assertEqual(collectionSecondsAfterEachSample, [[5], [5], [5, 55], [5, 55]],
        'after the first sample, not a second short of the interval, then at the interval, then not again');
    sources.destroy();
});

test('cockpitSources: watched, the collections come after every fifth network sample; unwatched, after each one',
    async () => {
    const collectionSecondsOf = async watched => {
        const {sources, clock, collections} = fakeSetup({watched});
        sources.start();
        await clock.advanceSeconds(180);
        sources.destroy();
        return collections.map(([, atSeconds]) => atSeconds);
    };
    assertEqual({watched: await collectionSecondsOf(true), unwatched: await collectionSecondsOf(false)},
        {watched: [0, 50, 100, 150], unwatched: [0, 60, 120, 180]});
});

test('cockpitSources: two sources settling close together collect once', async () => {
    const {sources, calls, collections} = fakeSetup({watched: true});
    sources.start();
    await settle();
    await settle();
    assertEqual({calls, collections}, {calls: {network: 1, mounts: 1}, collections: [['garbage', 0]]});
    sources.destroy();
});

test('cockpitSources: once per COMPILED_CODE_DROP_INTERVAL_SECONDS the collection due is the one that drops compiled ' +
    'code, counted from the first collection, then from the last drop', async () => {
    const {sources, monotonic, collections} = handSampledSetup();
    const dropSeconds = COMPILED_CODE_DROP_INTERVAL_SECONDS;
    const collectionSeconds = GARBAGE_COLLECTION_INTERVAL_SECONDS;
    const steps = [
        [dropSeconds, 'garbage', 'the first, a whole interval after the scheduler was made'],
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
        const collectionCountBefore = collections.length;
        await sources.sampleNow('network');
        const collected = collections.length > collectionCountBefore ? collections.at(-1)[0] : 'nothing';
        assertEqual(collected, expected, when);
    }
    sources.destroy();
});

test('cockpitSources: a sample that rejects still collects the garbage when a collection is due, and its failure is ' +
    'logged as before', async () => {
    const {sources, networkFake, loggedLines, collections} = handSampledSetup();
    networkFake.sample = () => Promise.reject(new Error(SAMPLE_FAILURE_MESSAGE));
    const settledWith = await sources.sampleNow('network');
    assertEqual({settledWith, collections, loggedLines}, {
        settledWith: null, collections: [['garbage', 5]], loggedLines: [`cockpit: network: ${SAMPLE_FAILURE_MESSAGE}`],
    });
    sources.destroy();
});

test('cockpitSources: a collection that throws is logged, rate-limited, and the scheduler carries on: the sample is ' +
    'kept and the listeners hear of it', async () => {
    const {sources, monotonic, loggedLines} = handSampledSetup({
        collectGarbage: () => {
            throw new Error('collector broke');
        },
    });
    const listenerCalls = [];
    sources.addListener(names => listenerCalls.push(...names));
    const firstNetwork = await sources.sampleNow('network');
    monotonic.usec += GARBAGE_COLLECTION_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
    const secondNetwork = await sources.sampleNow('network');
    assertEqual({
        sshMasterCounts: [firstNetwork?.sshMasterCount, secondNetwork?.sshMasterCount], listenerCalls, loggedLines,
    }, {
        sshMasterCounts: [1, 2], listenerCalls: ['network', 'network'],
        loggedLines: ['cockpit: garbage collection failed: collector broke'],
    });
    sources.destroy();
});

test('cockpitSources: a collection that drops compiled code and throws is logged, and the next one is an ordinary one',
    async () => {
    const ordinaryCollections = [];
    const {sources, monotonic, loggedLines} = handSampledSetup({
        collectGarbage: () => ordinaryCollections.push('garbage'),
        collectGarbageAndCode: () => {
            throw new Error('no idle source');
        },
    });
    await sources.sampleNow('network');
    monotonic.usec += COMPILED_CODE_DROP_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
    const network = await sources.sampleNow('network');
    monotonic.usec += GARBAGE_COLLECTION_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
    await sources.sampleNow('network');
    assertEqual({sshMasterCount: network?.sshMasterCount, ordinaryCollections, loggedLines}, {
        sshMasterCount: 2, ordinaryCollections: ['garbage', 'garbage'],
        loggedLines: ['cockpit: garbage collection failed: no idle source'],
    });
    sources.destroy();
});

test('cockpitSources: a sample settling after destroy collects nothing', async () => {
    const {sources, networkFake, collections} = handSampledSetup();
    let resolveSample = null;
    networkFake.sample = () => new Promise(resolve => {
        resolveSample = resolve;
    });
    const pendingSample = sources.sampleNow('network');
    sources.destroy();
    resolveSample(sourceObjectFor('network', 1));
    await pendingSample;
    assertEqual(collections, []);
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
        monotonicNowUsec: clock.monotonicNowUsec, isOnBattery: () => false, collectGarbage: () => {},
        logWriter: () => {},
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
