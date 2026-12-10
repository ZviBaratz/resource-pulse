// The moment under the pointer on the monitor tile's plots: which Sample it points at, what each lane read then, and
// the words of the four chips the moment's line carries. One moment for every lane, so the chips name one time.
//
// - The pointer's slot is its share of the plot's width over the plot's 150 slots, rounded, since the traces stand
//   slot s at s / 149 of the width (traceGraph.js drawTrace); a pointer past either edge is clamped to it.
// - The slot is in the traces as last drawn. They repaint every other Sample (lib/traceRaster.js), so while a repaint
//   was skipped they stand the slots appended since behind the histories (the lag, DrawnTraceLag). A moment's age is
//   its slots from the histories' newest: the slots right of it on the plot, and the lag. So its dot stands on the
//   line as drawn.
// - Every lane reads the Sample of that age: the CPU and memory histories, the three pressure histories, and the
//   agents track's cell that holds its slot (five slots a cell, grouped from the newest, lib/agentsTrack.js). A history
//   shorter than the plot stands at its right end, so a moment older than its oldest Sample reads none; so does a gap.
// - Each lane's chip says what its lane read, or "no reading": CPU's percentage, memory's GiB of the memory installed
//   (a percentage where that is not known), and in "Waiting on"'s row the three strips' percentages and, where the
//   agents track is drawn, how many sessions were working. Without a pressure history the strips have no room, so that
//   chip has the agents alone, or is not shown where the agents track is not drawn either.
// - The time chip says how long ago the moment was and its wall-clock time, the newest Sample's less 2 s a slot (no
//   slot carries a time of its own; the sampler's missed ticks are pushed as gaps, so slots count time while it
//   answers), and, on a tile a click opens, where a click goes.
// - While the sampler is silent its histories no longer count time: there is no line, no dot and no lane chip, and the
//   time chip alone says since when there has been no data, as the tile does.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {
    CARD_HISTORY_SAMPLES, MICROSECONDS_PER_SECOND, SAMPLE_INTERVAL_SECONDS, SECONDS_PER_MINUTE,
} from './constants.js';
import {AGENTS_TRACK_SAMPLES_PER_CELL} from './agentsTrack.js';
import {MonitorLane} from './cockpitTooltipLines.js';
import {formatGibibytes, formatWholePercent, noDataSince} from './format.js';

/** The plot's last slot: the newest Sample's, at its right edge. */
export const PLOT_LAST_SLOT = CARD_HISTORY_SAMPLES - 1;
/** A chip's words for a lane with no reading at the moment: a gap, or a moment older than its history. */
export const NO_READING_TEXT = 'no reading';
/** A strip with no reading among the others' percentages. */
const NO_STRIP_READING_TEXT = '—';
/** Between the strips' readings, and between them and the agents'. */
const STRIP_READING_SEPARATOR = '  ';
const STRIPS_AGENTS_SEPARATOR = '  ·  ';
/** Between the time chip's age and its clock, and before where a click goes. */
const AGE_CLOCK_SEPARATOR = ' · ';
const DESTINATION_SEPARATOR = '  ';
/** Where a click on the monitor goes, as the top bar's "Open Resources" names the system monitor it opens. */
const MONITOR_DESTINATION_TEXT = '↗ Resources';
/** Fractions to percent, for the CPU and memory histories, which hold 0 to 1. */
const PERCENT_PER_FRACTION = 100;
const MILLISECONDS_PER_MICROSECOND = 1 / 1000;
/** A clock's hours, minutes and seconds are written with two digits each. */
const CLOCK_FIELD_DIGITS = 2;

/** Each pressure strip's name in the strips' chip, with the pressure history it reads, in the meters' order. */
const STRIP_NAMES_AND_RESOURCES = Object.freeze([
    Object.freeze({name: 'cpu', resource: 'cpu'}),
    Object.freeze({name: 'mem', resource: 'memory'}),
    Object.freeze({name: 'io', resource: 'io'}),
]);

/** The label rows a lane lights: CPU's, memory's, and "Waiting on"'s for the strips and the agents strip. */
export const PlotMomentRow = Object.freeze({
    CPU: 'cpu',
    MEMORY: 'memory',
    WAITING_ON: 'waitingOn',
});

const ROW_BY_LANE = Object.freeze({
    [MonitorLane.CPU]: PlotMomentRow.CPU,
    [MonitorLane.MEMORY]: PlotMomentRow.MEMORY,
    [MonitorLane.CPU_WAIT]: PlotMomentRow.WAITING_ON,
    [MonitorLane.MEM_WAIT]: PlotMomentRow.WAITING_ON,
    [MonitorLane.IO_WAIT]: PlotMomentRow.WAITING_ON,
    [MonitorLane.AGENTS]: PlotMomentRow.WAITING_ON,
});

/**
 * @typedef {object} PlotMomentLaneReading A traced lane's chip and dot at the moment.
 * @property {string} text - Its chip's words: '68%', '23.7 GiB', or NO_READING_TEXT.
 * @property {number|null} fraction - Its reading as a fraction of the plot's height, where its dot stands; null for
 *     no reading, and no dot.
 */

/**
 * @typedef {object} PlotMomentReadings What the moment shows.
 * @property {boolean} isLineShown - The line and the lanes' chips are drawn: false while the sampler is silent.
 * @property {PlotMomentLaneReading|null} cpu - CPU's chip and dot; null while the sampler is silent.
 * @property {PlotMomentLaneReading|null} memory - Memory's; null while the sampler is silent.
 * @property {string|null} strips - The strips' chip, in "Waiting on"'s row; null while the sampler is silent, or
 *     where neither the strips nor the agents track is drawn.
 * @property {string} time - The time chip, in the axis row.
 */

/**
 * The label row a lane lights while it is pointed at.
 *
 * @param {string} lane - A MonitorLane value.
 * @returns {string|null} A PlotMomentRow value; null for a lane it does not know.
 */
export function plotMomentRowOfLane(lane) {
    return Object.hasOwn(ROW_BY_LANE, lane) ? ROW_BY_LANE[lane] : null;
}

/**
 * The slot under the pointer: its share of the plot's width over the plot's slots, rounded, clamped to the plot.
 *
 * @param {number} pointerXPx - The pointer's x from the plot's left edge.
 * @param {number} plotWidthPx - The plot's width.
 * @returns {number|null} The slot, 0 to PLOT_LAST_SLOT; null for a plot with no width or a pointer that cannot be read.
 */
export function plotMomentSlot(pointerXPx, plotWidthPx) {
    if (!Number.isFinite(pointerXPx) || !Number.isFinite(plotWidthPx) || plotWidthPx <= 0)
        return null;
    const slot = Math.round(pointerXPx / plotWidthPx * PLOT_LAST_SLOT);
    return Math.min(PLOT_LAST_SLOT, Math.max(0, slot));
}

/**
 * A moment's age: its slots from the histories' newest, the slots right of it on the plot and the traces' lag.
 *
 * @param {number} slot - The slot pointed at (plotMomentSlot).
 * @param {number} traceLagSlotCount - The slots appended since the traces were last drawn (DrawnTraceLag).
 * @returns {number} The age, in slots.
 */
export function plotMomentAgeSlots(slot, traceLagSlotCount) {
    return PLOT_LAST_SLOT - slot + traceLagSlotCount;
}

/**
 * A history's reading at an age, counted from its newest Sample.
 *
 * @param {Array<number|null>} values - The history, oldest first.
 * @param {number} ageSlots - The age, in slots.
 * @returns {number|null} The reading; null for a gap, or a moment older than the history.
 */
export function readingAtAge(values, ageSlots) {
    const index = values.length - 1 - ageSlots;
    const value = index >= 0 ? values[index] : null;
    return Number.isFinite(value) ? value : null;
}

/**
 * The agents track's cell that holds the slot of an age: the cells group five slots from the newest, so the last cell
 * holds the plot's last five slots.
 *
 * @param {import('./agentsTrack.js').AgentsCell[]} cells - The track's cells, oldest first, the newest at the plot's
 *     right end.
 * @param {number} ageSlots - The age, in slots.
 * @returns {import('./agentsTrack.js').AgentsCell|null} The cell; null for a moment older than the track.
 */
export function agentsCellAtAge(cells, ageSlots) {
    const slot = PLOT_LAST_SLOT - ageSlots;
    if (slot < 0)
        return null;
    return cells[Math.floor(slot / AGENTS_TRACK_SAMPLES_PER_CELL)] ?? null;
}

/**
 * How long ago a moment was, as the cockpit writes a duration: seconds under a minute, then minutes and seconds,
 * whole minutes alone.
 *
 * @param {number} ageSlots - The age, in slots.
 * @returns {string} '0s ago', '8s ago', '1m 54s ago', '2m ago'.
 */
export function momentAgeText(ageSlots) {
    const ageSeconds = Math.max(0, ageSlots) * SAMPLE_INTERVAL_SECONDS;
    const minutes = Math.floor(ageSeconds / SECONDS_PER_MINUTE);
    const seconds = ageSeconds % SECONDS_PER_MINUTE;
    if (minutes === 0)
        return `${seconds}s ago`;
    return seconds === 0 ? `${minutes}m ago` : `${minutes}m ${seconds}s ago`;
}

/**
 * A moment's wall-clock time, local: the newest Sample's less 2 s a slot.
 *
 * @param {number|null} newestSampledAtUsec - The newest Sample's wall clock, in microseconds; null when not known.
 * @param {number} ageSlots - The moment's age, in slots.
 * @returns {string|null} 'HH:MM:SS'; null where the newest Sample's time is not known.
 */
export function momentClockLabel(newestSampledAtUsec, ageSlots) {
    if (!Number.isFinite(newestSampledAtUsec))
        return null;
    const momentUsec = newestSampledAtUsec - ageSlots * SAMPLE_INTERVAL_SECONDS * MICROSECONDS_PER_SECOND;
    const momentDate = new Date(momentUsec * MILLISECONDS_PER_MICROSECOND);
    return [momentDate.getHours(), momentDate.getMinutes(), momentDate.getSeconds()]
        .map(field => String(field).padStart(CLOCK_FIELD_DIGITS, '0')).join(':');
}

/**
 * A traced lane's chip and dot.
 *
 * @param {number|null} fraction - Its reading, 0 to 1; null for none.
 * @param {function(number): string} textOf - The reading's words.
 * @returns {PlotMomentLaneReading} The chip's words and the dot's fraction.
 */
function laneReading(fraction, textOf) {
    if (fraction === null)
        return {text: NO_READING_TEXT, fraction: null};
    return {text: textOf(fraction), fraction};
}

/**
 * Memory's reading in words: GiB of the memory installed, or a percentage where that is not known.
 *
 * @param {number} usedFraction - Memory in use, 0 to 1.
 * @param {number|null} memoryTotalBytes - The memory installed, or null.
 * @returns {string} '23.7 GiB', or '50%'.
 */
function memoryReadingText(usedFraction, memoryTotalBytes) {
    if (!Number.isFinite(memoryTotalBytes) || memoryTotalBytes <= 0)
        return formatWholePercent(usedFraction * PERCENT_PER_FRACTION);
    const usedGibibytesText = formatGibibytes(usedFraction * memoryTotalBytes);
    return `${usedGibibytesText} GiB`;
}

/**
 * The sessions working at a moment, as the agents track's cell holding it counts them.
 *
 * @param {import('./agentsTrack.js').AgentsCell[]|null} agentsCells - The agents track's cells; null where it is not
 *     drawn.
 * @param {number} ageSlots - The moment's age.
 * @returns {string|null} '9 working'; null where the track is not drawn or its cell knows no count.
 */
function agentsReadingText(agentsCells, ageSlots) {
    const workingCount = agentsCells === null ? null : agentsCellAtAge(agentsCells, ageSlots)?.workingCount ?? null;
    return Number.isInteger(workingCount) ? `${workingCount} working` : null;
}

/**
 * One strip's reading in the strips' chip: its name and its percentage, or a dash for none.
 *
 * @param {{name: string, percent: number|null}} stripReading - The strip's name and its reading.
 * @returns {string} 'cpu 32%', or 'cpu —'.
 */
function stripReadingText({name, percent}) {
    const percentText = percent === null ? NO_STRIP_READING_TEXT : formatWholePercent(percent);
    return `${name} ${percentText}`;
}

/**
 * The strips' chip: each strip's percentage at the moment ('no reading' where none has one), then, where the agents
 * track is drawn and its cell knows a count, how many sessions were working. Without a pressure history the strips
 * have no room, so the chip has the agents alone ('no reading' where their cell knows no count), or is not shown where
 * the agents track is not drawn either.
 *
 * @param {{cpu: Array<number|null>, memory: Array<number|null>, io: Array<number|null>}|null} pressureValues - The
 *     three pressure histories, percents, oldest first; null without a pressure history.
 * @param {import('./agentsTrack.js').AgentsCell[]|null} agentsCells - The agents track's cells; null where it is not
 *     drawn.
 * @param {number} ageSlots - The moment's age.
 * @returns {string|null} 'cpu 32%  mem 2%  io 13%  ·  9 working', 'no reading  ·  9 working', '9 working'; null for
 *     no chip.
 */
function stripsChipText(pressureValues, agentsCells, ageSlots) {
    const agentsText = agentsReadingText(agentsCells, ageSlots);
    if (pressureValues === null)
        return agentsCells === null ? null : agentsText ?? NO_READING_TEXT;
    const stripReadings = STRIP_NAMES_AND_RESOURCES.map(({name, resource}) =>
        ({name, percent: readingAtAge(pressureValues[resource] ?? [], ageSlots)}));
    const hasStripReading = stripReadings.some(({percent}) => percent !== null);
    const stripsText = hasStripReading
        ? stripReadings.map(stripReadingText).join(STRIP_READING_SEPARATOR)
        : NO_READING_TEXT;
    return agentsText === null ? stripsText : `${stripsText}${STRIPS_AGENTS_SEPARATOR}${agentsText}`;
}

/**
 * The time chip while the sampler answers: how long ago the moment was, its clock where the newest Sample's is known,
 * and where a click goes on a tile a click opens.
 *
 * @param {number} ageSlots - The moment's age.
 * @param {number|null} newestSampledAtUsec - The newest Sample's wall clock, in microseconds; null when not known.
 * @param {boolean} isActivatable - A click on the tile opens the system monitor.
 * @returns {string} '1m 54s ago · 14:00:42  ↗ Resources'.
 */
function timeChipText(ageSlots, newestSampledAtUsec, isActivatable) {
    const clockLabel = momentClockLabel(newestSampledAtUsec, ageSlots);
    const ageText = momentAgeText(ageSlots);
    const whenText = clockLabel === null ? ageText : `${ageText}${AGE_CLOCK_SEPARATOR}${clockLabel}`;
    return isActivatable ? `${whenText}${DESTINATION_SEPARATOR}${MONITOR_DESTINATION_TEXT}` : whenText;
}

/**
 * What the moment under the pointer shows: whether its line is drawn, each traced lane's chip and dot, the strips'
 * chip and the time chip, all at the one moment the slot and the traces' lag name.
 *
 * @param {object} moment - The moment and what the tile draws now.
 * @param {number} moment.slot - The slot pointed at (plotMomentSlot).
 * @param {number} moment.traceLagSlotCount - The slots appended since the traces were last drawn (DrawnTraceLag).
 * @param {boolean} moment.isLive - The pulse client draws Samples now (pulseClient.js isLive).
 * @param {string|null} moment.lastGoodClockLabel - 'HH:MM' of the last Sample with data; null for none.
 * @param {number|null} moment.newestSampledAtUsec - The newest Sample's wall clock, in microseconds; null when not
 *     known.
 * @param {Array<number|null>} moment.cpuValues - The CPU history, fractions, oldest first.
 * @param {Array<number|null>} moment.memoryValues - The memory history, fractions, oldest first.
 * @param {number|null} moment.memoryTotalBytes - The memory installed; null when not known.
 * @param {{cpu: Array<number|null>, memory: Array<number|null>, io: Array<number|null>}|null} moment.pressureValues -
 *     The pressure histories, percents, oldest first; null where the strips have no room (no pressure history).
 * @param {import('./agentsTrack.js').AgentsCell[]|null} moment.agentsCells - The agents track's cells as last drawn;
 *     null where the track is not drawn (the medium and small forms, or no sessions card).
 * @param {boolean} moment.isActivatable - A click on the tile opens the system monitor.
 * @returns {PlotMomentReadings} What it shows.
 */
export function plotMomentReadings({
    slot, traceLagSlotCount, isLive, lastGoodClockLabel, newestSampledAtUsec, cpuValues, memoryValues,
    memoryTotalBytes, pressureValues, agentsCells, isActivatable,
}) {
    if (!isLive)
        return {isLineShown: false, cpu: null, memory: null, strips: null, time: noDataSince(lastGoodClockLabel)};
    const ageSlots = plotMomentAgeSlots(slot, traceLagSlotCount);
    return {
        isLineShown: true,
        cpu: laneReading(readingAtAge(cpuValues, ageSlots),
            fraction => formatWholePercent(fraction * PERCENT_PER_FRACTION)),
        memory: laneReading(readingAtAge(memoryValues, ageSlots),
            fraction => memoryReadingText(fraction, memoryTotalBytes)),
        strips: stripsChipText(pressureValues, agentsCells, ageSlots),
        time: timeChipText(ageSlots, newestSampledAtUsec, isActivatable),
    };
}

/**
 * How far the traces as last drawn stand behind the histories: the slots appended since they were last drawn. Told
 * of each repaint and each render with the pulse client's newest history change (pulseClient.js newestHistoryChange),
 * it counts each change's slots once, so a render drawn again of the same Sample adds none. A state's replacement
 * counts none: a render with a state's fresh histories repaints the traces.
 */
export class DrawnTraceLag {
    constructor() {
        /** The slots appended since the traces were last drawn. */
        this._slotCount = 0;
        /** The newest history change counted, or drawn at the last repaint; null before either. */
        this._countedHistoryChange = null;
    }

    /** @returns {number} The slots appended since the traces were last drawn: 0 while they are not behind. */
    get slotCount() {
        return this._slotCount;
    }

    /**
     * Notes a repaint of the traces, which draws the histories as they stand: they are behind by nothing.
     *
     * @param {import('./pulseSnapshots.js').HistoryChange|null} historyChange - The newest history change now.
     * @returns {void}
     */
    tracesRepainted(historyChange) {
        this._slotCount = 0;
        this._countedHistoryChange = historyChange;
    }

    /**
     * Notes a render, after its repaint where it made one: a history change not counted yet adds its slots.
     *
     * @param {import('./pulseSnapshots.js').HistoryChange|null} historyChange - The newest history change now.
     * @returns {void}
     */
    noteRender(historyChange) {
        if (historyChange === this._countedHistoryChange)
            return;
        this._countedHistoryChange = historyChange;
        const appendedSlotCount = historyChange?.appendedSlotCount;
        if (Number.isInteger(appendedSlotCount) && appendedSlotCount > 0)
            this._slotCount += appendedSlotCount;
    }
}
