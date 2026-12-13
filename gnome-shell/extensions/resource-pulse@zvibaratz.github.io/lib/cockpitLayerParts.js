// Which plates and tiles the cockpit's layer holds for a layout, and how each is laid out: from the composition's
// rectangle for it (lib/cockpitComposition.js) and one read of the cockpit's lengths (cockpitLengthsMeasurer.js).
// The layer builds the parts this module names and hands each the layout it gives. Pure: no Shell, St, Clutter or
// GLib import, so it runs under plain gjs.
//
// - A layout's parts are one plate for each group that draws a card, and one tile for each card drawn: each known
//   card once, at the first place the layout names it (lib/plateCaptions.js). A group is told by its place in the
//   layout, as the composition tells it, so a plate's captions are its own group's whatever groups before it draw
//   nothing. Where a composition leaves the checks queue's tile out, the plates are the layout's without that card
//   (cockpitLayerPlatesAsPlaced), so no plate carries a "Checks held" that could not light.
// - Every tile is handed lengths from the read the composition was computed with, so the size the composition gives
//   a tile is the size the tile lays itself out against: the line boxes, the tile's own text widths, and the sheet's
//   own lengths where the tile takes one (Heaviest's stop, the gap between two columns of Sessions).
// - With nothing measured (no measurer, or a read that threw) the lengths are DEFAULT_COCKPIT_LENGTHS, and each tile
//   and plate takes its own defaults for what was not read.
// - A part that cannot be laid out at a placement has a journal line of its own, named by the part
//   (cockpitPartLayoutFailureContext), so one part's failure is written whatever another's was.
import {layoutWithoutTheChecksCard} from './checksPresence.js';
import {COCKPIT_TILE_CARD_ID} from './cockpitCompositionGroups.js';
import {DEFAULT_COCKPIT_SIZES} from './cockpitCompositionSizes.js';
import {cockpitPlateId} from './cockpitWiring.js';
import {ANNUNCIATOR_CELL_FIXED_HEIGHT_PX} from './drawingConstants.js';
import {LineKind, wholeReadingPx} from './measuredLengths.js';
import {sheetHoldingMonitorHeightNeeds} from './measuredMonitorHeights.js';
import {monitorNowColumnWidthPx} from './monitorGeometry.js';
import {plateCaptionsByGroup} from './plateCaptions.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from './sessionsFlow.js';

/**
 * @typedef {object} CockpitLengths One read of the cockpit's lengths, as the measurer's getters give them.
 * @property {object} sheet - The sizes the composition is computed with.
 * @property {Array<number|null>} plateLegendWidthsPx - Each group's plate legend, by the group's place.
 * @property {object} sessionsLengths - The Sessions tile's lengths.
 * @property {object} textWidthsPx - Each tile's text widths, by its key; a tile left out takes its defaults.
 * @property {object|null} lineBoxesPx - Each kind of line's box, keyed by LineKind value; null where none was read.
 * @property {number|null} countSlotWidthPx - The "Waiting on you" cell's one width; null where not read.
 */

/**
 * The lengths with nothing measured: the composition's default sizes, the monitor's three heights held to what its
 * tile needs at the default text size's lines (which is how the tile draws with no line read), the Sessions tile's
 * default lengths, and nothing read beside them.
 *
 * @type {CockpitLengths}
 */
export const DEFAULT_COCKPIT_LENGTHS = Object.freeze({
    sheet: sheetHoldingMonitorHeightNeeds(DEFAULT_COCKPIT_SIZES, null),
    plateLegendWidthsPx: Object.freeze([]),
    sessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
    textWidthsPx: Object.freeze({}),
    lineBoxesPx: null,
    countSlotWidthPx: null,
});

/**
 * @typedef {object} CockpitLayerPlate A plate the layer holds.
 * @property {string} plateId - Its id among the layer's parts (lib/cockpitWiring.js cockpitPlateId).
 * @property {number} groupIndex - Its group's place in the layout, which a composition's plate names too.
 * @property {import('./plateCaptions.js').PlateCaptions} plateCaptions - Its captions and the cards its group draws.
 */

/**
 * The parts the layer holds for a layout: a plate for each group that draws a card, in the layout's order, and the
 * cards drawn, each once, in the layout's order.
 *
 * @param {*} groups - The layout's groups, as the protocol's lenient reader gives them.
 * @returns {{plates: CockpitLayerPlate[], tileCardIds: string[]}} The plates and the tiles' card ids; none of either
 *     for a layout that draws no card, or groups that are not a list.
 */
export function cockpitLayerPartsOf(groups) {
    const plates = [];
    plateCaptionsByGroup(groups).forEach((plateCaptions, groupIndex) => {
        if (plateCaptions !== null)
            plates.push({plateId: cockpitPlateId(groupIndex), groupIndex, plateCaptions});
    });
    return {plates, tileCardIds: plates.flatMap(plate => plate.plateCaptions.drawnCardIds)};
}

/**
 * The plates the layer holds for a layout as a composition places it: where the composition leaves the checks
 * queue's tile out (its group has no room for it), the plates of the layout without that card, so no plate carries
 * "Checks held", which takes no room and could never light there; otherwise the layout's own (cockpitLayerPartsOf).
 * The two have the same plates, by the same ids: only the captions of the plate whose group names the card differ.
 *
 * @param {*} groups - The layout's groups, as the protocol's lenient reader gives them.
 * @param {boolean} isChecksTileLeftOut - The layout names the checks queue's tile and the composition places none.
 * @returns {CockpitLayerPlate[]} The plates.
 */
export function cockpitLayerPlatesAsPlaced(groups, isChecksTileLeftOut) {
    const placedGroups = isChecksTileLeftOut ? layoutWithoutTheChecksCard({groups}).groups : groups;
    return cockpitLayerPartsOf(placedGroups).plates;
}

/** What each tile's setLayout is handed beside its size, by its card id. */
const TILE_LAYOUT_PARTS_BY_CARD_ID = Object.freeze({
    [COCKPIT_TILE_CARD_ID.MONITOR]: ({tile, lengths, hasSessionsTile}) => ({
        form: tile.monitorForm,
        // The agents track counts the sessions the Sessions tile lists, so it is drawn only beside one.
        hasAgentsTrack: hasSessionsTile,
        lineBoxesPx: lengths.lineBoxesPx,
        nowColumnWidthPx: monitorNowColumnWidthPx(lengths.textWidthsPx.monitor),
    }),
    [COCKPIT_TILE_CARD_ID.HEAVIEST]: ({tile, lengths}) => ({
        rankingRowCount: tile.rankingRowCount,
        lineBoxesPx: lengths.lineBoxesPx,
        textWidthsPx: lengths.textWidthsPx.heaviest,
        stopWidthPx: lengths.sheet.heaviest.stopWidthPx,
    }),
    [COCKPIT_TILE_CARD_ID.CONNECTIONS]: ({tile, lengths}) => ({
        connectionsForm: tile.connectionsForm,
        lineBoxesPx: lengths.lineBoxesPx,
    }),
    [COCKPIT_TILE_CARD_ID.SESSIONS]: ({tile, lengths}) => ({
        columnCount: tile.columnCount,
        lengths: lengths.sessionsLengths,
        lineBoxesPx: lengths.lineBoxesPx,
        textWidthsPx: lengths.textWidthsPx.sessions,
        columnGapPx: lengths.sheet.sessions.columnGapPx,
    }),
    // The checks queue's tile has one form: its two lines are each a row's line box.
    [COCKPIT_TILE_CARD_ID.CHECKS]: ({lengths}) => ({
        lineBoxesPx: lengths.lineBoxesPx,
    }),
});

/**
 * What a tile's setLayout is handed for its rectangle of a composition: the rectangle's size, the tile's form, and
 * the lengths it draws with, from the read the composition was computed with.
 *
 * @param {object} placement - The tile's place and the read.
 * @param {object} placement.tile - The composition's tile: its `cardId`, `width`, `height` and form.
 * @param {CockpitLengths} placement.lengths - The read the composition was computed with.
 * @param {boolean} placement.hasSessionsTile - The composition draws the Sessions tile.
 * @returns {object} The tile's layout, as its own setLayout takes it.
 */
export function cockpitTileLayout({tile, lengths, hasSessionsTile}) {
    const layoutParts = TILE_LAYOUT_PARTS_BY_CARD_ID[tile.cardId]({tile, lengths, hasSessionsTile});
    return {widthPx: tile.width, heightPx: tile.height, ...layoutParts};
}

/**
 * A plate's cell's whole height: the annunciator's line box and the cell's fixed part.
 *
 * @param {*} lineBoxesPx - The measured line boxes, keyed by LineKind value.
 * @returns {number|null} The height; null where the annunciator's line was not read.
 */
export function annunciatorCellHeightPx(lineBoxesPx) {
    const isObject = lineBoxesPx !== null && typeof lineBoxesPx === 'object';
    const annunciatorLinePx = wholeReadingPx(isObject ? lineBoxesPx[LineKind.ANNUNCIATOR] : undefined);
    return annunciatorLinePx === null ? null : ANNUNCIATOR_CELL_FIXED_HEIGHT_PX + annunciatorLinePx;
}

/**
 * What a plate's setLayout is handed for its rectangle of a composition: the rectangle's size, whether its legend is
 * short, and the lengths measured for its cells.
 *
 * @param {object} placement - The plate's place and the read.
 * @param {{width: number, height: number, isLegendShort: boolean}} placement.plate - The composition's plate.
 * @param {CockpitLengths} placement.lengths - The read the composition was computed with.
 * @returns {import('../cockpitCaptionPlate.js').PlateLayout} The plate's layout.
 */
export function cockpitPlateLayout({plate, lengths}) {
    return {
        widthPx: plate.width, heightPx: plate.height, isLegendShort: plate.isLegendShort,
        countSlotWidthPx: lengths.countSlotWidthPx, cellHeightPx: annunciatorCellHeightPx(lengths.lineBoxesPx),
    };
}

/**
 * @typedef {object} CockpitPlacement One placement of the layer, as it is told one from another.
 * @property {number} monitorIndex - The cockpit monitor.
 * @property {object} composition - The composition its parts are placed by.
 * @property {string} lengthsJson - The read's lengths as JSON: their values, whatever objects hold them.
 */

/**
 * A placement of the layer, as isSameCockpitPlacement compares it.
 *
 * @param {number} monitorIndex - The cockpit monitor.
 * @param {object} composition - The composition the parts are placed by.
 * @param {CockpitLengths} lengths - The read it was computed with.
 * @returns {CockpitPlacement} The placement.
 */
export function cockpitPlacementOf(monitorIndex, composition, lengths) {
    return {monitorIndex, composition, lengthsJson: JSON.stringify(lengths)};
}

/**
 * Whether a placement asked of the layer is the one it already made, so that laying every tile and plate out again
 * would change nothing: the same monitor, the very composition (the kept one, which is another object whenever
 * anything it is computed from changed) and lengths of the same values (a read again that measures the same gives
 * new objects).
 *
 * @param {CockpitPlacement|null} madePlacement - The last placement made whole; null before the first, and after a
 *     new layout.
 * @param {CockpitPlacement} askedPlacement - The placement asked for.
 * @returns {boolean} True where nothing is to be placed.
 */
export function isSameCockpitPlacement(madePlacement, askedPlacement) {
    return madePlacement !== null && madePlacement.monitorIndex === askedPlacement.monitorIndex &&
        madePlacement.composition === askedPlacement.composition &&
        madePlacement.lengthsJson === askedPlacement.lengthsJson;
}

/** How the journal line for a part that could not be laid out at a placement starts and ends, its id between. */
const PART_LAYOUT_FAILURE_CONTEXT_START = 'cockpit layer could not lay out its part';
const PART_LAYOUT_FAILURE_CONTEXT_END = 'at a placement';

/**
 * The context of the journal line for a part whose layout threw at a placement (lib/errorLog.js runLoggingFailure,
 * where a line's context is also the key its rate limit is kept by). It names the part, so each part has a key of its
 * own: a part that cannot be laid out is written though another part's line, or any part's failed draw, was written a
 * moment before, and the line says which part it was.
 *
 * @param {string} partId - The part's id: a card id, or a plate's id (lib/cockpitWiring.js cockpitPlateId).
 * @returns {string} The context.
 */
export function cockpitPartLayoutFailureContext(partId) {
    return `${PART_LAYOUT_FAILURE_CONTEXT_START} ${partId} ${PART_LAYOUT_FAILURE_CONTEXT_END}`;
}
