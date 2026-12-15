// The cockpit's Sessions tile: a header ("Sessions 42", each state's mark and count, the memory of them all), and the
// sessions in their groups, flowed down one or more columns (lib/sessionsFlow.js), each column under its labels.
// Shell glue only, on the base every tile shares (cockpitTileBase.js): the flow decides what each column lists, and
// lib/sessionsTileContent.js and lib/sessionsTileGeometry.js what each part says and where it stands.
//
// - Built once: the header and the columns' area with the tile, each column's labels and run-on heading at the
//   placement that first has the column, and a row only as the tile records a render (an update or a placement)
//   that lists more sessions than it has rows, up to the bound on what its placement can list
//   (sessionsTileColumns.js ensureRowsFor). So a draw only shows rows, at once or at a reveal; a render that lists
//   no more than the tile ever has makes no actor, and none is destroyed before the tile is.
// - A placement (setLayout) is the tile's rectangle, its column count, its lengths and its text widths. The tile
//   calls the flow at every render with those same figures, so what it lists is what the layout counted. The column
//   count is the caller's: the tile never changes one the layout gives, and bounds any other as the flow does.
// - Every drawn height is the length the flow was handed, so a column drawn is the flow's column to the pixel.
// - With nothing to list the tile says why in one line under its title (lib/sessionsTileContent.js
//   sessionsTileShortState); a stale source's line is the drawing's (showNoData).
// - Its rows light on hover, show today's tooltip lines and take a click, which activates their session. Handed a
//   menu opener (the desktop's tile), a group's "+N more" line opens a menu of the sessions it stands for, and a click
//   on one of them activates it as a click on its row would (sessionsTileColumns.js).
// - The header's count, state counts and memory come and go by opacity, each left visible, and an absent state count
//   or memory takes no room (sessionsTileCells.js): the header sets no spacing, and each carries its own gap.
// - No part of the header is cut by an ellipsis, and no count gives way: where the header does not fit its width,
//   the memory gives way first, then the title's word, each whole (lib/sessionsTileGeometry.js
//   sessionsHeaderPartsShown), judged at each render from the widths St gives the parts' texts.
// - The waiting bay (the sessions waiting on you, first) fades in as it appears (lib/fadeIn.js waitingLightingOf):
//   in a live draw of a list with a session waiting, where the tile's last draw listed none (a list with none waiting,
//   or one of its lines), once it has drawn a state of the source since it was built: a list, or the source's own
//   line (herdr not running, no session). The drawing's "no data" is none, so the first list after an enable shows
//   at once, though the enable drew "no data" before the service first answered. A source the cockpit's pacing held
//   while the cockpit was unseen (the overview open) is drawn as it is seen again, never live (update's wasHeld), so
//   its bay shows at once, as the plates' "Waiting on you" does. Each waiting row shown fades its amber edge and its
//   amber age cell, as St can fade only what a widget's theme node paints; its lift, its words and its mark show at
//   once. A row joining a bay already drawn shows at once, as anything going dark does.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {
    CockpitTileBase, labelTextWidthPx, pixelLengthStyle, setActorOpaque, setActorStyle, setLabelText,
    styledNaturalWidthPx,
} from './cockpitTileBase.js';
import {
    SESSION_CELL_NO_ROOM_PX, SESSION_MARK_SIZE_PX, SESSION_ROW_PADDING_INLINE_PX, SESSION_STATE_COUNT_GAP_PX,
    SESSIONS_HEADER_ITEM_GAP_PX, SESSIONS_TITLE_COUNT_GAP_PX, TILE_BORDER_WIDTH_PX, TILE_TITLE_GAP_BELOW_PX,
} from './lib/drawingConstants.js';
import {stateIconName} from './lib/cockpitFormat.js';
import {DEFAULT_COCKPIT_SIZES, MOST_SESSIONS_COLUMN_COUNT} from './lib/cockpitCompositionSizes.js';
import {FadeLighting, waitingLightingOf} from './lib/fadeIn.js';
import {LineKind} from './lib/measuredLengths.js';
import {SESSION_GROUP_ORDER, WAITING_GROUP_KEY} from './lib/sessionOrder.js';
import {
    DEFAULT_SESSIONS_TILE_LENGTHS, boundedCount, mostSessionsATileLists, sessionsFlow,
    sessionsTileLengthsInWholePixels, unlistedSessionCount,
} from './lib/sessionsFlow.js';
import {
    SESSIONS_TILE_TITLE, hasStateHistories, sessionsInGroups, sessionsTileHeader, sessionsTileShortState,
} from './lib/sessionsTileContent.js';
import {
    hasStripColumn, sessionsColumnsGeometry, sessionsHeaderPartsShown, sessionsItemPlaces,
    sessionsTextWidthsInWholePixels, sessionsTileBlockHeights,
} from './lib/sessionsTileGeometry.js';
import {stateCountCells} from './lib/sessionsTileSlots.js';
import {lineBoxOrDefaultPx} from './lib/tileLineBoxes.js';
import {cellGapStyle, showCell} from './sessionsTileCells.js';
import {SessionsTileColumns} from './sessionsTileColumns.js';

/** The tile's side padding, both sides together, from its edge: the composition's default sheet's. */
const DEFAULT_SIDE_PADDING_PX = DEFAULT_COCKPIT_SIZES.sessions.sidePaddingPx;
/** The header's room at each side and under it; no spacing, since its state counts and memory carry their gaps. */
const HEADER_STYLE = pixelLengthStyle('padding-left', SESSION_ROW_PADDING_INLINE_PX) +
    pixelLengthStyle('padding-right', SESSION_ROW_PADDING_INLINE_PX) +
    pixelLengthStyle('margin-bottom', TILE_TITLE_GAP_BELOW_PX);
/** The gap before the state counts, after the title, and before the memory, after the counts. */
const HEADER_ITEM_GAP_STYLE = cellGapStyle(SESSIONS_HEADER_ITEM_GAP_PX);
/** The first state count shown: no gap before it, as the state counts' box carries the gap after the title. */
const FIRST_STATE_COUNT_STYLE = cellGapStyle(SESSION_CELL_NO_ROOM_PX);
/** The title's count after the title's word. */
const TITLE_COUNT_AFTER_WORD_STYLE = cellGapStyle(SESSIONS_TITLE_COUNT_GAP_PX);
/** The title's count where the title's word has given way: first in the header, with no gap before it. */
const TITLE_COUNT_ALONE_STYLE = cellGapStyle(SESSION_CELL_NO_ROOM_PX);
/** The title's word while present: its class's own, with no inline length. */
const TITLE_WORD_PRESENT_STYLE = '';

/**
 * The tile's padding inside its border at each side: half its side padding, less the border.
 *
 * @param {number} sidePaddingPx - The tile's side padding, both sides together, from its edge.
 * @returns {number} The padding at each side, never below 0.
 */
function paddingInsideBorderPx(sidePaddingPx) {
    return Math.max(0, sidePaddingPx / 2 - TILE_BORDER_WIDTH_PX);
}

/**
 * A label that is never cut: one of the header's counts or its memory, whole or, by the header's rule, absent.
 *
 * @param {object} properties - The label's properties.
 * @returns {St.Label} The label.
 */
function newWholeLabel(properties) {
    const label = new St.Label(properties);
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

/**
 * Builds one state's count in the header: its mark, named for the state once, and its count.
 *
 * @param {string} state - The state.
 * @returns {{box: St.BoxLayout, countLabel: St.Label}} The count, hidden.
 */
function newStateCount(state) {
    const box = new St.BoxLayout();
    showCell(box, false, FIRST_STATE_COUNT_STYLE);
    box.add_child(new St.Icon({
        style_class: `rp-sessions-mark-${state}`, icon_name: stateIconName(state), icon_size: SESSION_MARK_SIZE_PX,
        y_align: Clutter.ActorAlign.CENTER,
    }));
    const countLabel = newWholeLabel({
        style_class: `${LineKind.ROW} rp-sessions-state-count`, y_align: Clutter.ActorAlign.CENTER,
        style: pixelLengthStyle('margin-left', SESSION_STATE_COUNT_GAP_PX),
    });
    box.add_child(countLabel);
    return {box, countLabel};
}

/**
 * The Sessions tile.
 */
export const SessionsTile = GObject.registerClass(
class SessionsTile extends CockpitTileBase {
    /**
     * Builds the tile with its header and its columns' area, and no row: each render builds the rows it first needs
     * as it is recorded. It records "no data" under its title at once, which a tile covered before its first update
     * draws as it is first mapped; it lists no session until it is placed (setLayout).
     *
     * @param {object} options - The tile's options.
     * @param {import('./cockpitTooltip.js').CockpitTooltip} options.tooltip - The tooltip every tile shares.
     * @param {function(string): void} options.onSessionActivated - Called with a session's id when its row is
     *     clicked.
     * @param {number} [options.sidePaddingPx] - The tile's side padding, both sides together, from its edge: the
     *     composition's sheet's, so that the tile and the composition hold one figure. Fixed for the tile's life.
     * @param {(function(object): void)|null} [options.openMoreMenu] - Opens a "+N more" line's menu
     *     (moreMenu.js MoreMenu.open's click); null, as in the dropdown, for lines that open none.
     * @returns {void}
     */
    _init({
        tooltip, onSessionActivated, sidePaddingPx = DEFAULT_SIDE_PADDING_PX, openMoreMenu = null,
    }) {
        super._init({
            tooltip, tileStyleClass: 'rp-sessions-tile', noDataStyleClass: 'rp-sessions-no-data',
            paddingInlinePx: paddingInsideBorderPx(sidePaddingPx),
            noDataInlineInsetPx: SESSION_ROW_PADDING_INLINE_PX, onRowActivated: onSessionActivated,
        });
        /** The side padding the tile was built with, which its columns' geometry reads. */
        this._sidePaddingPx = sidePaddingPx;
        this._buildHeader();
        this._columns = new SessionsTileColumns({
            addHoverRow: actor => this._addHoverRow(actor),
            showHoverRow: (hoverRow, tooltipLines, sessionId) => this._showHoverRow(hoverRow, tooltipLines, sessionId),
            hideHoverRow: hoverRow => this._hideHoverRow(hoverRow),
            hideTooltipIfHovered: hoverRow => this._hideTooltipIfHovered(hoverRow),
            setTooltipLinesWhenHovered: (hoverRow, tooltipLinesWhenHovered) =>
                this._setTooltipLinesWhenHovered(hoverRow, tooltipLinesWhenHovered),
            refreshHoveredRow: hoverRow => this._refreshHoveredRow(hoverRow),
            setRowAction: (hoverRow, rowAction) => this._setRowAction(hoverRow, rowAction),
            openMoreMenu: openMoreMenu === null ? null
                : click => openMoreMenu({...click, onEntryActivated: onSessionActivated}),
        });
        this._dataBox.add_child(this._columns.actor);
        /** @type {object|null} The latest placement, in the figures each render reads. */
        this._placement = null;
        /** @type {object|null} The sessions source last drawn or recorded; null while the one line is. */
        this._drawnSessions = null;
        /** Whether the last draw drew the waiting bay. */
        this._isBayDrawn = false;
        /**
         * Whether a draw since the build drew a state of the source: a list, or the source's own line (herdr not
         * running, no session); not "no source", nor the drawing's "no data".
         */
        this._hasDrawnSourceState = false;
        this.update(null);
    }

    /**
     * Builds the header: the title and its count, each state's count, and the memory. It is the tile's title, so it
     * stays above the data while the tile's one line is shown in place of the data. It has no hover row.
     *
     * @returns {void}
     */
    _buildHeader() {
        this._header = new St.BoxLayout({style: HEADER_STYLE});
        const titleBox = new St.BoxLayout({x_expand: true, y_align: Clutter.ActorAlign.END});
        this._titleLabel = newWholeLabel({
            style_class: `${LineKind.TITLE} rp-sessions-title`, text: SESSIONS_TILE_TITLE,
        });
        titleBox.add_child(this._titleLabel);
        this._countLabel = newWholeLabel({
            style_class: `${LineKind.TITLE_COUNT} rp-sessions-title-count`, style: TITLE_COUNT_AFTER_WORD_STYLE,
        });
        setActorOpaque(this._countLabel, false);
        titleBox.add_child(this._countLabel);
        this._stateCountsBox = new St.BoxLayout({y_align: Clutter.ActorAlign.END});
        showCell(this._stateCountsBox, false, HEADER_ITEM_GAP_STYLE);
        this._stateCountByState = Object.fromEntries(SESSION_GROUP_ORDER.map(state => [state, newStateCount(state)]));
        for (const {box} of Object.values(this._stateCountByState))
            this._stateCountsBox.add_child(box);
        this._totalMemoryLabel = newWholeLabel({
            style_class: `${LineKind.DETAIL} rp-sessions-total-memory`, y_align: Clutter.ActorAlign.END,
        });
        showCell(this._totalMemoryLabel, false, HEADER_ITEM_GAP_STYLE);
        for (const child of [titleBox, this._stateCountsBox, this._totalMemoryLabel])
            this._header.add_child(child);
        this._addTitleActor(this._header);
    }

    /**
     * Places the tile: its size, its columns and the lengths and text widths it draws with. Builds its columns' labels
     * and run-on headings over those built, keeps the bound on what it can list (lib/sessionsFlow.js
     * mostSessionsATileLists), and builds the rows its latest sessions then list past those built
     * (_buildRowsListedBy). Frozen, the tile's size and lengths (its text widths, its header's height and its
     * columns' area) are set at once, as every tile's are, and the drawing that places its rows is only recorded.
     * After destroy it does nothing.
     *
     * @param {object} layout - The placement.
     * @param {number} layout.widthPx - The tile's width.
     * @param {number} layout.heightPx - The tile's height.
     * @param {number} layout.columnCount - Its columns, as the layout holds them: a whole number from 0 to
     *     MOST_SESSIONS_COLUMN_COUNT, as the flow bounds it; any other is bounded the flow's way.
     * @param {object} layout.lengths - The flow's lengths (cockpitLengthsMeasurer.js sessionsLengths).
     * @param {object} [layout.lineBoxesPx] - The measured line boxes, keyed by LineKind value.
     * @param {object} [layout.textWidthsPx] - The sample widths (lib/sessionsTileGeometry.js
     *     SESSIONS_WIDTH_SAMPLE_TEXTS); the default text size's where not given.
     * @param {number} layout.columnGapPx - The gap between two columns, from the layout's sheet.
     * @returns {void}
     */
    setLayout({widthPx, heightPx, columnCount: heldColumnCount, lengths, lineBoxesPx, textWidthsPx, columnGapPx}) {
        if (this._isDestroyed)
            return;
        // Bounded as the flow bounds it, so the columns built and laid out are the flow's, and a count no layout
        // gives (a fraction, Infinity) builds no column past the flow's last.
        const columnCount = boundedCount(heldColumnCount, MOST_SESSIONS_COLUMN_COUNT);
        const flowTile = {columnCount, tileHeightPx: heightPx, lengths};
        const wholeLengths = sessionsTileLengthsInWholePixels(lengths) ?? DEFAULT_SESSIONS_TILE_LENGTHS;
        const wholeTextWidthsPx = sessionsTextWidthsInWholePixels(textWidthsPx);
        const blockHeights = sessionsTileBlockHeights({
            tileHeightPx: Math.floor(heightPx), lengths: wholeLengths,
            titleLineBoxPx: lineBoxOrDefaultPx(lineBoxesPx, LineKind.TITLE),
        });
        const columnsGeometry = sessionsColumnsGeometry({
            tileWidthPx: widthPx, columnCount, columnGapPx, sidePaddingPx: this._sidePaddingPx,
        });
        const mostRowCount = mostSessionsATileLists(flowTile);
        this._placement = {flowTile, wholeLengths, wholeTextWidthsPx, blockHeights, columnsGeometry, mostRowCount};
        this.setTileSize(widthPx, heightPx);
        this._columns.ensureColumnSlotsFor(columnCount);
        this._columns.setTextWidths(wholeTextWidthsPx);
        setActorStyle(this._header, HEADER_STYLE + pixelLengthStyle('height', blockHeights.headerHeightPx));
        this._columns.setAreaSize(columnsGeometry.areaWidthPx,
            blockHeights.labelsRowHeightPx + blockHeights.flowHeightPx);
        this._buildRowsListedBy(this._drawnSessions);
        this._redrawLatestRender();
    }

    /**
     * Draws a sessions source: its sessions in their groups, or the one line that says why there are none. First
     * builds the rows it lists past those built (_buildRowsListedBy); frozen, it is then only recorded. A source the
     * cockpit's pacing held while the cockpit was unseen is never drawn live: nobody saw it change, so its waiting bay
     * shows at once. After destroy it does nothing. drawCockpitDataCard calls it.
     *
     * @param {object|null} sessions - A sessions source (lib/cockpitProtocol.js parseSessionsSource).
     * @param {{wasHeld: boolean}} [draw] - The pacing held it while the cockpit was unseen; false, the default, for a
     *     source drawn as it comes.
     * @returns {void}
     */
    update(sessions, {wasHeld = false} = {}) {
        if (this._isDestroyed)
            return;
        this._drawnSessions = sessions;
        this._buildRowsListedBy(sessions);
        this._renderUnlessFrozen(({isLiveDraw}) =>
            this._renderSessions(sessions, {isLiveDraw: isLiveDraw && !wasHeld}));
    }

    /**
     * Builds the rows a render of these sessions lists past those built, as the render is recorded and before it is
     * drawn, now or later: so a tile covered at its first sessions builds them then, unseen, and its reveal only
     * draws. Nothing before a placement, or for a source the tile shows as one line; nor where the rows built already
     * hold every session or the placement's bound, which spares a render that can build nothing the count.
     *
     * @param {object|null} sessions - A sessions source, as update takes it.
     * @returns {void}
     */
    _buildRowsListedBy(sessions) {
        if (this._placement === null || sessionsTileShortState(sessions) !== null)
            return;
        const {flowTile, mostRowCount} = this._placement;
        if (this._columns.builtRowCount >= Math.min(sessions.rows.length, mostRowCount))
            return;
        const {sessionCountByState} = sessionsInGroups(sessions.rows);
        const sessionCount = Object.values(sessionCountByState).reduce((sum, count) => sum + count, 0);
        const listedRowCount = sessionCount - unlistedSessionCount({...flowTile, sessionCountByState});
        this._columns.ensureRowsFor({listedRowCount, mostRowCount});
    }

    /**
     * Each state's sessions in the source the tile last drew, or recorded while frozen: the counts its flow is handed
     * (lib/sessionsTileContent.js sessionsInGroups), which a caller that sizes the tile to its list reads (the
     * dropdown's, lib/dropdownSessionsLayout.js).
     *
     * @returns {Object<string, number>|null} The counts, every group present; null while the tile shows its one line
     *     in place of a list ("no data since", no source, herdr not running, no session), and after destroy.
     */
    drawnSessionCountByState() {
        if (this._isDestroyed)
            return null;
        const sessions = this._drawnSessions;
        if (sessionsTileShortState(sessions) !== null)
            return null;
        return sessionsInGroups(sessions.rows).sessionCountByState;
    }

    /**
     * Shows one line in place of the sessions, under the title alone: a stale source's "no data since HH:MM", or "no
     * data" for a source with no stamp. The line is the drawing's, not a state of the source: an enable draws "no
     * data" before the service first answers, so the first list after it shows the waiting bay at once. After destroy
     * it does nothing.
     *
     * @param {string} text - The line.
     * @returns {void}
     */
    showNoData(text) {
        if (this._isDestroyed)
            return;
        this._drawnSessions = null;
        this._renderUnlessFrozen(() => this._renderShortState({lineText: text, isCountShown: false},
            {isSourceState: false}));
    }

    /**
     * Draws a sessions source; where the draw is live and the waiting bay appears in it, its rows fade in
     * (_bayLightingOf).
     *
     * @param {object|null} sessions - A sessions source.
     * @param {{isLiveDraw: boolean}} draw - Whether the draw is live (cockpitTileBase.js).
     * @returns {void}
     */
    _renderSessions(sessions, {isLiveDraw}) {
        const shortState = sessionsTileShortState(sessions);
        if (shortState !== null) {
            this._renderShortState(shortState, {isSourceState: sessions !== null});
            return;
        }
        const {rowsByState, sessionCountByState} = sessionsInGroups(sessions.rows);
        const isBayDrawn = this._placement !== null && sessionCountByState[WAITING_GROUP_KEY] > 0;
        const bayLighting = this._bayLightingOf({isBayDrawn, isLiveDraw});
        this._showHeader(sessionsTileHeader({sessionCountByState, totalMemoryBytes: sessions.totalMemoryBytes}));
        this._setDataShown(true);
        this._placeColumns(rowsByState, sessionCountByState, hasStateHistories(sessions.rows),
            {isBayFadingIn: bayLighting === FadeLighting.FADE_IN});
        this._isBayDrawn = isBayDrawn;
        this._hasDrawnSourceState = true;
    }

    /**
     * How the waiting bay changes in a draw of a list (lib/fadeIn.js waitingLightingOf): it fades in where the draw is
     * live and the bay appears, the tile having drawn a state of the source since it was built.
     *
     * @param {{isBayDrawn: boolean, isLiveDraw: boolean}} draw - Whether the draw lists a waiting session, placed,
     *     and whether it is live.
     * @returns {string} A FadeLighting.
     */
    _bayLightingOf({isBayDrawn, isLiveDraw}) {
        return waitingLightingOf({
            wasWaitingShown: this._isBayDrawn, isWaitingShown: isBayDrawn, mayFade: this._hasDrawnSourceState,
            isLiveDraw,
        });
    }

    /**
     * Draws the one line that says why the tile lists nothing, under its title, with "0" beside it only where the
     * service lists no session. The waiting bay is not drawn.
     *
     * @param {{lineText: string, isCountShown: boolean}} shortState - The line, and whether the count shows.
     * @param {{isSourceState: boolean}} source - Whether the line is a state of the source (herdr not running, no
     *     session), not "no source" nor the drawing's "no data" (showNoData).
     * @returns {void}
     */
    _renderShortState({lineText, isCountShown}, {isSourceState}) {
        setLabelText(this._countLabel, '0');
        setActorOpaque(this._countLabel, isCountShown);
        this._showStateCounts({});
        this._showTitleWord(true);
        showCell(this._totalMemoryLabel, false, HEADER_ITEM_GAP_STYLE);
        this._renderNoData(lineText);
        this._isBayDrawn = false;
        this._hasDrawnSourceState ||= isSourceState;
    }

    /**
     * Shows the header's count, each state's count and the memory, then which parts that may give way it has room
     * for (_showHeaderParts).
     *
     * @param {object} header - The header (lib/sessionsTileContent.js sessionsTileHeader).
     * @returns {void}
     */
    _showHeader({countText, stateCounts, totalMemoryText}) {
        setLabelText(this._countLabel, countText);
        setActorOpaque(this._countLabel, true);
        this._showStateCounts(Object.fromEntries(stateCounts.map(({state, countText: text}) => [state, text])));
        if (totalMemoryText !== null)
            setLabelText(this._totalMemoryLabel, totalMemoryText);
        this._showHeaderParts(totalMemoryText !== null);
    }

    /**
     * Shows the title's word and the memory where the header has room for them, each whole, the memory giving way
     * first (lib/sessionsTileGeometry.js sessionsHeaderPartsShown), from the widths St gives the parts' texts now,
     * each read after its style (cockpitTileBase.js labelTextWidthPx, styledNaturalWidthPx): a render drawn as the
     * tile maps runs before its children are styled. Not yet placed, the header shows every part.
     *
     * @param {boolean} hasTotalMemory - Whether the header has a memory to show.
     * @returns {void}
     */
    _showHeaderParts(hasTotalMemory) {
        const {isTitleWordShown, isTotalMemoryShown} = this._placement === null
            ? {isTitleWordShown: true, isTotalMemoryShown: true}
            : sessionsHeaderPartsShown({
                headerWidthPx: this._placement.columnsGeometry.areaWidthPx,
                titleWordWidthPx: labelTextWidthPx(this._titleLabel),
                titleCountWidthPx: SESSIONS_TITLE_COUNT_GAP_PX + labelTextWidthPx(this._countLabel),
                stateCountsWidthPx: this._stateCountsWidthPx(),
                totalMemoryWidthPx: hasTotalMemory
                    ? SESSIONS_HEADER_ITEM_GAP_PX + labelTextWidthPx(this._totalMemoryLabel) : 0,
            });
        this._showTitleWord(isTitleWordShown);
        showCell(this._totalMemoryLabel, hasTotalMemory && isTotalMemoryShown, HEADER_ITEM_GAP_STYLE);
    }

    /**
     * The width the state counts shown take with their gaps, the one after the title's count included: their box's
     * natural width once it, each count's box and each label are styled, which counts only the counts present, each
     * with its margin. A box with none shown takes none.
     *
     * @returns {number} The width.
     */
    _stateCountsWidthPx() {
        return styledNaturalWidthPx(this._stateCountsBox);
    }

    /**
     * Shows the title's word, or leaves it absent with its count first in the header, with no gap before it.
     *
     * @param {boolean} isShown - Whether the word is shown.
     * @returns {void}
     */
    _showTitleWord(isShown) {
        showCell(this._titleLabel, isShown, TITLE_WORD_PRESENT_STYLE);
        setActorStyle(this._countLabel, isShown ? TITLE_COUNT_AFTER_WORD_STYLE : TITLE_COUNT_ALONE_STYLE);
    }

    /**
     * Shows each state's count that has one, in the groups' order, and leaves the others absent: the first shown
     * takes no gap, each after it its own, and the counts' box its gap after the title while any is shown
     * (lib/sessionsTileSlots.js stateCountCells).
     *
     * @param {Object<string, string>} countTextByState - The count of each state shown, as drawn.
     * @returns {void}
     */
    _showStateCounts(countTextByState) {
        const {cells, isBoxPresent} = stateCountCells(countTextByState);
        for (const {state, isPresent, countText, gapPx} of cells) {
            const {box, countLabel} = this._stateCountByState[state];
            if (isPresent)
                setLabelText(countLabel, countText);
            showCell(box, isPresent, cellGapStyle(gapPx));
        }
        showCell(this._stateCountsBox, isBoxPresent, HEADER_ITEM_GAP_STYLE);
    }

    /**
     * Flows the groups into the columns and shows each item where it stands. Not yet placed, the tile lists nothing.
     *
     * @param {Object<string, Array<object>>} rowsByState - Each group's sessions, in its order.
     * @param {Object<string, number>} sessionCountByState - Each group's count.
     * @param {boolean} hasHistories - Whether the service publishes the sessions' state histories.
     * @param {{isBayFadingIn: boolean}} bay - Whether the waiting bay fades in, so each waiting row shown does.
     * @returns {void}
     */
    _placeColumns(rowsByState, sessionCountByState, hasHistories, {isBayFadingIn}) {
        if (this._placement === null) {
            this._columns.hideAll();
            return;
        }
        const {flowTile, wholeLengths, wholeTextWidthsPx, blockHeights, columnsGeometry} = this._placement;
        const flow = sessionsFlow({...flowTile, sessionCountByState});
        this._columns.place({
            itemPlaces: sessionsItemPlaces(flow.columns, wholeLengths, blockHeights.flowHeightPx),
            columns: columnsGeometry,
            labelsRowHeightPx: blockHeights.labelsRowHeightPx,
            rowsByState,
            hasStripColumn: hasStripColumn({
                columnWidthPx: columnsGeometry.columnWidthPx, textWidthsPx: wholeTextWidthsPx,
                hasStateHistories: hasHistories,
            }),
            isBayFadingIn,
        });
    }
});
