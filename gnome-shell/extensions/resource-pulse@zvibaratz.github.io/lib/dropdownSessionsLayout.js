// The top-bar dropdown's Sessions tile as numbers: one column at the system card's width, no taller than what it lists
// and never more than the room the panel's monitor leaves the menu, held between a floor and a cap.
//
// - What it lists is the height one column needs to list every session it holds (lib/sessionsFlow.js
//   sessionsListHeightPx): what stands above the columns, then each group's heading and rows. A short list gives a
//   short tile, and so a short menu.
// - The room is the menu's own max-height (the shell sets it at each open, from the panel's monitor's work area) less
//   everything else the menu draws. A list taller than it fills it, cut short as the flow cuts it, up to
//   DROPDOWN_SESSIONS_MOST_HEIGHT_PX.
// - The floor is what stands above the columns and the five groups' headings, whatever the sessions, so a list of
//   none or of one stands at it. On a room under it the tile still takes it, and the menu runs past the screen's foot
//   as any menu taller than its screen does.
// - A figure that cannot be read leaves no room, so the tile stands at its floor, never at 0 or NaN; a menu with no
//   max-height leaves the most.
// - The tile first builds the rows one column at the cap can list at the lengths it is made with, under the cockpit
//   tile's SESSIONS_TILE_FIRST_ROW_COUNT; a later placement that needs more builds them then (sessionsTile.js).
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {DEFAULT_COCKPIT_SIZES} from './cockpitCompositionSizes.js';
import {SESSION_GROUP_ORDER} from './sessionOrder.js';
import {
    DEFAULT_SESSIONS_TILE_LENGTHS, mostSessionsATileLists, sessionsListHeightPx, sessionsTileLengthsInWholePixels,
} from './sessionsFlow.js';

/** The tallest the dropdown's Sessions tile grows, whatever room the screen leaves. */
export const DROPDOWN_SESSIONS_MOST_HEIGHT_PX = 560;
/** The dropdown's Sessions tile is one column. */
export const DROPDOWN_SESSIONS_COLUMN_COUNT = 1;
/** No room: what a figure that cannot be read leaves the tile, which then stands at its floor. */
const NO_ROOM_PX = 0;

/**
 * The tile's lengths, whole, or the defaults where they cannot be read (lib/sessionsFlow.js's rule).
 *
 * @param {*} lengths - The lengths given.
 * @returns {object} Lengths the flow can use.
 */
function usableLengthsOf(lengths) {
    return sessionsTileLengthsInWholePixels(lengths) ?? DEFAULT_SESSIONS_TILE_LENGTHS;
}

/**
 * Whether a figure is a finite number.
 *
 * @param {*} value - The figure.
 * @returns {boolean} True for a finite number.
 */
function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * The tile's floor: what stands above its columns and the five groups' headings.
 *
 * @param {*} lengths - The tile's lengths (lib/sessionsFlow.js DEFAULT_SESSIONS_TILE_LENGTHS's shape); the defaults
 *     where they cannot be read.
 * @returns {number} The least height, in px.
 */
export function dropdownSessionsLeastHeightPx(lengths) {
    const {aboveColumnsHeightPx, groupHeadingHeightPx} = usableLengthsOf(lengths);
    return aboveColumnsHeightPx + SESSION_GROUP_ORDER.length * groupHeadingHeightPx;
}

/**
 * The room the menu leaves the tile: its max-height less the rest of it; the most where the menu has no max-height
 * (a negative one, as a theme node answers for none); none where a figure is not a finite number of 0 or more.
 *
 * @param {*} menuMostHeightPx - The menu's max-height.
 * @param {*} restOfMenuHeightPx - Everything else the menu draws: its other items and its own frame.
 * @returns {number} The room, in px.
 */
function roomForTilePx(menuMostHeightPx, restOfMenuHeightPx) {
    if (!isFiniteNumber(menuMostHeightPx))
        return NO_ROOM_PX;
    if (menuMostHeightPx < 0)
        return DROPDOWN_SESSIONS_MOST_HEIGHT_PX;
    if (!isFiniteNumber(restOfMenuHeightPx) || restOfMenuHeightPx < 0)
        return NO_ROOM_PX;
    return Math.floor(menuMostHeightPx - restOfMenuHeightPx);
}

/**
 * The tile's height: the smaller of the room the menu leaves it and the height its list needs, held between its floor
 * and DROPDOWN_SESSIONS_MOST_HEIGHT_PX. The floor wins where the two cross.
 *
 * @param {object} menu - The menu's figures, read as it opens, and what the tile lists.
 * @param {*} menu.menuMostHeightPx - The menu's max-height, from its theme node.
 * @param {*} menu.restOfMenuHeightPx - Everything else the menu draws.
 * @param {*} menu.lengths - The tile's lengths.
 * @param {*} menu.sessionCountByState - How many sessions each state holds in what the tile draws, as
 *     lib/sessionsFlow.js sessionsFlow takes it; null where the tile says why it lists none, which lists nothing.
 * @returns {number} The height, in whole px.
 */
export function dropdownSessionsHeightPx({menuMostHeightPx, restOfMenuHeightPx, lengths, sessionCountByState}) {
    const roomPx = roomForTilePx(menuMostHeightPx, restOfMenuHeightPx);
    const listHeightPx = sessionsListHeightPx({sessionCountByState, lengths});
    const tallestPx = Math.min(DROPDOWN_SESSIONS_MOST_HEIGHT_PX, roomPx, listHeightPx);
    return Math.max(dropdownSessionsLeastHeightPx(lengths), tallestPx);
}

/**
 * The rows the tile builds when it is made: what one column at the cap can list at the lengths it is made with.
 *
 * @param {*} lengths - The tile's lengths; the defaults where they cannot be read.
 * @returns {number} The rows.
 */
export function dropdownSessionsFirstRowCount(lengths) {
    return mostSessionsATileLists({
        columnCount: DROPDOWN_SESSIONS_COLUMN_COUNT, tileHeightPx: DROPDOWN_SESSIONS_MOST_HEIGHT_PX,
        lengths: usableLengthsOf(lengths),
    });
}

/**
 * The placement sessionsTile.js setLayout takes: one column at the system card's width, and the composition's column
 * gap, which one column never uses.
 *
 * @param {object} placement - The tile's figures.
 * @param {number} placement.cardWidthPx - The system card's width.
 * @param {number} placement.heightPx - The tile's height (dropdownSessionsHeightPx).
 * @param {object} placement.lengths - The tile's lengths.
 * @param {object} placement.lineBoxesPx - The measured line boxes.
 * @param {object} placement.textWidthsPx - The Sessions tile's text widths.
 * @returns {object} The placement.
 */
export function dropdownSessionsLayout({cardWidthPx, heightPx, lengths, lineBoxesPx, textWidthsPx}) {
    return {
        widthPx: cardWidthPx, heightPx, columnCount: DROPDOWN_SESSIONS_COLUMN_COUNT, lengths, lineBoxesPx,
        textWidthsPx, columnGapPx: DEFAULT_COCKPIT_SIZES.sessions.columnGapPx,
    };
}
