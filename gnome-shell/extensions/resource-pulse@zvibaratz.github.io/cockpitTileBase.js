// What every cockpit tile shares: the tile's surface and its padding, the frozen state and its dimming, the
// interactive state, its title, the no-data line, the shared tooltip on its hover rows, and destroy. Shell glue only:
// every word and length comes finished from a pure module (lib/), and a tile only assigns it.
//
// - A title is one actor above the data, which stays while the no-data line shows: a label (_addTitleLabel), or a
//   header box of the tile's own (_addTitleActor).
// - A tile is a vertical box carrying the tile surface and the tiles' font (rp-tile-surface rp-tile-text) and its own
//   class, padded from lib/drawingConstants.js, built non-reactive, clipped to its own edge and drawn through its own
//   offscreen texture, so a window drawn over it paints one cached rectangle. No tile paints itself.
// - Its actors are built with it and reused: an update sets a text, a class, a style or a visibility, each only when
//   it changed. No update destroys an actor, and none makes one but a Sessions tile's update that lists more sessions
//   than it has rows, which builds them as it is recorded (sessionsTile.js _buildRowsListedBy).
// - Every update and layout is recorded as a render, and lib/tileRenderGate.js says when to draw it. Frozen (a window
//   covers it), an update is only recorded; the content (never the surface) is dimmed by its actor opacity, since St
//   reads no CSS opacity. The reveal undims it and draws the latest at once; repaintFrozen() draws it still dimmed. A
//   tile that is not mapped draws nothing either, since a render measures text as St styles it: the latest is drawn
//   as the tile is mapped. A tile that never drew draws, frozen or not, as soon as it is mapped with a render
//   recorded, whichever comes first, so it need not record one before it is first mapped.
// - A render is told whether its draw is live: an update drawn as it comes, the tile unfrozen, the one draw in which
//   a part may fade in (lib/fadeIn.js). A reveal, a mapping, a frozen repaint and a placement's redraw draw what
//   waited, or what did not change, and are not live.
// - Interactive (setInteractive) only while nothing covers the desktop: its hover rows then take the pointer, light on
//   hover (their :hover rule, where they have one) and show their tooltip; a row given an id takes a primary-button
//   click, which calls the tile's onRowActivated with that id, and shows a hand while it does (setHandCursor); a row
//   given an action of its own (_setRowAction: a "+N more" line, which opens its menu) takes the click in its place. A
//   row whose lines would cost a tick to keep (a lane of the monitor) is given a builder instead
//   (_setTooltipLinesWhenHovered): it is called at the enter, and by _refreshHoveredRow, which a render calls, only
//   while the row is hovered, so nothing is built for a row nobody hovers. Frozen, an enter shows no tooltip, since a
//   recorded render is not drawn and its lines could be old; a tile that freezes hides the tooltip of a row hovered
//   then, and the reveal shows the hovered row's again, as an enter would. A row may join after construction (at a
//   later placement or update): it takes the tile's interactive state as it joins, and leaves the tile's rows as it is
//   destroyed. No leave-event is promised for a row unmapped (the overview hides the cockpit), hidden, or moved from
//   under the pointer: a tile unmapped hides a hovered row's tooltip; a tile hides a row through _hideHoverRow; calls
//   _hideTooltipIfHovered for a row it moves or hides with the box that holds it, after any _showHoverRow of that row
//   in the same render; and calls _hideTooltipIfAnyRowHovered for a layout that moves its rows.
// - A render leaves the first and the last shown child of every St box in its tile where they are. St gives those two
//   :first-child and :last-child, and moves the class a moment after a child is shown or hidden: that restyles the
//   actor that takes or loses it and draws the tile a second frame, though no rule of the stylesheet names either
//   class. A child shown or hidden between two that stay costs none. So one at either end goes by opacity
//   (setActorOpaque), left visible; or, where the last must give up its room, by visibility with an empty actor after
//   it that stays shown (newAlwaysShownEnd). Three renders do not keep to this, each seldom: the no-data line takes
//   the data's place (_setDataShown), Connections swaps its list for its line, and Heaviest's ranking changes its
//   length.
// - Hover rows live in the data box or in a header box added through _addTitleActor; hiding the data hides the
//   tooltip only for a row in the data box, so a header row keeps its own.
// - A placement while frozen sets the tile's size at once (its size is not data) and only records its render.
// - A width a render decides from is read through labelTextWidthPx or styledNaturalWidthPx, which style the actors
//   first: St styles an actor only as it maps, or at ensure_style(), and the render a tile waited to draw is drawn
//   in its own notify::mapped, before its children map, so without it a width can be the one before a change of
//   text size or of a margin, or Clutter's default font's.
//
// Destroying a tile hides the shared tooltip, which may point at one of its rows; its handlers go with it, and a call
// after it does nothing.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {
    FROZEN_CONTENT_OPACITY, TILE_PADDING_BLOCK_PX, TILE_PADDING_INLINE_PX,
} from './lib/drawingConstants.js';
import {areSameLines} from './lib/cockpitTooltipLines.js';
import {LineKind, TILE_TEXT_CLASS} from './lib/measuredLengths.js';
import {TileRenderGate} from './lib/tileRenderGate.js';

/** The tile surface and the tiles' font, on every tile's root beside its own class. */
const TILE_ROOT_STYLE_CLASS = `rp-tile-surface ${TILE_TEXT_CLASS}`;
const OPAQUE_OPACITY = 255;
const TRANSPARENT_OPACITY = 0;
/** A draw of what waited, at a reveal, a mapping or a frozen repaint: never live. */
const DRAWN_AT_ONCE = Object.freeze({isLiveDraw: false});
/** For a height a natural width is asked at: any. */
const ANY_HEIGHT = -1;

/**
 * The width St draws a label's text at, read off its text after its style, so no width set on the label enters it.
 *
 * @param {St.Label} label - The label, on the stage.
 * @returns {number} The width, rounded up; 0 for no text.
 */
export function labelTextWidthPx(label) {
    if (label.text === '')
        return 0;
    label.ensure_style();
    const [, naturalWidthPx] = label.clutter_text.get_preferred_width(ANY_HEIGHT);
    return Math.ceil(naturalWidthPx);
}

/**
 * Styles an actor and everything under it, as mapping would: each St widget's font and margins, before a width is
 * read off them.
 *
 * @param {Clutter.Actor} actor - The actor.
 * @returns {void}
 */
function ensureStyleOfTree(actor) {
    if (actor instanceof St.Widget)
        actor.ensure_style();
    for (const child of actor.get_children())
        ensureStyleOfTree(child);
}

/**
 * The natural width of an actor after it and everything under it are styled: a box's children's widths with their
 * margins and its spacing, as St lays them out.
 *
 * @param {Clutter.Actor} actor - The actor, on the stage.
 * @returns {number} The width, rounded up.
 */
export function styledNaturalWidthPx(actor) {
    ensureStyleOfTree(actor);
    const [, naturalWidthPx] = actor.get_preferred_width(ANY_HEIGHT);
    return Math.ceil(naturalWidthPx);
}

/**
 * Sets a label's text only when it changed (St relayouts on every assignment).
 *
 * @param {St.Label} label - The label.
 * @param {string} text - Its text.
 * @returns {void}
 */
export function setLabelText(label, text) {
    if (label.text !== text)
        label.text = text;
}

/**
 * Shows or hides an actor only when its visibility changed.
 *
 * @param {Clutter.Actor} actor - The actor.
 * @param {boolean} isVisible - True to show it.
 * @returns {void}
 */
export function setActorVisible(actor, isVisible) {
    if (actor.visible !== isVisible)
        actor.visible = isVisible;
}

/**
 * Shows or hides an actor that stays visible, by its opacity, only when that changed. For a leaf a render switches
 * (a bar, a drawing area, a label) that may keep its room: by visibility, one that is the first or the last shown
 * child of its St box costs the tile a second frame (this file's header), and an opacity change never does.
 *
 * @param {Clutter.Actor} actor - The actor, visible.
 * @param {boolean} isOpaque - True to show it.
 * @returns {void}
 */
export function setActorOpaque(actor, isOpaque) {
    const opacity = isOpaque ? OPAQUE_OPACITY : TRANSPARENT_OPACITY;
    if (actor.opacity !== opacity)
        actor.opacity = opacity;
}

/**
 * An empty actor, always shown, to end an St box whose last children a render shows or hides by visibility: it keeps
 * :last-child, so none of them takes or loses it, which would cost the tile a second frame (this file's header). It
 * has no size, so in a box with no spacing it takes no room; it paints nothing and takes no pointer.
 *
 * @returns {St.Widget} The actor.
 */
export function newAlwaysShownEnd() {
    return new St.Widget();
}

/**
 * Sets an actor's inline style only when it changed (St restyles on every assignment).
 *
 * @param {St.Widget} actor - The actor.
 * @param {string} style - Its inline style.
 * @returns {void}
 */
export function setActorStyle(actor, style) {
    if (actor.style !== style)
        actor.style = style;
}

/**
 * Swaps one of an actor's classes for another of the same kind (an ink, say), only when it changed.
 *
 * @param {St.Widget} actor - The actor.
 * @param {string|null} oldStyleClass - The class it carries of that kind, or null.
 * @param {string|null} newStyleClass - The class it is to carry, or null.
 * @returns {string|null} The class it now carries, to pass as oldStyleClass next time.
 */
export function swapStyleClass(actor, oldStyleClass, newStyleClass) {
    if (oldStyleClass === newStyleClass)
        return newStyleClass;
    if (oldStyleClass !== null)
        actor.remove_style_class_name(oldStyleClass);
    if (newStyleClass !== null)
        actor.add_style_class_name(newStyleClass);
    return newStyleClass;
}

/**
 * Shows a hand over an actor that takes a click, or the pointer of what it stands in over one that takes none. The
 * pointer is no part of the actor's style, so it restyles nothing and draws no frame.
 *
 * @param {Clutter.Actor} actor - The actor.
 * @param {boolean} isClickable - Whether a click on it goes somewhere.
 * @returns {void}
 */
export function setHandCursor(actor, isClickable) {
    actor.cursor_type = isClickable ? Clutter.CursorType.POINTER : Clutter.CursorType.INHERIT;
}

/**
 * A pixel length as an inline style declaration.
 *
 * @param {string} property - The CSS property.
 * @param {number} lengthPx - The length.
 * @returns {string} For example 'width: 96px;'.
 */
export function pixelLengthStyle(property, lengthPx) {
    return `${property}: ${lengthPx}px;`;
}

/**
 * @typedef {object} HoverRow An actor of a tile that lights on hover and shows a tooltip.
 * @property {St.Widget} actor - The row.
 * @property {string[]} tooltipLines - Its tooltip's lines; none shows no tooltip.
 * @property {string|null} rowId - What a click on it activates; null for a row that takes no click.
 * @property {(function(Clutter.Event): void)|null} rowAction - Its own action on a click, run in place of the tile's
 *     onRowActivated (_setRowAction); null for none.
 * @property {boolean} isClickable - It shows a hand: it has an action of its own, or an id while the tile takes its
 *     rows' clicks.
 * @property {(function(): string[])|null} tooltipLinesWhenHovered - Builds its lines, called only while it is hovered
 *     (_setTooltipLinesWhenHovered); null for a row whose lines are given at each render.
 */

/**
 * The base of every cockpit tile. A tile adds its title through _addTitleLabel or _addTitleActor, its views to the
 * data box (_dataBox) and its hover rows through _addHoverRow, records each render through _renderUnlessFrozen, hides a
 * row through _hideHoverRow, and calls _hideTooltipIfHovered for a row it moves.
 */
export const CockpitTileBase = GObject.registerClass(
class CockpitTileBase extends St.BoxLayout {
    /**
     * Builds the tile, empty: a tile adds its views to the data box. It starts unfrozen and non-interactive.
     *
     * @param {object} options - The tile's options.
     * @param {import('./cockpitTooltip.js').CockpitTooltip} options.tooltip - The tooltip every tile shares; the tile
     *     only calls its showFor() and hide().
     * @param {string} options.tileStyleClass - The tile's own class, beside the surface's.
     * @param {string} options.noDataStyleClass - The no-data line's own class, beside the row line's.
     * @param {number} [options.paddingBlockPx] - The padding inside the border, above and below.
     * @param {number} [options.paddingInlinePx] - The padding inside the border, on each side.
     * @param {number} [options.noDataInlineInsetPx] - How far the no-data line stands in from the padding, each side.
     * @param {function(string): void|null} [options.onRowActivated] - Called with a row's id when the row is clicked;
     *     null for a tile whose rows take no click.
     * @returns {void}
     */
    _init({
        tooltip, tileStyleClass, noDataStyleClass, paddingBlockPx = TILE_PADDING_BLOCK_PX,
        paddingInlinePx = TILE_PADDING_INLINE_PX, noDataInlineInsetPx = 0, onRowActivated = null,
    }) {
        const paddingStyle = pixelLengthStyle('padding-top', paddingBlockPx) +
            pixelLengthStyle('padding-bottom', paddingBlockPx) + pixelLengthStyle('padding-left', paddingInlinePx) +
            pixelLengthStyle('padding-right', paddingInlinePx);
        super._init({
            style_class: `${TILE_ROOT_STYLE_CLASS} ${tileStyleClass}`,
            style: paddingStyle,
            orientation: Clutter.Orientation.VERTICAL,
            reactive: false,
            clip_to_allocation: true,
        });
        this.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);
        // Every field _onDestroy reads is set before anything below can throw.
        this._tooltip = tooltip;
        this._onRowActivated = onRowActivated;
        /** @type {HoverRow[]} */
        this._hoverRows = [];
        this._isInteractive = false;
        this._isDestroyed = false;
        /** @type {(function({isLiveDraw: boolean}): void)|null} The latest render, drawn when the gate says. */
        this._latestRender = null;
        this._renderGate = new TileRenderGate();
        this._widthPx = null;
        this._heightPx = null;
        // The content dims while frozen; drawn through a texture of its own only then, so a bar over its track is
        // blended once.
        // Both fill the tile, so a view may centre itself in its height; a vertical box packs from the top, so spare
        // height stays under the content.
        this._contentBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true,
        });
        this._contentBox.set_offscreen_redirect(Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY);
        this._dataBox = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true});
        this._noDataLabel = new St.Label({
            style_class: `${LineKind.ROW} ${noDataStyleClass}`, visible: false,
            style: pixelLengthStyle('margin-left', noDataInlineInsetPx) +
                pixelLengthStyle('margin-right', noDataInlineInsetPx),
        });
        this._contentBox.add_child(this._dataBox);
        this._contentBox.add_child(this._noDataLabel);
        this.add_child(this._contentBox);
        this.connect('notify::mapped', () => this._onMappedChanged());
        this.connect('destroy', () => this._onDestroy());
    }

    /**
     * Sizes the tile, only when its size changed. A frozen tile is resized too: its size is not data.
     *
     * @param {number} widthPx - The tile's width.
     * @param {number} heightPx - The tile's height.
     * @returns {void}
     */
    setTileSize(widthPx, heightPx) {
        if (this._isDestroyed || (widthPx === this._widthPx && heightPx === this._heightPx))
            return;
        this._widthPx = widthPx;
        this._heightPx = heightPx;
        this.set_size(widthPx, heightPx);
    }

    /**
     * Freezes the tile while a window covers it, or unfreezes it on the reveal. Freezing dims its content and hides
     * the tooltip of a row hovered then; unfreezing undims it, draws an update recorded meanwhile, and shows the
     * tooltip of a row hovered now, as an enter would, since no enter-event comes for a pointer that rested there
     * while it was covered. Setting the state it has does nothing.
     *
     * @param {boolean} isFrozen - True while covered.
     * @returns {void}
     */
    setFrozen(isFrozen) {
        if (this._isDestroyed || isFrozen === this._renderGate.isFrozen)
            return;
        if (isFrozen)
            this._hideTooltipIfAnyRowHovered();
        this._contentBox.opacity = isFrozen ? FROZEN_CONTENT_OPACITY : OPAQUE_OPACITY;
        if (this._renderGate.frozenChanged(isFrozen, {isMapped: this.mapped}))
            this._latestRender(DRAWN_AT_ONCE);
        if (!isFrozen)
            this._showHoveredRowTooltip();
    }

    /**
     * Draws a frozen tile's latest update, still dimmed, so a tile misjudged as covered reads as stale, never as
     * live. Unfrozen, or with nothing recorded since its last draw, it does nothing.
     *
     * @returns {void}
     */
    repaintFrozen() {
        if (!this._isDestroyed && this._renderGate.frozenRepaint({isMapped: this.mapped}))
            this._latestRender(DRAWN_AT_ONCE);
    }

    /**
     * Lets the tile and its hover rows take the pointer, or not: under a window or ding's desktop a tile is
     * display-only, with no hover. A tile that stops taking the pointer hides the tooltip.
     *
     * @param {boolean} isInteractive - True while nothing covers the desktop.
     * @returns {void}
     */
    setInteractive(isInteractive) {
        if (this._isDestroyed)
            return;
        this._isInteractive = isInteractive;
        this.reactive = isInteractive;
        for (const hoverRow of this._hoverRows)
            hoverRow.actor.reactive = isInteractive;
        if (!isInteractive)
            this._tooltip?.hide();
    }

    /**
     * Shows one muted line ("no data" or "no data since HH:MM", say) in place of the tile's data. Frozen, it is only
     * recorded, as an update is.
     *
     * @param {string} text - The line.
     * @returns {void}
     */
    showNoData(text) {
        if (!this._isDestroyed)
            this._renderUnlessFrozen(() => this._renderNoData(text));
    }

    /**
     * Adds the tile's title, a label, above its data, where it stays while the no-data line is shown.
     *
     * @param {string} text - The title.
     * @param {string} styleClass - The title's classes.
     * @returns {St.Label} The title.
     */
    _addTitleLabel(text, styleClass) {
        const titleLabel = new St.Label({style_class: styleClass, text});
        this._addTitleActor(titleLabel);
        return titleLabel;
    }

    /**
     * Adds the tile's title above its data, where it stays while the no-data line is shown: a label, or a header box
     * of the tile's own (a title with counts beside it, say), which the tile fills and updates itself. A tile has one.
     *
     * @param {Clutter.Actor} titleActor - The title.
     * @returns {void}
     */
    _addTitleActor(titleActor) {
        this._contentBox.insert_child_at_index(titleActor, 0);
    }

    /**
     * Records an update as the tile's latest render, and draws it now if the gate says (mapped and unfrozen), live;
     * else the reveal, the frozen repaint or the tile being mapped draws it.
     *
     * @param {function({isLiveDraw: boolean}): void} render - Draws what the tile shows now, told whether the draw is
     *     live.
     * @returns {void}
     */
    _renderUnlessFrozen(render) {
        this._recordRender(render, {isUpdate: true});
    }

    /**
     * Records a render as the latest, and draws it now if the gate says: live where it is an update and the tile is
     * unfrozen, which leaves out the draw of a frozen tile that never drew.
     *
     * @param {function({isLiveDraw: boolean}): void} render - Draws what the tile shows now.
     * @param {{isUpdate: boolean}} recording - Whether it records an update, rather than a placement's redraw of
     *     the latest.
     * @returns {void}
     */
    _recordRender(render, {isUpdate}) {
        this._latestRender = render;
        const isLiveDraw = isUpdate && !this._renderGate.isFrozen;
        if (this._renderGate.recorded({isMapped: this.mapped}))
            render({isLiveDraw});
    }

    /**
     * Draws the latest render as the tile is mapped, if the gate says: one that waited for the mapping. Unmapped
     * (the overview opening over the cockpit), it hides the tooltip of a row hovered, since no leave-event is
     * promised for an actor unmapped under the pointer.
     *
     * @returns {void}
     */
    _onMappedChanged() {
        if (this._isDestroyed)
            return;
        if (!this.mapped)
            this._hideTooltipIfAnyRowHovered();
        if (this._renderGate.mapped({isMapped: this.mapped}))
            this._latestRender(DRAWN_AT_ONCE);
    }

    /**
     * Draws the latest render again, if the tile can, not live: a new layout changes what it draws, though the data
     * has not.
     *
     * @returns {void}
     */
    _redrawLatestRender() {
        if (!this._isDestroyed && this._latestRender !== null)
            this._recordRender(this._latestRender, {isUpdate: false});
    }

    /**
     * Shows the tile's data or its no-data line, never both. No leave-event reaches a row hidden with the box that
     * holds it, so hiding the data while one of this tile's rows is hovered hides the tooltip.
     *
     * @param {boolean} isDataShown - True to show the data.
     * @returns {void}
     */
    _setDataShown(isDataShown) {
        if (!isDataShown && this._dataBox.visible && this._hasHoveredDataRow())
            this._tooltip.hide();
        setActorVisible(this._dataBox, isDataShown);
        setActorVisible(this._noDataLabel, !isDataShown);
    }

    /**
     * Draws the no-data line in place of the data.
     *
     * @param {string} text - The line.
     * @returns {void}
     */
    _renderNoData(text) {
        this._setDataShown(false);
        setLabelText(this._noDataLabel, text);
    }

    /**
     * Makes an actor a hover row, at construction or at a later placement or update: it takes the pointer while the
     * tile is interactive (as the tile is now, from the moment it joins), shows its lines in the shared tooltip while
     * hovered, and takes a click once it is given an id. Its handlers are tied to the tile, so they go when the tile
     * does; a row destroyed before the tile leaves the tile's rows, hiding the tooltip if it was hovered.
     *
     * @param {St.Widget} actor - The row, built with track_hover: true.
     * @returns {HoverRow} The row, with no tooltip lines and no id yet.
     */
    _addHoverRow(actor) {
        const hoverRow = {
            actor, tooltipLines: [], rowId: null, rowAction: null, isClickable: false, tooltipLinesWhenHovered: null,
        };
        actor.reactive = this._isInteractive;
        actor.connectObject(
            'enter-event', () => this._onHoverRowEntered(hoverRow),
            'leave-event', () => this._onHoverRowLeft(),
            'button-release-event', (_actor, event) => this._onHoverRowReleased(hoverRow, event),
            'destroy', () => this._onHoverRowDestroyed(hoverRow),
            this);
        this._hoverRows.push(hoverRow);
        return hoverRow;
    }

    /**
     * Shows a hover row with its tooltip lines. A hovered row whose lines changed (another mount moved to its place,
     * say) shows its new lines, or hides the tooltip when there are none.
     *
     * @param {HoverRow} hoverRow - The row.
     * @param {string[]} tooltipLines - Its tooltip's lines.
     * @param {string|null} [rowId] - What a click on it activates; null for none.
     * @returns {void}
     */
    _showHoverRow(hoverRow, tooltipLines, rowId = null) {
        setActorVisible(hoverRow.actor, true);
        if (hoverRow.actor.hover && !areSameLines(hoverRow.tooltipLines, tooltipLines)) {
            if (tooltipLines.length > 0)
                this._tooltip.showFor(hoverRow.actor, tooltipLines);
            else
                this._tooltip.hide();
        }
        hoverRow.tooltipLines = tooltipLines;
        hoverRow.rowId = rowId;
        this._followRowClickable(hoverRow);
    }

    /**
     * Gives a row a new id, or none, between renders (a lookup that settles while the row is hovered, say), and the
     * hand with it.
     *
     * @param {HoverRow} hoverRow - The row.
     * @param {string|null} rowId - What a click on it activates; null for none.
     * @returns {void}
     */
    _setRowId(hoverRow, rowId) {
        hoverRow.rowId = rowId;
        this._followRowClickable(hoverRow);
    }

    /**
     * Gives a row an action of its own, or none, which a primary-button click on it runs in place of the tile's
     * onRowActivated, and the hand with it.
     *
     * @param {HoverRow} hoverRow - The row.
     * @param {(function(Clutter.Event): void)|null} rowAction - Called with the release that clicked the row; null for
     *     none.
     * @returns {void}
     */
    _setRowAction(hoverRow, rowAction) {
        hoverRow.rowAction = rowAction;
        this._followRowClickable(hoverRow);
    }

    /**
     * Gives a row the hand while a click on it goes somewhere, only where that changed.
     *
     * @param {HoverRow} hoverRow - The row.
     * @returns {void}
     */
    _followRowClickable(hoverRow) {
        const isClickable = hoverRow.rowAction !== null || (hoverRow.rowId !== null && this._onRowActivated !== null);
        if (isClickable === hoverRow.isClickable)
            return;
        hoverRow.isClickable = isClickable;
        setHandCursor(hoverRow.actor, isClickable);
    }

    /**
     * Gives a hover row a builder for its lines, in place of lines given at each render: it is called at the enter
     * and by _refreshHoveredRow, only while the row is hovered.
     *
     * @param {HoverRow} hoverRow - The row.
     * @param {function(): string[]} tooltipLinesWhenHovered - Builds its lines from what the tile holds now.
     * @returns {void}
     */
    _setTooltipLinesWhenHovered(hoverRow, tooltipLinesWhenHovered) {
        hoverRow.tooltipLinesWhenHovered = tooltipLinesWhenHovered;
    }

    /**
     * Builds a hovered row's lines again, at a render, and shows them where they changed (_showHoverRow). A row not
     * hovered, hidden, or on a tile frozen or not interactive builds nothing.
     *
     * @param {HoverRow} hoverRow - A row given a builder (_setTooltipLinesWhenHovered).
     * @returns {void}
     */
    _refreshHoveredRow(hoverRow) {
        const isRefreshed = !this._isDestroyed && this._isInteractive && !this._renderGate.isFrozen &&
            hoverRow.actor.visible && hoverRow.actor.hover && hoverRow.tooltipLinesWhenHovered !== null;
        if (!isRefreshed)
            return;
        this._showHoverRow(hoverRow, hoverRow.tooltipLinesWhenHovered(), hoverRow.rowId);
    }

    /**
     * Hides a hover row, keeping its actors for the next update. No leave-event reaches a row hidden under the
     * pointer, so hiding a hovered row hides the tooltip; a row hidden already is left alone.
     *
     * @param {HoverRow} hoverRow - The row.
     * @returns {void}
     */
    _hideHoverRow(hoverRow) {
        this._hideTooltipIfHovered(hoverRow);
        setActorVisible(hoverRow.actor, false);
    }

    /**
     * Hides the tooltip if a shown row is under the pointer, for a row the tile moves (a link pushed along by a wider
     * one before it) or hides with the box that holds it: no leave-event is promised for either. The row itself is
     * left as it is.
     *
     * @param {HoverRow} hoverRow - The row moved or hidden.
     * @returns {void}
     */
    _hideTooltipIfHovered(hoverRow) {
        if (hoverRow.actor.visible && hoverRow.actor.hover)
            this._tooltip.hide();
    }

    /**
     * Hides the tooltip if any of the tile's shown rows is under the pointer: a new layout moves them all, and no
     * leave-event is promised for a row moved from under the pointer.
     *
     * @returns {void}
     */
    _hideTooltipIfAnyRowHovered() {
        if (this._hoverRows.some(hoverRow => hoverRow.actor.visible && hoverRow.actor.hover))
            this._tooltip.hide();
    }

    /**
     * Whether one of the shown rows in the data box is under the pointer (a row hidden already may keep a stale
     * hover; a row of a header box stays shown when the data hides).
     *
     * @returns {boolean} True when a visible row of the data box is hovered.
     */
    _hasHoveredDataRow() {
        return this._hoverRows.some(hoverRow =>
            hoverRow.actor.visible && hoverRow.actor.hover && this._dataBox.contains(hoverRow.actor));
    }

    /**
     * Shows the row's tooltip after the shared tooltip's delay, its lines built now for a row given a builder. A frozen
     * tile shows none.
     *
     * @param {HoverRow} hoverRow - The row the pointer entered.
     * @returns {boolean} Clutter.EVENT_PROPAGATE.
     */
    _onHoverRowEntered(hoverRow) {
        this._showRowTooltip(hoverRow);
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * Shows a row's tooltip after the shared tooltip's delay, its lines built now for a row given a builder. A frozen
     * tile shows none.
     *
     * @param {HoverRow} hoverRow - The row under the pointer.
     * @returns {void}
     */
    _showRowTooltip(hoverRow) {
        if (this._renderGate.isFrozen)
            return;
        if (hoverRow.tooltipLinesWhenHovered !== null)
            hoverRow.tooltipLines = hoverRow.tooltipLinesWhenHovered();
        if (hoverRow.tooltipLines.length > 0)
            this._tooltip.showFor(hoverRow.actor, hoverRow.tooltipLines);
    }

    /**
     * Shows the tooltip of the shown row St holds hovered, if any, while the tile takes the pointer: the reveal's
     * stand-in for the enter-event a still pointer does not send.
     *
     * @returns {void}
     */
    _showHoveredRowTooltip() {
        if (!this._isInteractive)
            return;
        const hoveredRow = this._hoverRows.find(hoverRow => hoverRow.actor.visible && hoverRow.actor.hover);
        if (hoveredRow !== undefined)
            this._showRowTooltip(hoveredRow);
    }

    /**
     * Runs the row's own action, or else activates its id, on a primary-button release; a row with neither, a tile
     * with no handler, or any other button does nothing.
     *
     * @param {HoverRow} hoverRow - The row released over.
     * @param {Clutter.Event} event - The release.
     * @returns {boolean} Clutter.EVENT_STOP once the row is activated, else Clutter.EVENT_PROPAGATE.
     */
    _onHoverRowReleased(hoverRow, event) {
        if (hoverRow.rowAction !== null && event.get_button() === Clutter.BUTTON_PRIMARY) {
            hoverRow.rowAction(event);
            return Clutter.EVENT_STOP;
        }
        const isActivation = hoverRow.rowId !== null && this._onRowActivated !== null &&
            event.get_button() === Clutter.BUTTON_PRIMARY;
        if (!isActivation)
            return Clutter.EVENT_PROPAGATE;
        this._onRowActivated(hoverRow.rowId);
        return Clutter.EVENT_STOP;
    }

    /**
     * Drops a row destroyed before the tile, and hides the tooltip it may be showing.
     *
     * @param {HoverRow} hoverRow - The row being destroyed.
     * @returns {void}
     */
    _onHoverRowDestroyed(hoverRow) {
        if (hoverRow.actor.hover)
            this._tooltip?.hide();
        this._hoverRows = this._hoverRows.filter(otherRow => otherRow !== hoverRow);
    }

    /**
     * Hides the tooltip as the pointer leaves a row.
     *
     * @returns {boolean} Clutter.EVENT_PROPAGATE.
     */
    _onHoverRowLeft() {
        this._tooltip.hide();
        return Clutter.EVENT_PROPAGATE;
    }

    /**
     * Hides the shared tooltip, which may point at one of the tile's rows, and lets go of the tooltip, the click
     * handler, the latest render and the rows; every call after it does nothing. Runs on 'destroy', so it runs however
     * the tile is destroyed; the rows' handlers go with the rows.
     *
     * @returns {void}
     */
    _onDestroy() {
        this._isDestroyed = true;
        this._tooltip?.hide();
        this._tooltip = null;
        this._onRowActivated = null;
        this._latestRender = null;
        this._hoverRows = [];
    }
});
