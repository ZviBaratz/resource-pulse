// lib/plotMoment.js: the moment under the pointer on the monitor tile's plots. The pointer's slot in the traces as last
// drawn, its age with the traces' lag, what each lane read at that age, read from the histories themselves, and the
// four chips' words, each piece in its tone.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as plotMoment from '../extensions/resource-pulse@zvibaratz.github.io/lib/plotMoment.js';
import * as chipMarkup from '../extensions/resource-pulse@zvibaratz.github.io/lib/chipMarkup.js';
import {RingBuffer} from '../extensions/resource-pulse@zvibaratz.github.io/lib/history.js';
import {PressureHistories} from '../extensions/resource-pulse@zvibaratz.github.io/lib/pressureHistories.js';
import {HistoryChangeKind} from '../extensions/resource-pulse@zvibaratz.github.io/lib/pulseSnapshots.js';

const GIB = 1024 ** 3;
/** The plot's slots: one per Sample of five minutes. */
const SLOT_COUNT = 150;
const LAST_SLOT = SLOT_COUNT - 1;
/** A plot 500 px wide, as the wide form's at 760 px. */
const PLOT_WIDTH_PX = 500;
/** The newest Sample's wall clock: 14:02:36 local, on the rows' one fixed zone. */
const NEWEST_SAMPLED_AT_USEC = new Date(2026, 11, 10, 14, 2, 36).getTime() * 1000;

/**
 * A full history whose value at each index is given.
 *
 * @param {function(number): (number|null)} valueAt - The value at an index, oldest first.
 * @param {number} [length] - How many slots it holds.
 * @returns {Array<number|null>} The history, oldest first.
 */
function historyOf(valueAt, length = SLOT_COUNT) {
    return Array.from({length}, (_unused, index) => valueAt(index));
}

/** CPU: index i holds (i mod 100) %, so the oldest reads 0 %, the newest 49 %. */
const CPU_VALUES = historyOf(index => (index % 100) / 100);
/** Memory: half of 32 GiB throughout, a quarter at the newest. */
const MEMORY_VALUES = historyOf(index => (index === LAST_SLOT ? 0.25 : 0.5));
/** The pressure strips: cpu 32 %, memory 2 %, io 13 % throughout, io 40 % at the newest. */
const PRESSURE_VALUES = {
    cpu: historyOf(() => 32), memory: historyOf(() => 2), io: historyOf(index => (index === LAST_SLOT ? 40 : 13)),
};
/** The agents track's thirty cells: cell i had i working, the newest none known. */
const AGENTS_CELLS = Array.from({length: 30}, (_unused, cellIndex) =>
    ({workingCount: cellIndex === 29 ? null : cellIndex, capState: 'none'}));

/**
 * A ring holding a history, as the pulse client's.
 *
 * @param {Array<number|null>} values - The history, oldest first.
 * @returns {RingBuffer} The ring.
 */
function ringOf(values) {
    const ring = new RingBuffer(SLOT_COUNT);
    values.forEach(value => ring.push(value));
    return ring;
}

/**
 * The client's pressure histories, published, holding the given histories, as a state gives them.
 *
 * @param {{cpu: Array<number|null>, memory: Array<number|null>, io: Array<number|null>}} values - Each history.
 * @returns {PressureHistories} The histories.
 */
function pressureHistoriesOf(values) {
    const pressureHistories = new PressureHistories(SLOT_COUNT);
    pressureHistories.replaceFromState(values);
    return pressureHistories;
}

/**
 * A chip's pieces as the words they make.
 *
 * @param {Array<{text: string, tone: string}>|null} pieces - The pieces; null for no chip.
 * @returns {string|null} Their words; null for no chip.
 */
function wordsOf(pieces) {
    return pieces === null ? null : pieces.map(({text}) => text).join('');
}

/**
 * The readings at a slot of a live wide form with every lane, the given fields changed, each chip's pieces in tones.
 *
 * @param {object} changes - What differs: values as histories' contents (cpuValues, memoryValues, pressureValues,
 *     null for no pressure history) or anything plotMomentReadings takes.
 * @returns {object} plotMomentReadings' answer.
 */
function tonedReadingsAt({cpuValues = CPU_VALUES, memoryValues = MEMORY_VALUES, pressureValues = PRESSURE_VALUES,
    ...changes}) {
    return plotMoment.plotMomentReadings({
        slot: LAST_SLOT, traceLagSlotCount: 0, isLive: true, lastGoodClockLabel: '14:02',
        newestSampledAtUsec: NEWEST_SAMPLED_AT_USEC, cpuHistory: ringOf(cpuValues), memoryHistory: ringOf(memoryValues),
        memoryTotalBytes: 32 * GIB,
        pressureHistories: pressureValues === null ? null : pressureHistoriesOf(pressureValues),
        agentsCells: AGENTS_CELLS, isActivatable: true, ...changes,
    });
}

/**
 * The readings at a slot, as tonedReadingsAt gives them, with each chip as its words.
 *
 * @param {object} changes - What differs (tonedReadingsAt).
 * @returns {object} The readings: each lane's {text, fraction}, the strips' and the time chip's words.
 */
function readingsAt(changes) {
    const {isLineShown, cpu, memory, strips, time} = tonedReadingsAt(changes);
    const laneWords = lane => (lane === null ? null : {text: wordsOf(lane.pieces), fraction: lane.fraction});
    return {isLineShown, cpu: laneWords(cpu), memory: laneWords(memory), strips: wordsOf(strips), time: wordsOf(time)};
}

test('plotMoment: the pointer\'s slot is its share of the plot\'s width over the 150 slots, rounded, as the traces ' +
    'place a slot (slot / 149 of the width): the left edge slot 0, the right edge 149, a pointer past either edge ' +
    'clamped to it; a plot with no width, or a pointer that cannot be read, points at none', () =>
    assertEqual([0, 1.6, 1.7, 250, 498.4, 500, 600, -3, Number.NaN].map(pointerXPx =>
        plotMoment.plotMomentSlot(pointerXPx, PLOT_WIDTH_PX)).concat(
        [plotMoment.plotMomentSlot(10, 0), plotMoment.plotMomentSlot(10, Number.NaN)]),
    [0, 0, 1, 75, 149, 149, 149, 0, null, null, null]));

test('plotMoment: the slot read from where the layout places the plot (plotMomentSlotAt) takes the pointer\'s x in ' +
    'the tile\'s parent less the tile\'s place and the plot\'s left: both edges of the plot are on it, a pixel past ' +
    'either is off it and points at none, as does a pointer that cannot be read or a plot with no width', () => {
    const TILE_LEFT_PX = 40;
    const PLOT_LEFT_PX = 12;
    const plotStartInParentPx = TILE_LEFT_PX + PLOT_LEFT_PX;
    const slotAt = (pointerXInParentPx, plotWidthPx = PLOT_WIDTH_PX) => plotMoment.plotMomentSlotAt({
        pointerXInParentPx, tileLeftPx: TILE_LEFT_PX, plotLeftPx: PLOT_LEFT_PX, plotWidthPx,
    });
    assertEqual([0, 250, 500, -1, 501].map(pointerXPx => slotAt(plotStartInParentPx + pointerXPx)).concat(
        [slotAt(Number.NaN), slotAt(plotStartInParentPx, 0)]),
    [0, 75, 149, null, null, null, null]);
});

test('plotMoment: the left edge (slot 0) reads the oldest Sample of a full history in every lane, and the time chip ' +
    'says how long ago and when: 4m 58s ago at 13:57:38', () => {
    const readings = readingsAt({slot: 0});
    assertEqual({
        cpu: readings.cpu, memory: readings.memory, strips: readings.strips, time: readings.time,
        isLineShown: readings.isLineShown,
    }, {
        cpu: {text: '0%', fraction: 0}, memory: {text: '16.0 GiB', fraction: 0.5},
        strips: 'cpu 32%  mem 2%  io 13%  ·  0 working', time: '4m 58s ago · 13:57:38  ↗ Resources',
        isLineShown: true,
    });
});

test('plotMoment: the right edge (slot 149) reads the newest Sample, 0s ago on the time chip; the agents cell that ' +
    'holds it knows no count, so the strips\' chip names no agents', () =>
    assertEqual(readingsAt({slot: LAST_SLOT}), {
        isLineShown: true,
        cpu: {text: '49%', fraction: 0.49}, memory: {text: '8.0 GiB', fraction: 0.25},
        strips: 'cpu 32%  mem 2%  io 40%', time: '0s ago · 14:02:36  ↗ Resources',
    }));

test('plotMoment: a gap keeps the line, has no dot (no fraction) and says "no reading" in the chip of each lane ' +
    'without a reading; the agents may still have one', () => {
    const gapAt = index => values => values.map((value, valueIndex) => (valueIndex === index ? null : value));
    const gapAt74 = gapAt(74);
    const readings = readingsAt({
        slot: 74, cpuValues: gapAt74(CPU_VALUES), memoryValues: gapAt74(MEMORY_VALUES),
        pressureValues: {
            cpu: gapAt74(PRESSURE_VALUES.cpu), memory: gapAt74(PRESSURE_VALUES.memory), io: gapAt74(PRESSURE_VALUES.io),
        },
    });
    assertEqual(readings, {
        isLineShown: true,
        cpu: {text: 'no reading', fraction: null}, memory: {text: 'no reading', fraction: null},
        strips: 'no reading  ·  14 working', time: '2m 30s ago · 14:00:06  ↗ Resources',
    });
});

test('plotMoment: one strip without a reading is a dash among the others\' percentages', () =>
    assertEqual(readingsAt({
        slot: 10, pressureValues: {...PRESSURE_VALUES, cpu: historyOf(() => null)},
    }).strips, 'cpu —  mem 2%  io 13%  ·  2 working'));

test('plotMoment: a moment before the first recorded slot reads no lane: a short history stands at the plot\'s right ' +
    'end, so slot 109 is one older than its oldest of 40, and slot 110 is its oldest', () => {
    const shortCpu = CPU_VALUES.slice(-40);
    const shortMemory = MEMORY_VALUES.slice(-40);
    const shortPressure = {
        cpu: PRESSURE_VALUES.cpu.slice(-40), memory: PRESSURE_VALUES.memory.slice(-40),
        io: PRESSURE_VALUES.io.slice(-40),
    };
    const atSlot = slot => readingsAt({
        slot, cpuValues: shortCpu, memoryValues: shortMemory, pressureValues: shortPressure,
        agentsCells: AGENTS_CELLS.map((cell, cellIndex) => (cellIndex < 22 ? {workingCount: null, capState: 'none'}
            : cell)),
    });
    const [before, oldest] = [atSlot(109), atSlot(110)];
    assertEqual({
        before: [before.cpu, before.memory, before.strips, before.isLineShown],
        oldest: [oldest.cpu, oldest.memory, oldest.strips],
    }, {
        before: [{text: 'no reading', fraction: null}, {text: 'no reading', fraction: null}, 'no reading', true],
        oldest: [
            {text: '10%', fraction: 0.1}, {text: '16.0 GiB', fraction: 0.5}, 'cpu 32%  mem 2%  io 13%  ·  22 working',
        ],
    });
});

test('plotMoment: while the sampler is silent there is no line, no dot and no lane chip; the time chip alone says ' +
    'since when it has had no data, or that it has none', () =>
    assertEqual([readingsAt({isLive: false, slot: 40}), readingsAt({isLive: false, lastGoodClockLabel: null})], [
        {isLineShown: false, cpu: null, memory: null, strips: null, time: 'no data since 14:02'},
        {isLineShown: false, cpu: null, memory: null, strips: null, time: 'no data'},
    ]));

test('plotMoment: the trace lag: while the traces skip a repaint they stand the appended slots behind the histories, ' +
    'so the moment is that much older in every lane: slot 149 with one slot appended reads the newest Sample drawn',
() => {
    const lagged = readingsAt({slot: LAST_SLOT, traceLagSlotCount: 1});
    const laggedByGaps = readingsAt({slot: 140, traceLagSlotCount: 3});
    assertEqual({
        lagged: [lagged.cpu, lagged.memory, lagged.strips, lagged.time],
        laggedByGaps: [laggedByGaps.cpu.text, laggedByGaps.time],
        ages: [[LAST_SLOT, 0], [LAST_SLOT, 1], [140, 3], [0, 2]]
            .map(([slot, lag]) => plotMoment.plotMomentAgeSlots(slot, lag)),
    }, {
        lagged: [{text: '48%', fraction: 0.48}, {text: '16.0 GiB', fraction: 0.5}, 'cpu 32%  mem 2%  io 13%',
            '2s ago · 14:02:34  ↗ Resources'],
        laggedByGaps: ['37%', '24s ago · 14:02:12  ↗ Resources'],
        ages: [0, 1, 12, 151],
    });
});

test('plotMoment: the left edge while the traces lag a repaint: a history that has dropped the Samples drawn there ' +
    'since moves the moment right to the oldest Sample still held, line and all; over the plot left of the trace as ' +
    'drawn, as while a history first fills, the moment stays and reads none', () => {
    const longRunning = {cpuValues: [0.9, ...CPU_VALUES], memoryValues: [0.9, ...MEMORY_VALUES]};
    const droppedLagged = tonedReadingsAt({slot: 0, traceLagSlotCount: 1, ...longRunning});
    const justFilledLagged = tonedReadingsAt({slot: 0, traceLagSlotCount: 1});
    const shortHistory = historyOf(index => index / 200, 100);
    const shortLagged = tonedReadingsAt({slot: 0, traceLagSlotCount: 1, cpuValues: shortHistory,
        memoryValues: shortHistory});
    assertEqual({
        droppedLagged: [droppedLagged.slot, wordsOf(droppedLagged.cpu.pieces), wordsOf(droppedLagged.time)],
        justFilledLagged: [justFilledLagged.slot, justFilledLagged.cpu.fraction, justFilledLagged.memory.fraction],
        shortLagged: [shortLagged.slot, shortLagged.cpu.fraction],
        heldSlots: [[0, 1, 1000], [0, 3, 1000], [5, 3, 1000], [LAST_SLOT, 1, 1000], [0, 1, 150], [1, 1, 150],
            [1, 2, 151], [0, 1, 100], [0, 0, 1000]]
            .map(([slot, lag, pushCount]) => plotMoment.heldPlotMomentSlot(slot, lag, pushCount)),
    }, {
        droppedLagged: [1, '0%', '4m 58s ago · 13:57:38  ↗ Resources'],
        justFilledLagged: [0, null, null],
        shortLagged: [0, null],
        heldSlots: [1, 3, 5, LAST_SLOT, 0, 1, 2, 0, 0],
    });
});

test('plotMoment: the medium and small forms have no agents lane, so the strips\' chip has the strips alone; without ' +
    'a pressure history the strips have no room, so the chip has the agents alone ("no reading" where their cell ' +
    'knows no count), and with neither there is no strips\' chip', () => {
    const withoutAgents = readingsAt({slot: 20, agentsCells: null});
    const agentsAlone = readingsAt({slot: 20, pressureValues: null});
    const agentsAloneWithoutCount = readingsAt({slot: LAST_SLOT, pressureValues: null});
    const neither = readingsAt({slot: 20, pressureValues: null, agentsCells: null});
    assertEqual([withoutAgents.strips, agentsAlone.strips, agentsAloneWithoutCount.strips, neither.strips,
        neither.cpu.text], ['cpu 32%  mem 2%  io 13%', '4 working', 'no reading', null, '20%']);
});

test('plotMoment: the agents cell holding a moment groups five slots from the newest: slots 145 to 149 are the last ' +
    'cell, 144 the one before; a moment older than the track reads none', () =>
    assertEqual([0, 4, 5, 149, 150].map(ageSlots => {
        const cell = plotMoment.agentsCellAtAge(AGENTS_CELLS, ageSlots);
        return cell === null ? 'no cell' : cell.workingCount;
    }), [null, null, 28, 0, 'no cell']));

test('plotMoment: the time chip\'s age in the cockpit\'s way of writing a duration: seconds under a minute, then ' +
    'minutes and seconds, whole minutes alone', () =>
    assertEqual([0, 1, 29, 30, 57, 60, 149, 150].map(plotMoment.momentAgeText),
        ['0s ago', '2s ago', '58s ago', '1m ago', '1m 54s ago', '2m ago', '4m 58s ago', '5m ago']));

test('plotMoment: the time chip without the Sample\'s wall clock gives the age alone, and on a tile that takes no ' +
    'click names no destination', () =>
    assertEqual([
        readingsAt({slot: 145, newestSampledAtUsec: null}).time,
        readingsAt({slot: 145, isActivatable: false}).time,
    ], ['8s ago  ↗ Resources', '8s ago · 14:02:28']));

test('plotMoment: memory reads in GiB of the memory installed, or as a share of it where that is not known', () =>
    assertEqual([readingsAt({slot: 3}).memory, readingsAt({slot: 3, memoryTotalBytes: null}).memory],
        [{text: '16.0 GiB', fraction: 0.5}, {text: '50%', fraction: 0.5}]));

test('plotMoment: each chip\'s pieces in their tones: a value in the chip\'s own ink, "no reading", a strip\'s name, ' +
    'a dash, the separators and the clock quiet, and where a click goes in the destination\'s ink', () => {
    const {VALUE, MUTED, DESTINATION} = chipMarkup.ChipTone;
    const piecesOf = pieces => pieces.map(({text, tone}) => [text, tone]);
    const atSlot0 = tonedReadingsAt({slot: 0, pressureValues: {...PRESSURE_VALUES, cpu: historyOf(() => null)}});
    const cpuWithGapAt74 = CPU_VALUES.map((value, index) => (index === 74 ? null : value));
    const atGap = tonedReadingsAt({slot: 74, cpuValues: cpuWithGapAt74});
    assertEqual({
        cpu: piecesOf(atSlot0.cpu.pieces), gap: piecesOf(atGap.cpu.pieces), memory: piecesOf(atSlot0.memory.pieces),
        strips: piecesOf(atSlot0.strips), time: piecesOf(atSlot0.time),
        silent: piecesOf(tonedReadingsAt({isLive: false}).time),
    }, {
        cpu: [['0%', VALUE]], gap: [['no reading', MUTED]], memory: [['16.0 GiB', VALUE]],
        strips: [
            ['cpu ', MUTED], ['—', MUTED], ['  ', MUTED], ['mem ', MUTED], ['2%', VALUE], ['  ', MUTED],
            ['io ', MUTED], ['13%', VALUE], ['  ·  ', MUTED], ['0 working', VALUE],
        ],
        time: [
            ['4m 58s ago', VALUE], [' · ', MUTED], ['13:57:38', MUTED], ['  ', MUTED], ['↗ Resources', DESTINATION],
        ],
        silent: [['no data since 14:02', MUTED]],
    });
});

/**
 * A history change of a Sample that appended the given slots.
 *
 * @param {number|null} appendedSlotCount - Its gaps and its own slot; null for a state's.
 * @param {string} [kind] - A HistoryChangeKind value.
 * @returns {object} The change, a new object each time, as the pulse client makes one for each Sample.
 */
function historyChangeOf(appendedSlotCount, kind = HistoryChangeKind.SAMPLE) {
    return {kind, appendedSlotCount, sampledIntervalCount: null, sampledAtUsec: NEWEST_SAMPLED_AT_USEC};
}

test('plotMoment: the traces\' lag counts the slots appended since they were last drawn: a render that skips the ' +
    'repaint adds its Sample\'s slots once (a render drawn again of the same Sample adds none), a Sample with two ' +
    'missed ticks adds three, a state\'s replacement adds none, and a repaint starts again from 0', () => {
    const lag = new plotMoment.DrawnTraceLag();
    const counts = [lag.slotCount];
    const repainted = historyChangeOf(1);
    lag.tracesRepainted(repainted);
    lag.noteRender(repainted);
    counts.push(lag.slotCount);
    const skipped = historyChangeOf(1);
    lag.noteRender(skipped);
    lag.noteRender(skipped);
    counts.push(lag.slotCount);
    lag.noteRender(historyChangeOf(3));
    counts.push(lag.slotCount);
    lag.noteRender(historyChangeOf(null, HistoryChangeKind.STATE));
    lag.noteRender(null);
    counts.push(lag.slotCount);
    lag.tracesRepainted(historyChangeOf(1));
    counts.push(lag.slotCount);
    assertEqual(counts, [0, 0, 1, 4, 4, 0]);
});
