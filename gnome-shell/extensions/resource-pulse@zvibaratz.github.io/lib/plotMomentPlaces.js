// Where the moment under the pointer stands on the monitor tile: its line's three pieces, a dot on each trace, and its
// four chips, from the tile's geometry (lib/monitorGeometry.js), the slot pointed at and the extents of each row's own
// words as the tile's layout last allocated them. Every place is in the tile's own coordinates, from its outer edge,
// as the geometry's are.
//
// - The line stands at the slot's x on the plot, as the traces stand a slot (traceGraph.js drawTrace: slot / 149 of
//   the width), 1 px wide and kept on the plot. It is drawn as three pieces, one for each plot: CPU's trace, memory's,
//   and "Waiting on"'s, from the first strip's top to the agents strip's foot (the io strip's in the forms without the
//   agents track; the agents strip alone without a pressure history, whose strips have no room), so it never cuts
//   through a row's words. "Waiting on"'s piece of the plot is also where a pointer reads the moment there
//   (plotMomentWaitingOnBox): one area over the strips, the gaps between them and the agents strip, so a pointer
//   moving down them never leaves it.
// - A dot is centred on the line at its trace's reading, as the trace draws one: up from the foot of the trace's box
//   by the reading's share of its height. A lane with no reading has no dot.
// - Each chip is centred on the line, and clamped between its row's own words, never flipped to the line's other
//   side: CPU's and memory's after their label and before their scale, the strips' after "Waiting on" and ending at
//   the plot's right edge at most, the time chip from the plot's left edge to PLOT_MOMENT_TIME_CHIP_END_INSET_PX before
//   its right, clear of "now". Where a chip is wider than its room it stands after the name. Each is centred on its
//   row's line box.
// - The words' extents are the layout's, taken as it allocates; a chip's size is read after its words are set.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {
    PLOT_MOMENT_CHIP_GAP_PX, PLOT_MOMENT_DOT_DIAMETER_PX, PLOT_MOMENT_LINE_WIDTH_PX, PLOT_MOMENT_TIME_CHIP_END_INSET_PX,
} from './drawingConstants.js';
import {PLOT_LAST_SLOT} from './plotMoment.js';

/**
 * @typedef {object} PlotMomentBox A part's box in the tile's coordinates.
 * @property {number} x - Its left.
 * @property {number} y - Its top.
 * @property {number} width - Its width.
 * @property {number} height - Its height.
 */

/**
 * @typedef {object} PlotMomentRowWords A label row's words, as the layout last allocated them.
 * @property {number} nameRightPx - Where the row's name ends: "CPU", "Memory", "Waiting on".
 * @property {number} [scaleLeftPx] - Where its scale's label starts ("100%", "30.3 GiB"): CPU's and memory's rows.
 * @property {number} topPx - The row's top.
 * @property {number} heightPx - Its line box.
 */

/**
 * @typedef {object} PlotMomentRowsWords Each row's words, as the layout last allocated them.
 * @property {PlotMomentRowWords} cpu - CPU's label row.
 * @property {PlotMomentRowWords} memory - Memory's label row.
 * @property {PlotMomentRowWords} waitingOn - "Waiting on"'s row (no scale).
 * @property {{topPx: number, heightPx: number}} axis - The time axis's row.
 */

/**
 * @typedef {object} PlotMomentChipSize A chip's size once its words are set.
 * @property {number} widthPx - Its width.
 * @property {number} heightPx - Its height.
 */

/**
 * @typedef {object} PlotMomentPlaces Where each part of the moment stands; null for a part not drawn.
 * @property {Array<PlotMomentBox|null>} lineBoxes - The line's pieces: CPU's trace, memory's, "Waiting on"'s.
 * @property {{cpu: PlotMomentBox|null, memory: PlotMomentBox|null}} dotBoxes - The dots.
 * @property {{cpu: {x: number, y: number}|null, memory: {x: number, y: number}|null,
 *     strips: {x: number, y: number}|null, time: {x: number, y: number}|null}} chipPlaces - Each chip's top left.
 */

/** Half a pixel: the line's middle, from its left. */
const HALF_LINE_WIDTH_PX = PLOT_MOMENT_LINE_WIDTH_PX / 2;

/**
 * A box's foot.
 *
 * @param {PlotMomentBox} box - The box.
 * @returns {number} Its bottom edge.
 */
function footOf(box) {
    return box.y + box.height;
}

/**
 * A line piece down a span of rows, at the line's x.
 *
 * @param {number} lineLeftPx - The line's left.
 * @param {number} topPx - The piece's top.
 * @param {number} bottomPx - Its foot.
 * @returns {PlotMomentBox|null} The piece; null where the span has no height.
 */
function linePiece(lineLeftPx, topPx, bottomPx) {
    if (!(bottomPx > topPx))
        return null;
    return {x: lineLeftPx, y: topPx, width: PLOT_MOMENT_LINE_WIDTH_PX, height: bottomPx - topPx};
}

/**
 * "Waiting on"'s piece of the plot, the plot's width: from the first strip's top to the agents strip's foot where it
 * is drawn, else the io strip's; without a pressure history the agents strip alone. A pointer anywhere in it, between
 * two strips too, reads the moment there; the line's third piece spans its rows.
 *
 * @param {import('./monitorGeometry.js').MonitorGeometry} geometry - The tile's geometry.
 * @returns {PlotMomentBox|null} The piece; null where neither the strips nor the agents strip has room.
 */
export function plotMomentWaitingOnBox(geometry) {
    const {plotLeftPx, plotWidthPx, meterRows, agentsTrack} = geometry;
    const firstStripBox = meterRows[0].stripBox;
    const hasStrips = firstStripBox.height > 0;
    if (!hasStrips && !agentsTrack.isShown)
        return null;
    const topPx = hasStrips ? firstStripBox.y : agentsTrack.stripBox.y;
    const bottomPx = agentsTrack.isShown ? footOf(agentsTrack.stripBox) : footOf(meterRows.at(-1).stripBox);
    return {x: plotLeftPx, y: topPx, width: plotWidthPx, height: Math.max(0, bottomPx - topPx)};
}

/**
 * The line's piece down "Waiting on"'s piece of the plot (plotMomentWaitingOnBox), or none.
 *
 * @param {import('./monitorGeometry.js').MonitorGeometry} geometry - The tile's geometry.
 * @param {number} lineLeftPx - The line's left.
 * @returns {PlotMomentBox|null} The piece.
 */
function waitingOnLinePiece(geometry, lineLeftPx) {
    const waitingOnBox = plotMomentWaitingOnBox(geometry);
    return waitingOnBox === null ? null : linePiece(lineLeftPx, waitingOnBox.y, footOf(waitingOnBox));
}

/**
 * A dot on a trace: centred on the line, at the trace's reading.
 *
 * @param {PlotMomentBox} traceBox - The trace's box.
 * @param {number} lineLeftPx - The line's left.
 * @param {number|null} fraction - The reading, 0 to 1; null for none.
 * @returns {PlotMomentBox|null} The dot's box; null for no reading.
 */
function dotBox(traceBox, lineLeftPx, fraction) {
    if (!Number.isFinite(fraction))
        return null;
    const clampedFraction = Math.min(1, Math.max(0, fraction));
    const centreYPx = footOf(traceBox) - clampedFraction * traceBox.height;
    const halfDiameterPx = PLOT_MOMENT_DOT_DIAMETER_PX / 2;
    return {
        x: Math.round(lineLeftPx + HALF_LINE_WIDTH_PX - halfDiameterPx),
        y: Math.round(centreYPx - halfDiameterPx),
        width: PLOT_MOMENT_DOT_DIAMETER_PX,
        height: PLOT_MOMENT_DOT_DIAMETER_PX,
    };
}

/**
 * A chip's left: centred on the line, clamped between its row's words; where it is wider than its room, after the
 * name.
 *
 * @param {number} lineCentrePx - The line's middle.
 * @param {number} chipWidthPx - The chip's width.
 * @param {number} leastLeftPx - The leftmost it may start.
 * @param {number} mostRightPx - The rightmost it may end.
 * @returns {number} Its left, whole.
 */
function clampedChipLeftPx(lineCentrePx, chipWidthPx, leastLeftPx, mostRightPx) {
    const centredLeftPx = Math.round(lineCentrePx - chipWidthPx / 2);
    const mostLeftPx = mostRightPx - chipWidthPx;
    return Math.round(Math.max(leastLeftPx, Math.min(mostLeftPx, centredLeftPx)));
}

/**
 * A chip's top: centred on its row's line box, the odd pixel above.
 *
 * @param {{topPx: number, heightPx: number}} row - The row.
 * @param {number} chipHeightPx - The chip's height.
 * @returns {number} Its top, whole.
 */
function centredChipTopPx(row, chipHeightPx) {
    return Math.round(row.topPx + Math.floor((row.heightPx - chipHeightPx) / 2));
}

/**
 * A chip's place, or none for a chip with no words.
 *
 * @param {PlotMomentChipSize|null} chipSize - Its size; null for no words.
 * @param {{topPx: number, heightPx: number}} row - Its row.
 * @param {number} lineCentrePx - The line's middle.
 * @param {number} leastLeftPx - The leftmost it may start.
 * @param {number} mostRightPx - The rightmost it may end.
 * @returns {{x: number, y: number}|null} Its top left.
 */
function chipPlace(chipSize, row, lineCentrePx, leastLeftPx, mostRightPx) {
    if (chipSize === null)
        return null;
    return {
        x: clampedChipLeftPx(lineCentrePx, chipSize.widthPx, leastLeftPx, mostRightPx),
        y: centredChipTopPx(row, chipSize.heightPx),
    };
}

/**
 * The line's left at a slot: the slot's x on the plot, kept on the plot.
 *
 * @param {import('./monitorGeometry.js').MonitorGeometry} geometry - The tile's geometry.
 * @param {number} slot - The slot, 0 to 149.
 * @returns {number} The line's left, whole.
 */
export function plotMomentLineLeftPx({plotLeftPx, plotWidthPx}, slot) {
    const slotXPx = plotLeftPx + slot / PLOT_LAST_SLOT * plotWidthPx;
    const lastLeftPx = plotLeftPx + Math.max(0, plotWidthPx - PLOT_MOMENT_LINE_WIDTH_PX);
    return Math.min(lastLeftPx, Math.max(plotLeftPx, Math.floor(slotXPx)));
}

/**
 * Where each part of the moment stands at a slot.
 *
 * @param {object} moment - The moment and the tile's layout.
 * @param {import('./monitorGeometry.js').MonitorGeometry} moment.geometry - The tile's geometry.
 * @param {PlotMomentRowsWords} moment.rowWordsPx - Each row's words, as the layout last allocated them.
 * @param {number} moment.slot - The slot pointed at, 0 to 149.
 * @param {boolean} moment.isLineShown - The line and the lanes' chips are drawn (lib/plotMoment.js).
 * @param {{cpu: number|null, memory: number|null}} moment.dotFractions - Each trace's reading at the moment; null
 *     for none.
 * @param {{cpu: PlotMomentChipSize|null, memory: PlotMomentChipSize|null, strips: PlotMomentChipSize|null,
 *     time: PlotMomentChipSize|null}} moment.chipSizesPx - Each chip's size once its words are set; null for a chip
 *     with none.
 * @returns {PlotMomentPlaces} The places.
 */
export function plotMomentPlaces({geometry, rowWordsPx, slot, isLineShown, dotFractions, chipSizesPx}) {
    const lineLeftPx = plotMomentLineLeftPx(geometry, slot);
    const lineCentrePx = lineLeftPx + HALF_LINE_WIDTH_PX;
    const plotRightPx = geometry.plotLeftPx + geometry.plotWidthPx;
    const [cpuTrack, memoryTrack] = geometry.tracks;
    const {cpu: cpuRow, memory: memoryRow, waitingOn: waitingOnRow, axis: axisRow} = rowWordsPx;
    const timeChipPlace = chipPlace(chipSizesPx.time, axisRow, lineCentrePx, geometry.plotLeftPx,
        plotRightPx - PLOT_MOMENT_TIME_CHIP_END_INSET_PX);
    if (!isLineShown) {
        return {
            lineBoxes: [null, null, null], dotBoxes: {cpu: null, memory: null},
            chipPlaces: {cpu: null, memory: null, strips: null, time: timeChipPlace},
        };
    }
    const traceLinePiece = ({traceBox}) => linePiece(lineLeftPx, traceBox.y, footOf(traceBox));
    return {
        lineBoxes: [traceLinePiece(cpuTrack), traceLinePiece(memoryTrack), waitingOnLinePiece(geometry, lineLeftPx)],
        dotBoxes: {
            cpu: dotBox(cpuTrack.traceBox, lineLeftPx, dotFractions.cpu),
            memory: dotBox(memoryTrack.traceBox, lineLeftPx, dotFractions.memory),
        },
        chipPlaces: {
            cpu: chipPlace(chipSizesPx.cpu, cpuRow, lineCentrePx, cpuRow.nameRightPx + PLOT_MOMENT_CHIP_GAP_PX,
                cpuRow.scaleLeftPx - PLOT_MOMENT_CHIP_GAP_PX),
            memory: chipPlace(chipSizesPx.memory, memoryRow, lineCentrePx,
                memoryRow.nameRightPx + PLOT_MOMENT_CHIP_GAP_PX, memoryRow.scaleLeftPx - PLOT_MOMENT_CHIP_GAP_PX),
            strips: chipPlace(chipSizesPx.strips, waitingOnRow, lineCentrePx,
                waitingOnRow.nameRightPx + PLOT_MOMENT_CHIP_GAP_PX, plotRightPx),
            time: timeChipPlace,
        },
    };
}
