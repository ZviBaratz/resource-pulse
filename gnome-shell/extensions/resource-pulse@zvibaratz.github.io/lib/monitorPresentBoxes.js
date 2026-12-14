// Each of the monitor tile's lanes' present in the now column: the area right of the present's rule where a pointer
// reads the lane's tooltip (its short forms in full and its five-minute peak), while a pointer on the lane itself on
// the plot reads the moment under it. In the lanes' order (lib/cockpitTooltipLines.js MonitorLane): CPU, memory, the
// three pressure strips, the agents strip. Every box is in the tile's own coordinates, from its outer edge, as the
// geometry's are.
//
// - A trace's present is its figure and the lines under it, across the now column.
// - A strip's present is its meter's row: the meter, its name and its percentage, from the meter to the now column's
//   end, a meter row high from the top of its name (centred on the meter). Without a pressure history the strips have
//   no room, and neither have their presents (NO_ROOM_BOX): there is no five-minute peak to read beside the live
//   percentage of the meters, which then stand in one row under the axis. No pointer reads one there, nor the meter's
//   short form in full.
// - The agents strip's present is its present line, a meter row high; the medium and small forms have no agents track,
//   so no room: no pointer reaches it.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {monitorRowHeightsPx, NO_ROOM_BOX} from './monitorGeometry.js';

/**
 * A trace's present: its figure's top to its last line's foot, across the now column.
 *
 * @param {import('./monitorGeometry.js').MonitorTraceTrack} track - The track's places.
 * @param {number} nowColumnLeftPx - The now column's left.
 * @param {number} nowColumnWidthPx - Its width.
 * @param {number} detailLinePx - A line's height under the figure.
 * @returns {import('./monitorGeometry.js').MonitorBox} The box.
 */
function tracePresentBox(track, nowColumnLeftPx, nowColumnWidthPx, detailLinePx) {
    const lastLineTopPx = track.detailTopsPx.at(-1) ?? track.figureTopPx;
    const footPx = lastLineTopPx + detailLinePx;
    return {x: nowColumnLeftPx, y: track.figureTopPx, width: nowColumnWidthPx, height: footPx - track.figureTopPx};
}

/**
 * Each meter's present: from its meter's left to the now column's end, from the top of its words or its meter,
 * whichever is higher, a meter row high; no room where its strip has none (no pressure history).
 *
 * @param {import('./monitorGeometry.js').MonitorMeterRow[]} meterRows - The three meter rows.
 * @param {number} rowsRightPx - Where a meter's present ends: the now column's end.
 * @param {number} meterRowPx - A meter row's height.
 * @returns {import('./monitorGeometry.js').MonitorBox[]} The boxes, cpu, memory and io.
 */
function meterPresentBoxes(meterRows, rowsRightPx, meterRowPx) {
    return meterRows.map(meterRow => {
        const hasStrip = meterRow.stripBox.height > 0;
        if (!hasStrip)
            return NO_ROOM_BOX;
        const topPx = Math.min(meterRow.meterBox.y, meterRow.nameTopPx);
        const widthPx = Math.max(0, rowsRightPx - meterRow.meterBox.x);
        return {x: meterRow.meterBox.x, y: topPx, width: widthPx, height: meterRowPx};
    });
}

/**
 * Each lane's present in the now column, where a pointer reads the lane's tooltip.
 *
 * @param {object} options - The tile's geometry and its text's lengths.
 * @param {import('./monitorGeometry.js').MonitorGeometry} options.geometry - The tile's geometry.
 * @param {*} options.lineBoxesPx - The measured line boxes, keyed by LineKind value, as the geometry was given them.
 * @param {number} options.nowColumnWidthPx - The now column's width, as the geometry was given it.
 * @returns {import('./monitorGeometry.js').MonitorBox[]} The boxes, in the lanes' order: CPU, memory, the cpu, memory
 *     and io strips, the agents strip.
 */
export function monitorPresentBoxes({geometry, lineBoxesPx, nowColumnWidthPx}) {
    const {detailLinePx, meterRowPx} = monitorRowHeightsPx({form: geometry.form, lineBoxesPx});
    const {nowColumnLeftPx, tracks, meterRows, agentsTrack} = geometry;
    const columnWidthPx = Number.isFinite(nowColumnWidthPx) ? Math.max(0, Math.round(nowColumnWidthPx)) : 0;
    const agentsPresentBox = agentsTrack.isShown
        ? {x: agentsTrack.presentLeftPx, y: agentsTrack.presentTopPx, width: columnWidthPx, height: meterRowPx}
        : NO_ROOM_BOX;
    return [
        ...tracks.map(track => tracePresentBox(track, nowColumnLeftPx, columnWidthPx, detailLinePx)),
        ...meterPresentBoxes(meterRows, nowColumnLeftPx + columnWidthPx, meterRowPx),
        agentsPresentBox,
    ];
}
