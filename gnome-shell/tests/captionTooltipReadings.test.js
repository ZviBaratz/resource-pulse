// lib/captionTooltipReadings.js: what a caption's tooltip reads, gathered from the two clients at the hover: a
// cockpit source's own reading only while it is live, the sampler's only while it is, and each source's last answer.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as captionTooltipReadings from
    '../extensions/resource-pulse@zvibaratz.github.io/lib/captionTooltipReadings.js';
import {plateCaptionTooltipLines} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import {CaptionSource, CockpitCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCaptions.js';
import {CockpitClientState} from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';
import {PlateCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCaptions.js';

/** Each cockpit source's last answer, and the clock label the stand-in formatter gives it. */
const SESSIONS_SAMPLED_AT_USEC = 1_000;
const NETWORK_SAMPLED_AT_USEC = 2_000;
const MOUNTS_SAMPLED_AT_USEC = 3_000;
const CLOCK_LABEL_BY_USEC = new Map([
    [SESSIONS_SAMPLED_AT_USEC, '14:00'], [NETWORK_SAMPLED_AT_USEC, '14:01'], [MOUNTS_SAMPLED_AT_USEC, '14:03'],
]);
const LAST_SAMPLE_CLOCK_LABEL = '14:02';
const SWAP_ON_DISK_BYTES = 1_200;
const SWAP_GROWTH_BYTES = 12;
const SESSION_ROWS = Object.freeze([{id: 'resource-pulse:p2', name: 'resource-pulse', paneId: 'p2', state: 'blocked'}]);
const MOUNT_ROWS = Object.freeze([{mountPoint: '/', filesystemType: 'ext4', noSizesReason: null}]);
const PRESSURE_AVG10 = Object.freeze({cpu: 24, memory: 0, io: 3});
/** The template's machine plate: the sampler, the network source and the mounts source. */
const MACHINE_PLATE_SOURCE_IDS = Object.freeze([CaptionSource.SAMPLER, CaptionSource.NETWORK, CaptionSource.MOUNTS]);

/**
 * @param {number} sampledAtUsec - A source's stamp.
 * @returns {string} Its clock label, as the extension's formatter would give it.
 */
function clockLabelOf(sampledAtUsec) {
    return CLOCK_LABEL_BY_USEC.get(sampledAtUsec) ?? `unknown ${sampledAtUsec}`;
}

/**
 * @param {object} [state] - The client's state.
 * @param {string} [state.clientState] - Its CockpitClientState.
 * @param {string[]} [state.staleSourceNames] - The sources its pull rule calls stale.
 * @param {object} [state.sourcesByName] - Its sources.
 * @returns {object} A cockpit client as the builder reads one.
 */
function cockpitClientStandIn({clientState = CockpitClientState.LIVE, staleSourceNames = [], sourcesByName = {
    sessions: {sampledAtUsec: SESSIONS_SAMPLED_AT_USEC, rows: SESSION_ROWS},
    network: {sampledAtUsec: NETWORK_SAMPLED_AT_USEC, uplink: {kind: 'wifi', connectivity: 'full'}},
    mounts: {sampledAtUsec: MOUNTS_SAMPLED_AT_USEC, rows: MOUNT_ROWS},
}} = {}) {
    return {
        state: clientState, sourcesByName,
        sourceFreshness: sourceName => ({isStale: staleSourceNames.includes(sourceName)}),
    };
}

/**
 * @param {object} [state] - The client's state.
 * @param {boolean} [state.isLive] - Whether its data is live.
 * @returns {object} A pulse client as the builder reads one.
 */
function pulseClientStandIn({isLive = true} = {}) {
    return {
        isLive, lastGoodClockLabel: LAST_SAMPLE_CLOCK_LABEL, swapGrowthBytes: isLive ? SWAP_GROWTH_BYTES : null,
        latestSnapshot: {pressureAvg10: PRESSURE_AVG10, swap: {diskBytes: SWAP_ON_DISK_BYTES}},
    };
}

/**
 * @param {object} clients - What the builder is given.
 * @returns {object|string} The readings, or 'missing' where the module has no builder.
 */
function readingsOf(clients) {
    return captionTooltipReadings.captionTooltipReadingsOf?.({formatClockLabel: clockLabelOf, ...clients}) ??
        'missing';
}

/** Every source's last answer, as the live stand-ins give them. */
const LAST_ANSWERS = Object.freeze({
    sampler: LAST_SAMPLE_CLOCK_LABEL, sessions: '14:00', network: '14:01', mounts: '14:03',
});

test('caption tooltip readings: with both clients live, every reading is given: the lights\' captions and stale ' +
    'sources, the sessions, the Sample\'s pressure and swap and its clock, the network\'s connectivity, the mounts, ' +
    'and each source\'s last answer', () =>
    assertEqual(readingsOf({
        litCaptions: {captions: [CockpitCaption.WAITING], staleSourceIds: []},
        pulseClient: pulseClientStandIn(), cockpitClient: cockpitClientStandIn(),
    }), {
        litCaptions: [CockpitCaption.WAITING], sessionRows: SESSION_ROWS, pressureAvg10: PRESSURE_AVG10,
        lastSampleClockLabel: LAST_SAMPLE_CLOCK_LABEL,
        swapOnDisk: {diskBytes: SWAP_ON_DISK_BYTES, growthBytes: SWAP_GROWTH_BYTES},
        connectivity: 'full', uplinkKind: 'wifi', mountRows: MOUNT_ROWS, staleSourceIds: [],
        lastAnswerClockLabelBySourceId: LAST_ANSWERS, isCockpitServiceGone: false,
    }));

test('caption tooltip readings: a source stale gives no reading of its own, and a sampler not live no pressure and ' +
    'no swap, while each last answer is still given', () => {
    const readings = readingsOf({
        litCaptions: {captions: [], staleSourceIds: [CaptionSource.SAMPLER, CaptionSource.NETWORK]},
        pulseClient: pulseClientStandIn({isLive: false}),
        cockpitClient: cockpitClientStandIn({staleSourceNames: [CaptionSource.NETWORK, CaptionSource.MOUNTS]}),
    });
    assertEqual({
        pressureAvg10: readings.pressureAvg10, swapOnDisk: readings.swapOnDisk, connectivity: readings.connectivity,
        mountRows: readings.mountRows, staleSourceIds: readings.staleSourceIds,
        lastAnswers: readings.lastAnswerClockLabelBySourceId,
    }, {
        pressureAvg10: null, swapOnDisk: {diskBytes: null, growthBytes: null}, connectivity: null, mountRows: null,
        staleSourceIds: [CaptionSource.SAMPLER, CaptionSource.NETWORK], lastAnswers: LAST_ANSWERS,
    });
});

test('caption tooltip readings: with the cockpit service gone no cockpit source is live, and the service is said ' +
    'gone; a source that never answered has no last answer', () => {
    const readings = readingsOf({
        litCaptions: null, pulseClient: pulseClientStandIn(),
        cockpitClient: cockpitClientStandIn({
            clientState: CockpitClientState.VANISHED,
            sourcesByName: {sessions: {sampledAtUsec: SESSIONS_SAMPLED_AT_USEC, rows: SESSION_ROWS}},
        }),
    });
    assertEqual({
        connectivity: readings.connectivity, mountRows: readings.mountRows,
        isCockpitServiceGone: readings.isCockpitServiceGone, lastAnswers: readings.lastAnswerClockLabelBySourceId,
    }, {
        connectivity: null, mountRows: null, isCockpitServiceGone: true,
        lastAnswers: {sampler: LAST_SAMPLE_CLOCK_LABEL, sessions: '14:00', network: null, mounts: null},
    });
});

test('caption tooltip readings: with no clients and no lights, nothing is read and nothing is lit', () =>
    assertEqual(readingsOf({litCaptions: null, pulseClient: null, cockpitClient: null}), {
        litCaptions: [], sessionRows: null, pressureAvg10: null, lastSampleClockLabel: null,
        swapOnDisk: {diskBytes: null, growthBytes: null}, connectivity: null, uplinkKind: null, mountRows: null,
        staleSourceIds: [],
        lastAnswerClockLabelBySourceId: {sampler: null, sessions: null, network: null, mounts: null},
        isCockpitServiceGone: false,
    }));

test('caption tooltip readings: what they gather is what the tooltips read: the wait\'s stall, a stale network ' +
    'source said on the machine plate\'s Stale with its last answer, and the mounts all answering', () => {
    const readings = readingsOf({
        litCaptions: {captions: [], staleSourceIds: [CaptionSource.NETWORK]}, pulseClient: pulseClientStandIn(),
        cockpitClient: cockpitClientStandIn({staleSourceNames: [CaptionSource.NETWORK]}),
    });
    assertEqual([PlateCaption.CPU_WAIT, PlateCaption.OFFLINE, PlateCaption.MOUNT, PlateCaption.STALE]
        .map(plateCaption => plateCaptionTooltipLines(plateCaption, readings, MACHINE_PLATE_SOURCE_IDS)), [
        ['CPU wait: stalled 24% of the last 10 s; lights from 25%'],
        ['Offline: no reading from NetworkManager'],
        ['Mount: every mount answered; lights while one does not'],
        ['Machine stale: no network reading since 14:01'],
    ]);
});

/** Names the app that opens each destination, as the shell would with Resources and Settings installed. */
const EVERY_APP_INSTALLED = destination => (destination.kind === 'resources' ? 'Resources' : 'Settings');
/** Names none: nothing that opens a destination is installed. */
const NO_APP_INSTALLED = () => null;

/**
 * @param {object|null} uplink - The live network source's uplink; null for a stale network source.
 * @returns {object} A cockpit client whose network source holds it.
 */
function cockpitClientWithUplink(uplink) {
    return cockpitClientStandIn({
        staleSourceNames: uplink === null ? [CaptionSource.NETWORK] : [],
        sourcesByName: {network: {sampledAtUsec: NETWORK_SAMPLED_AT_USEC, uplink: uplink ?? {kind: 'wired'}}},
    });
}

test('caption tooltip readings: a lit Offline goes to Wi-Fi settings, or to Network settings while the live uplink ' +
    'is wired, and its tooltip says the same last; a wait goes to Resources; Mount goes nowhere; with no app ' +
    'installed none goes anywhere and no tooltip names a destination', () => {
    const clickAndLastLine = (plateCaption, uplink, openerNameOf) => {
        const cockpitClient = cockpitClientWithUplink(uplink);
        const reachable = captionTooltipReadings.litCaptionReachableDestinationOf(plateCaption,
            {cockpitClient, destinationOpenerNameOf: openerNameOf});
        const readings = readingsOf({
            litCaptions: {captions: [plateCaption], staleSourceIds: []}, pulseClient: pulseClientStandIn(),
            cockpitClient, destinationOpenerNameOf: openerNameOf,
        });
        const lines = plateCaptionTooltipLines(plateCaption, readings, MACHINE_PLATE_SOURCE_IDS);
        return [reachable?.line ?? null, lines.at(-1)];
    };
    const wifiUplink = {kind: 'wifi', connectivity: 'none'};
    const offlineWired = {kind: 'wired', connectivity: 'none'};
    const offlineNoLink = {kind: 'none', connectivity: 'none'};
    assertEqual([
        clickAndLastLine(PlateCaption.OFFLINE, wifiUplink, EVERY_APP_INSTALLED),
        clickAndLastLine(PlateCaption.OFFLINE, offlineWired, EVERY_APP_INSTALLED),
        clickAndLastLine(PlateCaption.OFFLINE, offlineNoLink, EVERY_APP_INSTALLED),
        clickAndLastLine(PlateCaption.OFFLINE, null, EVERY_APP_INSTALLED)[0],
        clickAndLastLine(PlateCaption.CPU_WAIT, wifiUplink, EVERY_APP_INSTALLED)[0],
        clickAndLastLine(PlateCaption.MOUNT, wifiUplink, EVERY_APP_INSTALLED)[0],
        clickAndLastLine(PlateCaption.OFFLINE, offlineWired, NO_APP_INSTALLED),
        clickAndLastLine(PlateCaption.CPU_WAIT, wifiUplink, NO_APP_INSTALLED),
    ], [
        ['↗ Wi-Fi settings', '↗ Wi-Fi settings'], ['↗ Network settings', '↗ Network settings'],
        ['↗ Wi-Fi settings', '↗ Wi-Fi settings'], '↗ Wi-Fi settings', '↗ Resources', null,
        [null, 'Offline: NetworkManager reports none; lights at none'],
        [null, 'held lit for 10 s after it falls under 25%'],
    ]);
});
