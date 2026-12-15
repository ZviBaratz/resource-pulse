// What a Heaviest row says while the pointer is on it: the app's whole name (the tile cuts a long one), its CPU share
// and its memory together, as far as each ranking lists it, that it has no window, and where a click goes: its window,
// or with none Resources, where a system monitor is installed; with neither it names no destination.
// Whether it has one is known a moment after the pointer comes to the row, before the tooltip shows.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {RESOURCES_DESTINATION_LINE, WINDOW_DESTINATION_LINE} from './clickDestinations.js';
import {formatMemorySizeInFull, formatWholePercent} from './format.js';

/** Between the readings on their line. */
const READING_SEPARATOR = ' · ';
const NO_WINDOW_TEXT = 'no window';

/**
 * @param {Array<object>|null} ranking - A ranking of a scan's apps; null for none.
 * @param {string} groupKey - The row's group key.
 * @returns {object|undefined} The group's entry; undefined where the ranking does not list it.
 */
function rankedEntryOf(ranking, groupKey) {
    return ranking?.find(entry => entry.groupKey === groupKey);
}

/**
 * A Heaviest row's tooltip.
 *
 * @param {object} row - The row.
 * @param {{cpuRanking: Array<object>|null, memoryRanking: Array<object>|null}} row.apps - The scan it is drawn from.
 * @param {string} row.groupKey - Its group key.
 * @param {string} row.name - Its app's name.
 * @param {boolean|null} row.hasWindow - Whether its group has a window, which a click then goes to; null while that is
 *     being looked up, and the lines say neither.
 * @param {boolean} row.isResourcesOpenable - Whether a system monitor is installed, which a click on a group with no
 *     window goes to.
 * @returns {string[]} For example ['Chromium', '4% CPU · 3.3 GiB memory', '↗ its window'].
 */
export function heaviestRowTooltipLines({apps, groupKey, name, hasWindow, isResourcesOpenable}) {
    const cpuEntry = rankedEntryOf(apps.cpuRanking, groupKey);
    const memoryEntry = rankedEntryOf(apps.memoryRanking, groupKey);
    const readings = [];
    if (cpuEntry !== undefined)
        readings.push(`${formatWholePercent(cpuEntry.cpuPercent)} CPU`);
    if (memoryEntry !== undefined)
        readings.push(`${formatMemorySizeInFull(memoryEntry.memoryBytes)} memory`);
    if (hasWindow === false)
        readings.push(NO_WINDOW_TEXT);
    const lines = [name, readings.join(READING_SEPARATOR)];
    if (hasWindow === true)
        lines.push(WINDOW_DESTINATION_LINE);
    else if (hasWindow === false && isResourcesOpenable)
        lines.push(RESOURCES_DESTINATION_LINE);
    return lines;
}
