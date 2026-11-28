// lib/dropdownSessionsLayout.js: the top-bar dropdown's Sessions tile as numbers: its height from the room the menu
// leaves, its floor and its cap, the rows it builds first, and the placement the tile takes.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as dropdownSessionsLayout from '../extensions/resource-pulse@zvibaratz.github.io/lib/dropdownSessionsLayout.js';
import {
    DEFAULT_SESSIONS_TILE_LENGTHS, mostSessionsATileLists,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsFlow.js';
import {SESSIONS_TILE_FIRST_ROW_COUNT} from '../extensions/resource-pulse@zvibaratz.github.io/lib/drawingConstants.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {
    wrappedRowPlacements, wrappedRowsRequestedWidth,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/wrappedRows.js';

/** The Sessions tile's lengths St gives at text scaling 1.25 in the isolated nested shell. */
const LENGTHS_AT_1_25 = Object.freeze({
    aboveColumnsHeightPx: 90, groupHeadingHeightPx: 28, moreLineHeightPx: 26,
    rowHeightPxByState: Object.freeze({blocked: 50, working: 29, done: 26, idle: 26, unknown: 26}),
});
/** The cap, written out so a changed cap fails here. */
const MOST_HEIGHT_PX = 560;
/** The floor at the default lengths: what stands above the columns, 80, and five headings of 24. */
const LEAST_HEIGHT_AT_DEFAULTS_PX = 200;
/** What a theme node answers for a max-height it does not set. */
const NO_MOST_HEIGHT_PX = -1;

/**
 * The height for a room: a menu that may be `menuMostHeightPx` high, of which the rest of the menu takes 392 px.
 *
 * @param {*} menuMostHeightPx - The menu's max-height.
 * @param {object} [lengths] - The tile's lengths.
 * @returns {number} The tile's height.
 */
function heightForMenuOf(menuMostHeightPx, lengths = DEFAULT_SESSIONS_TILE_LENGTHS) {
    return dropdownSessionsLayout.dropdownSessionsHeightPx({menuMostHeightPx, restOfMenuHeightPx: 392, lengths});
}

test('dropdownSessionsLayout: the tile takes the room the menu leaves, 356 px of a menu 748 high (a fraction of a ' +
    'pixel left out), and 560 at most however tall the screen', () =>
    assertEqual([748, 748.6, 952, 1400].map(menuMostHeightPx => heightForMenuOf(menuMostHeightPx)),
        [356, 356, MOST_HEIGHT_PX, MOST_HEIGHT_PX]));

/**
 * The rest of a menu 742 px high (the isolated nested shell's at 1280 x 800) with no caption lit, the menu's 6 px gap
 * under the captions' line once it shows, and the line as its own layout packs it (lib/wrappedRows.js): its cells
 * 22 px high and 6 px apart, at the card's width at text scaling 1, 416 px. The cells' widths are of the order of the
 * captions' there: the fixture's own two (the waiting caption and Mount), and eight lit at once.
 */
const MENU_AT_800_MOST_HEIGHT_PX = 742;
const REST_WITH_NO_CAPTION_PX = 330;
const GAP_UNDER_CAPTIONS_PX = 6;
const CAPTIONS_LINE_WIDTH_PX = 416;
const CAPTION_CELL_GAP_PX = 6;
const CAPTION_CELL_HEIGHT_PX = 22;
const FIXTURE_CAPTION_WIDTHS_PX = [126, 58];
const EIGHT_CAPTION_WIDTHS_PX = [126, 72, 74, 64, 82, 70, 58, 106];

/**
 * The captions' line as its layout packs cells of the given widths into a line of the given width.
 *
 * @param {number[]} cellWidthsPx - The lit cells' widths.
 * @param {number} lineWidthPx - The width the line is asked at.
 * @returns {{rowCount: number, heightPx: number}} Its rows, and their height with the gaps between them.
 */
function packedCaptionsLine(cellWidthsPx, lineWidthPx) {
    const cellSizes = cellWidthsPx.map(width => ({width, height: CAPTION_CELL_HEIGHT_PX}));
    const {rowCount, height} = wrappedRowPlacements({cellSizes, lineWidth: lineWidthPx, gap: CAPTION_CELL_GAP_PX});
    return {rowCount, heightPx: height};
}

/**
 * The tile's height under a captions' line: the rest of the menu is the rest with no caption, and the line with the
 * gap under it once it shows a row.
 *
 * @param {{heightPx: number}} captionsLine - The line, as packedCaptionsLine gives it.
 * @returns {{tileHeightPx: number, menuHeightPx: number}} The tile's height, and the menu's with it.
 */
function placedUnderCaptions({heightPx}) {
    const restOfMenuHeightPx = REST_WITH_NO_CAPTION_PX + (heightPx === 0 ? 0 : heightPx + GAP_UNDER_CAPTIONS_PX);
    const tileHeightPx = dropdownSessionsLayout.dropdownSessionsHeightPx({
        menuMostHeightPx: MENU_AT_800_MOST_HEIGHT_PX, restOfMenuHeightPx, lengths: DEFAULT_SESSIONS_TILE_LENGTHS,
    });
    return {tileHeightPx, menuHeightPx: tileHeightPx + restOfMenuHeightPx};
}

test('dropdownSessionsLayout: the captions\' line takes from the tile the rows its own layout packs (lib/' +
    'wrappedRows.js) at the card\'s 416 px: none lit, the fixture\'s two in one row, eight in two, then none again, ' +
    'so the menu stays 742 px high whatever is lit; packed at no width (its widest cell\'s), the fixture\'s two ' +
    'would take two rows and leave the tile a row short of its room', () => {
    const lines = [[], FIXTURE_CAPTION_WIDTHS_PX, EIGHT_CAPTION_WIDTHS_PX, []]
        .map(cellWidthsPx => packedCaptionsLine(cellWidthsPx, CAPTIONS_LINE_WIDTH_PX));
    const placements = lines.map(placedUnderCaptions);
    const lineAtNoWidth = packedCaptionsLine(FIXTURE_CAPTION_WIDTHS_PX,
        wrappedRowsRequestedWidth(FIXTURE_CAPTION_WIDTHS_PX));
    assertEqual({
        rowCounts: lines.map(({rowCount}) => rowCount),
        tileHeightsPx: placements.map(({tileHeightPx}) => tileHeightPx),
        menuHeightsPx: placements.map(({menuHeightPx}) => menuHeightPx),
        atNoWidth: {rowCount: lineAtNoWidth.rowCount, ...placedUnderCaptions(lineAtNoWidth)},
    }, {
        rowCounts: [0, 1, 2, 0],
        tileHeightsPx: [412, 384, 356, 412],
        menuHeightsPx: Array(4).fill(MENU_AT_800_MOST_HEIGHT_PX),
        atNoWidth: {rowCount: 2, tileHeightPx: 356, menuHeightPx: MENU_AT_800_MOST_HEIGHT_PX},
    });
});

test('dropdownSessionsLayout: a room under the floor gives the floor, the header and five headings, so the menu ' +
    'runs past the screen\'s foot as any menu taller than its screen', () =>
    assertEqual([591, 500, 392, 0].map(menuMostHeightPx => heightForMenuOf(menuMostHeightPx)),
        Array(4).fill(LEAST_HEIGHT_AT_DEFAULTS_PX)));

test('dropdownSessionsLayout: a menu with no max-height (its theme node answers -1) leaves the most; a figure that ' +
    'is not a finite number leaves no room, so the tile stands at its floor, never at 0 or NaN', () =>
    assertEqual({
        noMost: heightForMenuOf(NO_MOST_HEIGHT_PX),
        odd: [Number.NaN, undefined, null, '748', Number.POSITIVE_INFINITY].map(heightForMenuOf),
        oddRest: [Number.NaN, undefined, -5].map(restOfMenuHeightPx => dropdownSessionsLayout.dropdownSessionsHeightPx({
            menuMostHeightPx: 748, restOfMenuHeightPx, lengths: DEFAULT_SESSIONS_TILE_LENGTHS,
        })),
    }, {
        noMost: MOST_HEIGHT_PX,
        odd: Array(5).fill(LEAST_HEIGHT_AT_DEFAULTS_PX),
        oddRest: Array(3).fill(LEAST_HEIGHT_AT_DEFAULTS_PX),
    }));

test('dropdownSessionsLayout: the floor follows the text, 200 at the default lengths and 230 at 1.25\'s, whatever ' +
    'the sessions; lengths that cannot be read are the defaults\'', () =>
    assertEqual([DEFAULT_SESSIONS_TILE_LENGTHS, LENGTHS_AT_1_25, null, {aboveColumnsHeightPx: 'tall'}]
        .map(lengths => dropdownSessionsLayout.dropdownSessionsLeastHeightPx(lengths)),
    [LEAST_HEIGHT_AT_DEFAULTS_PX, 230, LEAST_HEIGHT_AT_DEFAULTS_PX, LEAST_HEIGHT_AT_DEFAULTS_PX]));

test('dropdownSessionsLayout: the floor the cap cannot pass: where the header and five headings are taller than 560, ' +
    'the tile takes them', () => {
    const tallLengths = {...DEFAULT_SESSIONS_TILE_LENGTHS, aboveColumnsHeightPx: 300, groupHeadingHeightPx: 60};
    assertEqual(heightForMenuOf(1400, tallLengths), 600);
});

test('dropdownSessionsLayout: the tile is placed as one column at the system card\'s width, with the lengths, line ' +
    'boxes and text widths it is handed, and the composition\'s column gap, which one column never uses', () => {
    const lineBoxesPx = {'rp-tile-text-row': 18};
    const textWidthsPx = {age: 36, memory: 45, nameBesideStrip: 137, fullName: 218};
    assertEqual(dropdownSessionsLayout.dropdownSessionsLayout({
        cardWidthPx: 416, heightPx: 356, lengths: LENGTHS_AT_1_25, lineBoxesPx, textWidthsPx,
    }), {
        widthPx: 416, heightPx: 356, columnCount: 1, lengths: LENGTHS_AT_1_25, lineBoxesPx, textWidthsPx,
        columnGapPx: DEFAULT_COCKPIT_SIZES.sessions.columnGapPx,
    });
});

test('dropdownSessionsLayout: the tile first builds the rows one column 560 px high can list at the lengths it is ' +
    'made with, 22 at the defaults and 18 at 1.25\'s (lengths that cannot be read are the defaults\'), under the ' +
    'cockpit tile\'s 48', () => {
    const firstRowCounts = [DEFAULT_SESSIONS_TILE_LENGTHS, LENGTHS_AT_1_25, null]
        .map(lengths => dropdownSessionsLayout.dropdownSessionsFirstRowCount(lengths));
    assertEqual({
        firstRowCounts,
        fromTheFlow: firstRowCounts[0] === mostSessionsATileLists({
            columnCount: 1, tileHeightPx: MOST_HEIGHT_PX, lengths: DEFAULT_SESSIONS_TILE_LENGTHS,
        }),
        underTheCockpitTiles: firstRowCounts.every(rowCount => rowCount < SESSIONS_TILE_FIRST_ROW_COUNT),
    }, {firstRowCounts: [22, 18, 22], fromTheFlow: true, underTheCockpitTiles: true});
});
