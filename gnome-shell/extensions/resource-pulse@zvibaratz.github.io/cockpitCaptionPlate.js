// A group's caption plate: the group's caption and then its annunciators, one cell each, on a dark surface of its
// own. Shell glue only: what each cell says and how it is drawn (its words, its shape's class, its room) comes finished
// from lib/plateCells.js, and where the plate stands and how wide it is from the composition; the plate only assigns
// them.
//
// - Built once: its captions are fixed by its group, so a layout that changes them builds new plates. Its size, its
//   form and its measured lengths (the count slot, a cell's height) come in one setLayout, as a tile's do, so a text
//   size change needs no new plate. No update makes or destroys an actor.
// - Every length it draws is one the legend adds (lib/plateCells.js PLATE_BOX_LENGTHS_PX), so where the composition
//   gives it its legend's width, its cells fill it exactly.
// - A cell keeps one size in every shape: lit and unlit swap its shape class, so a change of what is lit draws one
//   frame and moves nothing beside it. In the short form an unlit cell's words go transparent and the cell takes no
//   room by its inline style (no width, padding, border or gap): a leaf shown or hidden by visibility would cost a
//   second frame.
// - It is drawn as a tile is: its root non-reactive, clipped to its own edge, through its own offscreen texture.
//   Frozen (a window covers it), an update is only recorded and its content (never its surface) is dimmed; the reveal
//   undims it and draws the latest, and repaintFrozen() draws it still dimmed (lib/tileRenderGate.js decides when).
// - No label of it ellipsizes: St cuts a letter-spaced label short of its own natural width, and a plate given its
//   legend's width must draw every word it was measured with.
// - "Waiting on you" fades in as it lights where somebody starts waiting on you (lib/fadeIn.js waitingLightingOf): in
//   a draw of new lights, as they come, mapped and unfrozen, where the indicator says the change may fade. Its cell is
//   given its filled shape and the fading class in one assignment, so St cross-fades its amber ground and border
//   from the unlit cell, which paints neither, behind its dark words; the fading class stays while it is lit. A
//   reveal, a mapping, a frozen repaint and a layout draw what they draw at once, and so does a plate built at a
//   layout change, which is given its lights before it is mapped. In the short form a cell lighting takes its room
//   before its classes, so the lit cells beside it move at once, and a cell going dark gives up its classes before its
//   room, so its room never changes with the fading class on, where St would start a transition.
// - Its cells alone take the pointer, while the cockpit does (setInteractive), with no hover of St's: St restyles a
//   widget whose :hover changes, whether or not a rule names it, and a restyle ends a fade the cell runs. So an enter
//   changes no pixel, starts no fade and ends none. A hovered cell shows its caption's tooltip in the layer's
//   shared tooltip (lib/hoveredCaptionTooltip.js), its lines asked of the provider it is handed
//   (captionTooltipLinesNow) at the enter, at new lights and at each Sample (refreshHoveredCaption, from the layer)
//   while it stays hovered, never for a cell nobody hovers, and shown only when they changed. A frozen plate shows
//   none, one that freezes hides it, and the reveal shows it again at once. Unmapped (the overview hides the
//   cockpit), it forgets its hovered cell, since no leave-event is promised there.
//   A cell drawn lit whose click goes somewhere (lib/clickDestinations.js isLitCaptionClickable: "Waiting on you", or
//   a caption whose destination an installed app opens, which litCaptionDestinationNow says) shows a hand, which is
//   no part of its style; it follows that as the cell's shape changes and as the pointer enters it, when the hand is
//   seen. A primary release on it calls onWaitingActivated for "Waiting on you", or onDestinationActivated with where
//   it goes now (a wait or Swapping its page of Resources, Offline Wi-Fi or Network settings); any other release goes
//   on.
//
// After destroy every call does nothing.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {pixelLengthStyle, setActorOpaque, setActorStyle, setHandCursor, setLabelText} from './cockpitTileBase.js';
import {isLitCaptionClickable} from './lib/clickDestinations.js';
import {FROZEN_CONTENT_OPACITY} from './lib/drawingConstants.js';
import {FadeLighting, WAITING_FADE_IN_STYLE_CLASS, waitingLightingOf} from './lib/fadeIn.js';
import {HoveredCaptionTooltip} from './lib/hoveredCaptionTooltip.js';
import {LineKind, TILE_TEXT_CLASS} from './lib/measuredLengths.js';
import {
    CELL_SHAPE_STYLE_CLASSES, CellShape, PLATE_BOX_LENGTHS_PX, plateCellsOf, plateSourceIdsOf,
} from './lib/plateCells.js';
import {PlateCaption} from './lib/plateCaptions.js';
import {TileRenderGate} from './lib/tileRenderGate.js';

/** The plate's surface and the tiles' font, on its root. */
const PLATE_ROOT_STYLE_CLASS = `rp-caption-plate ${TILE_TEXT_CLASS}`;
const GROUP_CAPTION_STYLE_CLASS = `${LineKind.GROUP_CAPTION} rp-plate-group-caption`;
const CELL_STYLE_CLASS = 'rp-plate-cell';
const OPAQUE_OPACITY = 255;
/** A draw of what waited, at a reveal, a mapping or a frozen repaint: never live, so nothing in it fades. */
const DRAWN_AT_ONCE = Object.freeze({mayFade: false, isLiveDraw: false});

/** The plate's border and its paddings, inline from the lengths the legend adds. */
const PLATE_ROOT_STYLE = pixelLengthStyle('border-width', PLATE_BOX_LENGTHS_PX.plateBorderPx) +
    pixelLengthStyle('padding-left', PLATE_BOX_LENGTHS_PX.plateStartPaddingPx) +
    pixelLengthStyle('padding-right', PLATE_BOX_LENGTHS_PX.plateEndPaddingPx);
/** The group caption's gap before the first cell's own. */
const GROUP_CAPTION_STYLE = pixelLengthStyle('margin-right', PLATE_BOX_LENGTHS_PX.groupCaptionGapPx);

/**
 * @typedef {object} PlateCellActors One cell's actors and what they show.
 * @property {St.Bin} cell - The cell: its border, padding and gap.
 * @property {St.Label} label - Its words.
 * @property {string} plateCaption - Its PlateCaption value.
 * @property {string} shape - The shape it is drawn in (lib/plateCells.js CellShape).
 * @property {boolean} isClickable - It shows a hand: a click on it goes somewhere as it is drawn.
 */

/**
 * @typedef {object} PlateDraw How a draw of the plate came, which says whether "Waiting on you" may fade in.
 * @property {boolean} mayFade - The draw is of new lights whose change may fade (the indicator's lib/markFace.js
 *     mayMarkFade); false for any other draw.
 * @property {boolean} isLiveDraw - The draw is of an update, drawn as it comes, the plate mapped and unfrozen.
 */

/**
 * @typedef {object} PlateLayout Where the composition puts a plate, and the lengths measured for it.
 * @property {number} widthPx - The plate's width: its legend's, or its group's where the legend is wider.
 * @property {number} heightPx - The plate's height, the sheet's `plate.heightPx`.
 * @property {boolean} isLegendShort - The plate is wider than its group, so shows its lit cells only.
 * @property {number|null} countSlotWidthPx - The measured "Waiting on you" slot, a cell's whole width; null where
 *     unknown.
 * @property {number|null} cellHeightPx - A cell's whole height: ANNUNCIATOR_CELL_FIXED_HEIGHT_PX and the
 *     annunciator's line box, from the read the sheet came from; null where unknown.
 */

/**
 * A cell's room as its inline style: each length lib/plateCells.js gives it, a pixel length, in their order.
 *
 * @param {Object<string, number>} cellLengthsPx - The cell's lengths by CSS property (lib/plateCells.js PlateCell).
 * @returns {string} The style.
 */
function cellLengthsStyle(cellLengthsPx) {
    return Object.entries(cellLengthsPx).map(([property, lengthPx]) => pixelLengthStyle(property, lengthPx))
        .join('');
}

/**
 * A cell's classes: its own and its shape's, and the fading class where a fade lights it.
 *
 * @param {string} shapeStyleClass - Its shape's class (lib/plateCells.js CELL_SHAPE_STYLE_CLASSES).
 * @param {boolean} isFadingIn - A fade lights it.
 * @returns {string} The classes, for one assignment.
 */
function cellStyleClassName(shapeStyleClass, isFadingIn) {
    const cellStyleClass = `${CELL_STYLE_CLASS} ${shapeStyleClass}`;
    return isFadingIn ? `${cellStyleClass} ${WAITING_FADE_IN_STYLE_CLASS}` : cellStyleClass;
}

/**
 * Makes a label that never ellipsizes, centred in its height, so it draws the whole width it was measured at.
 *
 * @param {string} styleClass - Its classes.
 * @param {object} [extraProperties] - More St.Label properties.
 * @returns {St.Label} The label, with no text yet.
 */
function newUncutLabel(styleClass, extraProperties = {}) {
    const label = new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...extraProperties});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

/**
 * Whether two layouts are the same.
 *
 * @param {PlateLayout} layout - One layout.
 * @param {PlateLayout|null} otherLayout - The other, or null for none yet.
 * @returns {boolean} True when every field is the same.
 */
function isSameLayout(layout, otherLayout) {
    return otherLayout !== null && Object.keys(layout).every(fieldName => layout[fieldName] === otherLayout[fieldName]);
}

export const CockpitCaptionPlate = GObject.registerClass(
class CockpitCaptionPlate extends St.BoxLayout {
    /**
     * Builds the plate with every cell unlit, unfrozen and unsized: the composition lays it out.
     *
     * @param {object} options - The plate's options.
     * @param {import('./lib/plateCaptions.js').PlateCaptions} options.plateCaptions - Its captions and the cards its
     *     group draws, one group's (lib/plateCaptions.js plateCaptionsByGroup).
     * @param {import('./cockpitTooltip.js').CockpitTooltip} options.tooltip - The layer's tooltip, shared with the
     *     tiles.
     * @param {function(string, string[]): string[]} options.captionTooltipLinesNow - A caption's tooltip lines now,
     *     given its PlateCaption value and the sources the plate's Stale stands for; called only for a cell hovered.
     * @param {function(): void} options.onWaitingActivated - Called at a click on "Waiting on you" drawn lit.
     * @param {function(string): (import('./lib/clickDestinations.js').ReachableDestination|null)}
     *     options.litCaptionDestinationNow - Where a click on a lit caption goes now, given its PlateCaption value,
     *     where an installed app opens it; null for none ("Waiting on you" included, which goes to a session).
     * @param {function(import('./lib/clickDestinations.js').Destination): void} options.onDestinationActivated -
     *     Called at a click on any other caption drawn lit, with where it goes.
     * @returns {void}
     */
    _init({
        plateCaptions, tooltip, captionTooltipLinesNow, onWaitingActivated, litCaptionDestinationNow,
        onDestinationActivated,
    }) {
        super._init({
            style_class: PLATE_ROOT_STYLE_CLASS,
            style: PLATE_ROOT_STYLE,
            reactive: false,
            clip_to_allocation: true,
        });
        this.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);
        // Every field the destroy handler reads is set before anything below can throw.
        this._isDestroyed = false;
        this._plateCaptions = plateCaptions;
        this._onWaitingActivated = onWaitingActivated;
        this._litCaptionDestinationNow = litCaptionDestinationNow;
        this._onDestinationActivated = onDestinationActivated;
        /** The sources its Stale stands for, by CaptionSource id, which a Stale tooltip names. */
        this._standsForSourceIds = plateSourceIdsOf(plateCaptions.drawnCardIds);
        this._isInteractive = false;
        /** The cell under the pointer, and the lines its tooltip shows. */
        this._captionHover = new HoveredCaptionTooltip({tooltip, captionTooltipLinesNow});
        this._lights = null;
        /** @type {PlateLayout|null} */
        this._layout = null;
        this._renderGate = new TileRenderGate();
        // The content dims while frozen, drawn through a texture of its own only then; the surface stays.
        this._contentBox = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER, y_expand: true});
        this._contentBox.set_offscreen_redirect(Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY);
        this._groupCaptionLabel = newUncutLabel(GROUP_CAPTION_STYLE_CLASS, {style: GROUP_CAPTION_STYLE});
        this._contentBox.add_child(this._groupCaptionLabel);
        /** @type {PlateCellActors[]} */
        this._cells = plateCaptions.captions.map(plateCaption => this._buildCell(plateCaption));
        this.add_child(this._contentBox);
        this.connect('notify::mapped', () => this._onMappedChanged());
        this.connect('destroy', () => {
            this._isDestroyed = true;
        });
        this._recordRender({mayFade: false});
    }

    /** @returns {boolean} Whether a cell of the plate is under the pointer, so a Sample has a tooltip to refresh. */
    get isCaptionHovered() {
        return this._captionHover.isCaptionHovered;
    }

    /**
     * Builds one cell, unlit, and puts it after the others: with no hover of St's (its :hover would restyle the cell
     * and end a fade it runs), and unreactive as St builds any actor until setInteractive makes it take the pointer.
     * The first draw gives it its words and its room.
     *
     * @param {string} plateCaption - Its PlateCaption value.
     * @returns {PlateCellActors} Its actors.
     */
    _buildCell(plateCaption) {
        const label = newUncutLabel(LineKind.ANNUNCIATOR, {x_align: Clutter.ActorAlign.CENTER});
        const shape = CellShape.UNLIT;
        const cell = new St.Bin({
            style_class: cellStyleClassName(CELL_SHAPE_STYLE_CLASSES[shape], false),
            y_align: Clutter.ActorAlign.CENTER, child: label,
        });
        const cellActors = {cell, label, plateCaption, shape, isClickable: false};
        cell.connectObject(
            'enter-event', () => this._onCellEntered(cellActors),
            'leave-event', () => this._onCellLeft(),
            'button-release-event', (_actor, event) => this._onCellReleased(cellActors, event),
            this);
        this._contentBox.add_child(cell);
        return cellActors;
    }

    /**
     * Lets the cells take the pointer, or not (the layer's: ding's DESKTOP window over the cockpit monitor takes it).
     * Not taking it hides the tooltip of a cell hovered and forgets the cell, since no leave-event is promised for an
     * actor made unreactive under the pointer.
     *
     * @param {boolean} isInteractive - True while the cockpit takes the pointer.
     * @returns {void}
     */
    setInteractive(isInteractive) {
        if (this._isDestroyed)
            return;
        this._isInteractive = isInteractive;
        for (const {cell} of this._cells)
            cell.reactive = isInteractive;
        if (!isInteractive)
            this._captionHover.forget();
    }

    /**
     * Builds the hovered cell's lines again and shows them if they changed: at new lights, and at each Sample from the
     * layer. Asks for nothing with no cell hovered, frozen, not interactive, or once the pointer has left the cell.
     *
     * @returns {void}
     */
    refreshHoveredCaption() {
        if (!this._isDestroyed && this._isInteractive && !this._renderGate.isFrozen)
            this._captionHover.refresh();
    }

    /**
     * The pointer entered a cell: it is the hovered one, and its tooltip shows, except on a frozen plate, whose
     * recorded lights are not drawn. Its hand follows the installed apps, which may have changed since the last draw.
     *
     * @param {PlateCellActors} cellActors - The cell.
     * @returns {boolean} Clutter.EVENT_PROPAGATE.
     */
    _onCellEntered(cellActors) {
        const {plateCaption, cell} = cellActors;
        if (!this._isDestroyed)
            this._followCellClickable(cellActors);
        this._captionHover.enter({
            caption: plateCaption, cell, standsForSourceIds: this._standsForSourceIds,
            isShown: !this._isDestroyed && !this._renderGate.isFrozen,
        });
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * The pointer left a cell: none is hovered, and the tooltip hides.
     *
     * @returns {boolean} Clutter.EVENT_PROPAGATE.
     */
    _onCellLeft() {
        this._captionHover.leave();
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * A release on a cell: the primary button on one the last draw drew lit and clickable. "Waiting on you" goes to the
     * session that has waited longest (onWaitingActivated, which resolves it now), any other caption where it goes now
     * (litCaptionDestinationNow), where an installed app still opens it. Any other release goes on.
     *
     * @param {PlateCellActors} cellActors - The cell.
     * @param {Clutter.Event} event - The release.
     * @returns {boolean} Clutter.EVENT_STOP for a click that goes somewhere; Clutter.EVENT_PROPAGATE otherwise.
     */
    _onCellReleased({plateCaption, isClickable}, event) {
        const isActivation = !this._isDestroyed && isClickable && event.get_button() === Clutter.BUTTON_PRIMARY;
        if (!isActivation)
            return Clutter.EVENT_PROPAGATE;
        if (plateCaption === PlateCaption.WAITING_ON_YOU) {
            this._onWaitingActivated();
            return Clutter.EVENT_STOP;
        }
        const reachableDestination = this._litCaptionDestinationNow(plateCaption);
        if (reachableDestination === null)
            return Clutter.EVENT_PROPAGATE;
        this._onDestinationActivated(reachableDestination.destination);
        return Clutter.EVENT_STOP;
    }

    /**
     * Lays the plate out: its size at once (frozen too, since its size is not data), and its form and its cells'
     * lengths at its next draw. The same layout again touches nothing.
     *
     * @param {PlateLayout} layout - The composition's place for it and the lengths measured for it.
     * @returns {void}
     */
    setLayout({widthPx, heightPx, isLegendShort, countSlotWidthPx, cellHeightPx}) {
        const layout = {widthPx, heightPx, isLegendShort, countSlotWidthPx, cellHeightPx};
        if (this._isDestroyed || isSameLayout(layout, this._layout))
            return;
        this._layout = layout;
        this.set_size(widthPx, heightPx);
        this._recordRender({mayFade: false});
    }

    /**
     * Shows what is lit, and refreshes a hovered cell's tooltip; "Waiting on you" fades in as it lights where the
     * change may fade and the plate draws it as it comes, mapped and unfrozen. The same lights again, by identity,
     * touch nothing, so a caller that hands out the same object until something lights or unlights draws only on a
     * change.
     *
     * @param {import('./lib/cockpitCaptions.js').CaptionsLit|null} lights - What is lit, the indicator's one answer
     *     (lib/cockpitCaptions.js litCaptionsOf), which it keeps the same object while nothing changes; null for
     *     nothing.
     * @param {object} [change] - How the lights changed.
     * @param {boolean} [change.mayFade] - The change may fade (the indicator's lib/markFace.js mayMarkFade); false,
     *     the default, where it comes with a first state, or for a plate built at a layout change.
     * @returns {void}
     */
    setLights(lights, {mayFade = false} = {}) {
        if (this._isDestroyed || lights === this._lights)
            return;
        this._lights = lights;
        this._recordRender({mayFade});
        this.refreshHoveredCaption();
    }

    /**
     * Freezes the plate while a window covers it, or unfreezes it on the reveal. Freezing hides the tooltip of a cell
     * hovered and dims its content; unfreezing undims it, draws an update recorded meanwhile, and shows the hovered
     * cell's lines again at once, as the tiles do. Setting the state it has does nothing.
     *
     * @param {boolean} isFrozen - True while covered.
     * @returns {void}
     */
    setFrozen(isFrozen) {
        if (this._isDestroyed || isFrozen === this._renderGate.isFrozen)
            return;
        if (isFrozen)
            this._captionHover.hide();
        this._contentBox.opacity = isFrozen ? FROZEN_CONTENT_OPACITY : OPAQUE_OPACITY;
        if (this._renderGate.frozenChanged(isFrozen, {isMapped: this.mapped}))
            this._drawCells(DRAWN_AT_ONCE);
        if (!isFrozen)
            this.refreshHoveredCaption();
    }

    /**
     * Draws a frozen plate's latest update, still dimmed. Unfrozen, or with nothing recorded since its last draw, it
     * does nothing.
     *
     * @returns {void}
     */
    repaintFrozen() {
        if (!this._isDestroyed && this._renderGate.frozenRepaint({isMapped: this.mapped}))
            this._drawCells(DRAWN_AT_ONCE);
    }

    /**
     * Records that what the plate shows changed, and draws it now if the gate says (mapped and unfrozen): a live draw,
     * unless the plate is frozen and draws for the first time.
     *
     * @param {{mayFade: boolean}} change - Whether the change may fade: only new lights' may (setLights).
     * @returns {void}
     */
    _recordRender({mayFade}) {
        const isLiveDraw = !this._renderGate.isFrozen;
        if (this._renderGate.recorded({isMapped: this.mapped}))
            this._drawCells({mayFade, isLiveDraw});
    }

    /**
     * Draws the latest as the plate is mapped, if the gate says. Unmapped (the overview opening over the cockpit), it
     * forgets the hovered cell and hides its tooltip, since no leave-event is promised for a cell unmapped under the
     * pointer.
     *
     * @returns {void}
     */
    _onMappedChanged() {
        if (this._isDestroyed)
            return;
        if (!this.mapped)
            this._captionHover.forget();
        if (this._renderGate.mapped({isMapped: this.mapped}))
            this._drawCells(DRAWN_AT_ONCE);
    }

    /**
     * Draws what the plate shows now: the group caption's words, and each cell's words, room and shape
     * (_placeAndShapeCell), which a click reads: the cell as the user sees it.
     *
     * @param {PlateDraw} draw - How the draw came.
     * @returns {void}
     */
    _drawCells(draw) {
        const {groupCaptionText, cells} = plateCellsOf({
            plateCaptions: this._plateCaptions, lights: this._lights, layout: this._layout,
        });
        setLabelText(this._groupCaptionLabel, groupCaptionText);
        cells.forEach((plateCell, cellIndex) => {
            const cellActors = this._cells[cellIndex];
            setLabelText(cellActors.label, plateCell.text);
            this._placeAndShapeCell(cellActors, plateCell, draw);
            setActorOpaque(cellActors.label, plateCell.isShown);
        });
    }

    /**
     * Gives a cell its room and its shape. A cell drawn unlit gives up its classes first, then its room: in the short
     * form an unlit cell takes no room, and a change of its border with the fading class still on would start an St
     * transition as it goes dark. Any other cell takes its room first, so a cell faded in takes its room at once.
     *
     * @param {PlateCellActors} cellActors - The cell.
     * @param {{shape: string, shapeStyleClass: string, cellLengthsPx: Object<string, number>}} plateCell - Its next
     *     shape, that shape's class and its room (lib/plateCells.js plateCellsOf).
     * @param {PlateDraw} draw - How the draw came.
     * @returns {void}
     */
    _placeAndShapeCell(cellActors, {shape, shapeStyleClass, cellLengthsPx}, draw) {
        const roomStyle = cellLengthsStyle(cellLengthsPx);
        if (shape === CellShape.UNLIT) {
            this._shapeCell(cellActors, {shape, shapeStyleClass}, draw);
            setActorStyle(cellActors.cell, roomStyle);
            return;
        }
        setActorStyle(cellActors.cell, roomStyle);
        this._shapeCell(cellActors, {shape, shapeStyleClass}, draw);
    }

    /**
     * Gives a cell its shape where it changed, in one assignment of its classes: with the fading class where it lights
     * "Waiting on you" by a fade (lib/fadeIn.js waitingLightingOf), and without it otherwise, which ends any fade still
     * running. A cell that keeps its shape is not restyled, so a filled cell keeps its fading class while it is lit and
     * a new count changes only its words.
     *
     * @param {PlateCellActors} cellActors - The cell.
     * @param {{shape: string, shapeStyleClass: string}} cellShape - Its next shape and that shape's class.
     * @param {PlateDraw} draw - How the draw came.
     * @returns {void}
     */
    _shapeCell(cellActors, {shape, shapeStyleClass}, {mayFade, isLiveDraw}) {
        if (shape === cellActors.shape)
            return;
        const lighting = waitingLightingOf({
            wasWaitingShown: cellActors.shape === CellShape.FILLED, isWaitingShown: shape === CellShape.FILLED,
            mayFade, isLiveDraw,
        });
        cellActors.shape = shape;
        cellActors.cell.style_class = cellStyleClassName(shapeStyleClass, lighting === FadeLighting.FADE_IN);
        this._followCellClickable(cellActors);
    }

    /**
     * Gives a cell the hand while it is drawn lit and a click on it goes somewhere (an installed app opens where it
     * goes), only where that changed.
     *
     * @param {PlateCellActors} cellActors - The cell, its shape set.
     * @returns {void}
     */
    _followCellClickable(cellActors) {
        const {plateCaption} = cellActors;
        const isClickable = cellActors.shape !== CellShape.UNLIT &&
            isLitCaptionClickable(plateCaption, this._litCaptionDestinationNow(plateCaption));
        if (isClickable === cellActors.isClickable)
            return;
        cellActors.isClickable = isClickable;
        setHandCursor(cellActors.cell, isClickable);
    }
});
