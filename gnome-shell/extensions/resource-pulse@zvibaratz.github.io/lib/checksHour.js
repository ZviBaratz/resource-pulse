// The Checks tile's hour strip: the last hour of the checks queue, a cell a minute, as lib/checksProtocol.js carries it
// in `hour`. Pure: no Gio, no GLib and no Shell import, so it runs under plain gjs with the clock given by hand.
//
// - A message says the hour as it was when it was read, and the sampler sends none while nothing changes. So whoever
//   draws the hour carries it on to the present minute itself (checksHourAt): each minute gone by since is one in which
//   a check ran where one is running, and a quiet one where none is, for a start or an end is a change, and is sent.
// - By the same rule the sampler, and the tests' double, tell a change from the mere passing of time (isSameChecks).
// - A minute is wall-clock time, not monotonic, because the strip is drawn against "now", as a session's is.
import {CHECKS_HOUR_CELLS, CHECKS_HOUR_LETTERS} from './checksProtocol.js';
import {MICROSECONDS_PER_SECOND, SECONDS_PER_MINUTE} from './constants.js';
import {
    SESSION_STRIP_CELL_WIDTH_PX, SESSION_STRIP_HEIGHT_PX, SESSION_STRIP_WORKING_BAND_HEIGHT_PX,
} from './drawingConstants.js';
import {isSameAsJson} from './jsonFields.js';

const MICROSECONDS_PER_MINUTE = SECONDS_PER_MINUTE * MICROSECONDS_PER_SECOND;

/**
 * @param {number} usec - A wall-clock time, in microseconds since the epoch.
 * @returns {number} Its minute: whole minutes since the epoch.
 */
export function minuteIndexOfUsec(usec) {
    return Math.floor(usec / MICROSECONDS_PER_MINUTE);
}

/** What a rectangle of the strip draws: minutes in which a check ran, or a minute in which one ended. */
export const ChecksHourRectangleKind = Object.freeze({RAN: 'ran', ENDED: 'ended'});

/**
 * The hour as it stands at a time: the one sent, carried on to that time's minute.
 *
 * @param {import('./checksProtocol.js').Checks} checks - The checks.
 * @param {number} atUsec - A wall-clock time, in microseconds.
 * @returns {string|null} CHECKS_HOUR_CELLS letters, the last one that minute's, quiet minutes before the first one
 *     sent; as sent when the time is before the hour's last minute (the wall clock set back) or that minute was not
 *     said; null when the checks carry no hour.
 */
export function checksHourAt({hour, hourLastMinuteUsec, running}, atUsec) {
    if (hour === null)
        return null;
    const minutesGoneBy = hourLastMinuteUsec === null
        ? 0 : Math.max(0, minuteIndexOfUsec(atUsec) - minuteIndexOfUsec(hourLastMinuteUsec));
    const letterSince = running.length > 0 ? CHECKS_HOUR_LETTERS.ran : CHECKS_HOUR_LETTERS.quiet;
    const lettersSince = letterSince.repeat(Math.min(minutesGoneBy, CHECKS_HOUR_CELLS));
    return `${hour}${lettersSince}`.slice(-CHECKS_HOUR_CELLS).padStart(CHECKS_HOUR_CELLS, CHECKS_HOUR_LETTERS.quiet);
}

/**
 * Says whether checks read later are the same checks, so that nothing new is to be drawn or sent: equal once the
 * earlier ones' hour is carried on to the later ones' minute.
 *
 * @param {import('./checksProtocol.js').Checks|null} earlierChecks - The checks sent last.
 * @param {import('./checksProtocol.js').Checks|null} laterChecks - The checks read since.
 * @returns {boolean} True when only time has passed.
 */
export function isSameChecks(earlierChecks, laterChecks) {
    if (earlierChecks === null || laterChecks === null)
        return earlierChecks === laterChecks;
    const {hourLastMinuteUsec} = laterChecks;
    const hourCarriedOn = hourLastMinuteUsec === null
        ? earlierChecks.hour : checksHourAt(earlierChecks, hourLastMinuteUsec);
    const laterHour = hourLastMinuteUsec === null ? laterChecks.hour : checksHourAt(laterChecks, hourLastMinuteUsec);
    return isSameAsJson({...earlierChecks, hour: hourCarriedOn, hourLastMinuteUsec}, {...laterChecks, hour: laterHour});
}

/**
 * The rectangles of the hour strip, in the strip's own pixels: a session strip's size, a cell a minute. Equal
 * neighbours are one rectangle. The track along the strip's foot is the drawing's own.
 *
 * @param {string|null} hour - The hour at the time it is drawn (checksHourAt).
 * @returns {Array<{kind: string, xPx: number, yPx: number, widthPx: number, heightPx: number}>} A minute in which a
 *     check ran is a low band along the foot; one in which a check ended fills the strip's height; a quiet one draws
 *     nothing. Empty for no hour.
 */
export function checksHourRectangles(hour) {
    const rectangles = [];
    [...hour ?? ''].forEach((letter, cellIndex) => {
        if (letter === CHECKS_HOUR_LETTERS.quiet)
            return;
        const kind = letter === CHECKS_HOUR_LETTERS.ended
            ? ChecksHourRectangleKind.ENDED : ChecksHourRectangleKind.RAN;
        const xPx = cellIndex * SESSION_STRIP_CELL_WIDTH_PX;
        const previous = rectangles.at(-1);
        if (previous !== undefined && previous.kind === kind && previous.xPx + previous.widthPx === xPx) {
            previous.widthPx += SESSION_STRIP_CELL_WIDTH_PX;
            return;
        }
        const heightPx = kind === ChecksHourRectangleKind.ENDED
            ? SESSION_STRIP_HEIGHT_PX : SESSION_STRIP_WORKING_BAND_HEIGHT_PX;
        rectangles.push({kind, xPx, yPx: SESSION_STRIP_HEIGHT_PX - heightPx, widthPx: SESSION_STRIP_CELL_WIDTH_PX,
            heightPx});
    });
    return rectangles;
}
