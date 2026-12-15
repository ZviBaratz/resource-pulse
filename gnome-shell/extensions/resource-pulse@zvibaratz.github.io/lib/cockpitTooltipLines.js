// What each part of the cockpit says on hover, in one place: a session's row, "N waiting on you", each caption (on a
// plate or in the dropdown), each lane of the monitor tile and each "+N more" line. Every builder is a pure function of
// what it is handed, which the glue reads at the moment a part is hovered, never at a tick.
//
// - A threshold a tooltip names is the rule's own constant, imported from the module that judges it, so the words
//   cannot drift from what lights the caption.
// - A session is named by its first line, its name and its herdr pane: a name is its workspace's label, so two panes
//   of one workspace share it, and the pane tells them apart.
// - A lane's peak is the newest of its highest values, and its age counts the history's slots since it, each one
//   Sample (or, for the agents strip, one cell). While the sampler answers, the histories hold a slot for every tick,
//   and the ticks it missed are pushed as gaps once it answers again, so an age is time. While it is silent, no data
//   pushes one gap and then nothing, so a lane says since when it has had no data instead, as its tile does.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {AGENTS_TRACK_SAMPLES_PER_CELL} from './agentsTrack.js';
import {
    LONGEST_WAIT_DESTINATION_LINE, RESOURCES_DESTINATION_LINE, SESSION_DESTINATION_LINE, litCaptionDestination,
    reachableDestinationOf,
} from './clickDestinations.js';
import {CaptionSource, CockpitCaption, OFFLINE_CONNECTIVITY} from './cockpitCaptions.js';
import {idleText, sessionStateWord} from './cockpitFormat.js';
import {CARD_HISTORY_SAMPLES, PRESSURE_BAND_THRESHOLDS_PERCENT, SAMPLE_INTERVAL_SECONDS, SECONDS_PER_MINUTE}
    from './constants.js';
import {formatGibibytes, formatMemorySize, formatWholePercent} from './format.js';
import {CAPTION_HOLD_SAMPLES, MachineCaption} from './machineCaptions.js';
import {PRESSURE_WAIT_BAND, SWAP_GROWTH_SPAN_SAMPLES, SWAP_GROWTH_THRESHOLD_BYTES, isPressureWait}
    from './machineConditions.js';
import {MonitorLane} from './monitorLanes.js';
import {isMountSizeFault} from './mountFaults.js';
import {PRESSURE_AVERAGE_SPAN_SECONDS, nowColumnLines} from './nowColumnLines.js';
import {PlateCaption} from './plateCaptions.js';
import {
    WAITING_GROUP_KEY, isWaitingOnYou, sessionGroupKeyOf, sessionsByUrgency, waitAgeOf,
} from './sessionOrder.js';

/** The most waiting sessions a "N waiting on you" tooltip names; the rest are counted. */
export const WAITING_TOOLTIP_SESSION_LIMIT = 10;
/** The most sessions a "+N more" tooltip names; the rest are counted. */
export const MORE_TOOLTIP_NAME_LIMIT = 20;
/** The most mounts the Mount caption's tooltip names; the rest are counted. */
export const MOUNT_TOOLTIP_LIMIT = 5;

/** What every session tooltip says last of the session: what its memory counts. */
const SESSION_MEMORY_NOTE = 'memory: process only; MCP servers and tool shells not counted';
/** Between a session's name and its pane on its first line. */
const NAME_PANE_SEPARATOR = ' · ';
/** What stands before what a waiting session waits for: its ask, or Claude Code's words for it. */
const WAIT_REASON_SEPARATOR = ': ';
/** The one line of "Waiting on you" with no session waiting. */
const NO_ONE_WAITING_LINE = 'No session is waiting on you.';
/** Before the count of a list's unnamed rest, under a caption: '+2 more'. */
const CAPTION_REST_PREFIX = '+';
/** Before the count of "+N more"'s unnamed rest: 'and 3 more'. */
const MORE_LINE_REST_PREFIX = 'and ';

/** The lowest `avg10` that is a wait, in percent: the first threshold of PRESSURE_WAIT_BAND. */
const PRESSURE_WAIT_FROM_PERCENT = PRESSURE_BAND_THRESHOLDS_PERCENT[PRESSURE_WAIT_BAND - 1];
/** The most a wait's words say for a reading under the threshold, in whole percent: one under it, never at it. */
const HIGHEST_UNLIT_STALLED_PERCENT = Math.ceil(PRESSURE_WAIT_FROM_PERCENT) - 1;
/** How long a held caption stays lit after its condition clears, in seconds (lib/machineCaptions.js). */
const CAPTION_HOLD_SECONDS = CAPTION_HOLD_SAMPLES * SAMPLE_INTERVAL_SECONDS;
/** The span swap growth is judged over, in seconds (lib/machineConditions.js). */
const SWAP_GROWTH_SPAN_SECONDS = SWAP_GROWTH_SPAN_SAMPLES * SAMPLE_INTERVAL_SECONDS;

/** How far back the monitor's histories reach, in minutes: its traces' five. */
const MONITOR_HISTORY_MINUTES = CARD_HISTORY_SAMPLES * SAMPLE_INTERVAL_SECONDS / SECONDS_PER_MINUTE;
/** The agents strip's cell, in seconds: five Samples. */
const AGENTS_CELL_SECONDS = AGENTS_TRACK_SAMPLES_PER_CELL * SAMPLE_INTERVAL_SECONDS;
/** Fractions to percent, for the CPU and memory histories, which hold 0 to 1. */
const PERCENT_PER_FRACTION = 100;

/** The machine's sources, in CaptionSource's order, which Machine stale stands for. */
const MACHINE_STALE_SOURCE_IDS = Object.freeze([CaptionSource.SAMPLER, CaptionSource.NETWORK, CaptionSource.MOUNTS]);
/** The sessions source, which Agents stale stands for. */
const AGENTS_STALE_SOURCE_IDS = Object.freeze([CaptionSource.SESSIONS]);
/** The two Stale captions, each with the sources it stands for: the plate's one Stale speaks for either or both. */
const STALE_HALVES = Object.freeze([
    {caption: MachineCaption.MACHINE_STALE, sourceIds: MACHINE_STALE_SOURCE_IDS},
    {caption: CockpitCaption.AGENTS_STALE, sourceIds: AGENTS_STALE_SOURCE_IDS},
]);
/** The cockpit service's sources: with the service gone, each is stale for one reason, said once. */
const COCKPIT_SERVICE_SOURCE_IDS = Object.freeze([
    CaptionSource.SESSIONS, CaptionSource.NETWORK, CaptionSource.MOUNTS,
]);
/** Each source's words in "lights when … stops answering". */
const SOURCE_NAME_BY_ID = Object.freeze({
    [CaptionSource.SAMPLER]: 'the sampler',
    [CaptionSource.SESSIONS]: 'the sessions source',
    [CaptionSource.NETWORK]: 'the network source',
    [CaptionSource.MOUNTS]: 'the mounts source',
});
/** What each source has not sent once it is stale: "no <it> since HH:MM". */
const STALE_SOURCE_MISSING_BY_ID = Object.freeze({
    [CaptionSource.SAMPLER]: 'sample',
    [CaptionSource.SESSIONS]: 'sessions',
    [CaptionSource.NETWORK]: 'network reading',
    [CaptionSource.MOUNTS]: 'mounts reading',
});
/** Why every cockpit source is stale at once. */
const COCKPIT_SERVICE_GONE_REASON = 'the cockpit service is gone';

/** The three waits, each with the pressure resource it reads. */
const PRESSURE_RESOURCE_BY_WAIT_CAPTION = Object.freeze({
    [MachineCaption.CPU_WAIT]: 'cpu',
    [MachineCaption.MEM_WAIT]: 'memory',
    [MachineCaption.IO_WAIT]: 'io',
});
/** Each pressure strip's lane, with the wait caption that names it. */
const WAIT_CAPTION_BY_STRIP_LANE = Object.freeze({
    [MonitorLane.CPU_WAIT]: MachineCaption.CPU_WAIT,
    [MonitorLane.MEM_WAIT]: MachineCaption.MEM_WAIT,
    [MonitorLane.IO_WAIT]: MachineCaption.IO_WAIT,
});
/** What each lane's line is about: the traces by their figure's name, each strip by its wait caption's. */
const LANE_SUBJECT_BY_LANE = Object.freeze({
    [MonitorLane.CPU]: 'CPU',
    [MonitorLane.MEMORY]: 'Memory',
    ...WAIT_CAPTION_BY_STRIP_LANE,
    [MonitorLane.AGENTS]: 'Agents',
});

/**
 * @typedef {object} CaptionTooltipReadings
 * @property {readonly string[]} litCaptions - The lit captions' ids (lib/cockpitCaptions.js CaptionsLit.captions).
 * @property {Array<object>|null} sessionRows - The sessions source's rows now; null with none.
 * @property {{cpu: number|null, memory: number|null, io: number|null}|null} pressureAvg10 - The latest Sample's PSI
 *     `some avg10`, in percent; null with no Sample.
 * @property {string|null} lastSampleClockLabel - 'HH:MM' of the last Sample with data; null with none.
 * @property {{diskBytes: number|null, growthBytes: number|null}} swapOnDisk - Swap on disk now, and its growth over
 *     the span Swapping is judged over (null until the swap window holds that span).
 * @property {string|null} connectivity - NetworkManager's connectivity, from a live network source; null otherwise.
 * @property {string|null} uplinkKind - The uplink's kind, from a live network source; null otherwise. Offline's
 *     destination follows it (lib/clickDestinations.js litCaptionDestination).
 * @property {import('./clickDestinations.js').OpenerNameOf} destinationOpenerNameOf - Names the installed app that
 *     opens a destination, or null: a lit caption whose destination no app opens names none.
 * @property {Array<object>|null} mountRows - A live mounts source's rows; null otherwise.
 * @property {readonly string[]} staleSourceIds - The stale sources (CaptionsLit.staleSourceIds).
 * @property {Object<string, string|null>} lastAnswerClockLabelBySourceId - Each source's last answer, 'HH:MM', by
 *     CaptionSource id; null where it is not known.
 * @property {boolean} isCockpitServiceGone - The cockpit service left the bus after it answered.
 */

/**
 * @param {*} value - A row's cell.
 * @returns {boolean} True unless null, undefined or an empty string.
 */
function isPresent(value) {
    return value !== null && value !== undefined && value !== '';
}

/**
 * @param {number} restCount - How many a list leaves unnamed.
 * @param {string} prefix - What comes before the count: CAPTION_REST_PREFIX or MORE_LINE_REST_PREFIX.
 * @returns {string[]} One line, '<prefix><n> more', or none when nothing is left.
 */
function countedRestLines(restCount, prefix) {
    return restCount > 0 ? [`${prefix}${restCount} more`] : [];
}

/**
 * Whether two lists of tooltip lines are the same, so a tooltip already showing them is not told them again.
 *
 * @param {string[]} lines - One list.
 * @param {string[]} otherLines - The other.
 * @returns {boolean} True when they hold the same lines in the same order.
 */
export function areSameLines(lines, otherLines) {
    return lines.length === otherLines.length && lines.every((line, lineIndex) => line === otherLines[lineIndex]);
}

/**
 * A session's first line, which tells two sessions of one name apart: its name and its herdr pane.
 *
 * @param {{name: string, paneId: string|null}} row - A session row.
 * @returns {string} For example 'resource-pulse · pane p2'; the name alone when its pane is not known.
 */
export function sessionFirstLine(row) {
    return isPresent(row.paneId) ? `${row.name}${NAME_PANE_SEPARATOR}pane ${row.paneId}` : row.name;
}

/**
 * @param {{idleSeconds: number|null, idleFromProcessAge: boolean|null}} row - A session row.
 * @returns {string|null} Its idle age (cockpitFormat.js idleText, marked when read from its process); null when not
 *     known.
 */
function sessionAgeText(row) {
    return Number.isFinite(row.idleSeconds) ? idleText(row.idleSeconds, row.idleFromProcessAge) : null;
}

/**
 * @param {{idleSeconds: number|null, idleFromProcessAge: boolean|null, waitedSeconds?: number|null}} row - A session
 *     row waiting on you.
 * @returns {string|null} How long it has waited (lib/sessionOrder.js waitAgeOf: its dated wait, else its idle age,
 *     marked when read from its process); null when not known.
 */
function sessionWaitText(row) {
    const {seconds, isFromProcessAge} = waitAgeOf(row);
    return seconds === null ? null : idleText(seconds, isFromProcessAge);
}

/**
 * @param {string} text - What says that a session waits.
 * @param {string|null|undefined} reason - What it waits for.
 * @returns {string} The text, then the reason where there is one.
 */
function withWaitReason(text, reason) {
    return isPresent(reason) ? `${text}${WAIT_REASON_SEPARATOR}${reason}` : text;
}

/**
 * A session's state and age: how long it has waited and what for, for a session waiting on you (whatever herdr's
 * state); how long it has been idle, for any other.
 *
 * @param {{state: string, idleSeconds: number|null, idleFromProcessAge: boolean|null, isWaitingOnYou?: boolean|null,
 *     waitedSeconds?: number|null, waitingFor?: string}} row - A session row.
 * @returns {string} For example 'waiting on you, 12m: permission prompt' or 'working, idle 5s'; without the age, or
 *     what it waits for, where that is not known.
 */
function sessionStateLine(row) {
    const groupKey = sessionGroupKeyOf(row);
    const stateWord = sessionStateWord(groupKey);
    const isWaiting = groupKey === WAITING_GROUP_KEY;
    if (isWaiting) {
        const waitText = sessionWaitText(row);
        return withWaitReason(waitText === null ? stateWord : `${stateWord}, ${waitText}`, row.waitingFor);
    }
    const ageText = sessionAgeText(row);
    return ageText === null ? stateWord : `${stateWord}, idle ${ageText}`;
}

/**
 * A session row's tooltip: its first line, its state and age, its account and context where known, what its memory
 * counts, and where a click goes.
 *
 * @param {{name: string, paneId: string|null, state: string, idleSeconds: number|null,
 *     idleFromProcessAge: boolean|null, account: string|null, contextPercent: number|null}} row - A session row.
 * @returns {string[]} The lines, in order.
 */
export function sessionTooltipLines(row) {
    const lines = [sessionFirstLine(row), sessionStateLine(row)];
    if (isPresent(row.account))
        lines.push(`account ${row.account}`);
    if (isPresent(row.contextPercent))
        lines.push(`context ${formatWholePercent(row.contextPercent)}`);
    lines.push(SESSION_MEMORY_NOTE, SESSION_DESTINATION_LINE);
    return lines;
}

/**
 * @param {{name: string, paneId: string|null, idleSeconds: number|null, idleFromProcessAge: boolean|null,
 *     waitedSeconds?: number|null, ask?: string|null, waitingFor?: string}} row - A session row waiting on you.
 * @returns {string} Its line in lit "N waiting on you"'s tooltip: its first line, its wait where known, then its ask,
 *     or without one what Claude Code says it waits for, for example 'api · pane p2, 12m: Pick A or B?'.
 */
function waitingSessionLine(row) {
    const firstLine = sessionFirstLine(row);
    const waitText = sessionWaitText(row);
    const nameAndWait = waitText === null ? firstLine : `${firstLine}, ${waitText}`;
    return withWaitReason(nameAndWait, isPresent(row.ask) ? row.ask : row.waitingFor);
}

/**
 * Lit "N waiting on you": each session waiting on you, in the waiting bay's order, the longest wait first,
 * with how long it has waited and what for, at most WAITING_TOOLTIP_SESSION_LIMIT, the rest counted; last, where a
 * click goes.
 *
 * @param {Array<object>} sessionRows - The sessions source's rows now.
 * @returns {string[]} The lines; NO_ONE_WAITING_LINE alone with no session waiting.
 */
export function waitingSessionsTooltipLines(sessionRows) {
    const waitingRows = sessionsByUrgency(sessionRows).filter(isWaitingOnYou);
    if (waitingRows.length === 0)
        return [NO_ONE_WAITING_LINE];
    const namedLines = waitingRows.slice(0, WAITING_TOOLTIP_SESSION_LIMIT).map(waitingSessionLine);
    const restLines = countedRestLines(waitingRows.length - namedLines.length, CAPTION_REST_PREFIX);
    return [...namedLines, ...restLines, LONGEST_WAIT_DESTINATION_LINE];
}

/**
 * "+N more": the sessions it stands for, in the order given (the bay's), at most MORE_TOOLTIP_NAME_LIMIT, the rest
 * counted.
 *
 * @param {Array<object>} hiddenRows - The bay's rows its tile does not show, in the bay's order.
 * @returns {string[]} One first line a session, then 'and <n> more' past the limit.
 */
export function moreLineTooltipLines(hiddenRows) {
    const namedLines = hiddenRows.slice(0, MORE_TOOLTIP_NAME_LIMIT).map(sessionFirstLine);
    return [...namedLines, ...countedRestLines(hiddenRows.length - namedLines.length, MORE_LINE_REST_PREFIX)];
}

/**
 * A caption's tooltip, by the one list's id (lib/cockpitCaptions.js CAPTION_ORDER): what it means and its reading.
 * The dropdown's captions read theirs here, and so do a plate's, but its Stale (plateCaptionTooltipLines).
 *
 * @param {string} caption - The caption's id.
 * @param {CaptionTooltipReadings} readings - What the clients hold now.
 * @returns {string[]|null} The lines; null for an id with no words of its own (a group's caption, or one unknown).
 */
export function captionTooltipLines(caption, readings) {
    if (Object.hasOwn(PRESSURE_RESOURCE_BY_WAIT_CAPTION, caption))
        return waitTooltipLines(caption, readings);
    switch (caption) {
    case CockpitCaption.WAITING:
        return readings.litCaptions.includes(CockpitCaption.WAITING)
            ? waitingSessionsTooltipLines(readings.sessionRows ?? []) : [NO_ONE_WAITING_LINE];
    case MachineCaption.SWAPPING:
        return swappingTooltipLines(readings);
    case CockpitCaption.OFFLINE:
        return [...offlineTooltipLines(readings.connectivity), ...destinationLinesWhileLit(caption, readings)];
    case CockpitCaption.MOUNT:
        return mountTooltipLines(readings.mountRows);
    case MachineCaption.MACHINE_STALE:
        return [staleHalfLine(MachineCaption.MACHINE_STALE, MACHINE_STALE_SOURCE_IDS, readings)];
    case CockpitCaption.AGENTS_STALE:
        return [staleHalfLine(CockpitCaption.AGENTS_STALE, AGENTS_STALE_SOURCE_IDS, readings)];
    default:
        return null;
    }
}

/**
 * A plate caption's tooltip. The plate's one Stale speaks for its group's sources alone: a line for Machine stale
 * where the group draws from any of the machine's sources, one for Agents stale where it draws from the sessions
 * source. Every other caption says what the list's does.
 *
 * @param {string} plateCaption - The cell's PlateCaption value.
 * @param {CaptionTooltipReadings} readings - What the clients hold now.
 * @param {readonly string[]} standsForSourceIds - The sources the plate's cards draw from (lib/plateCells.js
 *     sourceNamesOfCard), by CaptionSource id.
 * @returns {string[]|null} The lines; null for a caption with no words of its own.
 */
export function plateCaptionTooltipLines(plateCaption, readings, standsForSourceIds) {
    if (plateCaption !== PlateCaption.STALE)
        return captionTooltipLines(plateCaption, readings);
    const lines = [];
    for (const {caption, sourceIds} of STALE_HALVES) {
        const stoodForSourceIds = sourceIds.filter(sourceId => standsForSourceIds.includes(sourceId));
        if (stoodForSourceIds.length > 0)
            lines.push(staleHalfLine(caption, stoodForSourceIds, readings));
    }
    return lines.length > 0 ? lines : null;
}

/**
 * @param {string|null} clockLabel - 'HH:MM' of the last reading, or null.
 * @returns {string} 'no reading since 14:02', or 'no reading'.
 */
function noReadingText(clockLabel) {
    return isPresent(clockLabel) ? `no reading since ${clockLabel}` : 'no reading';
}

/**
 * @param {number} avg10Percent - A wait's `avg10`, in percent.
 * @returns {string} Its whole percent, '31%'; a reading under the threshold never says the threshold, so 24.6 says
 *     '24%', as the rule (which compares the raw reading) leaves it unlit.
 */
function stalledPercentText(avg10Percent) {
    if (isPressureWait(avg10Percent))
        return formatWholePercent(avg10Percent);
    return formatWholePercent(Math.min(Math.round(avg10Percent), HIGHEST_UNLIT_STALLED_PERCENT));
}

/**
 * @param {string} caption - A wait, Swapping or Offline.
 * @param {CaptionTooltipReadings} readings - What the clients hold now.
 * @returns {string[]} Where a click on it goes, as its last line, while it is lit and an installed app opens it
 *     (lib/clickDestinations.js litCaptionDestination); none otherwise, when it takes no click.
 */
function destinationLinesWhileLit(caption, readings) {
    if (!readings.litCaptions.includes(caption))
        return [];
    const destination = litCaptionDestination(caption, readings.uplinkKind);
    const reachableDestination = reachableDestinationOf([destination], readings.destinationOpenerNameOf);
    return reachableDestination === null ? [] : [reachableDestination.line];
}

/**
 * A wait's tooltip: the share of the last 10 s stalled and the threshold it lights at; while it is held lit after it
 * clears, that it is; and while it is lit, where a click goes, where an app opens it.
 *
 * @param {string} caption - CPU wait, Mem wait or IO wait.
 * @param {CaptionTooltipReadings} readings - What the clients hold now.
 * @returns {string[]} The lines.
 */
function waitTooltipLines(caption, readings) {
    const avg10Percent = readings.pressureAvg10?.[PRESSURE_RESOURCE_BY_WAIT_CAPTION[caption]] ?? null;
    const destinationLines = destinationLinesWhileLit(caption, readings);
    if (!Number.isFinite(avg10Percent))
        return [`${caption}: ${noReadingText(readings.lastSampleClockLabel)}`, ...destinationLines];
    const stalledText = stalledPercentText(avg10Percent);
    const thresholdText = formatWholePercent(PRESSURE_WAIT_FROM_PERCENT);
    const readingText = `stalled ${stalledText} of the last ${PRESSURE_AVERAGE_SPAN_SECONDS} s`;
    const lines = [`${caption}: ${readingText}; lights from ${thresholdText}`];
    if (readings.litCaptions.includes(caption) && !isPressureWait(avg10Percent))
        lines.push(`held lit for ${CAPTION_HOLD_SECONDS} s after it falls under ${thresholdText}`);
    return [...lines, ...destinationLines];
}

/**
 * Swapping's tooltip: how much swap on disk grew over the span it is judged over and what it holds now, or that it is
 * not growing; while it is held lit after it stops, that it is; and while it is lit, where a click goes, where an app
 * opens it.
 *
 * @param {CaptionTooltipReadings} readings - What the clients hold now.
 * @returns {string[]} The lines.
 */
function swappingTooltipLines(readings) {
    const {diskBytes, growthBytes} = readings.swapOnDisk;
    const destinationLines = destinationLinesWhileLit(MachineCaption.SWAPPING, readings);
    if (!Number.isFinite(diskBytes))
        return [`${MachineCaption.SWAPPING}: ${noReadingText(readings.lastSampleClockLabel)}`, ...destinationLines];
    const isGrowing = Number.isFinite(growthBytes) && growthBytes >= SWAP_GROWTH_THRESHOLD_BYTES;
    const diskText = formatMemorySize(diskBytes);
    const thresholdText = formatMemorySize(SWAP_GROWTH_THRESHOLD_BYTES);
    const ruleText = `lights while it grows ${thresholdText} or more in ${SWAP_GROWTH_SPAN_SECONDS} s`;
    const growthText = isGrowing ? formatMemorySize(growthBytes) : null;
    const readingText = isGrowing
        ? `swap on disk grew ${growthText} in the last ${SWAP_GROWTH_SPAN_SECONDS} s, now ${diskText}`
        : `swap on disk ${diskText}, not growing`;
    const lines = [`${MachineCaption.SWAPPING}: ${readingText}; ${ruleText}`];
    if (readings.litCaptions.includes(MachineCaption.SWAPPING) && !isGrowing)
        lines.push(`held lit for ${CAPTION_HOLD_SECONDS} s after it stops growing`);
    return [...lines, ...destinationLines];
}

/**
 * @param {string|null} connectivity - NetworkManager's connectivity from a live network source, or null.
 * @returns {string[]} Offline's one line: what NetworkManager reports and what lights it.
 */
function offlineTooltipLines(connectivity) {
    if (!isPresent(connectivity))
        return [`${CockpitCaption.OFFLINE}: no reading from NetworkManager`];
    return [`${CockpitCaption.OFFLINE}: NetworkManager reports ${connectivity}; lights at ${OFFLINE_CONNECTIVITY}`];
}

/**
 * Mount's tooltip: each mount at fault (lib/mountFaults.js isMountSizeFault: its size query failed or did not answer,
 * which the Connections tile calls "no answer"), at most MOUNT_TOOLTIP_LIMIT, the rest counted, then its rule; with
 * none, that every mount answered.
 *
 * @param {Array<object>|null} mountRows - A live mounts source's rows, or null.
 * @returns {string[]} The lines.
 */
function mountTooltipLines(mountRows) {
    if (!Array.isArray(mountRows))
        return [`${CockpitCaption.MOUNT}: no reading`];
    const faultedMountPoints = mountRows.filter(isMountSizeFault).map(mountRow => mountRow.mountPoint);
    if (faultedMountPoints.length === 0)
        return [`${CockpitCaption.MOUNT}: every mount answered; lights while one does not`];
    const namedLines = faultedMountPoints.slice(0, MOUNT_TOOLTIP_LIMIT)
        .map(mountPoint => `${mountPoint} did not answer`);
    const restLines = countedRestLines(faultedMountPoints.length - namedLines.length, CAPTION_REST_PREFIX);
    return [...namedLines, ...restLines, `${CockpitCaption.MOUNT}: lights while a mount does not answer`];
}

/**
 * @param {string[]} names - One or more names.
 * @returns {string} 'a', 'a or b', 'a, b or c'.
 */
function joinedWithOr(names) {
    if (names.length <= 1)
        return names.join('');
    const allButLast = names.slice(0, -1).join(', ');
    return `${allButLast} or ${names.at(-1)}`;
}

/**
 * @param {string} sourceId - A stale source's CaptionSource id.
 * @param {CaptionTooltipReadings} readings - What the clients hold now.
 * @returns {string} Why it is stale: the cockpit service gone, for one of its sources; else what it has not sent, and
 *     since when where known: 'no sample since 14:02'.
 */
function staleSourceReason(sourceId, readings) {
    if (readings.isCockpitServiceGone && COCKPIT_SERVICE_SOURCE_IDS.includes(sourceId))
        return COCKPIT_SERVICE_GONE_REASON;
    const missingText = `no ${STALE_SOURCE_MISSING_BY_ID[sourceId]}`;
    const clockLabel = readings.lastAnswerClockLabelBySourceId?.[sourceId] ?? null;
    return isPresent(clockLabel) ? `${missingText} since ${clockLabel}` : missingText;
}

/**
 * One Stale caption's line, for the sources it stands for here: why each that is stale is, each reason once; or,
 * with none stale, what lights it.
 *
 * @param {string} caption - Machine stale or Agents stale.
 * @param {readonly string[]} sourceIds - The sources it stands for here, in CaptionSource's order.
 * @param {CaptionTooltipReadings} readings - What the clients hold now.
 * @returns {string} For example 'Machine stale: no sample since 14:02'.
 */
function staleHalfLine(caption, sourceIds, readings) {
    const staleSourceIds = sourceIds.filter(sourceId => readings.staleSourceIds.includes(sourceId));
    if (staleSourceIds.length === 0) {
        const sourceNames = sourceIds.map(sourceId => SOURCE_NAME_BY_ID[sourceId]);
        return `${caption}: lights when ${joinedWithOr(sourceNames)} stops answering`;
    }
    const reasons = new Set(staleSourceIds.map(sourceId => staleSourceReason(sourceId, readings)));
    return `${caption}: ${[...reasons].join('; ')}`;
}

/**
 * The highest value of a history and its place, the newest where several are equal.
 *
 * @param {Array<number|null>} values - The history, oldest first; anything not a finite number is no reading.
 * @returns {{peakValue: number, slotsSincePeak: number}|null} The peak, and how many slots stand after it; null where
 *     nothing has a reading.
 */
function newestPeakOf(values) {
    let peakIndex = -1;
    values.forEach((value, index) => {
        if (Number.isFinite(value) && (peakIndex === -1 || value >= values[peakIndex]))
            peakIndex = index;
    });
    if (peakIndex === -1)
        return null;
    return {peakValue: values[peakIndex], slotsSincePeak: values.length - 1 - peakIndex};
}

/**
 * @param {number} slotsSincePeak - The slots after the peak.
 * @param {number} slotSeconds - One slot's span, in seconds.
 * @returns {string} 'now' at the newest slot, else its age: '40s ago', '3m ago'.
 */
function peakAgeText(slotsSincePeak, slotSeconds) {
    if (slotsSincePeak === 0)
        return 'now';
    const ageText = idleText(slotsSincePeak * slotSeconds, false);
    return `${ageText} ago`;
}

/**
 * @param {string} subject - What the lane is called.
 * @returns {string} '<subject>: no reading in the last 5 min'.
 */
function noLaneReadingLine(subject) {
    return `${subject}: no reading in the last ${MONITOR_HISTORY_MINUTES} min`;
}

/**
 * @param {string} subject - What the lane is called.
 * @param {string|null} lastGoodClockLabel - 'HH:MM' of the last sample with data; null for none.
 * @returns {string} '<subject>: no data since 14:02', or '<subject>: no data' with no good sample.
 */
function noLaneDataLine(subject, lastGoodClockLabel) {
    if (!isPresent(lastGoodClockLabel))
        return `${subject}: no data`;
    return `${subject}: no data since ${lastGoodClockLabel}`;
}

/**
 * @param {string} subject - What the trace is called.
 * @param {Array<number|null>} values - Its history of Samples, oldest first.
 * @param {(peakValue: number) => string} peakTextOf - The peak's words.
 * @returns {string} '<subject>: peak <text>, <age>', or that it has no reading.
 */
function traceLaneLine(subject, values, peakTextOf) {
    const peak = newestPeakOf(values);
    if (peak === null)
        return noLaneReadingLine(subject);
    const ageText = peakAgeText(peak.slotsSincePeak, SAMPLE_INTERVAL_SECONDS);
    return `${subject}: peak ${peakTextOf(peak.peakValue)}, ${ageText}`;
}

/**
 * @param {number} usedFraction - Memory in use, 0 to 1.
 * @param {number|null} memoryTotalBytes - The memory installed, or null.
 * @returns {string} '16.0 GiB' of the memory installed, or '50%' where it is not known.
 */
function memoryPeakText(usedFraction, memoryTotalBytes) {
    if (!Number.isFinite(memoryTotalBytes) || memoryTotalBytes <= 0)
        return formatWholePercent(usedFraction * PERCENT_PER_FRACTION);
    const usedGibibytesText = formatGibibytes(usedFraction * memoryTotalBytes);
    return `${usedGibibytesText} GiB`;
}

/**
 * @param {string} caption - The strip's wait caption: CPU wait, Mem wait or IO wait.
 * @param {Array<number|null>} values - Its pressure history, percents, oldest first.
 * @returns {string} '<caption>: peak <N>%, <age>', that nothing stalled, or that it has no reading.
 */
function pressureStripLine(caption, values) {
    const peak = newestPeakOf(values);
    if (peak === null)
        return noLaneReadingLine(caption);
    if (peak.peakValue <= 0)
        return `${caption}: no stall in the last ${MONITOR_HISTORY_MINUTES} min`;
    const peakText = formatWholePercent(peak.peakValue);
    const ageText = peakAgeText(peak.slotsSincePeak, SAMPLE_INTERVAL_SECONDS);
    return `${caption}: peak ${peakText}, ${ageText}`;
}

/**
 * @param {string} subject - What the strip is called.
 * @param {Array<number|null>} workingCounts - The agents strip's cells' working counts, oldest first.
 * @returns {string} 'Agents: most working <N>, <age>', that none worked, or that it has no reading.
 */
function agentsStripLine(subject, workingCounts) {
    const peak = newestPeakOf(workingCounts);
    if (peak === null)
        return noLaneReadingLine(subject);
    if (peak.peakValue <= 0)
        return `${subject}: none working in the last ${MONITOR_HISTORY_MINUTES} min`;
    const ageText = peakAgeText(peak.slotsSincePeak, AGENTS_CELL_SECONDS);
    return `${subject}: most working ${peak.peakValue}, ${ageText}`;
}

/**
 * A monitor lane's tooltip, on its part of the now column: that part's short forms in full (lib/nowColumnLines.js)
 * while the sampler is live, then its peak over the last five minutes and how long ago it was.
 *
 * - CPU: its busy share's peak. Memory: its peak in use, in GiB of the memory installed, or as a share where that is
 *   not known. Each over the trace's history of 2 s Samples.
 * - Each pressure strip: its `avg10` peak, by its wait caption's name, over the same Samples; with none above 0, that
 *   nothing stalled.
 * - The agents strip: the most sessions working in one of its 10 s cells.
 * - While the sampler is silent (the client not live), since when it has had no data, never a peak: its histories
 *   stop at the one gap no data pushes, so their slots no longer count time.
 *
 * @param {string} lane - A MonitorLane value.
 * @param {object} history - What the lane draws.
 * @param {Array<*>} history.values - Its history, oldest first: fractions 0 to 1 for CPU and memory, percents for a
 *     strip, and the agents strip's cells (lib/agentsTrack.js AgentsCell); null for no reading.
 * @param {number|null} [history.memoryTotalBytes] - The memory installed, for memory's lane; null when not known.
 * @param {boolean} [history.isLive] - Whether the pulse client draws Samples now (pulseClient.js isLive).
 * @param {string|null} [history.lastGoodClockLabel] - 'HH:MM' of its last sample with data; null for none.
 * @param {boolean} [history.isActivatable] - Whether the tile takes a click (a system monitor is installed), which
 *     the last line then says.
 * @param {import('./pulseSnapshots.js').Snapshot|null} [history.snapshot] - The snapshot the now column is drawn
 *     from, whose short forms lead; null for none.
 * @returns {string[]|null} The lines; null for a lane id it does not know.
 */
export function laneTooltipLines(lane, {
    values, memoryTotalBytes = null, isLive = true, lastGoodClockLabel = null, isActivatable = false, snapshot = null,
}) {
    if (!Object.hasOwn(LANE_SUBJECT_BY_LANE, lane))
        return null;
    // A silent sampler's figures and meters are dashes, with no short form to spell out.
    const spelledOutLines = isLive ? nowColumnLines(lane, snapshot) : [];
    const readingLine = laneReadingLine(lane, {values, memoryTotalBytes, isLive, lastGoodClockLabel});
    const destinationLines = isActivatable ? [RESOURCES_DESTINATION_LINE] : [];
    return [...spelledOutLines, readingLine, ...destinationLines];
}

/**
 * A known lane's one reading, as laneTooltipLines says it.
 *
 * @param {string} lane - A MonitorLane value.
 * @param {{values: Array<*>, memoryTotalBytes: number|null, isLive: boolean,
 *     lastGoodClockLabel: string|null}} history - What the lane draws.
 * @returns {string} The line.
 */
function laneReadingLine(lane, {values, memoryTotalBytes, isLive, lastGoodClockLabel}) {
    const subject = LANE_SUBJECT_BY_LANE[lane];
    if (!isLive)
        return noLaneDataLine(subject, lastGoodClockLabel);
    if (lane === MonitorLane.CPU)
        return traceLaneLine(subject, values, peakValue => formatWholePercent(peakValue * PERCENT_PER_FRACTION));
    if (lane === MonitorLane.MEMORY)
        return traceLaneLine(subject, values, peakValue => memoryPeakText(peakValue, memoryTotalBytes));
    if (lane === MonitorLane.AGENTS)
        return agentsStripLine(subject, values.map(cell => cell?.workingCount ?? null));
    return pressureStripLine(subject, values);
}
