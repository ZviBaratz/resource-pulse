// The Sessions tile's columns: one area holding every slot the columns draw (each column's labels, each group's
// heading, a heading for a group run on into a later column, each group's "+N more" line and the session rows),
// each placed by its position. Shell glue only: where each item stands comes from lib/sessionsTileGeometry.js and
// what it says from lib/sessionsTileContent.js.
//
// - Every slot is a child of the one area for the tile's life: a placement shows, hides and moves slots, and never
//   moves one to another parent or reorders the area's children.
// - The area takes its size from the layout, never from its children, so a row moved or shown cannot change what
//   the tile asks of its parent; it clips to its own edge.
// - The area is a plain Clutter actor, not an St widget: St gives :first-child and :last-child to an St widget's
//   children and moves them as children show and hide, and that restyle ends a fade already running on the child.
//   A traced nested run saw a waiting row take :last-child a moment after the draw that faded its bay in, and light at
//   once. St tracks neither pseudo class among a plain actor's children, whichever children it counts and whenever
//   it moves them. The area has no style of its own, so its slots are styled as under the tile's box.
// - Rows stay with their session: a session still listed keeps its row, so a reorder only moves rows, with no text
//   set and no strip repainted. A session newly listed takes a row never used, or one whose session is not listed
//   (lib/sessionsTileSlots.js rowIndexesForSessions, as which slot a line takes is lineSlotOf).
// - The line slots are built at construction and at a placement that needs more (ensureColumnSlotsFor): a heading
//   and a "+N more" line for each state, and the labels and the run-on heading for each column. The rows are built
//   as the tile records a render that lists more sessions than there are rows, never past the bound on what its
//   placement can list (ensureRowsFor, lib/sessionsTileSlots.js rowsToBuildCount), so a draw, now or at a reveal,
//   only shows rows. A render that lists no more than the tile ever has builds none. None is destroyed before the
//   tile is.
// - A slot is shown and hidden by visibility, whole; a cell inside one that comes and goes while the slot stays (a
//   labels row's strip axis) does so by opacity, with no room while absent (sessionsTileCells.js).
// - A shown row whose place changes hides the shared tooltip if it is hovered (the base's _hideTooltipIfHovered,
//   called after the row is shown), since no leave-event is promised for it; the row keeps showing.
// - Each group's "+N more" line is a hover row too, hover-tracked, with a builder and no id: hovered, it names the
//   sessions it stands for (lib/cockpitTooltipLines.js moreLineTooltipLines), built from the rows as last placed at the
//   enter and at each placement while it stays hovered, never for a line nobody hovers. Where the tile is handed a
//   menu opener (the desktop's tile, never the dropdown's, which is a menu itself), the line lights on hover, its
//   tooltip ends with where a click goes, and a click opens a menu of those same sessions (moreMenu.js), built at the
//   click from the rows as last placed (lib/moreMenuEntries.js). It is hidden through the base's _hideHoverRow, and a
//   shown line that moves hides the tooltip as a row does.
// - Where the tile says the waiting bay fades in, each waiting row shown takes its before-fade look, is shown, and
//   only then takes its fading look (sessionsTileRow.js): St styles a row shown again from no earlier style, so
//   fading it before it is shown would draw it at once.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {pixelLengthStyle, setActorStyle, setActorVisible, setLabelText} from './cockpitTileBase.js';
import {
    SESSION_GROUP_HEADING_COUNT_GAP_PX, SESSION_ROW_CELL_GAP_PX, SESSION_ROW_PADDING_INLINE_PX,
    SESSION_STRIP_WIDTH_PX,
} from './lib/drawingConstants.js';
import {moreLineTooltipLines} from './lib/cockpitTooltipLines.js';
import {LineKind} from './lib/measuredLengths.js';
import {MORE_LINE_DESTINATION_LINE, hiddenItems, sessionMoreMenuEntries} from './lib/moreMenuEntries.js';
import {SESSION_GROUP_ORDER} from './lib/sessionOrder.js';
import {SESSIONS_FLOW_ITEM_KIND} from './lib/sessionsFlow.js';
import {
    SESSIONS_TILE_COLUMN_LABELS, continuedHeadingText, groupHeadingText, moreLineText, sessionRowContent,
} from './lib/sessionsTileContent.js';
import {LineSlotKind, lineSlotOf, rowIndexesForSessions, rowsToBuildCount} from './lib/sessionsTileSlots.js';
import {cellGapStyle, showCell} from './sessionsTileCells.js';
import {SessionsTileRow} from './sessionsTileRow.js';

/** Each heading's, line's and labels row's room at each side, which a row carries too. */
const INLINE_PADDING_STYLE = pixelLengthStyle('padding-left', SESSION_ROW_PADDING_INLINE_PX) +
    pixelLengthStyle('padding-right', SESSION_ROW_PADDING_INLINE_PX);
/** A labels row's cell's gap after the one before it, as a row's; the labels row sets no spacing. */
const LABEL_GAP_STYLE = cellGapStyle(SESSION_ROW_CELL_GAP_PX);
/** The strip axis while the columns have strips: its gap, and the strip's width. */
const PRESENT_STRIP_AXIS_STYLE = LABEL_GAP_STYLE + pixelLengthStyle('width', SESSION_STRIP_WIDTH_PX);
const COLUMN_LABEL_STYLE_CLASS = `${LineKind.SCALE} rp-sessions-column-label`;
const CONTINUED_HEADING_STYLE_CLASS = `${LineKind.GROUP_HEADING} rp-sessions-group-heading-continued`;
const MORE_LINE_STYLE_CLASS = `${LineKind.DETAIL} rp-sessions-more-line`;
/** A "+N more" line that opens a menu: lit while the pointer is over it. */
const MORE_LINK_STYLE_CLASS = 'rp-sessions-more-link';

/**
 * @typedef {object} PlacedSlot An actor the area places, with the place it was last given.
 * @property {St.Widget} actor - The slot.
 * @property {{xPx: ?number, yPx: ?number, widthPx: ?number, heightPx: ?number}} place - Its last place.
 * @property {object|null} hoverRow - Its hover row of the tile, for a "+N more" line; null for any other slot.
 */

/**
 * Wraps an actor as a slot of the area, hidden and not yet placed.
 *
 * @param {St.Widget} actor - The slot's actor.
 * @param {object} [parts] - The slot's labels, by name.
 * @returns {PlacedSlot} The slot.
 */
function placedSlot(actor, parts = {}) {
    actor.visible = false;
    return {actor, ...parts, place: {xPx: null, yPx: null, widthPx: null, heightPx: null}, hoverRow: null};
}

/**
 * Moves and sizes a slot, only where its place changed, and shows it.
 *
 * @param {PlacedSlot} slot - The slot.
 * @param {{xPx: number, yPx: number, widthPx: number, heightPx: number}} place - Its place in the area.
 * @returns {boolean} Whether its place changed: moved, resized, or placed for the first time.
 */
function showSlotAt(slot, {xPx, yPx, widthPx, heightPx}) {
    const hasMoved = slot.place.xPx !== xPx || slot.place.yPx !== yPx;
    const hasResized = slot.place.widthPx !== widthPx || slot.place.heightPx !== heightPx;
    if (hasMoved)
        slot.actor.set_position(xPx, yPx);
    if (hasResized)
        slot.actor.set_size(widthPx, heightPx);
    slot.place = {xPx, yPx, widthPx, heightPx};
    setActorVisible(slot.actor, true);
    return hasMoved || hasResized;
}

/**
 * A label, its text centred in its slot's height.
 *
 * @param {string} styleClass - Its classes.
 * @param {object} [properties] - Other properties.
 * @returns {St.Label} The label, empty.
 */
function newCentredLabel(styleClass, properties = {}) {
    return new St.Label({style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...properties});
}

/**
 * Builds a group's heading slot: its words, and its count in a heavier label.
 *
 * @param {string} state - The group's state.
 * @returns {PlacedSlot} The slot, with its `count` label.
 */
function newHeadingSlot(state) {
    const actor = new St.BoxLayout({style: INLINE_PADDING_STYLE});
    actor.add_child(newCentredLabel(`${LineKind.GROUP_HEADING} rp-sessions-group-heading`,
        {text: groupHeadingText(state)}));
    const count = newCentredLabel(`${LineKind.GROUP_HEADING_COUNT} rp-sessions-group-heading-count`,
        {style: pixelLengthStyle('margin-left', SESSION_GROUP_HEADING_COUNT_GAP_PX)});
    actor.add_child(count);
    return placedSlot(actor, {count});
}

/**
 * Builds a slot of one line: a run-on heading or a "+N more" line.
 *
 * @param {string} styleClass - The line's classes.
 * @param {object} [options] - The slot's options.
 * @param {boolean} [options.isHoverTracked] - Whether it tracks the pointer's hover, for a line with a tooltip.
 * @returns {PlacedSlot} The slot, with its `label`.
 */
function newLineSlot(styleClass, {isHoverTracked = false} = {}) {
    const actor = new St.BoxLayout({style: INLINE_PADDING_STYLE, track_hover: isHoverTracked});
    const label = newCentredLabel(styleClass);
    actor.add_child(label);
    return placedSlot(actor, {label});
}

/**
 * Builds a column's labels: "1 h" and "now" over the strip, "idle" over the age and "mem" over the memory.
 *
 * @returns {PlacedSlot} The slot, with its `stripAxis`, `ageLabel` and `memoryLabel`.
 */
function newLabelsRowSlot() {
    const actor = new St.BoxLayout({style: INLINE_PADDING_STYLE});
    actor.add_child(new St.Widget({x_expand: true}));
    const stripAxis = new St.BoxLayout();
    showCell(stripAxis, false, PRESENT_STRIP_AXIS_STYLE);
    stripAxis.add_child(newCentredLabel(COLUMN_LABEL_STYLE_CLASS, {text: SESSIONS_TILE_COLUMN_LABELS.stripStart}));
    stripAxis.add_child(new St.Widget({x_expand: true}));
    stripAxis.add_child(newCentredLabel(COLUMN_LABEL_STYLE_CLASS, {text: SESSIONS_TILE_COLUMN_LABELS.stripEnd}));
    const ageLabel = newCentredLabel(COLUMN_LABEL_STYLE_CLASS,
        {text: SESSIONS_TILE_COLUMN_LABELS.age, style: LABEL_GAP_STYLE});
    const memoryLabel = newCentredLabel(COLUMN_LABEL_STYLE_CLASS,
        {text: SESSIONS_TILE_COLUMN_LABELS.memory, style: LABEL_GAP_STYLE});
    for (const child of [stripAxis, ageLabel, memoryLabel])
        actor.add_child(child);
    return placedSlot(actor, {stripAxis, ageLabel, memoryLabel});
}

/**
 * The columns of the Sessions tile, and every slot in them.
 */
export class SessionsTileColumns {
    /**
     * Builds the area, a plain Clutter actor St tracks no first or last child of, with a heading and a "+N more" line
     * for each state; the labels and run-on headings come with ensureColumnSlotsFor, and the rows with ensureRowsFor.
     *
     * @param {object} tile - What the area needs of its tile.
     * @param {function(St.Widget): object} tile.addHoverRow - Makes an actor one of the tile's hover rows.
     * @param {function(object, string[], string): void} tile.showHoverRow - Shows a hover row with its tooltip lines
     *     and the id a click activates.
     * @param {function(object): void} tile.hideHoverRow - Hides a hover row, and the tooltip if it is hovered.
     * @param {function(object): void} tile.hideTooltipIfHovered - Hides the tooltip if a shown hover row is under the
     *     pointer, for a row moved or resized while it stays shown.
     * @param {function(object, function(): string[]): void} tile.setTooltipLinesWhenHovered - Gives a hover row a
     *     builder for its lines, called only while it is hovered.
     * @param {function(object): void} tile.refreshHoveredRow - Builds a hovered row's lines again and shows them.
     * @param {function(object, (function(Clutter.Event): void)): void} tile.setRowAction - Gives a hover row an action
     *     of its own on a click.
     * @param {(function({sourceActor: Clutter.Actor, entries: object[], releaseTimeMs: number}): void)|null}
     *     [tile.openMoreMenu] - Opens a "+N more" line's menu of its entries; null for a tile whose lines open none.
     * @returns {void}
     */
    constructor({addHoverRow, showHoverRow, hideHoverRow, hideTooltipIfHovered, setTooltipLinesWhenHovered,
        refreshHoveredRow, setRowAction, openMoreMenu = null}) {
        this._tile = {
            addHoverRow, showHoverRow, hideHoverRow, hideTooltipIfHovered, setTooltipLinesWhenHovered,
            refreshHoveredRow, setRowAction, openMoreMenu,
        };
        this.actor = new Clutter.Actor({
            clip_to_allocation: true, x_align: Clutter.ActorAlign.START, y_align: Clutter.ActorAlign.START,
        });
        /** @type {SessionsTileRow[]} */
        this._rows = [];
        /** @type {PlacedSlot[]} Each column's labels. */
        this._labelsRows = [];
        /** @type {PlacedSlot[]} The run-on heading of each column after the first, by its column's index less 1. */
        this._continuedSlots = [];
        this._headingSlotByState = Object.fromEntries(SESSION_GROUP_ORDER.map(state => [state, newHeadingSlot(state)]));
        this._moreSlotByState = Object.fromEntries(SESSION_GROUP_ORDER.map(state =>
            [state, newLineSlot(MORE_LINE_STYLE_CLASS, {isHoverTracked: true})]));
        for (const slot of [...Object.values(this._headingSlotByState), ...Object.values(this._moreSlotByState)])
            this.actor.add_child(slot.actor);
        /** @type {Object<string, Array<object>>|null} Each group's sessions as last placed: what "+N more" names. */
        this._rowsByState = null;
        /** @type {Object<string, number>} How many of each group's sessions its "+N more" line last stood for. */
        this._hiddenCountByState = {};
        for (const [state, slot] of Object.entries(this._moreSlotByState)) {
            slot.hoverRow = this._tile.addHoverRow(slot.actor);
            this._tile.setTooltipLinesWhenHovered(slot.hoverRow, () => this._moreLineTooltipLinesNow(state));
            if (openMoreMenu !== null) {
                slot.actor.add_style_class_name(MORE_LINK_STYLE_CLASS);
                this._tile.setRowAction(slot.hoverRow, event => this._openMoreMenuOf(state, slot, event));
            }
        }
        this._textWidthsPx = null;
        this._areaSize = {widthPx: null, heightPx: null};
    }

    /**
     * Builds the slots a placement's columns need over those built: the labels and the run-on heading of each. Builds
     * nothing where enough are built; never removes one. The caller sets the text widths next (setTextWidths).
     *
     * @param {number} columnCount - The placement's columns.
     * @returns {void}
     */
    ensureColumnSlotsFor(columnCount) {
        while (this._labelsRows.length < columnCount)
            this._addSlot(this._labelsRows, newLabelsRowSlot());
        while (this._continuedSlots.length < columnCount - 1)
            this._addSlot(this._continuedSlots, newLineSlot(CONTINUED_HEADING_STYLE_CLASS));
    }

    /**
     * Builds a row for each session a render lists past the rows built, up to the bound on what its placement can
     * list (lib/sessionsTileSlots.js rowsToBuildCount). The tile calls it as it records the render, so the draw that
     * follows, now or at the reveal, only shows rows. Builds nothing where enough are built; never removes one.
     *
     * @param {{listedRowCount: number, mostRowCount: number}} counts - The sessions the render lists, and the bound
     *     (lib/sessionsFlow.js mostSessionsATileLists).
     * @returns {void}
     */
    ensureRowsFor({listedRowCount, mostRowCount}) {
        const newRowCount = rowsToBuildCount({builtRowCount: this._rows.length, listedRowCount, mostRowCount});
        for (let builtCount = 0; builtCount < newRowCount; builtCount++)
            this._addRow();
    }

    /** @returns {number} The rows built. */
    get builtRowCount() {
        return this._rows.length;
    }

    /**
     * Builds one row, hidden, as one of the tile's hover rows, at the columns' text widths once they are set. It is
     * counted among the rows as soon as it is in the area, so a step after that which throws leaves no row outside
     * them for the next render to build again.
     *
     * @returns {void}
     */
    _addRow() {
        const row = new SessionsTileRow();
        this.actor.add_child(row.actor);
        this._rows.push(row);
        row.hoverRow = this._tile.addHoverRow(row.actor);
        if (this._textWidthsPx !== null)
            row.setTextWidths(this._textWidthsPx);
    }

    /**
     * Adds a slot to the area and to its list.
     *
     * @param {PlacedSlot[]} slots - The list.
     * @param {PlacedSlot} slot - The slot.
     * @returns {void}
     */
    _addSlot(slots, slot) {
        this.actor.add_child(slot.actor);
        slots.push(slot);
    }

    /**
     * Sets the columns' text widths: each row's age and memory, and the labels over them.
     *
     * @param {{age: number, memory: number}} textWidthsPx - The sample widths, whole.
     * @returns {void}
     */
    setTextWidths(textWidthsPx) {
        this._textWidthsPx = textWidthsPx;
        for (const row of this._rows)
            row.setTextWidths(textWidthsPx);
        for (const labelsRow of this._labelsRows) {
            setActorStyle(labelsRow.ageLabel, LABEL_GAP_STYLE + pixelLengthStyle('width', textWidthsPx.age));
            setActorStyle(labelsRow.memoryLabel, LABEL_GAP_STYLE + pixelLengthStyle('width', textWidthsPx.memory));
        }
    }

    /**
     * Sizes the area from the layout, only when its size changed.
     *
     * @param {number} widthPx - The width inside the tile's side padding.
     * @param {number} heightPx - The column labels' and the flow's height.
     * @returns {void}
     */
    setAreaSize(widthPx, heightPx) {
        if (this._areaSize.widthPx === widthPx && this._areaSize.heightPx === heightPx)
            return;
        this._areaSize = {widthPx, heightPx};
        this.actor.set_size(widthPx, heightPx);
    }

    /**
     * Shows the flow: each item shown where it stands, every slot it does not use hidden.
     *
     * @param {object} placement - What to show and where.
     * @param {Array<Array<object>>} placement.itemPlaces - Each column's item places (lib/sessionsTileGeometry.js
     *     sessionsItemPlaces).
     * @param {{columnWidthPx: number, columnXsPx: number[]}} placement.columns - The columns' geometry.
     * @param {number} placement.labelsRowHeightPx - The column labels' height, above the flow.
     * @param {Object<string, Array<object>>} placement.rowsByState - Each group's sessions, in its order.
     * @param {boolean} placement.hasStripColumn - Whether the columns have strips.
     * @param {boolean} [placement.isBayFadingIn] - The waiting bay fades in, so each waiting row shown does.
     * @returns {void}
     */
    place({itemPlaces, columns, labelsRowHeightPx, rowsByState, hasStripColumn, isBayFadingIn = false}) {
        this._rowsByState = rowsByState;
        const shownSlots = new Set();
        const listedRows = [];
        itemPlaces.forEach((columnPlaces, columnIndex) => {
            const xPx = columns.columnXsPx[columnIndex];
            const widthPx = columns.columnWidthPx;
            if (columnPlaces.length > 0) {
                const labelsRow = this._labelsRows[columnIndex];
                showCell(labelsRow.stripAxis, hasStripColumn, PRESENT_STRIP_AXIS_STYLE);
                showSlotAt(labelsRow, {xPx, yPx: 0, widthPx, heightPx: labelsRowHeightPx});
                shownSlots.add(labelsRow);
            }
            for (const itemPlace of columnPlaces.filter(place => place.isShown)) {
                const slotPlace = {xPx, yPx: labelsRowHeightPx + itemPlace.drawnTopPx, widthPx,
                    heightPx: itemPlace.drawnHeightPx};
                const {item} = itemPlace;
                if (item.kind === SESSIONS_FLOW_ITEM_KIND.ROW)
                    listedRows.push({session: rowsByState[item.state][item.indexInGroup], slotPlace});
                else
                    shownSlots.add(this._showLine(item, columnIndex, slotPlace));
            }
        });
        for (const slot of this._lineSlots()) {
            if (!shownSlots.has(slot))
                this._hideLineSlot(slot);
        }
        this._showRows(listedRows, {hasStripColumn, isBayFadingIn});
    }

    /**
     * Hides every slot: the tile lists nothing.
     *
     * @returns {void}
     */
    hideAll() {
        for (const slot of this._lineSlots())
            this._hideLineSlot(slot);
        for (const row of this._rows)
            this._tile.hideHoverRow(row.hoverRow);
    }

    /**
     * Hides a line slot left unused: a "+N more" line through the base's _hideHoverRow, which hides the tooltip while
     * it is hovered, since no leave-event reaches a line hidden under the pointer; any other by visibility.
     *
     * @param {PlacedSlot} slot - The slot.
     * @returns {void}
     */
    _hideLineSlot(slot) {
        if (slot.hoverRow === null) {
            setActorVisible(slot.actor, false);
            return;
        }
        this._tile.hideHoverRow(slot.hoverRow);
    }

    /**
     * What a group's "+N more" line names now: the sessions past the ones listed, from the rows as last placed. Called
     * only while the line is hovered (the base's builder).
     *
     * @param {string} state - The group's state.
     * @returns {string[]} The lines (lib/cockpitTooltipLines.js moreLineTooltipLines); none before any placement.
     */
    _moreLineTooltipLinesNow(state) {
        const namingLines = moreLineTooltipLines(this._hiddenRowsOf(state));
        return this._tile.openMoreMenu === null ? namingLines : [...namingLines, MORE_LINE_DESTINATION_LINE];
    }

    /**
     * The sessions a group's "+N more" line stands for now, from the rows as last placed.
     *
     * @param {string} state - The group's state.
     * @returns {Array<object>} The group's rows past those listed, in its order; none before any placement.
     */
    _hiddenRowsOf(state) {
        return hiddenItems(this._rowsByState?.[state] ?? [], this._hiddenCountByState[state] ?? 0);
    }

    /**
     * Opens the menu of the sessions a group's "+N more" line stands for, as last placed.
     *
     * @param {string} state - The group's state.
     * @param {PlacedSlot} slot - The line's slot, which the menu points at.
     * @param {Clutter.Event} event - The release that clicked it.
     * @returns {void}
     */
    _openMoreMenuOf(state, slot, event) {
        this._tile.openMoreMenu({
            sourceActor: slot.actor, entries: sessionMoreMenuEntries(this._hiddenRowsOf(state)),
            releaseTimeMs: event.get_time(),
        });
    }

    /**
     * Every slot but the rows.
     *
     * @returns {PlacedSlot[]} The slots.
     */
    _lineSlots() {
        return [
            ...this._labelsRows, ...this._continuedSlots, ...Object.values(this._headingSlotByState),
            ...Object.values(this._moreSlotByState),
        ];
    }

    /**
     * Shows a heading, a run-on heading or a "+N more" line at its place.
     *
     * @param {object} item - The flow's item.
     * @param {number} columnIndex - Its column.
     * @param {{xPx: number, yPx: number, widthPx: number, heightPx: number}} slotPlace - Its place in the area.
     * @returns {PlacedSlot} The slot shown.
     */
    _showLine(item, columnIndex, slotPlace) {
        const {slotKind, state, continuedIndex} = lineSlotOf(item, columnIndex);
        if (slotKind === LineSlotKind.MORE)
            return this._showMoreLine(state, item.hiddenCount, slotPlace);
        let slot;
        if (slotKind === LineSlotKind.HEADING) {
            slot = this._headingSlotByState[state];
            setLabelText(slot.count, String(item.count));
        } else {
            slot = this._continuedSlots[continuedIndex];
            setLabelText(slot.label, continuedHeadingText(state));
        }
        showSlotAt(slot, slotPlace);
        return slot;
    }

    /**
     * Shows a group's "+N more" line at its place, keeping how many sessions it stands for; a hovered line's tooltip
     * is built again, and hidden where the line moved, since no leave-event is promised for it.
     *
     * @param {string} state - The group's state.
     * @param {number} hiddenCount - How many of its sessions the line stands for.
     * @param {{xPx: number, yPx: number, widthPx: number, heightPx: number}} slotPlace - Its place in the area.
     * @returns {PlacedSlot} The slot shown.
     */
    _showMoreLine(state, hiddenCount, slotPlace) {
        const slot = this._moreSlotByState[state];
        this._hiddenCountByState[state] = hiddenCount;
        setLabelText(slot.label, moreLineText(hiddenCount));
        const hasPlaceChanged = showSlotAt(slot, slotPlace);
        this._tile.refreshHoveredRow(slot.hoverRow);
        // After the line's lines are built again: before, a line that also moved would show its tooltip again.
        if (hasPlaceChanged)
            this._tile.hideTooltipIfHovered(slot.hoverRow);
        return slot;
    }

    /**
     * Shows each listed session in a row, a session still listed in the row it had, and hides the rows left over.
     * Builds none: the tile built them as it recorded the render (ensureRowsFor).
     *
     * @param {Array<{session: object, slotPlace: object}>} listedRows - The sessions listed, with their places.
     * @param {{hasStripColumn: boolean, isBayFadingIn: boolean}} rowsLook - Whether the columns have strips, and
     *     whether the waiting bay fades in.
     * @returns {void}
     */
    _showRows(listedRows, rowsLook) {
        const rowIndexes = rowIndexesForSessions(this._rows.map(row => row.sessionId),
            listedRows.map(({session}) => session.id));
        const shownRows = new Set();
        listedRows.forEach(({session, slotPlace}, listedIndex) => {
            const rowIndex = rowIndexes[listedIndex];
            // Every row taken: this session is not shown, and those after it still are.
            if (rowIndex === null)
                return;
            const row = this._rows[rowIndex];
            shownRows.add(row);
            this._showRow(row, session, slotPlace, rowsLook);
        });
        for (const row of this._rows) {
            if (!shownRows.has(row))
                this._tile.hideHoverRow(row.hoverRow);
        }
    }

    /**
     * Shows one session in a row at its place, a waiting row of a bay fading in faded in once it is shown; a hovered
     * row moved or resized (a new placement, a new text size) hides the tooltip, and keeps showing.
     *
     * @param {SessionsTileRow} row - The row.
     * @param {object} session - The session row.
     * @param {{xPx: number, yPx: number, widthPx: number, heightPx: number}} slotPlace - Its place in the area.
     * @param {{hasStripColumn: boolean, isBayFadingIn: boolean}} rowsLook - Whether the columns have strips, and
     *     whether the waiting bay fades in.
     * @returns {void}
     */
    _showRow(row, session, slotPlace, {hasStripColumn, isBayFadingIn}) {
        const content = sessionRowContent(session, {hasStripColumn});
        row.showSession(content, hasStripColumn, {isFadingIn: isBayFadingIn && content.isWaiting});
        const hasPlaceChanged = row.setPlace(slotPlace);
        this._tile.showHoverRow(row.hoverRow, content.tooltipLines, content.id);
        // After the row is shown: St fades only a mapped widget's style change.
        row.finishFadeIn();
        // After the row is shown: before, a row whose lines also changed would show its tooltip again.
        if (hasPlaceChanged)
            this._tile.hideTooltipIfHovered(row.hoverRow);
    }
}
