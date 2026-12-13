// The cockpit's lengths that hold text, the tiles' text widths, and its caption plates' legends, measured from hidden
// labels on the stage, so the layout can be computed before any tile or plate exists, and again whenever the text
// size changes.
//
// - Every read builds its labels afresh, reads them and destroys them: one hidden St.Label for each kind of line, in
//   its own class (stylesheet.css, the cockpit's text sizes), one for each annunciator's caption, one for the
//   "Waiting on you" cell's one width, one for each group caption the layout names, and one for each distinct sample
//   text of the tiles in its class (lib/measuredTextWidths.js), under a hidden parent of the measurer's own with the
//   tiles' font class, which it places under the caller's actor (the labels' theme, and so their font, comes from the
//   stage). Hidden, they are never painted and never take the pointer.
// - The sheet's widths that hold text are each its tile's own sum of the widths `textWidthsPx` gives that tile.
//   **One read, both ends:** a caller hands Heaviest and Sessions their `textWidthsPx` and places them with the
//   sheet's widths from the same read, the getters read after the same onLengthsChanged (or the same open), and
//   hands Heaviest the sheet's `heaviest.stopWidthPx` as its stop. Connections takes no `textWidthsPx`: it lays
//   itself out from its own texts' widths, and its widths feed the sheet alone. The monitor is handed its now
//   column's width, the one its `textWidthsPx` make up (lib/monitorGeometry.js monitorNowColumnWidthPx), which the
//   sheet's three monitor widths are counted from. A tile is measured whole or not at
//   all: where any width of it cannot be read, it is handed its defaults and the sheet keeps its defaults, which
//   hold the defaults' own sums. Then the width the composition gives a tile is the width the tile lays itself out
//   against, or, fallen back, holds it. Every getter answers from the one stored read.
// - The sheet's three monitor heights are each at least what the tile needs at the read's own line boxes
//   (lib/measuredMonitorHeights.js): larger text makes a figure and the lines under it taller than their track, and
//   the tile handed the same `lineBoxesPx` then fits the height the composition gives it. A line that reads badly
//   counts at the default text size's box there, as the tile draws it, so a height named in `fallbackNames` is its
//   default or that need, whichever is more.
// - Fresh, because a kept label cannot follow a change of scale: Clutter gives an actor that is not mapped the
//   resource scale it guesses at its first read, from its parent, and keeps it; and it answers a preferred size from
//   a cache that a change of monitor does not clear.
// - So the labels measure at the scale Clutter gives their parent when they are built: under the Shell's uiGroup,
//   which lies on every monitor, the highest of any monitor's. A caller that needs one monitor's scale hands in a
//   parent that is mapped, lies wholly on that monitor and has been through a layout. (This is read from Clutter's
//   source, not seen in a run.)
// - St applies a label's style to its text only when the label maps, and a hidden label never maps, so every read
//   calls ensure_style() on each label first: without it a hidden label answers one default height whatever its
//   class.
// - Lazy, since most installs draw nothing it measures: it reads nothing until a getter is first asked, then keeps
//   that read. A change that may move a length (the stage's St.ThemeContext `changed`, which a change of text scaling
//   or of the interface font fires, and any stylesheet loaded or unloaded; setGroups; measureAgain, which the caller
//   asks for when the cockpit may have moved to another monitor) is read at once only while a reader shows what the
//   getters give (setReaderShowing); with none showing, it only marks the read stale, and the next getter asked reads
//   again. A change read at once tells the caller, once, when anything the getters give has changed:
//   onLengthsChanged. A read on a getter's asking tells nobody: its asker reads what it gives.
// - lastReadLengths hands out the last read as the getters would, and never reads: the extension's layer takes it at
//   a decision made while nothing of the cockpit is seen, so a stale read stays stale until the return.
// - readAgainIfStale reads where a change left the read stale, and tells the caller as a change read at once does;
//   where a getter's read since moved the lengths and told nobody, it tells without reading again. The extension
//   asks it as the cockpit comes back from being wholly unseen, so a change of text size made while nothing of it
//   was seen is read then, before the reveal.
// - Readers by name, so more than one can show: the dropdown's Sessions tile while its menu is open, and the
//   cockpit layer's decision while a layout is to be drawn and a part of the cockpit is seen, or it is held back
//   (lib/cockpitWiring.js isCockpitLayerReaderShowing).
// - **A theme's `changed` may wait for the next frame** (`frameReads`): while every reader showing is one the caller
//   named as content with that (the cockpit layer, which is placed before the next frame anyway), the signal only
//   marks the read stale and queues one call before the next frame, and none while one is queued. So a burst of
//   signals (every other extension's stylesheet loaded at an unlock, each its own `changed`) costs one read, not
//   one each. The queued call reads if no getter has read meanwhile, and tells the caller when what the getters give
//   has changed since the first signal of the burst. A reader that is not so named (the dropdown, its menu open)
//   still gets the read at once, which takes the queued call's place. setGroups and measureAgain are read at once,
//   as before: their caller asks a getter in the same turn.
// - A label's read that throws (its style, its preferred sizes) is logged and read as null, a bad reading
//   (lib/measuredLengths.js). Building the labels (the hidden parent, a label, an add_child) is not guarded: a throw
//   there reaches the caller of the read, the last read stays, and the hidden parent is still destroyed (the
//   extension guards its measureAgain at a monitors change; at the theme's `changed`, GJS logs it). A parent that is
//   not on the stage gives no reading at all: every length, width and text width
//   keeps its default, and each is named. Once the caller's actor is destroyed the measurer stops, as after
//   destroy(): a stopped measurer reads nothing from the stage, and its getters answer its last read (the defaults
//   where it made none).
// - A read happens only at a getter's asking when there is no read or a stale one, and on a change while a reader
//   shows: never in a layout's allocation, a paint or a tile's update.
// - St is handed in by the caller, so this module imports pure modules alone and its table runs under plain gjs.
// - The constructor reads nothing, so it cannot throw from a read, and a read's hidden parent is destroyed however
//   the read ends: a read that throws leaves no actor behind.
import {cockpitCaptionText} from './lib/cockpitFormat.js';
import {
    COUNT_SLOT_SAMPLE_TEXT, LINE_SAMPLE_TEXT, LineKind, TILE_TEXT_CLASS, annunciatorCellWidthPx,
    measuredSessionsLengths, measuredSheet, plateLegendWidthsPx, sheetWithChecksHeldCaptionRoom,
} from './lib/measuredLengths.js';
import {sheetHoldingMonitorHeightNeeds} from './lib/measuredMonitorHeights.js';
import {
    TILE_TEXT_WIDTH_ENTRIES, measuredSheetWidths, measuredTextWidths, sampleLabelsOf,
} from './lib/measuredTextWidths.js';
import {PlateCaption, plateCaptionsByGroup} from './lib/plateCaptions.js';

/** A size asked for with no constraint in the other direction. */
const UNCONSTRAINED_SIZE = -1;
/** The kinds of line drawn upper-cased, so measured so. */
const UPPER_CASED_LINE_KINDS = new Set([LineKind.ANNUNCIATOR, LineKind.GROUP_CAPTION]);
/** The annunciators measured by their own caption; "Waiting on you" is measured by its count slot. */
const ANNUNCIATOR_CAPTIONS = Object.values(PlateCaption).filter(caption => caption !== PlateCaption.WAITING_ON_YOU);
/** The tiles' sample texts, each distinct text in a class once: one label each. */
const SAMPLE_LABELS = sampleLabelsOf(TILE_TEXT_WIDTH_ENTRIES);

/**
 * @typedef {object} CockpitLengths
 * @property {object} lineBoxesPx - Each kind of line's natural height, keyed by LineKind value; null where unread.
 * @property {object} sheet - The layout's sheet, its lengths and widths that hold text measured
 *     (lib/measuredLengths.js, lib/measuredTextWidths.js).
 * @property {object} textWidthsPx - Each tile's text widths, by its key (lib/measuredTextWidths.js).
 * @property {object} sessionsLengths - The Sessions tile's lengths, measured.
 * @property {Array<number|null>} plateLegendWidthsPx - Each group's legend, by its place in the groups last set.
 * @property {number|null} countSlotWidthPx - The "Waiting on you" cell's one whole width.
 * @property {string[]} fallbackNames - What was left at its default because a reading it needs was bad: the lengths,
 *     each tile part (`textWidths.<tile>.<part>`, every part of a tile that fell back), and the sheet's widths.
 */

/**
 * A label's natural size, its style applied first.
 *
 * @param {St.Label} label - A hidden label.
 * @returns {{heightPx: number, widthPx: number}|null} Its natural height and width, in logical pixels; null when an
 *     St call throws.
 */
function naturalSizeOf(label) {
    try {
        label.ensure_style();
        const [, naturalHeightPx] = label.get_preferred_height(UNCONSTRAINED_SIZE);
        const [, naturalWidthPx] = label.get_preferred_width(UNCONSTRAINED_SIZE);
        return {heightPx: naturalHeightPx, widthPx: naturalWidthPx};
    } catch (error) {
        console.warn(`resource-pulse: a hidden label of the cockpit's lengths could not be read: ${error.message}`);
        return null;
    }
}

/**
 * The tiles' sample texts' widths, keyed by class and then by text.
 *
 * @param {Array<{lineKind: string, text: string}>} labels - The sample texts, each in its class.
 * @param {function(string, string): (number|null)} widthOf - A text's width in a class; null where unread.
 * @returns {object} The widths, keyed by LineKind value and then by text.
 */
function sampleWidthsOf(labels, widthOf) {
    const widthsPx = {};
    for (const {lineKind, text} of labels) {
        widthsPx[lineKind] ??= {};
        widthsPx[lineKind][text] = widthOf(lineKind, text);
    }
    return widthsPx;
}

/**
 * The text a kind of line is measured with: the captions upper-cased, as they are drawn.
 *
 * @param {string} lineKind - A LineKind value.
 * @returns {string} The sample text.
 */
function sampleTextOf(lineKind) {
    return UPPER_CASED_LINE_KINDS.has(lineKind) ? cockpitCaptionText(LINE_SAMPLE_TEXT) : LINE_SAMPLE_TEXT;
}

/**
 * The group captions a layout's plates carry, each once.
 *
 * @param {*} groups - The layout's groups.
 * @returns {string[]} The captions.
 */
function plateGroupCaptionsOf(groups) {
    const plates = plateCaptionsByGroup(groups).filter(plateCaptions => plateCaptions !== null);
    return [...new Set(plates.map(({groupCaption}) => groupCaption))];
}

/**
 * The groups, copied, so a layout changed in place by its owner after it is handed in changes no later read.
 *
 * @param {*} groups - The layout's groups, as the lenient reader gives them.
 * @returns {*} A copy of the list and of each group's cards; anything that is not a list as it is.
 */
function copiedGroups(groups) {
    if (!Array.isArray(groups))
        return groups;
    return groups.map(group => {
        if (group === null || typeof group !== 'object')
            return group;
        return {...group, cards: Array.isArray(group.cards) ? [...group.cards] : group.cards};
    });
}

/**
 * Each tile's text widths, copied, so an asker that changes them changes no later answer.
 *
 * @param {object} textWidthsPx - The widths by tile key, as a read holds them.
 * @returns {object} A copy of the map and of each tile's widths.
 */
function copiedTextWidths(textWidthsPx) {
    return Object.fromEntries(Object.entries(textWidthsPx).map(([tileKey, widthsPx]) => [tileKey, {...widthsPx}]));
}

export class CockpitLengthsMeasurer {
    /**
     * Listens for the theme's changes and the end of the caller's actor, and reads nothing: the first getter asked
     * reads.
     *
     * @param {object} params - What it measures in, and against.
     * @param {object} params.St - The St namespace (gi://St), whose Widget and Label it builds the hidden labels with.
     * @param {Clutter.Actor} params.parentActor - Where on the stage the hidden labels are built: the Shell's uiGroup,
     *     or, for one monitor's scale, a mapped actor wholly on that monitor that has been through a layout.
     * @param {St.ThemeContext} params.themeContext - The stage's theme context, whose `changed` may move a length.
     * @param {object} params.defaultSheet - The layout's default sheet: every length not measured, and each fallback.
     * @param {object} params.defaultSessionsLengths - The Sessions tile's default lengths, the same way.
     * @param {function(): void} [params.onLengthsChanged] - Told when a change read while a reader shows changes what
     *     the getters give.
     * @param {object} [params.frameReads] - How a theme's `changed` is read for readers that need its lengths only by
     *     the next frame. Left out, every reader showing gets the read at once.
     * @param {string[]} params.frameReads.readerNames - Those readers, by the names they show under.
     * @param {function(function(): void): *} params.frameReads.queue - Queues a call to run once before the next
     *     frame, and gives back what `remove` takes.
     * @param {function(*): void} params.frameReads.remove - Removes a call queued and not yet run.
     */
    constructor({
        St, parentActor, themeContext, defaultSheet, defaultSessionsLengths, onLengthsChanged = () => {},
        frameReads = null,
    }) {
        this._St = St;
        this._parentActor = parentActor;
        this._themeContext = themeContext;
        this._defaultSheet = defaultSheet;
        this._defaultSessionsLengths = defaultSessionsLengths;
        this._onLengthsChanged = onLengthsChanged;
        this._frameReads = frameReads;
        this._frameReaderNames = new Set(frameReads?.readerNames ?? []);
        /**
         * The read queued before the next frame, null with none: what `remove` takes, and the lengths' JSON as the
         * caller last knew them, which the read is compared with.
         *
         * @type {{handle: *, lengthsJsonBefore: string}|null}
         */
        this._queuedRead = null;
        this._groups = [];
        // The last read, null until the first; stale once a change came with no reader showing.
        this._lengths = null;
        this._isStale = false;
        // A getter's read of a stale read moved the lengths, and the caller is still to be told (readAgainIfStale).
        this._isMoveUntold = false;
        // The readers showing what the getters give now, by name.
        this._showingReaderNames = new Set();
        this._isListening = true;
        this._themeChangedId = themeContext.connect('changed', () => this._followThemeChange());
        this._parentDestroyId = parentActor.connect('destroy', () => this._stopListening());
    }

    /** @returns {object} The layout's sheet, its lengths that hold text measured. */
    get sheet() {
        return this._freshLengths().sheet;
    }

    /** @returns {object} The Sessions tile's lengths, measured. */
    get sessionsLengths() {
        return this._freshLengths().sessionsLengths;
    }

    /**
     * @returns {object} Each tile's text widths, by its key (`heaviest`, `connections`, `sessions`, `monitor`): a
     *     copy, from the same read as the sheet's widths, which are each its tile's own sum of these where the tile
     *     was measured whole; a tile that fell back is at its defaults, and its sheet widths at the sheet's. Heaviest
     *     and Sessions take theirs; Connections takes none; the monitor takes its now column's width, made of its
     *     own (lib/monitorGeometry.js monitorNowColumnWidthPx).
     */
    get textWidthsPx() {
        return copiedTextWidths(this._freshLengths().textWidthsPx);
    }

    /** @returns {Array<number|null>} Each group's plate legend, by its place in the groups last set; null for none. */
    get plateLegendWidthsPx() {
        return [...this._freshLengths().plateLegendWidthsPx];
    }

    /** @returns {number|null} The "Waiting on you" cell's one whole width, which the plate draws the cell at. */
    get countSlotWidthPx() {
        return this._freshLengths().countSlotWidthPx;
    }

    /**
     * @returns {string[]} What was left at its default because a reading it needs was bad: the lengths, each tile part
     *     (`textWidths.<tile>.<part>`, every part of a tile that fell back), and the sheet's widths.
     */
    get fallbackNames() {
        return [...this._freshLengths().fallbackNames];
    }

    /** @returns {object} Each kind of line's natural height, keyed by LineKind value: what the lengths are made of. */
    get lineBoxesPx() {
        return {...this._freshLengths().lineBoxesPx};
    }

    /**
     * The last read, as the getters give it (each part a copy where theirs is), without reading: a stale read stays
     * stale, and nothing is told. For an asker that must not read now and is told of a change later.
     *
     * @returns {CockpitLengths|null} The six lengths the getters give, from the last read; null before the first.
     */
    lastReadLengths() {
        const lengths = this._lengths;
        if (lengths === null)
            return null;
        return {
            sheet: lengths.sheet, sessionsLengths: lengths.sessionsLengths,
            textWidthsPx: copiedTextWidths(lengths.textWidthsPx),
            plateLegendWidthsPx: [...lengths.plateLegendWidthsPx], countSlotWidthPx: lengths.countSlotWidthPx,
            lineBoxesPx: {...lengths.lineBoxesPx},
        };
    }

    /**
     * Takes the layout's groups, a copy of them, and follows them as a change: read again for their legends at once
     * while a reader shows, at the next getter otherwise. After destroy it does nothing.
     *
     * @param {*} groups - The layout's groups, as the lenient reader gives them.
     * @returns {void}
     */
    setGroups(groups) {
        if (!this._isListening)
            return;
        this._groups = copiedGroups(groups);
        this._followChange();
    }

    /**
     * Follows a change the caller knows of that may move a length, such as the cockpit moving to another monitor: read
     * again, with labels built afresh, at once while a reader shows, at the next getter otherwise.
     *
     * @returns {void}
     */
    measureAgain() {
        this._followChange();
    }

    /**
     * Says whether a reader shows what the getters give now: while any does, a change is read at once and told;
     * while none does, it only marks the read stale. A reader that comes to show reads through the getters, which read
     * again where the read is stale.
     *
     * @param {string} readerName - The reader's own name, such as 'the dropdown'.
     * @param {boolean} isShowing - True while it shows, false once it no longer does.
     * @returns {void}
     */
    setReaderShowing(readerName, isShowing) {
        if (isShowing)
            this._showingReaderNames.add(readerName);
        else
            this._showingReaderNames.delete(readerName);
    }

    /**
     * Reads again where a change came with no reader showing and left the read stale, and tells the caller, once,
     * when anything the getters give has changed since it last knew (onLengthsChanged), as a change read at once
     * does; it takes the place of a read queued before the next frame. Where the read is fresh but a getter's read
     * since moved the lengths and gave them to its asker alone, it tells without reading again. A read with nothing
     * to tell, no read yet, or a stopped measurer reads nothing and tells nothing. Building the labels can throw, as
     * any read's can: the last read then stays, and so does what is to tell.
     *
     * @returns {boolean} True where it told the caller.
     */
    readAgainIfStale() {
        if (!this._isListening)
            return false;
        if (this._isStale)
            return this._readAndTell();
        return this._tellWhereChanged(false);
    }

    /**
     * Stops listening. A second call does nothing.
     *
     * @returns {void}
     */
    destroy() {
        if (!this._isListening)
            return;
        this._parentActor.disconnect(this._parentDestroyId);
        this._stopListening();
    }

    /**
     * Stops listening to the theme and reading: on destroy, and when the caller's actor is destroyed. A read queued
     * before the next frame is removed.
     *
     * @returns {void}
     */
    _stopListening() {
        if (!this._isListening)
            return;
        this._isListening = false;
        this._themeContext.disconnect(this._themeChangedId);
        this._takeQueuedRead();
    }

    /**
     * The theme's `changed`. While every reader showing can wait for the next frame, the read is only marked stale
     * and one call is queued before that frame, none while one is queued; otherwise it is followed as any change
     * (_followChange). Nothing once stopped.
     *
     * @returns {void}
     */
    _followThemeChange() {
        if (!this._isListening)
            return;
        if (!this._canAThemeChangeWaitForTheNextFrame()) {
            this._followChange();
            return;
        }
        if (this._queuedRead === null) {
            const lengthsJsonBefore = JSON.stringify(this._lengths);
            const handle = this._frameReads.queue(() => this._readQueuedBeforeTheFrame());
            this._queuedRead = {handle, lengthsJsonBefore};
        }
        this._isStale = this._lengths !== null;
    }

    /**
     * @returns {boolean} Whether a theme's `changed` can be read before the next frame and not at once: the caller
     *     handed in a way to queue, a reader shows, and every reader showing is one it named for it.
     */
    _canAThemeChangeWaitForTheNextFrame() {
        if (this._frameReads === null || this._showingReaderNames.size === 0)
            return false;
        return [...this._showingReaderNames].every(readerName => this._frameReaderNames.has(readerName));
    }

    /**
     * The call queued before the next frame: reads where no getter has read since the change, and tells the caller
     * when what the getters give differs from what it gave at the change. With no reader showing any more, the read
     * stays stale for the next getter. Nothing once stopped, or with nothing queued.
     *
     * @returns {void}
     */
    _readQueuedBeforeTheFrame() {
        const queuedRead = this._queuedRead;
        this._queuedRead = null;
        if (queuedRead === null || !this._isListening || this._showingReaderNames.size === 0)
            return;
        this._tellWhereChanged(JSON.stringify(this._freshLengths()) !== queuedRead.lengthsJsonBefore);
    }

    /**
     * Takes the read queued before the next frame, if any, off the queue.
     *
     * @returns {string|null} The lengths' JSON as the caller last knew them, which that read was to be compared
     *     with; null with none queued.
     */
    _takeQueuedRead() {
        const queuedRead = this._queuedRead;
        if (queuedRead === null)
            return null;
        this._queuedRead = null;
        this._frameReads.remove(queuedRead.handle);
        return queuedRead.lengthsJsonBefore;
    }

    /**
     * A change that may move a length: read and told at once while a reader shows; otherwise the read, if any, is
     * marked stale. Nothing once stopped.
     *
     * @returns {void}
     */
    _followChange() {
        if (!this._isListening)
            return;
        if (this._showingReaderNames.size > 0)
            this._readAndTell();
        else
            this._isStale = this._lengths !== null;
    }

    /**
     * The read the getters answer from: the last one, read again first where there is none or, while listening, where
     * it is stale. Tells nobody: the asker reads what it gives. A read again that moves the lengths is recorded as a
     * move still to tell, which the next tell carries (readAgainIfStale, or a change read with a reader showing).
     *
     * @returns {CockpitLengths} The read.
     */
    _freshLengths() {
        const isStaleReadAgain = this._isStale && this._isListening;
        if (this._lengths === null || isStaleReadAgain) {
            const lengthsJsonBefore = JSON.stringify(this._lengths);
            this._lengths = this._read();
            this._isStale = false;
            this._isMoveUntold ||= isStaleReadAgain && JSON.stringify(this._lengths) !== lengthsJsonBefore;
        }
        return this._lengths;
    }

    /**
     * Reads, and tells the caller when what the getters give has changed. It takes the place of a read queued
     * before the next frame: that one is removed, and the change is told against what the caller knew when it was
     * queued, so a getter's read in between does not hide it.
     *
     * @returns {boolean} True where it told the caller.
     */
    _readAndTell() {
        const lengthsJsonBefore = this._takeQueuedRead() ?? JSON.stringify(this._lengths);
        const lengths = this._read();
        const isChanged = JSON.stringify(lengths) !== lengthsJsonBefore;
        this._lengths = lengths;
        this._isStale = false;
        return this._tellWhereChanged(isChanged);
    }

    /**
     * Tells the caller (onLengthsChanged) where a read just made changed what it gives since the caller last knew,
     * or where a getter's read before it moved the lengths and told nobody; either way, nothing is then left to tell.
     *
     * @param {boolean} isChanged - The read just made changed the lengths since the caller last knew them.
     * @returns {boolean} True where the caller was told.
     */
    _tellWhereChanged(isChanged) {
        const isToTell = isChanged || this._isMoveUntold;
        this._isMoveUntold = false;
        if (isToTell)
            this._onLengthsChanged();
        return isToTell;
    }

    /**
     * Builds the labels under a fresh hidden parent, reads them, and destroys them all, however the read ends.
     *
     * @returns {{lineBoxesPx: object, annunciatorWidthsPx: object, countSlotTextWidthPx: number|null,
     *     groupCaptionWidthsPx: object, sampleWidthsPx: object}} The readings, null where unread; all null where the
     *     parent is not on the stage, or the measurer has stopped.
     */
    _readLabels() {
        const isStageReadable = this._isListening && this._parentActor.get_stage() !== null;
        // Hidden before any label is added, so no label ever maps.
        const holder = isStageReadable ? new this._St.Widget({style_class: TILE_TEXT_CLASS, visible: false}) : null;
        try {
            if (holder !== null)
                this._parentActor.add_child(holder);
            const measure = (lineKind, text) => {
                if (holder === null)
                    return null;
                const label = new this._St.Label({style_class: lineKind, text});
                holder.add_child(label);
                return naturalSizeOf(label);
            };
            const widthOfCaption = (lineKind, caption) =>
                measure(lineKind, cockpitCaptionText(caption))?.widthPx ?? null;
            return {
                lineBoxesPx: Object.fromEntries(Object.values(LineKind).map(lineKind =>
                    [lineKind, measure(lineKind, sampleTextOf(lineKind))?.heightPx ?? null])),
                annunciatorWidthsPx: Object.fromEntries(ANNUNCIATOR_CAPTIONS.map(caption =>
                    [caption, widthOfCaption(LineKind.ANNUNCIATOR, caption)])),
                countSlotTextWidthPx: widthOfCaption(LineKind.ANNUNCIATOR, COUNT_SLOT_SAMPLE_TEXT),
                groupCaptionWidthsPx: Object.fromEntries(plateGroupCaptionsOf(this._groups).map(groupCaption =>
                    [groupCaption, widthOfCaption(LineKind.GROUP_CAPTION, groupCaption)])),
                sampleWidthsPx: sampleWidthsOf(SAMPLE_LABELS,
                    (lineKind, text) => measure(lineKind, text)?.widthPx ?? null),
            };
        } finally {
            holder?.destroy();
        }
    }

    /**
     * Reads the labels, and from them the lengths, the tiles' widths and the legends: the sheet's heights first, the
     * monitor's held to what its tile needs at the same line boxes, then its widths on that sheet, and the room the
     * plate's "Checks held" takes in its legend (lib/measuredLengths.js sheetWithChecksHeldCaptionRoom).
     *
     * @returns {CockpitLengths} What was read.
     */
    _read() {
        const {lineBoxesPx, annunciatorWidthsPx, countSlotTextWidthPx, groupCaptionWidthsPx, sampleWidthsPx} =
            this._readLabels();
        const countSlotWidthPx = annunciatorCellWidthPx(countSlotTextWidthPx);
        const {sheet: measuredHeightsSheet, fallbackNames: sheetFallbackNames} =
            measuredSheet(this._defaultSheet, lineBoxesPx);
        const heightsSheet = sheetHoldingMonitorHeightNeeds(measuredHeightsSheet, lineBoxesPx);
        const textWidths = measuredTextWidths(TILE_TEXT_WIDTH_ENTRIES, sampleWidthsPx);
        const {sheet: sheetWithWidths, fallbackNames: sheetWidthFallbackNames} =
            measuredSheetWidths(heightsSheet, TILE_TEXT_WIDTH_ENTRIES, textWidths);
        const sheet = sheetWithChecksHeldCaptionRoom(sheetWithWidths, annunciatorWidthsPx);
        const {lengths: sessionsLengths, fallbackNames: sessionsFallbackNames} =
            measuredSessionsLengths(this._defaultSessionsLengths, lineBoxesPx);
        const legendWidthsPx = plateLegendWidthsPx(this._groups,
            {annunciatorWidthsPx, countSlotWidthPx, groupCaptionWidthsPx});
        return {
            lineBoxesPx, sheet, sessionsLengths, textWidthsPx: textWidths.textWidthsPx,
            plateLegendWidthsPx: legendWidthsPx, countSlotWidthPx,
            fallbackNames: [
                ...sheetFallbackNames, ...sessionsFallbackNames, ...textWidths.fallbackNames,
                ...sheetWidthFallbackNames,
            ],
        };
    }
}
