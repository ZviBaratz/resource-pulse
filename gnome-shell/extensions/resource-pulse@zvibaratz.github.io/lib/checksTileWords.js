// What the Checks tile says: two lines, decided here as finished words from the checks (lib/checksProtocol.js), so the
// St glue only assigns them. Pure: no Gio, no GLib and no Shell import, so it runs under plain gjs with the clock given
// by hand.
//
// - The first line is about now: the checks running and for how long; or, with none running while checks wait, the next
//   one, then "held" and why once that has lasted HELD_FROM_SECONDS; or that none runs, and the last one that did.
// - The second line is about what waits: how many, the next ones with their waits, and how many more.
// - Amber is for a queue that has stopped: nothing running for AMBER_FROM_SECONDS with checks waiting. A long queue
//   that moves is never amber, however long its first check has waited.
// - Nothing here asks for a message or a timer: the ages come from the times the checks carry and the clock handed in,
//   so a tile that calls this at each Sample it draws anyway is right at each, and its texts change at most once a
//   minute each (checkAgeText writes no seconds). Where the checks come from (samplerChecksClient.js) says when there
//   is no tile at all, and when a tile coming back into view is to wait for them.
// - What the pointer finds on the words is said here too (checksTilePointerWords): each named check's tooltip and the
//   session a click on it goes to, what "+N more" stands for, and the gate's own sentence behind "held". So are the
//   plate's "Checks held" (isChecksQueueHeld) and its tooltip (checksHeldCaptionTooltipLines).
import {checksHourAt} from './checksHour.js';
import {ChecksWait} from './checksProtocol.js';
import {namedSessionDestinationLine} from './clickDestinations.js';
import {idleText, noDataText} from './cockpitFormat.js';
import {MORE_TOOLTIP_NAME_LIMIT} from './cockpitTooltipLines.js';
import {MICROSECONDS_PER_SECOND, SECONDS_PER_MINUTE} from './constants.js';
import {formatMemorySizeInFull} from './format.js';
import {PlateCaption} from './plateCaptions.js';

/** What the tile's first line is about. */
export const ChecksTileState = Object.freeze({
    RUNNING: 'running', BETWEEN: 'between', HELD: 'held', IDLE: 'idle', NO_DATA: 'no-data',
});
/** How long nothing has run, with checks waiting, before the tile says "held": the gate takes seconds between two. */
const HELD_FROM_SECONDS = 60;
/** How long nothing has run, with checks waiting, before that turns amber. */
const AMBER_FROM_SECONDS = 5 * SECONDS_PER_MINUTE;
/** The most running checks the first line names, where it has room for them. */
export const MOST_RUNNING_NAMED = 2;
/** The most waiting checks the second line names, where it has room for them. */
export const MOST_WAITING_NAMED = 4;

/** The tile's name, which only a tile with nothing to say draws. */
const TILE_NAME_TEXT = 'Checks';
/** What follows the label of a check that nothing may run beside: a measurement. */
const ALONE_TEXT = 'alone';
const NONE_RUNNING_TEXT = 'no checks running';
const NONE_WAITING_TEXT = 'none waiting';
const ONE_WAITING_TEXT = 'check waiting';
const SEVERAL_WAITING_TEXT = 'checks waiting';
/** An age under a minute: in whole minutes it changes once, not at every Sample. */
const UNDER_A_MINUTE_TEXT = '<1m';
/** Before the count of a "+N more" tooltip's unnamed rest: 'and 3 more'. */
const MORE_REST_PREFIX = 'and ';
/** Before the label of what a waiting check is behind, in its tooltip. */
const BEHIND_PREFIX = 'behind ';
/** Before the memory a check asked the gate for, in its tooltip. */
const ASKED_FOR_PREFIX = 'asked for ';
/** After the first waiting check's wait, in its tooltip: it is the one the gate runs next. */
const NEXT_SUFFIX = ', next';
/** After a running check's run, in its tooltip, where nothing may run beside it. */
const ALONE_SUFFIX = ', alone';
/** Why nothing runs, by what the first check waits on; what is not here has no words of its own. */
const HOLD_TEXT_BY_WAIT = Object.freeze({
    [ChecksWait.MEMORY]: 'waiting for memory',
    [ChecksWait.WINDOW]: 'a window is open',
});

/**
 * @typedef {object} ChecksFirstLine
 * @property {string} state - A ChecksTileState.
 * @property {boolean} isAmber - Whether the line is drawn in amber, and the plate's "Checks held" lit.
 * @property {Array<{label: string, aloneText: string|null, ageText: string}>} running - The running checks it names.
 * @property {string|null} moreRunningText - "+1" for those it does not; null for none.
 * @property {string|null} leadText - What it says where no check runs; null where one does.
 * @property {string|null} detailText - What follows that, quieter; null for nothing.
 */

/**
 * @typedef {object} ChecksSecondLine
 * @property {string|null} waitingNumberText - How many wait; null for none.
 * @property {string|null} waitingText - What follows the number, or stands alone; null where nothing is known.
 * @property {Array<{label: string, ageText: string}>} waiting - The waiting checks it names, the next one first.
 * @property {string|null} moreWaitingText - "+14 more" for those it does not; null for none.
 */

/**
 * The tile's words.
 *
 * @param {import('./checksProtocol.js').Checks|null} checks - The checks as they are watched
 *     (samplerChecksClient.js's `checks`); null while they are not known.
 * @param {object} reading - When and how the checks are read.
 * @param {number} reading.nowUsec - The wall clock, in microseconds.
 * @param {boolean} reading.isSamplerSilent - Whether the sampler has stopped sending Samples.
 * @param {number|null} reading.samplerHeardAtUsec - Wall-clock time of its last Sample, in microseconds; null for none.
 * @param {(usec: number) => string} reading.formatClock - Writes a wall-clock time as a time of day.
 * @param {number} [reading.mostRunningNamed] - The most running checks the first line has room to name.
 * @param {number} [reading.mostWaitingNamed] - The most waiting checks the second line has room to name.
 * @returns {(ChecksFirstLine & ChecksSecondLine & {hour: string|null})|null} The words, and the hour to draw the strip
 *     of (lib/checksHour.js); null for checks of a machine with no checks gate, so there is no tile. The client
 *     holds no checks then, so a caller of both asks its isAbsent first.
 */
export function checksTileWords(checks, {
    nowUsec, isSamplerSilent, samplerHeardAtUsec, formatClock,
    mostRunningNamed = MOST_RUNNING_NAMED, mostWaitingNamed = MOST_WAITING_NAMED,
}) {
    if (checks?.isGateInstalled === false)
        return null;
    if (checks === null || isSamplerSilent) {
        const missingSinceUsec = isSamplerSilent ? samplerHeardAtUsec : null;
        return noDataWords(noDataText(missingSinceUsec, formatClock));
    }
    const waitingCount = Math.max(checks.waitingCount ?? 0, checks.waiting.length);
    return {
        ...firstLineWords(checks, waitingCount, nowUsec, mostRunningNamed),
        hour: checksHourAt(checks, nowUsec),
        ...secondLineWords(checks.waiting, waitingCount, nowUsec, mostWaitingNamed),
    };
}

/**
 * A check's age, or its wait: in whole minutes, then hours, then days, rounded down, so it changes at most once a
 * minute.
 *
 * @param {number|null} sinceUsec - When it started, arrived or ended: wall-clock time, in microseconds.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {string} "<1m", "17m", "3h" or "2d"; "<1m" for a time still to come; a dash for one that is not known.
 */
export function checkAgeText(sinceUsec, nowUsec) {
    const ageSeconds = secondsSince(sinceUsec, nowUsec);
    const isUnderAMinute = ageSeconds !== null && ageSeconds < SECONDS_PER_MINUTE;
    return isUnderAMinute ? UNDER_A_MINUTE_TEXT : idleText(ageSeconds, false);
}

/**
 * @param {number|null} sinceUsec - A wall-clock time, in microseconds; null for one not known.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {number|null} The seconds since; null for a time not known.
 */
function secondsSince(sinceUsec, nowUsec) {
    return sinceUsec === null ? null : (nowUsec - sinceUsec) / MICROSECONDS_PER_SECOND;
}

/**
 * The words of a tile with no checks to speak of: its name and what is missing.
 *
 * @param {string} missingText - "no data", or "no data since 13:41".
 * @returns {ChecksFirstLine & ChecksSecondLine & {hour: null}} The words, with no second line and no hour.
 */
function noDataWords(missingText) {
    return {
        ...firstLine(ChecksTileState.NO_DATA, {leadText: TILE_NAME_TEXT, detailText: missingText}),
        hour: null,
        waitingNumberText: null, waitingText: null, waiting: [], moreWaitingText: null,
    };
}

/**
 * A first line, empty but for what is given.
 *
 * @param {string} state - A ChecksTileState.
 * @param {Partial<ChecksFirstLine>} words - What it says.
 * @returns {ChecksFirstLine} The line.
 */
function firstLine(state, words) {
    return {state, isAmber: false, running: [], moreRunningText: null, leadText: null, detailText: null, ...words};
}

/**
 * The first line: what runs, what is next or what holds the queue, or that nothing does.
 *
 * @param {import('./checksProtocol.js').Checks} checks - The checks.
 * @param {number} waitingCount - How many wait.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @param {number} mostRunningNamed - The most running checks to name.
 * @returns {ChecksFirstLine} The line.
 */
function firstLineWords({running, waiting, hold, latest}, waitingCount, nowUsec, mostRunningNamed) {
    if (running.length > 0)
        return runningWords(running, nowUsec, mostRunningNamed);
    if (waitingCount === 0)
        return firstLine(ChecksTileState.IDLE, {
            leadText: NONE_RUNNING_TEXT, detailText: latestCheckText(latest, nowUsec),
        });
    const heldSeconds = secondsSince(hold?.sinceUsec ?? null, nowUsec);
    if (heldSeconds === null || heldSeconds < HELD_FROM_SECONDS)
        return firstLine(ChecksTileState.BETWEEN, {leadText: nextCheckText(waiting)});
    return firstLine(ChecksTileState.HELD, {
        isAmber: heldSeconds >= AMBER_FROM_SECONDS,
        leadText: `held ${checkAgeText(hold.sinceUsec, nowUsec)}`,
        detailText: HOLD_TEXT_BY_WAIT[hold.waitsOn] ?? null,
    });
}

/**
 * The first line while checks run: each named, with its age, as many as there is room for.
 *
 * @param {Array<import('./checksProtocol.js').RunningCheck>} running - The running checks, at least one.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @param {number} mostRunningNamed - The most to name.
 * @returns {ChecksFirstLine} The line.
 */
function runningWords(running, nowUsec, mostRunningNamed) {
    const namedChecks = running.slice(0, mostRunningNamed);
    const moreCount = running.length - namedChecks.length;
    return firstLine(ChecksTileState.RUNNING, {
        running: namedChecks.map(({label, isExclusive, startedAtUsec}) => ({
            label, aloneText: isExclusive ? ALONE_TEXT : null, ageText: checkAgeText(startedAtUsec, nowUsec),
        })),
        moreRunningText: moreCount > 0 ? `+${moreCount}` : null,
    });
}

/**
 * @param {Array<import('./checksProtocol.js').WaitingCheck>} waiting - The waiting checks listed.
 * @returns {string} "next: " and the first one's label; that none runs, where the sampler counts some and lists none.
 */
function nextCheckText(waiting) {
    const [nextCheck] = waiting;
    return nextCheck === undefined ? NONE_RUNNING_TEXT : `next: ${nextCheck.label}`;
}

/**
 * @param {import('./checksProtocol.js').Checks['latest']} latest - The check that ended last.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {string|null} "last just check, 7m ago"; null for none, or for one whose end is not known.
 */
function latestCheckText(latest, nowUsec) {
    if (latest === null || latest.endedAtUsec === null)
        return null;
    const ageText = checkAgeText(latest.endedAtUsec, nowUsec);
    return `last ${latest.label}, ${ageText} ago`;
}

/**
 * The second line: how many wait, the next ones with their waits, and how many more.
 *
 * @param {Array<import('./checksProtocol.js').WaitingCheck>} waiting - The waiting checks listed.
 * @param {number} waitingCount - How many wait in all.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @param {number} mostWaitingNamed - The most to name.
 * @returns {ChecksSecondLine} The line.
 */
function secondLineWords(waiting, waitingCount, nowUsec, mostWaitingNamed) {
    if (waitingCount === 0)
        return {waitingNumberText: null, waitingText: NONE_WAITING_TEXT, waiting: [], moreWaitingText: null};
    const namedChecks = waiting.slice(0, mostWaitingNamed);
    const moreCount = waitingCount - namedChecks.length;
    return {
        waitingNumberText: String(waitingCount),
        waitingText: waitingCount === 1 ? ONE_WAITING_TEXT : SEVERAL_WAITING_TEXT,
        waiting: namedChecks.map(({label, arrivedAtUsec}) => ({label, ageText: checkAgeText(arrivedAtUsec, nowUsec)})),
        moreWaitingText: moreCount > 0 ? `+${moreCount} more` : null,
    };
}

/**
 * @typedef {object} ChecksPointedCheck What the pointer finds on one named check.
 * @property {string[]} tooltipLines - Its label with its run or its wait, what it is behind and the memory it asked
 *     for where known, then, where a session queued it, "↗" and that session's name.
 * @property {string|null} sessionId - The session a click on it goes to (a session row's `id`); null where no session
 *     queued it, which takes no click.
 */

/**
 * What the pointer finds on the tile's words: the tooltip and the click of each check the lines name, what "+N more"
 * and "+1" stand for, the gate's own sentence behind "held", and behind "next:" the first waiting check's tooltip and
 * click, as that check has them on the second line. Read from the same checks and clock as the words, and keyed by
 * them: one entry a named check, in their order.
 *
 * @param {import('./checksProtocol.js').Checks|null} checks - The checks the words were made from.
 * @param {ReturnType<typeof checksTileWords>} words - The words, as the tile draws them.
 * @param {number} nowUsec - The wall clock the words were made at, in microseconds.
 * @returns {{running: ChecksPointedCheck[], moreRunningTooltipLines: string[], leadTooltipLines: string[],
 *     leadSessionId: (string|null), waiting: ChecksPointedCheck[], moreWaitingTooltipLines: string[]}} Each part's
 *     lines, and where a click on the lead goes (null for none); none where the words say nothing of the checks (no
 *     data, or no words at all).
 */
export function checksTilePointerWords(checks, words, nowUsec) {
    if (checks === null || words === null || words.state === ChecksTileState.NO_DATA) {
        return {running: [], moreRunningTooltipLines: [], leadTooltipLines: [], leadSessionId: null, waiting: [],
            moreWaitingTooltipLines: []};
    }
    const namedRunning = checks.running.slice(0, words.running.length);
    const namedWaiting = checks.waiting.slice(0, words.waiting.length);
    const waitingCount = Math.max(checks.waitingCount ?? 0, checks.waiting.length);
    const otherRunningLines = checks.running.slice(namedRunning.length).map(check => runningCheckFirstLine(check,
        nowUsec));
    const holdReason = checks.hold?.reason ?? null;
    const isHeld = words.state === ChecksTileState.HELD;
    const lead = leadPointedCheck(checks, words.state, nowUsec);
    return {
        running: namedRunning.map(check => pointedCheck(check, [
            runningCheckFirstLine(check, nowUsec), ...askedForLines(check),
        ])),
        moreRunningTooltipLines: otherRunningLines,
        leadTooltipLines: isHeld && holdReason !== null ? [holdReason] : lead.tooltipLines,
        leadSessionId: lead.sessionId,
        waiting: namedWaiting.map((check, index) => pointedWaitingCheck(checks, index, nowUsec)),
        moreWaitingTooltipLines: moreWaitingLines(checks.waiting.slice(namedWaiting.length),
            waitingCount - namedWaiting.length),
    };
}

/**
 * What the pointer finds on a waiting check, as the second line names it.
 *
 * @param {import('./checksProtocol.js').Checks} checks - The checks.
 * @param {number} index - The check's place among the waiting ones.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {ChecksPointedCheck} Its wait, the next one marked, what it is behind and its memory, and its click.
 */
function pointedWaitingCheck(checks, index, nowUsec) {
    const check = checks.waiting[index];
    const behindLabel = index === 0 ? checks.running[0]?.label ?? null : checks.waiting[index - 1].label;
    const behindLines = behindLabel === null ? [] : [`${BEHIND_PREFIX}${behindLabel}`];
    return pointedCheck(check, [waitingCheckFirstLine(check, index, nowUsec), ...behindLines, ...askedForLines(check)]);
}

/**
 * What the pointer finds on the lead, beside "held"'s sentence: between two checks ("next:"), the first waiting
 * check's tooltip and click, so the lead hovers and clicks as that check does on the second line, named there or not.
 *
 * @param {import('./checksProtocol.js').Checks} checks - The checks.
 * @param {string} state - The words' ChecksTileState.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {ChecksPointedCheck} The lead's lines and click; none in any other state.
 */
function leadPointedCheck(checks, state, nowUsec) {
    if (state !== ChecksTileState.BETWEEN || checks.waiting.length === 0)
        return {tooltipLines: [], sessionId: null};
    return pointedWaitingCheck(checks, 0, nowUsec);
}

/**
 * @param {import('./checksProtocol.js').RunningCheck|import('./checksProtocol.js').WaitingCheck} check - A check.
 * @param {string[]} lines - Its tooltip's lines but the last.
 * @returns {ChecksPointedCheck} Its lines, with where a click goes where a session queued it, and its click.
 */
function pointedCheck({sessionId, sessionName}, lines) {
    const destinationLines = sessionId === null ? [] : [namedSessionDestinationLine(sessionName)];
    return {tooltipLines: [...lines, ...destinationLines], sessionId};
}

/**
 * @param {import('./checksProtocol.js').RunningCheck} check - A running check.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {string} 'npm test, running 17m', with ', alone' for a check nothing may run beside.
 */
function runningCheckFirstLine({label, isExclusive, startedAtUsec}, nowUsec) {
    const ageText = checkAgeText(startedAtUsec, nowUsec);
    const aloneText = isExclusive ? ALONE_SUFFIX : '';
    return `${label}, running ${ageText}${aloneText}`;
}

/**
 * @param {import('./checksProtocol.js').WaitingCheck} check - A waiting check.
 * @param {number} index - Its place among the waiting, from 0 for the next.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {string} 'billing tables, waiting 24m', with ', next' for the first.
 */
function waitingCheckFirstLine({label, arrivedAtUsec}, index, nowUsec) {
    const ageText = checkAgeText(arrivedAtUsec, nowUsec);
    const nextText = index === 0 ? NEXT_SUFFIX : '';
    return `${label}, waiting ${ageText}${nextText}`;
}

/**
 * @param {{neededMemoryBytes: number|null}} check - A check.
 * @returns {string[]} 'asked for 1.5 GiB'; none where it asked for no memory the sampler knows of.
 */
function askedForLines({neededMemoryBytes}) {
    return neededMemoryBytes === null ? [] : [`${ASKED_FOR_PREFIX}${formatMemorySizeInFull(neededMemoryBytes)}`];
}

/**
 * "+N more" of the second line: the labels it stands for, in the gate's order, at most MORE_TOOLTIP_NAME_LIMIT, then
 * the rest counted, those the sampler did not list included.
 *
 * @param {Array<import('./checksProtocol.js').WaitingCheck>} listedUnnamed - The listed checks past those named.
 * @param {number} unnamedCount - How many wait past those named, in all.
 * @returns {string[]} One label a line, then 'and <n> more'; none where every check is named.
 */
function moreWaitingLines(listedUnnamed, unnamedCount) {
    const labelLines = listedUnnamed.slice(0, MORE_TOOLTIP_NAME_LIMIT).map(check => check.label);
    const restCount = unnamedCount - labelLines.length;
    const restLines = restCount > 0 ? [`${MORE_REST_PREFIX}${restCount} more`] : [];
    return [...labelLines, ...restLines];
}

/**
 * Whether the queue is held long enough to be amber: nothing running for AMBER_FROM_SECONDS with checks waiting. What
 * lights the plate's "Checks held", read as the tile's words read it.
 *
 * @param {import('./checksProtocol.js').Checks|null} checks - The checks; null while they are not known.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {boolean} True while the tile is amber; false for checks not known.
 */
export function isChecksQueueHeld(checks, nowUsec) {
    if (checks === null || checks.isGateInstalled === false)
        return false;
    const waitingCount = Math.max(checks.waitingCount ?? 0, checks.waiting.length);
    return firstLineWords(checks, waitingCount, nowUsec, MOST_RUNNING_NAMED).isAmber;
}

/**
 * The plate's "Checks held" tooltip: what it means and its reading, as every caption's says them; with the queue
 * held, the gate's own sentence for why.
 *
 * @param {import('./checksProtocol.js').Checks|null} checks - The checks; null while they are not known.
 * @param {number} nowUsec - The wall clock, in microseconds.
 * @returns {string[]} The lines.
 */
export function checksHeldCaptionTooltipLines(checks, nowUsec) {
    const thresholdText = idleText(AMBER_FROM_SECONDS, false);
    const ruleText = `lights once nothing has run for ${thresholdText} with checks waiting`;
    const caption = PlateCaption.CHECKS_HELD;
    if (checks === null || checks.isGateInstalled === false)
        return [`${caption}: no reading; ${ruleText}`];
    const waitingCount = Math.max(checks.waitingCount ?? 0, checks.waiting.length);
    if (isChecksQueueHeld(checks, nowUsec)) {
        const heldText = checkAgeText(checks.hold.sinceUsec, nowUsec);
        const reason = checks.hold.reason;
        const reasonLines = reason === null ? [] : [reason];
        return [`${caption}: nothing has run for ${heldText}, with ${waitingCount} waiting; ${ruleText}`,
            ...reasonLines];
    }
    const readingText = checks.running.length > 0
        ? `${checks.running.length} running, ${waitingCount} waiting` : `none running, ${waitingCount} waiting`;
    return [`${caption}: ${readingText}; ${ruleText}`];
}
