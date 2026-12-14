// The Checks tile's hour strip (lib/checksHour.js): the hour carried on to a later minute, and its rectangles.
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {MOVING_HOUR, NOW_USEC, READ_MINUTE_USEC, makeChecks} from './checksFixtures.js';
import * as checksHourModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksHour.js';
import {parseChecks} from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksProtocol.js';

const MICROSECONDS_PER_MINUTE = 60_000_000;
const HOUR_CELLS = 60;
/** The cases of isSameChecks both languages hold: the sampler's same_checks rows read the same file. */
const SAME_CHECKS_CASES_PATH = GLib.filename_from_uri(
    GLib.uri_resolve_relative(import.meta.url, 'fixtures/checks/same-checks-cases.json', GLib.UriFlags.NONE))[0];
/** The strip's lengths, as a session's strip has them: 2 px a minute, 14 px high; a check that ran is 7 px high. */
const CELL_WIDTH_PX = 2;
const STRIP_HEIGHT_PX = 14;
const BAND_HEIGHT_PX = 7;

/**
 * The hour some minutes after it was read.
 *
 * @param {object} fields - The checks object's fields to set.
 * @param {number} minutes - How many minutes after.
 * @returns {string|null} The hour.
 */
function hourAfter(fields, minutes) {
    return checksHourModule.checksHourAt(makeChecks(fields), NOW_USEC + minutes * MICROSECONDS_PER_MINUTE);
}

test('checks hour: in the minute it was read it is as sent; each later minute moves it one cell on, a check running ' +
    'where one is, and nothing where none is', () => {
    const hours = [hourAfter({}, 0), hourAfter({}, 0.4), hourAfter({}, 3), hourAfter({running: []}, 3)];
    assertEqual(hours, [MOVING_HOUR, MOVING_HOUR, `${MOVING_HOUR.slice(3)}rrr`, `${MOVING_HOUR.slice(3)}...`]);
});

test('checks hour: past an hour on, only what went on since is left, and it stays an hour long', () => {
    assertEqual([hourAfter({}, 61), hourAfter({running: []}, 100_000)],
        ['r'.repeat(HOUR_CELLS), '.'.repeat(HOUR_CELLS)]);
});

test('checks hour: the wall clock set back, or a minute the sampler did not say, leaves it as sent', () => {
    assertEqual([hourAfter({}, -5), hourAfter({hourLastMinuteUsec: null}, 5)], [MOVING_HOUR, MOVING_HOUR]);
});

test('checks hour: an hour shorter than sixty cells stands against now, quiet before it; none sent is none', () => {
    assertEqual([hourAfter({hour: 're'}, 0), hourAfter({hour: ''}, 1), hourAfter({hour: null}, 1)],
        [`${'.'.repeat(HOUR_CELLS - 2)}re`, `${'.'.repeat(HOUR_CELLS - 1)}r`, null]);
});

test('checks hour: its rectangles: a low band while a check ran, a full cell in a minute in which one ended, equal ' +
    'neighbours one rectangle, and nothing for a quiet minute', () => {
    const hour = `rrre${'.'.repeat(HOUR_CELLS - 6)}er`;
    const band = (firstCell, cellCount) => ({kind: 'ran', xPx: firstCell * CELL_WIDTH_PX,
        yPx: STRIP_HEIGHT_PX - BAND_HEIGHT_PX, widthPx: cellCount * CELL_WIDTH_PX, heightPx: BAND_HEIGHT_PX});
    const ended = firstCell => ({kind: 'ended', xPx: firstCell * CELL_WIDTH_PX, yPx: 0, widthPx: CELL_WIDTH_PX,
        heightPx: STRIP_HEIGHT_PX});
    assertEqual([checksHourModule.checksHourRectangles(hour), checksHourModule.checksHourRectangles(null),
        checksHourModule.checksHourRectangles('.'.repeat(HOUR_CELLS))],
    [[band(0, 3), ended(3), ended(HOUR_CELLS - 2), band(HOUR_CELLS - 1, 1)], [], []]);
});

test('checks hour: checks read again later with nothing new in them are the same checks; a check gone, a new one, ' +
    'or a minute that went otherwise are not', () => {
    const before = makeChecks();
    const readAgain = fields => makeChecks({hour: `${MOVING_HOUR.slice(2)}rr`,
        hourLastMinuteUsec: READ_MINUTE_USEC + 2 * MICROSECONDS_PER_MINUTE, ...fields});
    const isSame = checks => checksHourModule.isSameChecks(before, checks);
    assertEqual([isSame(readAgain({})), isSame(readAgain({waitingCount: 17})), isSame(readAgain({running: []})),
        isSame(readAgain({hour: `${MOVING_HOUR.slice(2)}er`})), checksHourModule.isSameChecks(null, before),
        checksHourModule.isSameChecks(before, null), checksHourModule.isSameChecks(null, null)],
    [true, false, false, false, false, false, true]);
});

test('checks hour: a time\'s minute is its wall-clock time in whole minutes since the epoch', () => {
    const readMinute = READ_MINUTE_USEC / MICROSECONDS_PER_MINUTE;
    assertEqual([0, MICROSECONDS_PER_MINUTE - 1, MICROSECONDS_PER_MINUTE, READ_MINUTE_USEC + 59e6]
        .map(checksHourModule.minuteIndexOfUsec), [0, 0, 1, readMinute]);
});

test('checks hour: every shared case of isSameChecks, each side read with parseChecks first, gives its isSame', () => {
    const [, casesBytes] = GLib.file_get_contents(SAME_CHECKS_CASES_PATH);
    const {cases} = JSON.parse(new TextDecoder().decode(casesBytes));
    const answers = cases.map(({name, earlier, later}) =>
        [name, checksHourModule.isSameChecks(parseChecks(earlier), parseChecks(later))]);
    assertEqual(answers, cases.map(({name, isSame}) => [name, isSame]));
});
