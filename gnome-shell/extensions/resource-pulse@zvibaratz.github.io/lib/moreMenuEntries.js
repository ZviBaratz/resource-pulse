// What a "+N more" line's menu lists: the items its tile could not show (a Sessions group's sessions past those listed,
// the mounts past those Connections names), one entry each, in the tile's own order, and what its tooltip says. The
// menu is built from these at the click (moreMenu.js) and is a picture of that moment: an entry whose item has gone
// since does nothing when clicked.
//
// Pure: no Shell, St, Clutter, Pango or GLib import, so it runs under plain gjs.
import {DESTINATION_LINE_PREFIX} from './clickDestinations.js';
import {sessionRowContent} from './sessionsTileContent.js';

/** The last line of a "+N more" line's tooltip: where a click on it goes. */
export const MORE_LINE_DESTINATION_LINE = `${DESTINATION_LINE_PREFIX}a list of them`;
/** A session's entry carries no hour strip: the menu has no column for one. */
const NO_STRIP_COLUMN = Object.freeze({hasStripColumn: false});

/**
 * @typedef {object} MoreMenuEntry One row of a "+N more" menu.
 * @property {string} entryId - What a click on it activates: a session's id, or a mount link's id.
 * @property {string} iconName - Its mark: a session's state's icon, or a mount's.
 * @property {string} name - Its name.
 * @property {string[]} details - What follows the name, each in a column of its own: a session's idle age and memory,
 *     a mount's free space; none empty.
 * @property {boolean} isActivatable - Whether a click on it goes anywhere: a mount that no installed app opens, or
 *     that does not answer, takes none.
 */

/**
 * The items a "+N more" line stands for: the last `hiddenCount` of the items in the tile's order, since a tile lists
 * from the first and cuts the rest.
 *
 * @template T
 * @param {T[]} orderedItems - Every item, in the tile's order.
 * @param {number} hiddenCount - How many the tile could not show; clamped to 0 and to the items there are.
 * @returns {T[]} The hidden ones, in that order; none for a count of 0 or less.
 */
export function hiddenItems(orderedItems, hiddenCount) {
    const clampedCount = Math.min(Math.max(hiddenCount, 0), orderedItems.length);
    return orderedItems.slice(orderedItems.length - clampedCount);
}

/**
 * Keeps the texts that say something.
 *
 * @param {string[]} texts - The texts.
 * @returns {string[]} Those that are not empty.
 */
function saidTexts(texts) {
    return texts.filter(text => text !== '');
}

/**
 * The entries of a Sessions group's "+N more" menu: each hidden session with its state's mark, its name, its idle age
 * (a waiting session's wait) and its memory, as its row would show them. A click on any goes to the session.
 *
 * @param {object[]} hiddenSessionRows - The session rows the group's line stands for (hiddenItems), as
 *     parseSessionsSource reads them.
 * @returns {MoreMenuEntry[]} One entry each, in the same order.
 */
export function sessionMoreMenuEntries(hiddenSessionRows) {
    return hiddenSessionRows.map(sessionRow => {
        const rowContent = sessionRowContent(sessionRow, NO_STRIP_COLUMN);
        return {
            entryId: rowContent.id, iconName: rowContent.iconName, name: rowContent.name,
            details: saidTexts([rowContent.ageText, rowContent.memoryText]), isActivatable: true,
        };
    });
}

/**
 * The entries of Connections' "+N more" menu: each hidden mount with its icon, its name and what the list says after
 * it. A click goes where the mount's own link goes; a mount whose link goes nowhere is listed and takes no click.
 *
 * @param {import('./connectionsLinks.js').ConnectionsLink[]} hiddenMountLinks - The mounts the line stands for
 *     (hiddenItems).
 * @returns {MoreMenuEntry[]} One entry each, in the same order.
 */
export function mountMoreMenuEntries(hiddenMountLinks) {
    return hiddenMountLinks.map(mountLink => ({
        entryId: mountLink.linkId, iconName: mountLink.iconName, name: mountLink.name,
        details: saidTexts([mountLink.listDetail]), isActivatable: mountLink.destination !== null,
    }));
}

/**
 * The tooltip of Connections' "+N more": the hidden mounts' names, then where a click goes. Shown only while the line
 * stands for a mount.
 *
 * @param {import('./connectionsLinks.js').ConnectionsLink[]} hiddenMountLinks - The mounts the line stands for.
 * @returns {string[]} One line a mount, then MORE_LINE_DESTINATION_LINE; none for no mount.
 */
export function mountMoreLineTooltipLines(hiddenMountLinks) {
    if (hiddenMountLinks.length === 0)
        return [];
    return [...hiddenMountLinks.map(mountLink => mountLink.name), MORE_LINE_DESTINATION_LINE];
}

/**
 * How much shorter than the room above its line a menu must be for the shell's box pointer to move it there: the box
 * pointer moves a menu above its line only where it is strictly shorter than the room from the line's top to the work
 * area's top, in physical pixels.
 */
const ROOM_ABOVE_STRICTNESS_PX = 1;

/**
 * The tallest a "+N more" menu may be, in the stage's logical pixels, so that a long list scrolls on its monitor rather
 * than running off it. The menu opens below its line, and the shell's box pointer moves it above the line where it
 * does not fit below and does fit above, but never shortens it: so it is held to the room on the larger side, from the
 * line's edge to the work area's edge, less the gap the box pointer leaves at its line and the menu's own margins. A
 * menu no taller than the room below stays there; a taller one is short enough to fit above, and moves there. The
 * menu's arrow is inside the height held, so it takes no room of its own here.
 *
 * The box pointer decides to keep a menu below its line without the gap, then puts it the gap below the line: so
 * where a theme's gap is wider than the menu's margins, a menu that only just stays below runs past the work area by
 * the difference at most. GNOME Shell's own theme sets no gap on its popup menus.
 *
 * @param {object} room - The room the menu has; every length in the stage's physical pixels.
 * @param {number} room.lineTopPx - The top of the menu's line, from the stage's top.
 * @param {number} room.lineBottomPx - The bottom of the menu's line, from the stage's top.
 * @param {number} room.workAreaTopPx - The top of the work area of the line's monitor, from the stage's top.
 * @param {number} room.workAreaHeightPx - That work area's height.
 * @param {number} room.gapPx - The gap the box pointer leaves between a menu and its line.
 * @param {number} room.verticalMarginsPx - The menu's own margins above and below.
 * @param {number} room.scaleFactor - The stage's scale factor (1 or more).
 * @returns {number} The height, rounded down so it never overruns the room; 0 where nothing is left on either side.
 */
export function moreMenuMostHeightPx({
    lineTopPx, lineBottomPx, workAreaTopPx, workAreaHeightPx, gapPx, verticalMarginsPx, scaleFactor,
}) {
    const workAreaBottomPx = workAreaTopPx + workAreaHeightPx;
    const roomBelowPx = workAreaBottomPx - lineBottomPx - gapPx;
    const roomAbovePx = lineTopPx - workAreaTopPx - gapPx - ROOM_ABOVE_STRICTNESS_PX;
    const roomPx = Math.max(roomBelowPx, roomAbovePx) - verticalMarginsPx;
    return Math.max(Math.floor(roomPx / scaleFactor), 0);
}
