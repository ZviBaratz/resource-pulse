// The monitor's three heights in the layout's sheet, each held to what the monitor tile needs at the same line boxes.
//
// A form's height in the sheet is the sum of its fixed parts and its lines (lib/measuredLengths.js). The tile needs
// more wherever a figure and the lines under it are taller than their track's fixed trace
// (lib/monitorGeometry.js monitorHeightNeedPx), which larger text brings: without that height the lines under a
// figure run on into the row below it. So after the sheet's heights are measured, each form's is raised to the
// tile's need, and the composition then gives the tile a height that holds every part of it.
//
// - The need is computed from the line boxes of the same read as the sheet's heights, so the composition and the
//   tile count from one set of lines. A line that reads badly counts at the default text size's box, as the tile
//   draws it then (lib/tileLineBoxes.js); so with nothing read at all, the heights are the needs at that size.
// - A height already at its need or over it stays, and a sheet with every height so is given back itself.
// - A need past MOST_READING_PX, which only line boxes near that bound give, is not taken: the layout would refuse
//   the whole sheet for it.
//
// It stands apart from lib/measuredLengths.js because lib/monitorGeometry.js imports that module. Pure: no Shell,
// St, Clutter or GLib import, so it runs under plain gjs.
import {MOST_READING_PX, withValueAt} from './measuredLengths.js';
import {MonitorForm, monitorHeightNeedPx} from './monitorGeometry.js';

/** Where a form's height stands in the sheet, before the form's own key. */
const MONITOR_HEIGHTS_PATH = Object.freeze(['monitor', 'heightPxByForm']);

/**
 * The layout's sheet with each of the monitor's three heights at least what the tile needs at these line boxes: a
 * copy, frozen along each path it sets, with every other length shared with the sheet handed in, which is not
 * changed.
 *
 * @param {*} sheet - The sheet, its heights already measured (lib/measuredLengths.js measuredSheet). A form whose
 *     height is not a finite number takes its need; anything but an object is taken as an empty sheet.
 * @param {*} lineBoxesPx - The measured line boxes of the same read, keyed by LineKind value.
 * @returns {object} The sheet; the one handed in where no height had to be raised.
 */
export function sheetHoldingMonitorHeightNeeds(sheet, lineBoxesPx) {
    let heldSheet = sheet;
    for (const form of Object.values(MonitorForm)) {
        const sheetHeightPx = sheet?.monitor?.heightPxByForm?.[form];
        const needPx = monitorHeightNeedPx({form, lineBoxesPx});
        const isHeightKnown = typeof sheetHeightPx === 'number' && Number.isFinite(sheetHeightPx);
        const isNeedHeld = isHeightKnown && sheetHeightPx >= needPx;
        if (isNeedHeld || needPx > MOST_READING_PX)
            continue;
        heldSheet = withValueAt(heldSheet, [...MONITOR_HEIGHTS_PATH, form], needPx);
    }
    return heldSheet;
}
