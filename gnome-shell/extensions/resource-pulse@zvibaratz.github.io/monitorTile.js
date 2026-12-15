// The cockpit's monitor tile in its forms by tracks (wide, medium, small): CPU and memory as traced tracks on one
// five-minute plot, the Waiting-on track's pressure on the same plot, the present's rule right of it, and the now
// column's figures, lines and meters right of the rule. Shell glue only, on the base every cockpit tile shares
// (cockpitTileBase.js): every word comes from lib/monitorText.js (on the desktop card's own cardText), every place from
// lib/monitorGeometry.js through monitorLayout.js, and every shape from traceGraph.js, graph.js and monitorGraph.js.
//
// - Built once: every part in one canvas, which monitorLayout.js lays out. Nothing is hidden or shown by visibility: a
//   line with nothing to say is an empty label, and a part with no room is allocated 0 × 0. The base's no-data line is
//   never shown, since every part says its own absence (a dash, "no data since", a hatch).
// - It draws the histories of the pulse client it is handed (its CPU and memory histories), and the cells of the agents
//   track's recorder it is handed (lib/agentsTrack.js), and adds no listener to either and records into neither:
//   whoever places the tile tells the recorder each Sample and each sessions reading, then tells the tile each
//   snapshot (update) and each sessions count (showAgentsWorkingCount).
// - Every update and layout is a render, which the base's gate draws or records: frozen, an update is only recorded,
//   save the swap window, which every snapshot told enters, as the card's does. A render sets each label only where
//   its text changed. The traces follow lib/traceRaster.js: drawn at half resolution where the tile's resource scale
//   is above 1 (lib/halfResolutionTrace.js), read at each render and again as it changes; and repainted every other
//   Sample with a reading drawn as it comes, and at every other render (no data's, so its gap is drawn, and one drawn
//   at a reveal, a mapping or a new layout), and at a reveal with no render waiting where a repaint was skipped, so
//   nothing revealed is a Sample old; and at the first render with a reading after one without (an enable's first
//   state, or a fresh state after no data), whose histories the state replaced (lib/traceRaster.js
//   TraceRepaintCounter). A meter repaints only where
//   its band or amber changed, a strip only where its cells did (lib/pressureStrip.js), the agents track only where
//   its cells did, and the present's edge, like all of those, wherever the layout changed. A sessions count between
//   Samples shows the agents track at once while the tile can draw; otherwise the next render shows it.
// - A primary-button release on it calls onActivated, while the tile takes the pointer (the base's setInteractive:
//   only while nothing covers the desktop), with Resources on the page that shows more of the lane it lands on, read
//   from its height on the tile (lib/monitorLanes.js), where an installed system monitor opens it (openerNameOf).
//   What that opens is its maker's: this file opens no app. While one is installed the whole tile shows a hand, which
//   everything in it takes from it, and its tooltips and the time chip say where a click goes; with none it takes no
//   click, shows no hand and names no destination. That follows the installed apps at each render and as the pointer
//   enters the tile.
// - The pointer reads the tile through empty areas, hover-tracked, with no style class, so none draws anything of its
//   own, an enter changes no pixel of the tile and starts no fade, and no :hover rule matches it. Each is a hover row
//   of the base with no id, so none takes a click: a release on one goes on to the tile's own.
//   - The plot has three, one over each trace and one over "Waiting on"'s strips and agents strip together, gaps and
//     all: each shows the moment under the pointer (monitorPlotMoment.js), one line through every lane, a dot on
//     each trace and what each lane read then, and lights its own label row. It is hidden wherever the shared
//     tooltip is, and its words are set again at each render while it is shown, at the traces' lag as last drawn
//     (lib/plotMoment.js DrawnTraceLag).
//   - Each lane (the two traces, the three pressure strips, the agents strip) has a present area in the now column
//     (lib/monitorPresentBoxes.js: the figure and its lines, the meter's row, the agents present line; none for a
//     strip without a pressure history), given a builder, which shows the part's short forms in full
//     (lib/nowColumnLines.js) and the lane's five-minute peak (lib/cockpitTooltipLines.js), or while the sampler is
//     silent since when it has had no data, built from the latest snapshot and what the lane draws at the enter and
//     at each render while it stays hovered, never for a lane nobody hovers.
// - Each drawing paints through paintDrawing, which frees its context whatever happens. A frozen tile is dimmed by the
//   base, by its content's opacity, so no painter reads a frozen colour.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {CockpitTileBase, setHandCursor, setLabelText, swapStyleClass} from './cockpitTileBase.js';
import {drawPressureMeter, drawPressureStrip} from './graph.js';
import {areAgentsCellsEqual} from './lib/agentsTrack.js';
import {isResourcesOpenable, resourcesDestination, resourcesPageOfLane} from './lib/clickDestinations.js';
import {laneTooltipLines} from './lib/cockpitTooltipLines.js';
import {CARD_HISTORY_SAMPLES} from './lib/constants.js';
import {
    AGENTS_TRACK_CALM_RGBA, AGENTS_TRACK_ENDED_CAP_RGBA, AGENTS_TRACK_ONGOING_CAP_RGBA, AGENTS_TRACK_WORKING_RGBA,
    BASELINE_RGBA, CPU_GRAPH_RGBA, CPU_TRACE_AREA_ALPHA, MEMORY_GRAPH_RGBA, MEMORY_TRACE_AREA_ALPHA,
    MONITOR_NOW_RULE_RGBA, MONITOR_PRESENT_TICK_RGBA, PRESSURE_METER_FILL_RGBA, PRESSURE_METER_NO_DATA_RGBA,
    PRESSURE_METER_TRACK_RGBA, PRESSURE_METER_WAIT_FILL_RGBA, PRESSURE_RESOURCE_COUNT, PRESSURE_STRIP_BAND_RGBA,
    PRESSURE_STRIP_CALM_RGBA, TRACE_GAP_HATCH_RGBA, TRACE_GRID_RGBA,
} from './lib/drawingConstants.js';
import {machineConditions, SwapGrowthWindow} from './lib/machineConditions.js';
import {traceDrawing} from './lib/halfResolutionTrace.js';
import {LineKind} from './lib/measuredLengths.js';
import {MONITOR_CPU_DETAIL_LINE_COUNT, MONITOR_MEMORY_DETAIL_LINE_COUNT, NO_ROOM_BOX} from './lib/monitorGeometry.js';
import {MonitorLane, monitorLaneAt} from './lib/monitorLanes.js';
import {MONITOR_MINUTE_LABELS, agentsPresentText, hasTraceReading, monitorText} from './lib/monitorText.js';
import {DrawnTraceLag, PlotMomentRow} from './lib/plotMoment.js';
import {areCellBandsEqual, pressureStripsCellBands} from './lib/pressureStrip.js';
import {TraceRepaintCounter, isTraceHalfResolution} from './lib/traceRaster.js';
import {MonitorLayout} from './monitorLayout.js';
import {MonitorPlotMoment} from './monitorPlotMoment.js';
import {drawAgentsTrack, drawPresentEdge} from './monitorGraph.js';
import {drawTrace} from './traceGraph.js';

const TILE_STYLE_CLASS = 'rp-monitor-tile';
const NO_DATA_STYLE_CLASS = 'rp-monitor-no-data';
const TRACK_LABEL_STYLE_CLASS = `${LineKind.ROW} rp-monitor-track-label`;
const SCALE_LABEL_STYLE_CLASS = `${LineKind.SCALE} rp-monitor-scale-label`;
const FIGURE_STYLE_CLASS = 'rp-monitor-figure';
const UNIT_STYLE_CLASS = `${LineKind.UNIT} rp-monitor-unit`;
const DETAIL_STYLE_CLASS = `${LineKind.DETAIL} rp-monitor-detail`;
const METER_NAME_STYLE_CLASS = `${LineKind.DETAIL} rp-monitor-meter-name`;
const METER_PERCENT_STYLE_CLASS = `${LineKind.DETAIL} rp-monitor-meter-percent`;
const AXIS_LABEL_STYLE_CLASS = `${LineKind.LABEL} rp-monitor-axis-label`;
const AXIS_NOW_STYLE_CLASS = `${LineKind.LABEL} rp-monitor-axis-now`;
const AGENTS_PRESENT_STYLE_CLASS = `${LineKind.DETAIL} rp-monitor-agents-present`;
/** A figure or a scale with no reading: faint. */
const MISSING_STYLE_CLASS = 'rp-monitor-missing';
/** A line or a percentage that names a condition the machine is in. */
const WAIT_STYLE_CLASS = 'rp-monitor-wait';

/** Each traced track's colours, CPU then memory. */
const TRACE_INKS = Object.freeze([
    Object.freeze({lineRgba: CPU_GRAPH_RGBA, areaAlpha: CPU_TRACE_AREA_ALPHA, gridRgba: TRACE_GRID_RGBA,
        baselineRgba: BASELINE_RGBA, hatchRgba: TRACE_GAP_HATCH_RGBA}),
    Object.freeze({lineRgba: MEMORY_GRAPH_RGBA, areaAlpha: MEMORY_TRACE_AREA_ALPHA, gridRgba: TRACE_GRID_RGBA,
        baselineRgba: BASELINE_RGBA, hatchRgba: TRACE_GAP_HATCH_RGBA}),
]);
/** A pressure strip's colours, the desktop card's: a calm cell, a cell under the wait band, a waited-on cell. */
const STRIP_INK = Object.freeze({
    calmRgba: PRESSURE_STRIP_CALM_RGBA, bandRgba: PRESSURE_STRIP_BAND_RGBA, waitRgba: PRESSURE_METER_WAIT_FILL_RGBA,
});
/** The agents track's colours: a dash, a bar, a cap whose wait goes on, a cap whose wait has ended. */
const AGENTS_INK = Object.freeze({
    calmRgba: AGENTS_TRACK_CALM_RGBA, workingRgba: AGENTS_TRACK_WORKING_RGBA,
    ongoingCapRgba: AGENTS_TRACK_ONGOING_CAP_RGBA, endedCapRgba: AGENTS_TRACK_ENDED_CAP_RGBA,
});
/** The agents track's cells with no recorder, and before its first render: none, so nothing is drawn. */
const NO_AGENTS_CELLS = Object.freeze([]);
/** What a meter draws before its first render: no data. */
const NO_METER_STATE = Object.freeze({band: null, isWait: false});
/** Each traced track's lane, in the tracks' order: CPU, then memory. */
const TRACE_LANES = Object.freeze([MonitorLane.CPU, MonitorLane.MEMORY]);
/** Each pressure strip's lane, in the meters' order: cpu, memory, io. */
const STRIP_LANES = Object.freeze([MonitorLane.CPU_WAIT, MonitorLane.MEM_WAIT, MonitorLane.IO_WAIT]);
/** The label row each traced track's plot area lights for the moment under the pointer, in the tracks' order. */
const TRACE_MOMENT_ROWS = Object.freeze([PlotMomentRow.CPU, PlotMomentRow.MEMORY]);

/**
 * Makes a label that never ellipsizes (St.Label ellipsizes at its end by default, and cuts a label a few pixels short
 * of its own natural width), so no number or word is cut.
 *
 * @param {string} styleClass - Its classes.
 * @returns {St.Label} The label, with no text yet.
 */
function newUncutLabel(styleClass) {
    const label = new St.Label({style_class: styleClass});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

/**
 * Adds a style class, or removes it, only where that changes it.
 *
 * @param {St.Widget} widget - The widget.
 * @param {string} styleClass - The class.
 * @param {boolean} isOn - Whether the widget should have it.
 * @returns {void}
 */
function setStyleClassOn(widget, styleClass, isOn) {
    if (widget.has_style_class_name(styleClass) === isOn)
        return;
    if (isOn)
        widget.add_style_class_name(styleClass);
    else
        widget.remove_style_class_name(styleClass);
}

/**
 * Paints a drawing: hands its context and its surface's size to a Cairo function, and frees the context whatever
 * happens (as the shell's own drawing areas do).
 *
 * @param {St.DrawingArea} drawingArea - The drawing.
 * @param {function(object, number, number): void} draw - Draws on the context at the surface's width and height.
 * @returns {void}
 */
function paintDrawing(drawingArea, draw) {
    const [widthPx, heightPx] = drawingArea.get_surface_size();
    const cr = drawingArea.get_context();
    try {
        draw(cr, widthPx, heightPx);
    } finally {
        cr.$dispose();
    }
}

/**
 * Makes an area the pointer reads the tile through: empty, hover-tracked and with no style class, so it draws nothing
 * of its own, an enter changes no pixel and starts no fade, and no :hover rule matches it. The base makes it reactive
 * while the tile is interactive.
 *
 * @returns {St.Widget} The area, laid out over its piece of the plot or its lane's present by monitorLayout.js.
 */
function newPointerArea() {
    return new St.Widget({track_hover: true});
}

/**
 * Builds one traced track's actors, with no text yet.
 *
 * @param {number} detailLineCount - How many lines stand under its figure.
 * @returns {import('./monitorLayout.js').MonitorTraceTrackParts} The parts.
 */
function newTraceTrackParts(detailLineCount) {
    return {
        label: newUncutLabel(TRACK_LABEL_STYLE_CLASS),
        scaleLabel: newUncutLabel(SCALE_LABEL_STYLE_CLASS),
        trace: new St.DrawingArea(),
        figure: newUncutLabel(`${LineKind.FIGURE} ${FIGURE_STYLE_CLASS}`),
        unit: newUncutLabel(UNIT_STYLE_CLASS),
        detailLines: Array.from({length: detailLineCount}, () => newUncutLabel(DETAIL_STYLE_CLASS)),
        plotArea: newPointerArea(),
        nowArea: newPointerArea(),
    };
}

/**
 * Builds one resource's actors in the Waiting-on track, with no text yet.
 *
 * @returns {import('./monitorLayout.js').MonitorMeterParts} The parts.
 */
function newMeterParts() {
    return {
        strip: new St.DrawingArea(),
        meter: new St.DrawingArea(),
        name: newUncutLabel(METER_NAME_STYLE_CLASS),
        percent: newUncutLabel(METER_PERCENT_STYLE_CLASS),
        nowArea: newPointerArea(),
    };
}

/**
 * Every actor of the tile, in the order they are added to its canvas: the areas last, those on the plot and then those
 * in the now column, so each stands over its piece of the plot or its lane's present and takes the pointer there.
 *
 * @param {import('./monitorLayout.js').MonitorParts} parts - The parts.
 * @returns {Clutter.Actor[]} Its actors.
 */
function allPartActors({tracks, presentEdge, minuteLabels, axisNow, waitingOn, waitingOnArea, meters, agents}) {
    const trackActors = tracks.flatMap(({label, scaleLabel, trace, figure, unit, detailLines}) =>
        [label, scaleLabel, trace, figure, unit, ...detailLines]);
    const meterActors = meters.flatMap(({strip, meter, name, percent}) => [strip, meter, name, percent]);
    const plotAreas = [...tracks.map(({plotArea}) => plotArea), waitingOnArea];
    const nowAreas = [...tracks.map(({nowArea}) => nowArea), ...meters.map(({nowArea}) => nowArea), agents.nowArea];
    return [...trackActors, presentEdge, ...minuteLabels, axisNow, waitingOn, ...meterActors, agents.strip,
        agents.present, ...plotAreas, ...nowAreas];
}

/**
 * Shows a traced track's words: its label, its scale (faint with no reading), its figure (faint with no data), its unit
 * and the lines under the figure (amber where one names a condition the machine is in).
 *
 * @param {import('./monitorLayout.js').MonitorTraceTrackParts} trackParts - The track's actors.
 * @param {import('./lib/monitorText.js').MonitorTraceTrackText} trackText - Its words.
 * @returns {void}
 */
function showTraceTrackText(trackParts, trackText) {
    setLabelText(trackParts.label, trackText.label);
    setLabelText(trackParts.scaleLabel, trackText.scaleLabel.text);
    setStyleClassOn(trackParts.scaleLabel, MISSING_STYLE_CLASS, trackText.scaleLabel.isMissing);
    setLabelText(trackParts.figure, trackText.figure.figure);
    setStyleClassOn(trackParts.figure, MISSING_STYLE_CLASS, trackText.figure.isMissing);
    setLabelText(trackParts.unit, trackText.figure.unit);
    trackParts.detailLines.forEach((detailLabel, lineIndex) => {
        const detailLine = trackText.detailLines[lineIndex] ?? null;
        setLabelText(detailLabel, detailLine?.text ?? '');
        setStyleClassOn(detailLabel, WAIT_STYLE_CLASS, detailLine?.isWait ?? false);
    });
}

/**
 * The monitor tile. setLayout gives it its size, its form and its text's lengths; update draws a snapshot, and
 * showAgentsWorkingCount the sessions working now.
 */
export const MonitorTile = GObject.registerClass(
class MonitorTile extends CockpitTileBase {
    /**
     * Builds the tile, every actor it will show, and draws the client's latest snapshot.
     *
     * @param {object} options - The tile's options.
     * @param {import('./cockpitTooltip.js').CockpitTooltip} options.tooltip - The tooltip every tile shares.
     * @param {import('./pulseClient.js').PulseClient} options.client - The pulse client whose CPU and memory histories
     *     the traces draw.
     * @param {import('./lib/agentsTrack.js').AgentsTrackRecorder|null} [options.agentsRecorder] - The recorder whose
     *     cells the agents track draws; null for none, and the track draws nothing.
     * @param {(function(import('./lib/clickDestinations.js').Destination): void)|null} [options.onActivated] - Called
     *     when the tile is clicked with the primary button, with Resources on the lane's page; null for a tile that
     *     takes no click.
     * @param {import('./lib/clickDestinations.js').OpenerNameOf|null} [options.openerNameOf] - Names the installed app
     *     that opens a destination, or null: with no system monitor installed the tile takes no click. Null for a tile
     *     that takes no click.
     * @returns {void}
     */
    _init({tooltip, client, agentsRecorder = null, onActivated = null, openerNameOf = null}) {
        super._init({
            tooltip, tileStyleClass: TILE_STYLE_CLASS, noDataStyleClass: NO_DATA_STYLE_CLASS, paddingBlockPx: 0,
            paddingInlinePx: 0,
        });
        this._client = client;
        this._agentsRecorder = agentsRecorder;
        this._onActivated = onActivated;
        this._openerNameOf = openerNameOf;
        /** Whether the tile shows the hand now, as last set (_followHand). */
        this._isHandShown = false;
        /** What the agents track draws, from the last time it was shown. */
        this._agentsCells = NO_AGENTS_CELLS;
        this._swapGrowthWindow = new SwapGrowthWindow();
        /** @type {import('./monitorLayout.js').MonitorLayoutState|null} The layout setLayout was last given. */
        this._layout = null;
        /** The sessions working now; null while not known. */
        this._agentsWorkingCount = null;
        this._figureLineKind = LineKind.FIGURE;
        /** What each meter draws, from the last render: its band and its amber. */
        this._meterStates = Array.from({length: PRESSURE_RESOURCE_COUNT}, () => NO_METER_STATE);
        /** What each strip draws, from the last render: its cells' bands (lib/pressureStrip.js). */
        this._stripCellBands = Array.from({length: PRESSURE_RESOURCE_COUNT}, () => []);
        /** Renders since the traces last repainted, and whether one with a reading drew them (lib/traceRaster.js). */
        this._traceRepaintCounter = new TraceRepaintCounter();
        /** The slots the histories took since the traces were last drawn, which the moment under the pointer reads. */
        this._drawnTraceLag = new DrawnTraceLag();
        /**
         * True only while update draws a render with a reading (hasTraceReading) as its Sample comes: not no data's, nor
         * one drawn at a reveal, a mapping or a layout.
         */
        this._isDrawingSampleLive = false;
        this._buildParts();
        this._followHand();
        this.connect('resource-scale-changed', () => this._redrawLatestRender());
        this.connect('button-release-event', (_actor, event) => this._onReleased(event));
        this.connect('enter-event', () => this._onEntered());
        this.update(client.latestSnapshot, client.lastGoodClockLabel);
    }

    /**
     * A button released on the tile, which takes the pointer only while interactive: the primary button activates
     * it (onActivated) with Resources on the page of the lane it lands on, where a system monitor is installed; any
     * other release, and any with none installed, is left to whatever is under the tile.
     *
     * @param {Clutter.Event} event - The release.
     * @returns {boolean} Clutter.EVENT_STOP once handled, else Clutter.EVENT_PROPAGATE.
     */
    _onReleased(event) {
        const isActivation = !this._isDestroyed && this._onActivated !== null && this._openerNameOf !== null &&
            event.get_button() === Clutter.BUTTON_PRIMARY;
        if (!isActivation)
            return Clutter.EVENT_PROPAGATE;
        const destination = resourcesDestination(resourcesPageOfLane(this._laneOfEvent(event)));
        if (this._openerNameOf(destination) === null)
            return Clutter.EVENT_PROPAGATE;
        this._onActivated(destination);
        return Clutter.EVENT_STOP;
    }

    /**
     * Whether a click on the tile goes somewhere now: it has a maker's handler, and a system monitor is installed.
     *
     * @returns {boolean} True while the tile takes a click.
     */
    _isActivatableNow() {
        return this._onActivated !== null && this._openerNameOf !== null && isResourcesOpenable(this._openerNameOf);
    }

    /**
     * Shows the hand over the tile while a click on it goes somewhere, only where that changed.
     *
     * @returns {void}
     */
    _followHand() {
        const isClickable = !this._isDestroyed && this._isActivatableNow();
        if (isClickable === this._isHandShown)
            return;
        this._isHandShown = isClickable;
        setHandCursor(this, isClickable);
    }

    /**
     * The pointer entered the tile: the hand follows the installed apps, which may have changed since the last render.
     *
     * @returns {boolean} Clutter.EVENT_PROPAGATE.
     */
    _onEntered() {
        this._followHand();
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * The lane an event's place belongs to.
     *
     * @param {Clutter.Event} event - A pointer's event on the tile.
     * @returns {string|null} A MonitorLane value; null on the "Waiting on" label or the time axis.
     */
    _laneOfEvent(event) {
        const [stageXPx, stageYPx] = event.get_coords();
        const [isTransformed, , tileYPx] = this.transform_stage_point(stageXPx, stageYPx);
        return isTransformed ? monitorLaneAt(this._monitorLayout.geometry(), tileYPx) : null;
    }

    /**
     * Freezes the tile, or unfreezes it on the reveal, as every tile does; freezing hides the moment under the pointer,
     * as it hides the tooltip. A reveal with no render waiting (a cover between two Samples) also repaints the traces
     * where the last render skipped them, so they are not a Sample behind the figures.
     *
     * @param {boolean} isFrozen - True while covered.
     * @returns {void}
     */
    setFrozen(isFrozen) {
        const isReveal = !isFrozen && this._renderGate.isFrozen;
        if (isFrozen)
            this._plotMoment.dismiss();
        super.setFrozen(isFrozen);
        if (isReveal && !this._isDestroyed && this.mapped && this._traceRepaintCounter.isRepaintSkipped)
            this._repaintTraces();
    }

    /**
     * Lets the tile and its rows take the pointer, or not, as every tile does; a tile that stops taking it hides the
     * moment under the pointer, as it hides the tooltip.
     *
     * @param {boolean} isInteractive - True while nothing covers the desktop.
     * @returns {void}
     */
    setInteractive(isInteractive) {
        super.setInteractive(isInteractive);
        if (!isInteractive)
            this._plotMoment.dismiss();
    }

    /**
     * Lays the tile out: its size, its form, whether the layout has a sessions card, and its text's lengths; then
     * draws the latest update again. A frozen tile is resized at once and draws the rest at the reveal.
     *
     * @param {object} layout - The tile's layout.
     * @param {number} layout.widthPx - The tile's width.
     * @param {number} layout.heightPx - Its height.
     * @param {string} layout.form - A MonitorForm value.
     * @param {boolean} layout.hasAgentsTrack - The layout has a sessions card: the wide form draws the agents track.
     * @param {*} layout.lineBoxesPx - The measured line boxes, keyed by LineKind value.
     * @param {number} layout.nowColumnWidthPx - The now column's width (monitorNowColumnWidthPx).
     * @returns {void}
     */
    setLayout({widthPx, heightPx, form, hasAgentsTrack, lineBoxesPx, nowColumnWidthPx}) {
        if (this._isDestroyed)
            return;
        this.setTileSize(widthPx, heightPx);
        this._layout = {widthPx, heightPx, form, hasAgentsTrack, lineBoxesPx, nowColumnWidthPx};
        this._redrawLatestRender();
    }

    /**
     * Draws a snapshot. Every snapshot enters the swap window, frozen or not; frozen, the render is only recorded.
     *
     * @param {import('./pulseClient.js').Snapshot|null} snapshot - The latest snapshot, or null before the first.
     * @param {string|null} lastGoodClockLabel - 'HH:MM' of the last snapshot with data, for "no data since".
     * @returns {void}
     */
    update(snapshot, lastGoodClockLabel) {
        if (this._isDestroyed)
            return;
        this._swapGrowthWindow.record(snapshot);
        this._isDrawingSampleLive = hasTraceReading(snapshot);
        try {
            this._renderUnlessFrozen(() => this._render(snapshot, lastGoodClockLabel));
        } finally {
            this._isDrawingSampleLive = false;
        }
    }

    /**
     * Takes the count of sessions working now, which the agents track's present shows. Shown at once while the tile is
     * mapped and not frozen; otherwise kept, and the latest render recorded again, so the reveal or the mapping draws
     * it even with no Sample between, and a frozen tile's recorded render is never replaced. Tell the recorder the
     * reading first: the strip is drawn from it.
     *
     * @param {number|null} workingCount - Sessions working now; null while not known.
     * @returns {void}
     */
    showAgentsWorkingCount(workingCount) {
        if (this._isDestroyed)
            return;
        this._agentsWorkingCount = workingCount;
        if (this._renderGate.isFrozen || !this.mapped) {
            this._redrawLatestRender();
            return;
        }
        this._showAgents(false);
    }

    /**
     * Builds the parts once, adds them to one canvas laid out by monitorLayout.js, and connects the drawings' painters.
     *
     * @returns {void}
     */
    _buildParts() {
        const parts = {
            tracks: [
                newTraceTrackParts(MONITOR_CPU_DETAIL_LINE_COUNT),
                newTraceTrackParts(MONITOR_MEMORY_DETAIL_LINE_COUNT),
            ],
            presentEdge: new St.DrawingArea(),
            minuteLabels: MONITOR_MINUTE_LABELS.map(() => newUncutLabel(AXIS_LABEL_STYLE_CLASS)),
            axisNow: newUncutLabel(AXIS_NOW_STYLE_CLASS),
            waitingOn: newUncutLabel(TRACK_LABEL_STYLE_CLASS),
            waitingOnArea: newPointerArea(),
            meters: Array.from({length: PRESSURE_RESOURCE_COUNT}, newMeterParts),
            agents: {
                strip: new St.DrawingArea(), present: newUncutLabel(AGENTS_PRESENT_STYLE_CLASS),
                nowArea: newPointerArea(),
            },
        };
        this._parts = parts;
        this._monitorLayout = new MonitorLayout(parts);
        this._canvas = new St.Widget({layout_manager: this._monitorLayout, x_expand: true, y_expand: true});
        for (const actor of allPartActors(parts))
            this._canvas.add_child(actor);
        this._dataBox.add_child(this._canvas);
        const histories = [this._client.cpuHistory, this._client.memoryHistory];
        parts.tracks.forEach(({trace}, trackIndex) => {
            const history = histories[trackIndex];
            const ink = TRACE_INKS[trackIndex];
            trace.connect('repaint', () => this._paintTrace(trace, history, ink, trackIndex));
        });
        parts.presentEdge.connect('repaint', () => this._paintPresentEdge());
        parts.meters.forEach(({strip, meter}, resourceIndex) => {
            meter.connect('repaint', () => this._paintMeter(meter, this._meterStates[resourceIndex]));
            strip.connect('repaint', () => this._paintStrip(strip, this._stripCellBands[resourceIndex]));
        });
        parts.agents.strip.connect('repaint', () => this._paintAgentsTrack());
        const lanesWithPresentAreas = [
            ...parts.tracks.map(({nowArea}, trackIndex) => [nowArea, TRACE_LANES[trackIndex]]),
            ...parts.meters.map(({nowArea}, meterIndex) => [nowArea, STRIP_LANES[meterIndex]]),
            [parts.agents.nowArea, MonitorLane.AGENTS],
        ];
        /** Each lane's hover row on its present in the now column, in the parts' order: refreshed at each render. */
        this._laneHoverRows = lanesWithPresentAreas.map(([nowArea, lane]) => {
            const hoverRow = this._addHoverRow(nowArea);
            this._setTooltipLinesWhenHovered(hoverRow, () => this._laneTooltipLinesNow(lane));
            return hoverRow;
        });
        this._plotMoment = new MonitorPlotMoment({
            tile: this, client: this._client, monitorLayout: this._monitorLayout, drawnTraceLag: this._drawnTraceLag,
            rowLabels: {
                [PlotMomentRow.CPU]: parts.tracks[0].label, [PlotMomentRow.MEMORY]: parts.tracks[1].label,
                [PlotMomentRow.WAITING_ON]: parts.waitingOn,
            },
            agentsCellsNow: () => this._agentsCells,
            isShowableNow: () => this._isInteractive && !this._renderGate.isFrozen && this.mapped,
            isActivatableNow: () => this._isActivatableNow(),
        });
        const plotAreasWithRows = [
            ...parts.tracks.map(({plotArea}, trackIndex) => [plotArea, TRACE_MOMENT_ROWS[trackIndex]]),
            [parts.waitingOnArea, PlotMomentRow.WAITING_ON],
        ];
        /** Each plot area's hover row, with no tooltip: it takes the pointer for the moment under it. */
        this._plotAreaRows = plotAreasWithRows.map(([plotArea, row]) => {
            this._plotMoment.watchPlotArea(plotArea, row);
            return this._addHoverRow(plotArea);
        });
    }

    /**
     * What a lane draws, as its tooltip reads it: the traces' histories (memory's with the memory installed), each
     * strip's pressure history, and the agents strip's cells as last drawn.
     *
     * @param {string} lane - A MonitorLane value.
     * @returns {{values: Array<*>, memoryTotalBytes?: number|null}|null} Its history; null for a lane it does not
     *     draw.
     */
    _laneHistory(lane) {
        const {cpuHistory, memoryHistory, pressureHistories, latestSnapshot} = this._client;
        switch (lane) {
        case MonitorLane.CPU:
            return {values: cpuHistory.values()};
        case MonitorLane.MEMORY:
            return {values: memoryHistory.values(), memoryTotalBytes: latestSnapshot?.memory?.totalBytes ?? null};
        case MonitorLane.CPU_WAIT:
            return {values: pressureHistories.cpu.values()};
        case MonitorLane.MEM_WAIT:
            return {values: pressureHistories.memory.values()};
        case MonitorLane.IO_WAIT:
            return {values: pressureHistories.io.values()};
        case MonitorLane.AGENTS:
            return {values: this._agentsCells};
        default:
            return null;
        }
    }

    /**
     * A lane's tooltip now: its part's short forms in full from the client's latest snapshot, then its five-minute
     * peak, or while the client is not live since when it has had no data, as the tile says
     * (lib/cockpitTooltipLines.js laneTooltipLines), and where a click goes on a tile that takes one.
     * Called only while the lane is hovered (the base's builder).
     *
     * @param {string} lane - A MonitorLane value.
     * @returns {string[]} Its lines; none for a lane it does not draw.
     */
    _laneTooltipLinesNow(lane) {
        const laneHistory = this._laneHistory(lane);
        if (laneHistory === null)
            return [];
        const {isLive, lastGoodClockLabel, latestSnapshot} = this._client;
        const isActivatable = this._isActivatableNow();
        return laneTooltipLines(lane, {
            ...laneHistory, isLive, lastGoodClockLabel, isActivatable, snapshot: latestSnapshot,
        }) ?? [];
    }

    /**
     * At a render: refreshes a hovered lane's tooltip (the base builds nothing for a lane not hovered) and the moment
     * under the pointer where it is shown, or, where the layout moved the lanes, hides both, since no leave-event is
     * promised for a lane moved from under the pointer.
     *
     * @param {boolean} isLayoutChanged - The layout changed in this render.
     * @returns {void}
     */
    _refreshHoveredLanes(isLayoutChanged) {
        if (isLayoutChanged) {
            this._hideTooltipIfAnyRowHovered();
            this._plotMoment.dismiss();
            return;
        }
        for (const laneHoverRow of this._laneHoverRows)
            this._refreshHoveredRow(laneHoverRow);
        this._plotMoment.refresh();
    }

    /**
     * Draws what the tile shows now: the hand, the layout (a relayout only where it changed, and the present's edge
     * with it), every word, the meters and strips whose drawing changed, both traces, and a hovered lane's tooltip.
     *
     * @param {import('./pulseClient.js').Snapshot|null} snapshot - The snapshot.
     * @param {string|null} lastGoodClockLabel - 'HH:MM' of the last snapshot with data.
     * @returns {void}
     */
    _render(snapshot, lastGoodClockLabel) {
        this._followHand();
        const isLayoutChanged = this._applyLayout();
        const conditions = machineConditions(snapshot, this._swapGrowthWindow);
        const text = monitorText({snapshot, lastGoodClockLabel, conditions});
        const {tracks, minuteLabels, axisNow, waitingOn, meters} = this._parts;
        showTraceTrackText(tracks[0], text.cpuTrack);
        showTraceTrackText(tracks[1], text.memoryTrack);
        minuteLabels.forEach((minuteLabel, tickIndex) => setLabelText(minuteLabel, text.minuteLabels[tickIndex]));
        setLabelText(axisNow, text.axisNowLabel);
        setLabelText(waitingOn, text.waitingOnLabel);
        this._showMeters(meters, text.meters, isLayoutChanged);
        this._showStrips(meters, isLayoutChanged);
        this._showAgents(isLayoutChanged);
        const isFirstSinceRevealOrLayout = !this._isDrawingSampleLive || isLayoutChanged;
        this._repaintTracesIfDue({hasReading: hasTraceReading(snapshot), isFirstSinceRevealOrLayout});
        this._refreshHoveredLanes(isLayoutChanged);
    }

    /**
     * Shows the agents track where the layout draws it: its present's words, and a repaint of its strip only where its
     * cells changed or the layout did. Where it is not drawn, its present is empty and its cells are not read.
     *
     * @param {boolean} isLayoutChanged - The layout changed in this render.
     * @returns {void}
     */
    _showAgents(isLayoutChanged) {
        const isShown = this._layoutGeometryHasAgentsTrack();
        setLabelText(this._parts.agents.present, isShown ? agentsPresentText(this._agentsWorkingCount) : '');
        if (!isShown)
            return;
        const cells = this._agentsRecorder?.cells() ?? NO_AGENTS_CELLS;
        const isCellChanged = !areAgentsCellsEqual(cells, this._agentsCells);
        this._agentsCells = cells;
        if (isCellChanged || isLayoutChanged)
            this._parts.agents.strip.queue_repaint();
    }

    /**
     * Shows the three meters: each one's name and percentage, the percentage amber while its resource is waited on,
     * and a repaint of a meter only where its band or its amber changed, or the layout did.
     *
     * @param {import('./monitorLayout.js').MonitorMeterParts[]} meters - The meters' actors.
     * @param {import('./lib/format.js').CardMeterText[]} meterTexts - CPU, memory and io.
     * @param {boolean} isLayoutChanged - The layout changed in this render.
     * @returns {void}
     */
    _showMeters(meters, meterTexts, isLayoutChanged) {
        meters.forEach((meterParts, resourceIndex) => {
            const {name, percentText, band, isWait} = meterTexts[resourceIndex];
            setLabelText(meterParts.name, name);
            setLabelText(meterParts.percent, percentText);
            setStyleClassOn(meterParts.percent, WAIT_STYLE_CLASS, isWait);
            const drawnState = this._meterStates[resourceIndex];
            const isMeterChanged = drawnState.band !== band || drawnState.isWait !== isWait;
            this._meterStates[resourceIndex] = {band, isWait};
            if (isMeterChanged || isLayoutChanged)
                meterParts.meter.queue_repaint();
        });
    }

    /**
     * With a pressure history, repaints each strip whose cells changed, or all three where the layout changed, so a
     * calm machine whose cells read the same repaints none. Without one the strips have no room and nothing is read.
     *
     * @param {import('./monitorLayout.js').MonitorMeterParts[]} meters - The meters' actors, each with its strip.
     * @param {boolean} isLayoutChanged - The layout changed in this render.
     * @returns {void}
     */
    _showStrips(meters, isLayoutChanged) {
        if (!this._layoutHasPressureHistory())
            return;
        const cellBandsByStrip = pressureStripsCellBands(this._client.pressureHistories, CARD_HISTORY_SAMPLES);
        meters.forEach(({strip}, resourceIndex) => {
            const cellBands = cellBandsByStrip[resourceIndex];
            const isCellChanged = !areCellBandsEqual(cellBands, this._stripCellBands[resourceIndex]);
            this._stripCellBands[resourceIndex] = cellBands;
            if (isCellChanged || isLayoutChanged)
                strip.queue_repaint();
        });
    }

    /**
     * Hands the layout to the layout manager, with the form the client's pressure histories give, and the figures
     * their form's class; where it changed, the present's edge repaints. Nothing before the first setLayout.
     *
     * @returns {boolean} Whether the layout changed.
     */
    _applyLayout() {
        if (this._layout === null)
            return false;
        const {pressureHistories} = this._client;
        // Before the first state the form with a history, as the card has it.
        const hasPressureHistory = pressureHistories.isPublished || !pressureHistories.isPublishingKnown;
        const isLayoutChanged = this._monitorLayout.setLayoutState({
            ...this._layout, hasPressureHistory, isTraceHalfResolution: isTraceHalfResolution(this.get_resource_scale()),
        });
        if (!isLayoutChanged)
            return false;
        const figureLineKind = this._monitorLayout.geometry().figureLineKind;
        for (const {figure} of this._parts.tracks)
            swapStyleClass(figure, this._figureLineKind, figureLineKind);
        this._figureLineKind = figureLineKind;
        this._parts.presentEdge.queue_repaint();
        return true;
    }

    /**
     * Whether the layout held gives the Waiting-on track its strips.
     *
     * @returns {boolean} True where it does; false before the first layout.
     */
    _layoutHasPressureHistory() {
        return this._monitorLayout.layoutState()?.hasPressureHistory ?? false;
    }

    /**
     * Whether the layout held draws the agents track.
     *
     * @returns {boolean} True where it does.
     */
    _layoutGeometryHasAgentsTrack() {
        return this._monitorLayout.geometry()?.agentsTrack.isShown ?? false;
    }

    /**
     * Repaints both traces where lib/traceRaster.js TraceRepaintCounter says: every other Sample with a reading drawn
     * as it comes, counting this render; always any other render (no data's, or one at a reveal, a mapping or a new
     * layout); and always the first render with a reading after one without (an enable's first state, or a fresh
     * state after no data), whose histories the state replaced. A render that skips the repaint adds its Sample's
     * slots to the traces' lag.
     *
     * @param {object} render - This render.
     * @param {boolean} render.hasReading - Its snapshot has a reading (lib/monitorText.js hasTraceReading).
     * @param {boolean} render.isFirstSinceRevealOrLayout - It has no reading, or is drawn at a reveal, a mapping or a
     *     new layout, not as its Sample comes.
     * @returns {void}
     */
    _repaintTracesIfDue({hasReading, isFirstSinceRevealOrLayout}) {
        if (this._traceRepaintCounter.countRender({hasReading, isFirstSinceRevealOrLayout}))
            this._repaintTraces();
        this._drawnTraceLag.noteRender(this._client.newestHistoryChange);
    }

    /**
     * Repaints both traces, whose histories move on with every Sample, and starts the count to the next again; the
     * traces then stand at the histories' newest, so they lag them by nothing.
     *
     * @returns {void}
     */
    _repaintTraces() {
        this._traceRepaintCounter.repainted();
        this._drawnTraceLag.tracesRepainted(this._client.newestHistoryChange);
        for (const {trace} of this._parts.tracks)
            trace.queue_repaint();
    }

    /**
     * Draws one trace from its history: at full resolution on its surface as it is; at half resolution the full
     * drawing, mapped onto the half surface by one scale (lib/halfResolutionTrace.js traceDrawing), so every line keeps
     * its width once Clutter scales the trace back up.
     *
     * @param {St.DrawingArea} trace - The trace.
     * @param {import('./lib/history.js').RingBuffer} history - Fractions of the plot's height, oldest first.
     * @param {import('./traceGraph.js').TraceInk} ink - Its colours.
     * @param {number} trackIndex - Its track: 0 for CPU, 1 for memory.
     * @returns {void}
     */
    _paintTrace(trace, history, ink, trackIndex) {
        const isHalfResolution = this._monitorLayout.layoutState()?.isTraceHalfResolution === true;
        const traceBox = this._monitorLayout.geometry()?.tracks[trackIndex].traceBox ?? NO_ROOM_BOX;
        paintDrawing(trace, (cr, surfaceWidthPx, surfaceHeightPx) => {
            const {drawingWidthPx, drawingHeightPx, scaleX, scaleY} = traceDrawing({
                traceBox, isHalfResolution, surfaceWidthPx, surfaceHeightPx,
            });
            cr.scale(scaleX, scaleY);
            drawTrace(cr, drawingWidthPx, drawingHeightPx, history.values(), CARD_HISTORY_SAMPLES, ink);
        });
    }

    /**
     * Draws one meter at its band, amber while its resource is waited on.
     *
     * @param {St.DrawingArea} meter - The meter.
     * @param {{band: 0|1|2|3|null, isWait: boolean}} meterState - What it draws.
     * @returns {void}
     */
    _paintMeter(meter, {band, isWait}) {
        const fillRgba = isWait ? PRESSURE_METER_WAIT_FILL_RGBA : PRESSURE_METER_FILL_RGBA;
        paintDrawing(meter, (cr, widthPx, heightPx) => drawPressureMeter(cr, widthPx, heightPx, band, fillRgba,
            PRESSURE_METER_TRACK_RGBA, PRESSURE_METER_NO_DATA_RGBA));
    }

    /**
     * Draws one pressure strip's cells, amber from the wait band.
     *
     * @param {St.DrawingArea} strip - The strip.
     * @param {Array<0|1|2|3|null>} cellBands - Its cells' bands, oldest first, null for no reading.
     * @returns {void}
     */
    _paintStrip(strip, cellBands) {
        paintDrawing(strip, (cr, widthPx, heightPx) => drawPressureStrip(cr, widthPx, heightPx, cellBands, STRIP_INK));
    }

    /**
     * Draws the agents track's cells, as last shown.
     *
     * @returns {void}
     */
    _paintAgentsTrack() {
        paintDrawing(this._parts.agents.strip, (cr, widthPx, heightPx) =>
            drawAgentsTrack(cr, widthPx, heightPx, this._agentsCells, AGENTS_INK));
    }

    /**
     * Draws the present's rule and a tick at the top, middle and foot of each trace.
     *
     * @returns {void}
     */
    _paintPresentEdge() {
        const tickRowsPx = this._monitorLayout.geometry()?.presentTickTopsPx ?? [];
        paintDrawing(this._parts.presentEdge, (cr, widthPx, heightPx) =>
            drawPresentEdge(cr, widthPx, heightPx, tickRowsPx, MONITOR_NOW_RULE_RGBA, MONITOR_PRESENT_TICK_RGBA));
    }
});
