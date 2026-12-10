// The monitor tile's layout manager: it asks lib/monitorGeometry.js where each part stands, from the layout the tile
// was given (its size, its form, what its tracks hold, the line boxes and the now column's width the measurer read),
// and allocates every part there. The geometry's places are from the tile's outer edge; the parts stand in a canvas
// inside the tile's border, so each is allocated TILE_BORDER_WIDTH_PX up and to the left of its place.
//
// - A label is allocated at its natural size: the scale labels end at the plot's right edge, "now" is centred on the
//   present's rule, a unit stands on its figure's baseline and a percentage after its meter's name.
// - A part with no room (a strip without a pressure history, the agents track where there is none) is allocated
//   0 × 0, never hidden.
// - The plot's three areas for the moment under the pointer (monitorTile.js) are allocated at their pieces of the
//   plot: each trace's at its whole box at any resolution, and "Waiting on"'s over its strips and the agents strip
//   (lib/plotMomentPlaces.js plotMomentWaitingOnBox), so an area with no room has none, which no pointer reaches.
//   Each lane's present area is allocated at its present in the now column (lib/monitorPresentBoxes.js).
// - Where each label row's words stand (rowWordsPx), between which the moment stands its chips, is measured at its
//   first read after a new layout or an allocation, not at either: an allocation follows every Sample's new figures,
//   so with nobody pointing no word is measured. A new layout marks them too, since a frame's motion events come
//   before its relayout.
// - A trace drawn at half resolution (the layout's isTraceHalfResolution) is allocated half its box and scaled back
//   up from its top left (lib/halfResolutionTrace.js traceAllocation); otherwise its own box, at scale 1.
//
// It runs only on a relayout, which St queues when a label's text changes or setLayout changes the layout; no part is
// created or destroyed here. Shell glue only: every length is the geometry's.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';

import {allocateAt, allocateLabelAt, naturalSize, textPart} from './compactCardLayout.js';
import {TILE_BORDER_WIDTH_PX} from './lib/drawingConstants.js';
import {traceAllocation} from './lib/halfResolutionTrace.js';
import {
    monitorGeometry, monitorMeterPercentLeftOffsetPx, monitorUnitPlacement, NO_ROOM_BOX,
} from './lib/monitorGeometry.js';
import {monitorPresentBoxes} from './lib/monitorPresentBoxes.js';
import {plotMomentWaitingOnBox} from './lib/plotMomentPlaces.js';

/**
 * @typedef {object} MonitorTraceTrackParts One traced track's actors.
 * @property {St.Label} label - 'CPU' or 'Memory'.
 * @property {St.Label} scaleLabel - '100%', '30.3 GiB'.
 * @property {St.DrawingArea} trace - The trace.
 * @property {St.Label} figure - The reading now.
 * @property {St.Label} unit - Its unit.
 * @property {St.Label[]} detailLines - The lines under the figure.
 * @property {St.Widget} plotArea - The area over its trace that takes the pointer for the moment under it.
 * @property {St.Widget} nowArea - The area over its figure and lines that takes the pointer for its tooltip.
 */

/**
 * @typedef {object} MonitorMeterParts One resource's actors in the Waiting-on track.
 * @property {St.DrawingArea} strip - Its strip on the plot.
 * @property {St.DrawingArea} meter - Its meter's cells.
 * @property {St.Label} name - 'cpu', 'mem' or 'io'.
 * @property {St.Label} percent - Its avg10 now.
 * @property {St.Widget} nowArea - The area over its meter's row that takes the pointer for its tooltip.
 */

/**
 * @typedef {object} MonitorParts Every actor the tile built, in its canvas.
 * @property {MonitorTraceTrackParts[]} tracks - CPU, then memory.
 * @property {St.DrawingArea} presentEdge - The present's rule and its ticks.
 * @property {St.Label[]} minuteLabels - "5 min" to "1 min".
 * @property {St.Label} axisNow - 'now'.
 * @property {St.Label} waitingOn - The Waiting-on track's label.
 * @property {St.Widget} waitingOnArea - The area over the Waiting-on track's piece of the plot, its strips and the
 *     agents strip, that takes the pointer for the moment under it.
 * @property {MonitorMeterParts[]} meters - CPU, memory and io.
 * @property {{strip: St.DrawingArea, present: St.Label, nowArea: St.Widget}} agents - The agents track's strip, its
 *     present, and the area over its present that takes the pointer for its tooltip.
 */

/**
 * @typedef {object} MonitorRowWords Where a label row's words stand, in the geometry's coordinates, as last allocated.
 * @property {number} nameRightPx - Where the row's name ends ("CPU", "Memory", "Waiting on").
 * @property {number} [scaleLeftPx] - Where its scale's label starts: CPU's and memory's rows.
 * @property {number} topPx - The row's top.
 * @property {number} heightPx - Its name's line box.
 */

/**
 * @typedef {object} MonitorRowsWords Each label row's words, as last allocated.
 * @property {MonitorRowWords} cpu - CPU's label row.
 * @property {MonitorRowWords} memory - Memory's label row.
 * @property {MonitorRowWords} waitingOn - "Waiting on"'s row.
 * @property {{topPx: number, heightPx: number}} axis - The time axis's row.
 */

/**
 * @typedef {object} MonitorLayoutState What the tile was laid out with (monitorTile.js setLayout).
 * @property {number} widthPx - The tile's width.
 * @property {number} heightPx - Its height.
 * @property {string} form - A MonitorForm value.
 * @property {boolean} hasPressureHistory - The Waiting-on track has its strips.
 * @property {boolean} hasAgentsTrack - The layout has a sessions card.
 * @property {*} lineBoxesPx - The measured line boxes, keyed by LineKind value.
 * @property {number} nowColumnWidthPx - The now column's width.
 * @property {boolean} isTraceHalfResolution - The traces are drawn at half resolution (lib/traceRaster.js).
 */

/** The canvas's origin in the geometry's coordinates: the tile's outer edge, the border up and to the left. */
const CANVAS_ORIGIN_OFFSET_PX = -TILE_BORDER_WIDTH_PX;

/**
 * The box allocateAt and allocateLabelAt place a part in: the canvas's own box, moved so that the geometry's places,
 * which are from the tile's outer edge, land inside the border.
 *
 * @param {Clutter.ActorBox} contentBox - The canvas's content box.
 * @returns {{x1: number, y1: number}} The origin the geometry's places are taken from.
 */
function geometryOrigin(contentBox) {
    return {x1: contentBox.x1 + CANVAS_ORIGIN_OFFSET_PX, y1: contentBox.y1 + CANVAS_ORIGIN_OFFSET_PX};
}

export const MonitorLayout = GObject.registerClass(
class MonitorLayout extends Clutter.LayoutManager {
    /**
     * Lays out the parts the tile built: it holds them, and never adds or removes one. It allocates nothing until the
     * tile's first setLayout.
     *
     * @param {MonitorParts} parts - The tile's parts.
     * @returns {void}
     */
    _init(parts) {
        super._init();
        this._parts = parts;
        /** @type {MonitorLayoutState|null} */
        this._state = null;
        /** @type {import('./lib/monitorGeometry.js').MonitorGeometry|null} The held layout's, computed as it is taken. */
        this._geometry = null;
        /** @type {import('./lib/monitorGeometry.js').MonitorBox[]} Each lane's present, computed with the geometry. */
        this._presentBoxes = [];
        /** @type {import('./lib/monitorGeometry.js').MonitorBox} "Waiting on"'s plot area, with the geometry. */
        this._waitingOnPlotBox = NO_ROOM_BOX;
        /** @type {MonitorRowsWords|null} Each label row's words, as last measured; null before the first layout. */
        this._rowWordsPx = null;
        /** A layout or an allocation came after the words were last measured: they are measured at their next read. */
        this._areRowWordsStale = false;
    }

    /**
     * Takes a new layout, and queues a relayout when it differs from the one held. It marks the rows' words stale
     * too: a frame's motion events come before its relayout, so a step between this and the next allocation reads
     * words measured where the new geometry places them, never the old layout's.
     *
     * @param {MonitorLayoutState} state - The layout.
     * @returns {boolean} Whether it changed.
     */
    setLayoutState(state) {
        const isSameState = this._state !== null &&
            Object.keys(state).every(fieldName => state[fieldName] === this._state[fieldName]);
        if (isSameState)
            return false;
        this._state = {...state};
        this._geometry = monitorGeometry(this._state);
        this._presentBoxes = monitorPresentBoxes({
            geometry: this._geometry, lineBoxesPx: state.lineBoxesPx, nowColumnWidthPx: state.nowColumnWidthPx,
        });
        this._waitingOnPlotBox = plotMomentWaitingOnBox(this._geometry) ?? NO_ROOM_BOX;
        this._areRowWordsStale = true;
        this.layout_changed();
        return true;
    }

    /**
     * The layout held now; null before the first.
     *
     * @returns {MonitorLayoutState|null} The layout.
     */
    layoutState() {
        return this._state;
    }

    /**
     * The geometry of the layout held now, computed once as the layout was taken, so a Sample, a sessions count and a
     * painter read it without computing it again; null before the first.
     *
     * @returns {import('./lib/monitorGeometry.js').MonitorGeometry|null} Every part's place.
     */
    geometry() {
        return this._geometry;
    }

    /**
     * Where each label row's words stand: measured here, at the first read after a new layout or an allocation, and
     * kept until the next, so a layout or an allocation nobody reads the words after measures nothing; null before the
     * first layout.
     *
     * @returns {MonitorRowsWords|null} The rows' words.
     */
    rowWordsPx() {
        if (this._areRowWordsStale && this._geometry !== null) {
            this._rowWordsPx = this._rowsWords(this._geometry);
            this._areRowWordsStale = false;
        }
        return this._rowWordsPx;
    }

    /**
     * The canvas asks for nothing: the tile sets its own size, and the canvas fills it.
     *
     * @param {Clutter.Actor} _container - The canvas.
     * @param {number} _forHeightPx - The height it is asked at.
     * @returns {number[]} The least and natural width, 0.
     */
    vfunc_get_preferred_width(_container, _forHeightPx) {
        return [0, 0];
    }

    /**
     * The canvas asks for nothing: the tile sets its own size, and the canvas fills it.
     *
     * @param {Clutter.Actor} _container - The canvas.
     * @param {number} _forWidthPx - The width it is asked at.
     * @returns {number[]} The least and natural height, 0.
     */
    vfunc_get_preferred_height(_container, _forWidthPx) {
        return [0, 0];
    }

    /**
     * Allocates every part where the geometry puts it. Before the first layout, every part gets no room.
     *
     * @param {Clutter.Actor} container - The canvas.
     * @param {Clutter.ActorBox} contentBox - Its content box.
     * @returns {void}
     */
    vfunc_allocate(container, contentBox) {
        const geometry = this.geometry();
        const origin = geometryOrigin(contentBox);
        if (geometry === null) {
            for (const child of container.get_children())
                allocateAt(child, origin, NO_ROOM_BOX);
            return;
        }
        const {tracks, presentEdge, minuteLabels, axisNow, waitingOn, waitingOnArea, meters, agents} = this._parts;
        tracks.forEach((trackParts, trackIndex) =>
            this._allocateTraceTrack(trackParts, geometry.tracks[trackIndex], geometry, origin));
        allocateAt(presentEdge, origin, geometry.presentEdgeBox);
        minuteLabels.forEach((minuteLabel, tickIndex) =>
            allocateLabelAt(minuteLabel, origin, geometry.minuteLabelLeftsPx[tickIndex], geometry.axisTopPx));
        const nowLabelLeftPx = geometry.nowRuleLeftPx - naturalSize(axisNow).widthPx / 2;
        allocateLabelAt(axisNow, origin, nowLabelLeftPx, geometry.axisTopPx);
        allocateLabelAt(waitingOn, origin, geometry.plotLeftPx, geometry.waitingOnLabelTopPx);
        meters.forEach((meterParts, meterIndex) =>
            this._allocateMeter(meterParts, geometry.meterRows[meterIndex], origin));
        allocateAt(agents.strip, origin, geometry.agentsTrack.stripBox);
        allocateAt(waitingOnArea, origin, this._waitingOnPlotBox);
        allocateLabelAt(agents.present, origin, geometry.agentsTrack.presentLeftPx, geometry.agentsTrack.presentTopPx);
        const nowAreas = [...tracks.map(({nowArea}) => nowArea), ...meters.map(({nowArea}) => nowArea), agents.nowArea];
        nowAreas.forEach((nowArea, laneIndex) => allocateAt(nowArea, origin, this._presentBoxes[laneIndex]));
        this._areRowWordsStale = true;
    }

    /**
     * Where each label row's words stand now, at their natural sizes (by then the ones the last allocation asked
     * for), where the geometry places them.
     *
     * @param {import('./lib/monitorGeometry.js').MonitorGeometry} geometry - Every part's place.
     * @returns {MonitorRowsWords} The rows' words.
     */
    _rowsWords(geometry) {
        const {tracks, waitingOn, axisNow} = this._parts;
        const [cpuWords, memoryWords] = tracks.map(({label, scaleLabel}, trackIndex) => {
            const track = geometry.tracks[trackIndex];
            const labelSize = naturalSize(label);
            return {
                nameRightPx: geometry.plotLeftPx + labelSize.widthPx,
                scaleLeftPx: track.scaleRightPx - naturalSize(scaleLabel).widthPx,
                topPx: track.labelTopPx, heightPx: labelSize.heightPx,
            };
        });
        const waitingOnSize = naturalSize(waitingOn);
        return {
            cpu: cpuWords, memory: memoryWords,
            waitingOn: {
                nameRightPx: geometry.plotLeftPx + waitingOnSize.widthPx, topPx: geometry.waitingOnLabelTopPx,
                heightPx: waitingOnSize.heightPx,
            },
            axis: {topPx: geometry.axisTopPx, heightPx: naturalSize(axisNow).heightPx},
        };
    }

    /**
     * Allocates one traced track: its label, its scale ending at the plot's right edge, its trace, its figure with the
     * unit on the figure's baseline, and the lines under the figure.
     *
     * @param {MonitorTraceTrackParts} trackParts - The track's actors.
     * @param {import('./lib/monitorGeometry.js').MonitorTraceTrack} track - Its places.
     * @param {import('./lib/monitorGeometry.js').MonitorGeometry} geometry - Every part's place.
     * @param {{x1: number, y1: number}} origin - The geometry's origin.
     * @returns {void}
     */
    _allocateTraceTrack(trackParts, track, geometry, origin) {
        const {label, scaleLabel, trace, figure, unit, detailLines, plotArea} = trackParts;
        allocateLabelAt(label, origin, geometry.plotLeftPx, track.labelTopPx);
        const scaleLeftPx = track.scaleRightPx - naturalSize(scaleLabel).widthPx;
        allocateLabelAt(scaleLabel, origin, scaleLeftPx, track.scaleTopPx);
        const {box: traceAllocationBox, scaleX, scaleY} = traceAllocation({
            traceBox: track.traceBox, isHalfResolution: this._state.isTraceHalfResolution === true,
        });
        allocateAt(trace, origin, traceAllocationBox);
        trace.set_scale(scaleX, scaleY);
        allocateAt(plotArea, origin, track.traceBox);
        allocateLabelAt(figure, origin, geometry.nowColumnLeftPx, track.figureTopPx);
        const {unitLeftOffsetPx, unitTopOffsetPx} = monitorUnitPlacement(textPart(figure), textPart(unit));
        allocateLabelAt(unit, origin, geometry.nowColumnLeftPx + unitLeftOffsetPx, track.figureTopPx + unitTopOffsetPx);
        detailLines.forEach((detailLabel, lineIndex) =>
            allocateLabelAt(detailLabel, origin, geometry.nowColumnLeftPx, track.detailTopsPx[lineIndex]));
    }

    /**
     * Allocates one resource of the Waiting-on track: its strip (0 × 0 without a history), its meter, and its name and
     * percentage, centred on the meter.
     *
     * @param {MonitorMeterParts} meterParts - The resource's actors.
     * @param {import('./lib/monitorGeometry.js').MonitorMeterRow} meterRow - Its places.
     * @param {{x1: number, y1: number}} origin - The geometry's origin.
     * @returns {void}
     */
    _allocateMeter(meterParts, meterRow, origin) {
        const {strip, meter, name, percent} = meterParts;
        allocateAt(strip, origin, meterRow.stripBox);
        allocateAt(meter, origin, meterRow.meterBox);
        allocateLabelAt(name, origin, meterRow.nameLeftPx, meterRow.nameTopPx);
        const percentLeftPx = meterRow.nameLeftPx + monitorMeterPercentLeftOffsetPx(textPart(name));
        allocateLabelAt(percent, origin, percentLeftPx, meterRow.nameTopPx);
    }
});
