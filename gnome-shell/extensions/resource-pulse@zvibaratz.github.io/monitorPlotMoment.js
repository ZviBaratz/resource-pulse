// The moment under the pointer on the monitor tile's plots: one line through every lane at the moment pointed at, a
// dot on each trace, and four chips: CPU's and memory's readings in their label rows, the strips' and the agents' in
// "Waiting on"'s, and the time in the axis row. Shell glue only: the moment and every word are lib/plotMoment.js's,
// every place lib/plotMomentPlaces.js's, from the tile's geometry and the extents of its rows' words as its layout last
// allocated them (monitorLayout.js rowWordsPx).
//
// - Its actors stand in the tile's parent (the cockpit layer), just above the tile, bound to the tile's place and size:
//   the tile draws through its own offscreen texture, so a part drawn inside it would cost the whole tile a redraw at
//   each step. None takes the pointer, so every pick falls through to the tile's own areas.
// - The tile's plot has three areas for it (monitorTile.js): one over each trace, and one over "Waiting on"'s strips
//   and agents strip, gaps and all, so a pointer moving down them never leaves it.
// - They are built at the first pointer over a plot area, and kept: hidden at the leave and wherever the tile hides
//   the shared tooltip (a freeze, the tile unmapped, a new layout, the tile no longer taking the pointer), and
//   destroyed with the tile.
// - The slot under the pointer is read from where the layer placed the tile and where the geometry puts the plot,
//   never from an allocation, which a new layout leaves behind until the next relayout.
// - A step comes only from a pointer over a plot area whose slot or area changed; a Sample while it is shown sets its
//   words in the Sample's own render (refresh). It has no timer, poll, animation, fade or delay, and keeps no history:
//   it reads one Sample of each of the tile's own, in place, each time.
// - Each chip's words are set as markup in two tones and a destination (lib/chipMarkup.js): its values in the chip's
//   own ink (the stylesheet's), its quiet words and where a click goes in the inks of lib/drawingConstants.js; and
//   only where the markup changed.
// - The label row of the area pointed at (CPU's, memory's, or "Waiting on"'s) turns white, by a class swapped at the
//   enter and at a change of area only.
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {setActorVisible, styledNaturalWidthPx} from './cockpitTileBase.js';
import {ChipTone, chipMarkup} from './lib/chipMarkup.js';
import {
    PLOT_MOMENT_CHIP_MUTED_INK_HEX, PLOT_MOMENT_TIME_CHIP_DESTINATION_INK_HEX, PLOT_MOMENT_TIME_CHIP_MUTED_INK_HEX,
} from './lib/drawingConstants.js';
import {LineKind, TILE_TEXT_CLASS} from './lib/measuredLengths.js';
import {plotMomentReadings, plotMomentSlotAt} from './lib/plotMoment.js';
import {plotMomentPlaces} from './lib/plotMomentPlaces.js';

const LINE_STYLE_CLASS = 'rp-plot-moment-line';
const CPU_DOT_STYLE_CLASS = 'rp-plot-moment-dot rp-plot-moment-dot-cpu';
const MEMORY_DOT_STYLE_CLASS = 'rp-plot-moment-dot rp-plot-moment-dot-memory';
const LANE_CHIP_STYLE_CLASS = `${LineKind.DETAIL} rp-plot-moment-chip`;
const TIME_CHIP_STYLE_CLASS = `${LineKind.LABEL} rp-plot-moment-chip rp-plot-moment-time-chip`;
/** The label row of the lane pointed at: white. */
const HOVERED_LABEL_STYLE_CLASS = 'rp-plot-moment-hovered-label';
/** The line's pieces: CPU's trace, memory's, and "Waiting on"'s. */
const LINE_PIECE_COUNT = 3;
/** For a width a natural height is asked at: any. */
const ANY_WIDTH = -1;
/** The inks the dark lane chips give their quiet words; a value keeps the chip's own white. */
const LANE_CHIP_INK_BY_TONE = Object.freeze({[ChipTone.MUTED]: PLOT_MOMENT_CHIP_MUTED_INK_HEX});
/** The inks the light time chip gives its quiet words and where a click goes; the age keeps the chip's own. */
const TIME_CHIP_INK_BY_TONE = Object.freeze({
    [ChipTone.MUTED]: PLOT_MOMENT_TIME_CHIP_MUTED_INK_HEX,
    [ChipTone.DESTINATION]: PLOT_MOMENT_TIME_CHIP_DESTINATION_INK_HEX,
});

/**
 * @typedef {object} PlotMomentActors The moment's actors, all under one root.
 * @property {St.Widget} root - Their root, in the tile's parent just above the tile, bound to the tile.
 * @property {St.Widget[]} linePieces - The line's pieces.
 * @property {{cpu: St.Widget, memory: St.Widget}} dots - The dots.
 * @property {{cpu: St.Label, memory: St.Label, strips: St.Label, time: St.Label}} chips - The chips.
 */

/**
 * Each chip's words as a chip just made has them: none.
 *
 * @returns {{cpu: string, memory: string, strips: string, time: string}} Each chip's markup, empty.
 */
function emptyChipMarkups() {
    return {cpu: '', memory: '', strips: '', time: ''};
}

/**
 * Makes a chip: a label that never ellipsizes, so no word is cut.
 *
 * @param {string} styleClass - Its classes.
 * @returns {St.Label} The chip, with no text yet.
 */
function newChip(styleClass) {
    const chip = new St.Label({style_class: styleClass});
    chip.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return chip;
}

/**
 * A chip's size once its words are set, styled as it will be drawn; none for a chip with no words.
 *
 * @param {St.Label} chip - The chip, on the stage.
 * @param {string} markup - Its words, as set.
 * @returns {import('./lib/plotMomentPlaces.js').PlotMomentChipSize|null} Its size; null for no words.
 */
function chipSizePx(chip, markup) {
    if (markup === '')
        return null;
    const widthPx = styledNaturalWidthPx(chip);
    const [, naturalHeightPx] = chip.get_preferred_height(ANY_WIDTH);
    return {widthPx, heightPx: Math.ceil(naturalHeightPx)};
}

/**
 * Stands an actor at its box, or hides it where it has none.
 *
 * @param {Clutter.Actor} actor - The actor.
 * @param {{x: number, y: number, width: number, height: number}|null} box - Its box; null for none.
 * @returns {void}
 */
function placeBox(actor, box) {
    setActorVisible(actor, box !== null);
    if (box === null)
        return;
    actor.set_position(box.x, box.y);
    actor.set_size(box.width, box.height);
}

/**
 * Stands a chip at its top left, at its natural size, or hides it where it has no place.
 *
 * @param {St.Label} chip - The chip.
 * @param {{x: number, y: number}|null} place - Its top left; null for none.
 * @returns {void}
 */
function placeChip(chip, place) {
    setActorVisible(chip, place !== null);
    if (place !== null)
        chip.set_position(place.x, place.y);
}

/**
 * @typedef {object} PlotMomentTile What the moment reads of the monitor tile, each time it draws.
 * @property {St.Widget} tile - The tile, whose parent the moment's actors join.
 * @property {import('./pulseClient.js').PulseClient} client - The pulse client whose histories the tile draws.
 * @property {import('./monitorLayout.js').MonitorLayout} monitorLayout - The tile's layout: its geometry, its layout
 *     state and its rows' words.
 * @property {import('./lib/plotMoment.js').DrawnTraceLag} drawnTraceLag - How far the drawn traces stand behind the
 *     histories.
 * @property {{cpu: St.Label, memory: St.Label, waitingOn: St.Label}} rowLabels - Each PlotMomentRow's label.
 * @property {function(): Array<import('./lib/agentsTrack.js').AgentsCell>} agentsCellsNow - The agents track's cells
 *     as last drawn.
 * @property {function(): boolean} isShowableNow - The tile takes the pointer, is not frozen and is mapped.
 * @property {function(): boolean} isActivatableNow - A click on the tile opens the system monitor now: one is
 *     installed.
 */

export class MonitorPlotMoment {
    /**
     * Follows a tile, with no actor yet: they are built at the first pointer over a plot area. It hides as the tile
     * is unmapped, and goes as the tile is destroyed.
     *
     * @param {PlotMomentTile} plotMomentTile - What it reads of the tile.
     */
    constructor(plotMomentTile) {
        this._plotMomentTile = plotMomentTile;
        /** @type {PlotMomentActors|null} Built at the first pointer over the plot; null before, and once destroyed. */
        this._actors = null;
        /** Each chip's words as last set, as markup: empty for none, and for every chip whenever they are built. */
        this._chipMarkups = emptyChipMarkups();
        /** The plot area's row (a PlotMomentRow value) and the slot pointed at while shown; null while hidden. */
        this._pointedRow = null;
        this._pointedSlot = null;
        /** @type {St.Label|null} The label row lit while shown. */
        this._litLabel = null;
        this._isDestroyed = false;
        const {tile} = plotMomentTile;
        tile.connect('notify::mapped', () => {
            if (!tile.mapped)
                this.dismiss();
        });
        tile.connect('destroy', () => this.destroy());
    }

    /**
     * Shows the moment as a pointer enters or moves over one of the plot's areas.
     *
     * @param {St.Widget} plotArea - The area, the plot's width.
     * @param {string} row - The PlotMomentRow value of the label row it lights.
     * @returns {void}
     */
    watchPlotArea(plotArea, row) {
        const onPointerOver = (_actor, event) => this._onPointerOver(row, event);
        plotArea.connect('enter-event', onPointerOver);
        plotArea.connect('motion-event', onPointerOver);
        plotArea.connect('leave-event', () => {
            this.dismiss();
            return Clutter.EVENT_PROPAGATE;
        });
    }

    /**
     * At a render: draws the moment pointed at again from what the tile now draws (its words, and its places where
     * the layout moved them), while it is shown; hides it where the tile can no longer show it.
     *
     * @returns {void}
     */
    refresh() {
        if (this._pointedRow === null)
            return;
        if (!this._isShowable()) {
            this.dismiss();
            return;
        }
        this._draw();
    }

    /**
     * Hides the moment and unlights its row: at the leave, and wherever the tile hides the shared tooltip.
     *
     * @returns {void}
     */
    dismiss() {
        this._pointedRow = null;
        this._pointedSlot = null;
        this._lightLabel(null);
        if (this._actors !== null)
            setActorVisible(this._actors.root, false);
    }

    /**
     * Destroys its actors; every call after it does nothing. Runs as the tile is destroyed, when the rows' labels go
     * with the tile.
     *
     * @returns {void}
     */
    destroy() {
        if (this._isDestroyed)
            return;
        this._isDestroyed = true;
        this._litLabel = null;
        const actors = this._actors;
        this._actors = null;
        actors?.root.destroy();
    }

    /**
     * A pointer over a plot area: a step only where the slot or the area pointed at changed.
     *
     * The slot is read from where the layer placed the tile and where the layout puts the plot in it, never from the
     * tile's or the plot area's allocation: a frame's motion events come before its relayout, so between a new layout
     * and the next allocation both still stand where the old layout put them, at its width. Nothing is measured: the
     * tile's place is the one its parent set, the plot's is the geometry's. A tile with no place yet has no slot.
     *
     * @param {string} row - The PlotMomentRow value of the label row it lights.
     * @param {Clutter.Event} event - The enter or the motion.
     * @returns {boolean} Clutter.EVENT_PROPAGATE: the tile's own handlers see it too.
     */
    _onPointerOver(row, event) {
        if (!this._isShowable()) {
            this.dismiss();
            return Clutter.EVENT_PROPAGATE;
        }
        const {tile, monitorLayout} = this._plotMomentTile;
        const tileParent = tile.get_parent();
        const [isPlaced, tileLeftPx] = tile.get_fixed_position();
        const [stageXPx, stageYPx] = event.get_coords();
        const [isTransformed, pointerXInParentPx] = tileParent?.transform_stage_point(stageXPx, stageYPx) ?? [false];
        const {plotLeftPx, plotWidthPx} = monitorLayout.geometry();
        const slot = isPlaced && isTransformed
            ? plotMomentSlotAt({pointerXInParentPx, tileLeftPx, plotLeftPx, plotWidthPx}) : null;
        if (slot === null) {
            this.dismiss();
            return Clutter.EVENT_PROPAGATE;
        }
        if (slot === this._pointedSlot && row === this._pointedRow)
            return Clutter.EVENT_PROPAGATE;
        if (row !== this._pointedRow)
            this._lightLabel(this._plotMomentTile.rowLabels[row] ?? null);
        this._pointedRow = row;
        this._pointedSlot = slot;
        this._draw();
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * Whether the tile can show the moment now: not destroyed, taking the pointer, not frozen, mapped, laid out.
     *
     * @returns {boolean} True where it can.
     */
    _isShowable() {
        const {monitorLayout, isShowableNow} = this._plotMomentTile;
        return !this._isDestroyed && isShowableNow() && monitorLayout.geometry() !== null &&
            monitorLayout.rowWordsPx() !== null;
    }

    /**
     * Lights a label row, and unlights the one lit before; the same row is left alone.
     *
     * @param {St.Label|null} label - The row's label; null for none.
     * @returns {void}
     */
    _lightLabel(label) {
        if (label === this._litLabel)
            return;
        this._litLabel?.remove_style_class_name(HOVERED_LABEL_STYLE_CLASS);
        label?.add_style_class_name(HOVERED_LABEL_STYLE_CLASS);
        this._litLabel = label;
    }

    /**
     * The moment's readings now, at the slot pointed at, read in place from the histories the tile draws, one Sample
     * of each.
     *
     * @returns {import('./lib/plotMoment.js').PlotMomentReadings} What it shows.
     */
    _readingsNow() {
        const {client, monitorLayout, drawnTraceLag, agentsCellsNow, isActivatableNow} = this._plotMomentTile;
        const {cpuHistory, memoryHistory, latestSnapshot, newestHistoryChange} = client;
        const hasPressureHistory = monitorLayout.layoutState()?.hasPressureHistory === true;
        return plotMomentReadings({
            slot: this._pointedSlot, traceLagSlotCount: drawnTraceLag.slotCount, isLive: client.isLive,
            lastGoodClockLabel: client.lastGoodClockLabel,
            newestSampledAtUsec: newestHistoryChange?.sampledAtUsec ?? null, cpuHistory, memoryHistory,
            memoryTotalBytes: latestSnapshot?.memory?.totalBytes ?? null,
            pressureHistories: hasPressureHistory ? client.pressureHistories : null,
            agentsCells: monitorLayout.geometry().agentsTrack.isShown ? agentsCellsNow() : null,
            isActivatable: isActivatableNow(),
        });
    }

    /**
     * Sets a chip's words, as markup in their tones' inks, only where the markup changed: St lays a label out again at
     * every markup it is given.
     *
     * @param {string} chipName - The chip: 'cpu', 'memory', 'strips' or 'time'.
     * @param {Array<import('./lib/chipMarkup.js').ChipPiece>|null} pieces - Its words; null for none.
     * @param {Object<string, string>} inkByTone - The inks the chip gives its tones.
     * @returns {void}
     */
    _setChipWords(chipName, pieces, inkByTone) {
        const markup = pieces === null ? '' : chipMarkup(pieces, inkByTone);
        if (markup === this._chipMarkups[chipName])
            return;
        this._chipMarkups[chipName] = markup;
        this._actors.chips[chipName].clutter_text.set_markup(markup);
    }

    /**
     * Draws the moment pointed at: its words, then each part at its place.
     *
     * @returns {void}
     */
    _draw() {
        const actors = this._actorsBuilt();
        if (actors === null)
            return;
        const readings = this._readingsNow();
        const {chips} = actors;
        this._setChipWords('cpu', readings.cpu?.pieces ?? null, LANE_CHIP_INK_BY_TONE);
        this._setChipWords('memory', readings.memory?.pieces ?? null, LANE_CHIP_INK_BY_TONE);
        this._setChipWords('strips', readings.strips, LANE_CHIP_INK_BY_TONE);
        this._setChipWords('time', readings.time, TIME_CHIP_INK_BY_TONE);
        const chipMarkups = this._chipMarkups;
        const {monitorLayout} = this._plotMomentTile;
        const places = plotMomentPlaces({
            geometry: monitorLayout.geometry(), rowWordsPx: monitorLayout.rowWordsPx(), slot: readings.slot,
            isLineShown: readings.isLineShown,
            dotFractions: {cpu: readings.cpu?.fraction ?? null, memory: readings.memory?.fraction ?? null},
            chipSizesPx: {
                cpu: chipSizePx(chips.cpu, chipMarkups.cpu), memory: chipSizePx(chips.memory, chipMarkups.memory),
                strips: chipSizePx(chips.strips, chipMarkups.strips), time: chipSizePx(chips.time, chipMarkups.time),
            },
        });
        actors.linePieces.forEach((linePiece, pieceIndex) => placeBox(linePiece, places.lineBoxes[pieceIndex]));
        placeBox(actors.dots.cpu, places.dotBoxes.cpu);
        placeBox(actors.dots.memory, places.dotBoxes.memory);
        for (const [chipName, chip] of Object.entries(chips))
            placeChip(chip, places.chipPlaces[chipName]);
        setActorVisible(actors.root, true);
    }

    /**
     * The moment's actors, built the first time: a root in the tile's parent just above the tile, bound to the tile,
     * hidden until drawn, holding the line's pieces, the dots and the chips; none takes the pointer.
     *
     * @returns {PlotMomentActors|null} The actors; null where the tile has no parent yet, or once destroyed.
     */
    _actorsBuilt() {
        if (this._actors !== null || this._isDestroyed)
            return this._actors;
        const {tile} = this._plotMomentTile;
        const tileParent = tile.get_parent();
        if (tileParent === null)
            return null;
        const root = new St.Widget({style_class: TILE_TEXT_CLASS, reactive: false, visible: false});
        root.add_constraint(new Clutter.BindConstraint({source: tile, coordinate: Clutter.BindCoordinate.ALL}));
        const actors = {
            root,
            linePieces: Array.from({length: LINE_PIECE_COUNT}, () => new St.Widget({style_class: LINE_STYLE_CLASS})),
            dots: {
                cpu: new St.Widget({style_class: CPU_DOT_STYLE_CLASS}),
                memory: new St.Widget({style_class: MEMORY_DOT_STYLE_CLASS}),
            },
            chips: {
                cpu: newChip(LANE_CHIP_STYLE_CLASS), memory: newChip(LANE_CHIP_STYLE_CLASS),
                strips: newChip(LANE_CHIP_STYLE_CLASS), time: newChip(TIME_CHIP_STYLE_CLASS),
            },
        };
        for (const part of [...actors.linePieces, ...Object.values(actors.dots), ...Object.values(actors.chips)])
            root.add_child(part);
        // A root destroyed with the layer, before the tile, is forgotten, so nothing destroys it twice.
        root.connect('destroy', () => {
            if (this._actors?.root === root)
                this._actors = null;
        });
        tileParent.insert_child_above(root, tile);
        this._actors = actors;
        this._chipMarkups = emptyChipMarkups();
        return actors;
    }
}
