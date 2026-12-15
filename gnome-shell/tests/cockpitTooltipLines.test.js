// lib/cockpitTooltipLines.js: what each part of the cockpit says on hover, from synthetic rows and readings.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as tooltipLines from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitTooltipLines.js';
import {CockpitCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCaptions.js';
import {MachineCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/machineCaptions.js';
import {isPressureWait} from '../extensions/resource-pulse@zvibaratz.github.io/lib/machineConditions.js';
import {MonitorLane} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorLanes.js';
import {PlateCaption} from '../extensions/resource-pulse@zvibaratz.github.io/lib/plateCaptions.js';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
/** The words every session tooltip ends with: what its memory counts. */
const MEMORY_NOTE = 'memory: process only; MCP servers and tool shells not counted';
/** The last line of a lit "N waiting on you" tooltip. */
const CLICK_LINE = '↗ the first, which has waited longest';
/** The last line of a session row's tooltip. */
const SESSION_CLICK_LINE = '↗ its pane';
/** The last line of a lit wait's or Swapping's. */
const RESOURCES_CLICK_LINE = '↗ Resources';
/** The one line of an unlit "Waiting on you". */
const NO_ONE_WAITING_LINE = 'No session is waiting on you.';
/** A history as long as the monitor's: five minutes of 2 s samples. */
const FULL_HISTORY_SAMPLES = 150;

/**
 * @param {string} name - The session's name.
 * @param {string} state - Its state.
 * @param {object} [cells] - Any other cell of the row.
 * @returns {object} A session row, as the sessions source's reader gives one.
 */
function sessionRow(name, state, cells = {}) {
    return {
        id: `${name}:${cells.paneId ?? 'p'}`, name, state, idleSeconds: 60, idleFromProcessAge: false,
        memoryBytes: 100 * MIB, workspaceId: 'w1', paneId: 'p1', account: null, contextPercent: null, ...cells,
    };
}

/** Names the app that opens each destination, as the shell would with Resources and Settings installed. */
const EVERY_APP_INSTALLED = destination => (destination.kind === 'resources' ? 'Resources' : 'Settings');

/**
 * @param {object} [overrides] - The readings that differ from a quiet machine with every source live.
 * @returns {object} The readings a caption's tooltip is built from.
 */
function captionReadings(overrides = {}) {
    return {
        litCaptions: [], sessionRows: [], pressureAvg10: {cpu: 0, memory: 0, io: 0}, lastSampleClockLabel: '14:02',
        swapOnDisk: {diskBytes: 0, growthBytes: 0}, connectivity: 'full', uplinkKind: 'wifi', mountRows: [],
        staleSourceIds: [],
        lastAnswerClockLabelBySourceId: {sampler: '14:02', sessions: '14:01', network: '14:00', mounts: '13:59'},
        isCockpitServiceGone: false, destinationOpenerNameOf: EVERY_APP_INSTALLED, ...overrides,
    };
}

/**
 * @param {number} sampleCount - The history's length.
 * @param {Object<number, number|null>} valuesByIndex - The values that are not 0, by index from the oldest.
 * @returns {Array<number|null>} The history, oldest first.
 */
function historyOf(sampleCount, valuesByIndex) {
    return Array.from({length: sampleCount}, (_, index) => valuesByIndex[index] ?? 0);
}

test('cockpitTooltipLines: two sessions of one name in two panes get two first lines that differ; a pane not known ' +
    'gives the name alone', () =>
    assertEqual([
        tooltipLines.sessionFirstLine(sessionRow('resource-pulse', 'working', {paneId: 'p1'})),
        tooltipLines.sessionFirstLine(sessionRow('resource-pulse', 'working', {paneId: 'p2'})),
        tooltipLines.sessionFirstLine(sessionRow('resource-pulse', 'working', {paneId: null})),
    ], ['resource-pulse · pane p1', 'resource-pulse · pane p2', 'resource-pulse']));

test('cockpitTooltipLines: a session\'s tooltip opens with its name and pane, then how long it has waited or been ' +
    'idle, its account, its context and what its memory counts', () =>
    assertEqual([
        tooltipLines.sessionTooltipLines(sessionRow('api', 'blocked', {idleSeconds: 750, account: 'account-a',
            contextPercent: 42})),
        tooltipLines.sessionTooltipLines(sessionRow('api', 'working', {idleSeconds: 5, paneId: 'p3'})),
    ], [
        ['api · pane p1', 'waiting on you, 12m', 'account account-a', 'context 42%', MEMORY_NOTE, SESSION_CLICK_LINE],
        ['api · pane p3', 'working, idle 5s', MEMORY_NOTE, SESSION_CLICK_LINE],
    ]));

test('cockpitTooltipLines: an age read from the process is marked, an age not known leaves the state word alone, ' +
    'and herdr\'s own word names every state but waiting', () =>
    assertEqual([
        tooltipLines.sessionTooltipLines(
            sessionRow('a', 'blocked', {idleSeconds: 3 * 3600, idleFromProcessAge: true}))[1],
        ...['blocked', 'working', 'idle', 'done', 'unknown'].map(state =>
            tooltipLines.sessionTooltipLines(sessionRow('a', state, {idleSeconds: null}))[1]),
    ], ['waiting on you, 3h*', 'waiting on you', 'working', 'idle', 'done', 'unknown']));

test('cockpitTooltipLines: a lit "N waiting on you" lists the waiting sessions longest first, each with its age, ' +
    'and says last where a click goes; with none waiting it says so in one line', () =>
    assertEqual([
        tooltipLines.waitingSessionsTooltipLines([
            sessionRow('short', 'blocked', {idleSeconds: 30}), sessionRow('busy', 'working', {idleSeconds: 9000}),
            sessionRow('long', 'blocked', {idleSeconds: 3600, paneId: 'p7'}),
            sessionRow('unknown-age', 'blocked', {idleSeconds: null}),
        ]),
        tooltipLines.waitingSessionsTooltipLines([sessionRow('busy', 'working')]),
        tooltipLines.waitingSessionsTooltipLines([]),
    ], [
        ['long · pane p7, 1h', 'short · pane p1, 30s', 'unknown-age · pane p1', CLICK_LINE],
        [NO_ONE_WAITING_LINE],
        [NO_ONE_WAITING_LINE],
    ]));

test('cockpitTooltipLines: past WAITING_TOOLTIP_SESSION_LIMIT waiting sessions the rest are counted, and the click ' +
    'line stays last', () => {
    const limit = tooltipLines.WAITING_TOOLTIP_SESSION_LIMIT;
    const waitingRows = Array.from({length: limit + 2}, (_, index) =>
        sessionRow(`s${String(index).padStart(2, '0')}`, 'blocked', {idleSeconds: 1000 - index}));
    const lines = tooltipLines.waitingSessionsTooltipLines(waitingRows);
    assertEqual({limit, lineCount: lines.length, first: lines[0], beforeLast: lines.at(-2), last: lines.at(-1)},
        {limit: 10, lineCount: 12, first: 's00 · pane p1, 16m', beforeLast: '+2 more', last: CLICK_LINE});
});

test('cockpitTooltipLines: an unlit "Waiting on you" says no session waits, whatever rows are held, since it is lit ' +
    'only from a live sessions source', () =>
    assertEqual(tooltipLines.captionTooltipLines(CockpitCaption.WAITING,
        captionReadings({sessionRows: [sessionRow('stale-wait', 'blocked')]})), [NO_ONE_WAITING_LINE]));

test('cockpitTooltipLines: a wait says the share of the last 10 s stalled and the threshold the rule lights at, ' +
    'held to isPressureWait\'s own threshold, never one restated', () => {
    const lowestWaitPercent = Array.from({length: 101}, (_, percent) => percent).find(isPressureWait);
    const cpuWaitWords = avg10Percent => tooltipLines.captionTooltipLines(MachineCaption.CPU_WAIT,
        captionReadings({pressureAvg10: {cpu: avg10Percent, memory: 0, io: 0}}));
    assertEqual({
        lowestWaitPercent,
        justUnder: cpuWaitWords(lowestWaitPercent - 1),
        atIt: cpuWaitWords(lowestWaitPercent),
    }, {
        lowestWaitPercent: 25,
        justUnder: ['CPU wait: stalled 24% of the last 10 s; lights from 25%'],
        atIt: ['CPU wait: stalled 25% of the last 10 s; lights from 25%'],
    });
});

test('cockpitTooltipLines: a wait just under the threshold never reads as at it, since the rule leaves it unlit: ' +
    'the threshold less 0.4 says one under it; at it or above, a reading rounds as any', () => {
    const lowestWaitPercent = Array.from({length: 101}, (_, percent) => percent).find(isPressureWait);
    const stalledWords = avg10Percent => tooltipLines.captionTooltipLines(MachineCaption.CPU_WAIT,
        captionReadings({pressureAvg10: {cpu: avg10Percent, memory: 0, io: 0}}))[0];
    assertEqual({
        roundsUpToIt: stalledWords(lowestWaitPercent - 0.4),
        roundsDownUnder: stalledWords(lowestWaitPercent - 1.4),
        justOver: stalledWords(lowestWaitPercent + 0.4),
    }, {
        roundsUpToIt: 'CPU wait: stalled 24% of the last 10 s; lights from 25%',
        roundsDownUnder: 'CPU wait: stalled 24% of the last 10 s; lights from 25%',
        justOver: 'CPU wait: stalled 25% of the last 10 s; lights from 25%',
    });
});

test('cockpitTooltipLines: each wait reads its own resource; one held lit after it clears says so; one with no ' +
    'reading says since when; only a lit one says last where a click goes', () =>
    assertEqual([
        tooltipLines.captionTooltipLines(MachineCaption.MEM_WAIT,
            captionReadings({pressureAvg10: {cpu: 90, memory: 31, io: 0}, litCaptions: [MachineCaption.MEM_WAIT]})),
        tooltipLines.captionTooltipLines(MachineCaption.IO_WAIT,
            captionReadings({pressureAvg10: {cpu: 0, memory: 0, io: 12}, litCaptions: [MachineCaption.IO_WAIT]})),
        tooltipLines.captionTooltipLines(MachineCaption.CPU_WAIT, captionReadings({pressureAvg10: null})),
        tooltipLines.captionTooltipLines(MachineCaption.CPU_WAIT,
            captionReadings({pressureAvg10: {cpu: null, memory: 0, io: 0}, lastSampleClockLabel: null})),
    ], [
        ['Mem wait: stalled 31% of the last 10 s; lights from 25%', RESOURCES_CLICK_LINE],
        ['IO wait: stalled 12% of the last 10 s; lights from 25%', 'held lit for 10 s after it falls under 25%',
            RESOURCES_CLICK_LINE],
        ['CPU wait: no reading since 14:02'],
        ['CPU wait: no reading'],
    ]));

test('cockpitTooltipLines: Swapping says how much swap on disk grew in the last 10 s and what it holds now, or that ' +
    'it is not growing; held lit, and with no reading, it says so', () => {
    const swappingWords = (swapOnDisk, litCaptions = []) => tooltipLines.captionTooltipLines(MachineCaption.SWAPPING,
        captionReadings({swapOnDisk, litCaptions}));
    const rule = 'lights while it grows 1M or more in 10 s';
    assertEqual([
        swappingWords({diskBytes: 1.2 * GIB, growthBytes: 12 * MIB}, [MachineCaption.SWAPPING]),
        swappingWords({diskBytes: 1.2 * GIB, growthBytes: 0}),
        swappingWords({diskBytes: 1.2 * GIB, growthBytes: null}),
        swappingWords({diskBytes: 300 * MIB, growthBytes: 0}, [MachineCaption.SWAPPING]),
        swappingWords({diskBytes: null, growthBytes: null}),
    ], [
        [`Swapping: swap on disk grew 12M in the last 10 s, now 1.2G; ${rule}`, RESOURCES_CLICK_LINE],
        [`Swapping: swap on disk 1.2G, not growing; ${rule}`],
        [`Swapping: swap on disk 1.2G, not growing; ${rule}`],
        [`Swapping: swap on disk 300M, not growing; ${rule}`, 'held lit for 10 s after it stops growing',
            RESOURCES_CLICK_LINE],
        ['Swapping: no reading since 14:02'],
    ]);
});

test('cockpitTooltipLines: Offline says what NetworkManager reports and that it lights at none; with no live ' +
    'reading it says so', () =>
    assertEqual([...['full', 'limited', 'portal', 'none', 'unknown'], null].map(connectivity =>
        tooltipLines.captionTooltipLines(CockpitCaption.OFFLINE, captionReadings({connectivity}))), [
        ['Offline: NetworkManager reports full; lights at none'],
        ['Offline: NetworkManager reports limited; lights at none'],
        ['Offline: NetworkManager reports portal; lights at none'],
        ['Offline: NetworkManager reports none; lights at none'],
        ['Offline: NetworkManager reports unknown; lights at none'],
        ['Offline: no reading from NetworkManager'],
    ]));

test('cockpitTooltipLines: Offline lit says last where a click goes: Wi-Fi settings, or Network settings while the ' +
    'uplink is wired; a lit wait or Swapping says Resources; with no app installed to open it, none says a ' +
    'destination', () => {
    const offlineLit = {connectivity: 'none', litCaptions: [CockpitCaption.OFFLINE]};
    const noAppInstalled = {destinationOpenerNameOf: () => null};
    const lastLineOf = (caption, overrides) => tooltipLines.captionTooltipLines(caption, captionReadings(overrides))
        .at(-1);
    assertEqual([
        lastLineOf(CockpitCaption.OFFLINE, {...offlineLit, uplinkKind: 'wifi'}),
        lastLineOf(CockpitCaption.OFFLINE, {...offlineLit, uplinkKind: 'wired'}),
        lastLineOf(CockpitCaption.OFFLINE, {...offlineLit, uplinkKind: null}),
        lastLineOf(CockpitCaption.OFFLINE, {...offlineLit, ...noAppInstalled}),
        lastLineOf(MachineCaption.SWAPPING, {
            swapOnDisk: {diskBytes: GIB, growthBytes: 12 * MIB}, litCaptions: [MachineCaption.SWAPPING],
            ...noAppInstalled,
        }),
        lastLineOf(MachineCaption.CPU_WAIT, {
            pressureAvg10: {cpu: 40, memory: 0, io: 0}, litCaptions: [MachineCaption.CPU_WAIT], ...noAppInstalled,
        }),
    ], [
        '↗ Wi-Fi settings', '↗ Network settings', '↗ Wi-Fi settings',
        'Offline: NetworkManager reports none; lights at none',
        'Swapping: swap on disk grew 12M in the last 10 s, now 1.0G; lights while it grows 1M or more in 10 s',
        'CPU wait: stalled 40% of the last 10 s; lights from 25%',
    ]);
});

test('cockpitTooltipLines: Mount names each mount whose size query failed or did not answer, at most ' +
    'MOUNT_TOOLTIP_LIMIT, and its rule; an automount point is no fault; with none, and with no live reading, it ' +
    'says so', () => {
    const faultedMount = (mountPoint, noSizesReason = 'no-answer') =>
        ({mountPoint, noSizesReason, filesystemType: 'nfs4'});
    const mountWords = mountRows => tooltipLines.captionTooltipLines(CockpitCaption.MOUNT,
        captionReadings({mountRows}));
    const sixFaulted = ['/mnt/a', '/mnt/b', '/mnt/c', '/mnt/d', '/mnt/e', '/mnt/f'].map((mountPoint, index) =>
        faultedMount(mountPoint, index === 1 ? 'query-failed' : 'no-answer'));
    assertEqual([
        tooltipLines.MOUNT_TOOLTIP_LIMIT,
        mountWords([{mountPoint: '/', noSizesReason: null, filesystemType: 'ext4'}]),
        mountWords([faultedMount('/mnt/share'), {...faultedMount('/net'), filesystemType: 'autofs'}]),
        mountWords(sixFaulted),
        mountWords(null),
    ], [
        5,
        ['Mount: every mount answered; lights while one does not'],
        ['/mnt/share did not answer', 'Mount: lights while a mount does not answer'],
        ['/mnt/a did not answer', '/mnt/b did not answer', '/mnt/c did not answer', '/mnt/d did not answer',
            '/mnt/e did not answer', '+1 more', 'Mount: lights while a mount does not answer'],
        ['Mount: no reading'],
    ]);
});

test('cockpitTooltipLines: Machine stale and Agents stale say which source stopped and since when, or that the ' +
    'cockpit service is gone; unlit, what lights them', () =>
    assertEqual([
        tooltipLines.captionTooltipLines(MachineCaption.MACHINE_STALE, captionReadings({
            litCaptions: [MachineCaption.MACHINE_STALE], staleSourceIds: ['sampler', 'network'],
        })),
        tooltipLines.captionTooltipLines(MachineCaption.MACHINE_STALE, captionReadings({
            litCaptions: [MachineCaption.MACHINE_STALE], staleSourceIds: ['network', 'mounts'],
            isCockpitServiceGone: true,
        })),
        tooltipLines.captionTooltipLines(MachineCaption.MACHINE_STALE, captionReadings()),
        tooltipLines.captionTooltipLines(CockpitCaption.AGENTS_STALE, captionReadings({
            litCaptions: [CockpitCaption.AGENTS_STALE], staleSourceIds: ['sessions'],
            lastAnswerClockLabelBySourceId: {sampler: null, sessions: null, network: null, mounts: null},
        })),
        tooltipLines.captionTooltipLines(CockpitCaption.AGENTS_STALE, captionReadings()),
    ], [
        ['Machine stale: no sample since 14:02; no network reading since 14:00'],
        ['Machine stale: the cockpit service is gone'],
        ['Machine stale: lights when the sampler, the network source or the mounts source stops answering'],
        ['Agents stale: no sessions'],
        ['Agents stale: lights when the sessions source stops answering'],
    ]));

test('cockpitTooltipLines: a plate\'s one Stale speaks only for the sources its group draws: one half, or both', () => {
    const plateStaleWords = (standsForSourceIds, readings) => tooltipLines.plateCaptionTooltipLines(
        PlateCaption.STALE, captionReadings(readings), standsForSourceIds);
    assertEqual([
        plateStaleWords(['sampler'], {staleSourceIds: ['sampler', 'network']}),
        plateStaleWords(['network', 'mounts'], {staleSourceIds: ['sampler']}),
        plateStaleWords(['sampler', 'sessions', 'network', 'mounts'], {staleSourceIds: ['sessions']}),
    ], [
        ['Machine stale: no sample since 14:02'],
        ['Machine stale: lights when the network source or the mounts source stops answering'],
        ['Machine stale: lights when the sampler, the network source or the mounts source stops answering',
            'Agents stale: no sessions since 14:01'],
    ]);
});

test('cockpitTooltipLines: a plate\'s other captions say what the list\'s say, and a caption with no words of its ' +
    'own (a group\'s, or an id it does not know) has no tooltip', () => {
    const readings = captionReadings({pressureAvg10: {cpu: 40, memory: 0, io: 0}});
    assertEqual([
        tooltipLines.plateCaptionTooltipLines(PlateCaption.CPU_WAIT, readings, ['sampler']),
        tooltipLines.captionTooltipLines('MACHINE', readings),
        tooltipLines.plateCaptionTooltipLines('AGENTS', readings, ['sessions']),
    ], [['CPU wait: stalled 40% of the last 10 s; lights from 25%'], null, null]);
});

test('cockpitTooltipLines: a trace lane says its five-minute peak and how long ago, the newest of equal peaks, over ' +
    'a gap; at the newest sample it says now; with no reading, so', () => {
    const cpuWords = values => tooltipLines.laneTooltipLines(MonitorLane.CPU, {values});
    assertEqual([
        cpuWords(historyOf(FULL_HISTORY_SAMPLES, {10: 0.43, 100: 0.43, 120: null})),
        cpuWords(historyOf(FULL_HISTORY_SAMPLES, {149: 0.9})),
        cpuWords(historyOf(3, {0: 0.5})),
        cpuWords(Array(FULL_HISTORY_SAMPLES).fill(null)),
        cpuWords([]),
    ], [
        ['CPU: peak 43%, 1m ago'],
        ['CPU: peak 90%, now'],
        ['CPU: peak 50%, 4s ago'],
        ['CPU: no reading in the last 5 min'],
        ['CPU: no reading in the last 5 min'],
    ]);
});

test('cockpitTooltipLines: memory\'s peak is in GiB of the memory installed, or a share where that is not known', () =>
    assertEqual([
        tooltipLines.laneTooltipLines(MonitorLane.MEMORY,
            {values: historyOf(FULL_HISTORY_SAMPLES, {30: 0.5}), memoryTotalBytes: 32 * GIB}),
        tooltipLines.laneTooltipLines(MonitorLane.MEMORY,
            {values: historyOf(FULL_HISTORY_SAMPLES, {30: 0.5}), memoryTotalBytes: null}),
    ], [['Memory: peak 16.0 GiB, 3m ago'], ['Memory: peak 50%, 3m ago']]));

test('cockpitTooltipLines: each pressure strip says its peak by its caption\'s name, or that nothing stalled; the ' +
    'agents strip the most sessions working, over cells of 10 s, or none', () => {
    const agentsCells = workingCounts => workingCounts.map(workingCount => ({workingCount, capState: 'none'}));
    assertEqual([
        tooltipLines.laneTooltipLines(MonitorLane.CPU_WAIT, {values: historyOf(FULL_HISTORY_SAMPLES, {129: 31})}),
        tooltipLines.laneTooltipLines(MonitorLane.MEM_WAIT, {values: historyOf(FULL_HISTORY_SAMPLES, {})}),
        tooltipLines.laneTooltipLines(MonitorLane.IO_WAIT, {values: [null, 7.5]}),
        tooltipLines.laneTooltipLines(MonitorLane.AGENTS, {values: agentsCells([1, 4, 2, null])}),
        tooltipLines.laneTooltipLines(MonitorLane.AGENTS, {values: agentsCells([0, 0, null])}),
        tooltipLines.laneTooltipLines(MonitorLane.AGENTS, {values: agentsCells([null, null])}),
    ], [
        ['CPU wait: peak 31%, 40s ago'],
        ['Mem wait: no stall in the last 5 min'],
        ['IO wait: peak 8%, now'],
        ['Agents: most working 4, 20s ago'],
        ['Agents: none working in the last 5 min'],
        ['Agents: no reading in the last 5 min'],
    ]);
});

test('cockpitTooltipLines: on its part of the now column a lane\'s short forms in full lead, from the snapshot the ' +
    'part is drawn from, then its peak, then where a click goes; while the sampler is silent there are none', () => {
    const snapshot = {
        cpuBusyPercent: 37, cpuClusters: {performancePercent: 58, efficiencyPercent: 12},
        memory: {usedBytes: 24.1 * GIB, totalBytes: 30.3 * GIB},
        swap: {zramUsedBytes: 1.6 * GIB, zramRamBytes: 0.4 * GIB, diskBytes: 0},
    };
    const memoryWords = isLive => tooltipLines.laneTooltipLines(MonitorLane.MEMORY, {
        values: historyOf(FULL_HISTORY_SAMPLES, {147: 24.1 / 30.3}), memoryTotalBytes: 30.3 * GIB, isLive,
        lastGoodClockLabel: '14:02', isActivatable: true, snapshot,
    });
    assertEqual({
        live: memoryWords(true),
        silent: memoryWords(false),
        cpuWithNoClick: tooltipLines.laneTooltipLines(MonitorLane.CPU, {values: [0.37], snapshot}),
    }, {
        live: [
            '24.1 GiB used of 30.3', '1.6 GiB swapped, held in 0.4 GiB of memory', 'Memory: peak 24.1 GiB, 4s ago',
            RESOURCES_CLICK_LINE,
        ],
        silent: ['Memory: no data since 14:02', RESOURCES_CLICK_LINE],
        cpuWithNoClick: ['37% busy', 'performance cores 58%, efficiency cores 12%', 'CPU: peak 37%, now'],
    });
});

test('cockpitTooltipLines: a lane id it does not know has no tooltip', () =>
    assertEqual(tooltipLines.laneTooltipLines('swap', {values: [1]}), null));

test('cockpitTooltipLines: while the sampler is silent a lane says since when it has had no data, as its tile does, ' +
    'never a peak and an age: no data pushes one gap and then nothing, so its slots no longer count time', () => {
    const lanes = Object.values(MonitorLane);
    const silentLines = lastGoodClockLabel => lanes.map(lane => tooltipLines.laneTooltipLines(lane, {
        values: lane === MonitorLane.AGENTS ? [{workingCount: 3}, null] : [0.43, null],
        memoryTotalBytes: 8 * 1024 ** 3, isLive: false, lastGoodClockLabel,
    }));
    assertEqual({
        sinceTheLastGoodSample: silentLines('14:02'),
        neverHadOne: silentLines(null),
        live: tooltipLines.laneTooltipLines(MonitorLane.CPU, {
            values: [0.43, null], isLive: true, lastGoodClockLabel: '14:02',
        }),
    }, {
        sinceTheLastGoodSample: [
            ['CPU: no data since 14:02'], ['Memory: no data since 14:02'], ['CPU wait: no data since 14:02'],
            ['Mem wait: no data since 14:02'], ['IO wait: no data since 14:02'], ['Agents: no data since 14:02'],
        ],
        neverHadOne: [
            ['CPU: no data'], ['Memory: no data'], ['CPU wait: no data'], ['Mem wait: no data'], ['IO wait: no data'],
            ['Agents: no data'],
        ],
        live: ['CPU: peak 43%, 2s ago'],
    });
});

test('cockpitTooltipLines: "+N more" names the sessions it stands for in the order given, at most ' +
    'MORE_TOOLTIP_NAME_LIMIT, then counts the rest', () => {
    const limit = tooltipLines.MORE_TOOLTIP_NAME_LIMIT;
    const hiddenRows = Array.from({length: limit + 3}, (_, index) => sessionRow(`s${index}`, 'idle'));
    const lines = tooltipLines.moreLineTooltipLines(hiddenRows);
    assertEqual({
        limit, lineCount: lines.length, first: lines[0], lastNamed: lines.at(-2), last: lines.at(-1),
        twoRows: tooltipLines.moreLineTooltipLines(hiddenRows.slice(0, 2)),
    }, {
        limit: 20, lineCount: 21, first: 's0 · pane p1', lastNamed: 's19 · pane p1', last: 'and 3 more',
        twoRows: ['s0 · pane p1', 's1 · pane p1'],
    });
});

test('cockpitTooltipLines: a session waiting on you by need_since alone says so in its own tooltip, whatever ' +
    'herdr\'s state, with its wait read from need_since, and without its ask', () => {
    const lines = tooltipLines.sessionTooltipLines(sessionRow('api', 'idle', {idleSeconds: 7200,
        isWaitingOnYou: true, waitedSeconds: 750, ask: 'Pick A or B.'}));
    assertEqual({stateLine: lines[1], isAskShown: lines.some(line => line.includes('Pick A or B.'))},
        {stateLine: 'waiting on you, 12m', isAskShown: false});
});

test('cockpitTooltipLines: a waiting session\'s own tooltip says what Claude Code says it waits for, with or without ' +
    'its wait; a session waiting on nobody never does', () => {
    const stateLineOf = facts => tooltipLines.sessionTooltipLines(sessionRow('api', 'idle',
        {idleSeconds: null, waitedSeconds: null, ask: null, waitingFor: 'permission prompt', ...facts}))[1];
    assertEqual([stateLineOf({isWaitingOnYou: true, waitedSeconds: 750}), stateLineOf({isWaitingOnYou: true}),
        stateLineOf({isWaitingOnYou: false, idleSeconds: 750})],
    ['waiting on you, 12m: permission prompt', 'waiting on you: permission prompt', 'idle, idle 12m']);
});

test('cockpitTooltipLines: a lit "N waiting on you" says what Claude Code says a session waits for where the session ' +
    'has no ask, and its ask where it has both', () => {
    const waiting = {isWaitingOnYou: true, waitedSeconds: 900, waitingFor: 'input needed'};
    assertEqual(tooltipLines.waitingSessionsTooltipLines([
        sessionRow('asks', 'idle', {...waiting, ask: 'Ship it?'}),
        sessionRow('silent', 'idle', {...waiting, waitedSeconds: 60, ask: null}),
    ]).slice(0, 2), ['asks · pane p1, 15m: Ship it?', 'silent · pane p1, 1m: input needed']);
});

test('cockpitTooltipLines: a lit "N waiting on you" lists the sessions waiting by either half, the longest wait ' +
    'first, each name and wait followed by its ask where it has one', () =>
    assertEqual(tooltipLines.waitingSessionsTooltipLines([
        sessionRow('quiet', 'idle', {idleSeconds: 9000, isWaitingOnYou: false, waitedSeconds: null, ask: null}),
        sessionRow('dialog', 'blocked', {idleSeconds: 600, paneId: 'p7', isWaitingOnYou: true, waitedSeconds: null,
            ask: null}),
        sessionRow('no-age', 'done', {idleSeconds: null, isWaitingOnYou: true, waitedSeconds: null,
            ask: 'Ship it?'}),
        sessionRow('asked', 'idle', {idleSeconds: 30, isWaitingOnYou: true, waitedSeconds: 900,
            ask: 'Pick A or B?'}),
    ]), ['asked · pane p1, 15m: Pick A or B?', 'dialog · pane p7, 10m', 'no-age · pane p1: Ship it?',
        CLICK_LINE]));
