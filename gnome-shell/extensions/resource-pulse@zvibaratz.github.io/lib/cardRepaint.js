// What the desktop card repaints, decided without the Shell; card.js applies each plan to its labels and drawing areas.
//
// - While the card is frozen (a window covers it: extension.js), a new snapshot is only recorded, and nothing is
//   repainted or relaid out, except the frozen repaint extension.js asks for every FROZEN_REPAINT_INTERVAL_SECONDS.
// - A frozen card is dimmed, so one misjudged as covered reads as stale, never as live: freezing renders
//   once, dimmed (a render nobody sees when the card really is covered), and so does each frozen repaint.
// - Unfreezing renders at once, undimmed, from the latest snapshot recorded.
// - Each render sets every label (card.js skips a label whose text is unchanged). A pressure meter is redrawn only
//   when what it draws differs from what it last drew: its band or its amber, which change rarely, and the dim, which
//   changes its opacity.
// - The two traces are redrawn at every other Sample (lib/traceRaster.js), and at every render that is not a Sample's:
//   the freeze, a frozen repaint and the reveal, so nothing revealed is a Sample old. A Sample with no data (either
//   reading missing) redraws them too, so their gap shows with the figures' "no data". The first render with both
//   readings after one without (the first state after an enable, or after the service restarted) redraws them, and
//   so does the first render after the card is mapped again (as the overview closes: it was told nothing while
//   hidden, and the histories moved on). The count is lib/traceRaster.js TraceRepaintCounter's, the monitor tile's
//   own rule: each redraw starts it again.
// - Swapping comes with each shown state, as the client's swap window judged it (pulseClient.js isSwapping), which is
//   told every Sample, covered or not; so a card revealed after a cover draws it at once, with no window to refill.
//
// Pure: no Shell, St, Clutter or Meta import, so it runs under plain gjs.
import {cardText} from './format.js';
import {machineConditions} from './machineConditions.js';
import {TraceRepaintCounter} from './traceRaster.js';

/** What a meter has drawn before the first render: nothing, so its first state is a change. */
const NOTHING_DRAWN_YET = Symbol('nothing drawn yet');

/**
 * @typedef {object} ShownState
 * @property {import('../pulseClient.js').Snapshot|null} snapshot - The latest snapshot, or null before the first.
 * @property {string|null} lastGoodClockLabel - 'HH:MM' of the last snapshot with data, for "no data since".
 * @property {boolean} isSwapping - Swap on disk grows, as the client's swap window judges it at this snapshot.
 */

/**
 * @typedef {object} RepaintPlan
 * @property {import('./format.js').CardText} text - Every string on the card, and each meter's band and amber
 *     (text.meters).
 * @property {number[]} changedMeterIndexes - The meters whose band or amber differs from what they drew, in
 *     text.meters order: only these are redrawn.
 * @property {boolean} isDimmed - The card is frozen, so the render is dimmed (card.js's frozen pseudo-class).
 * @property {boolean} isDimChanged - The dim differs from the last render's: card.js adds or removes the pseudo-class
 *     only then, and every meter is redrawn at the new opacity.
 * @property {boolean} isTraceRepainted - The two traces are redrawn with this render (_decideTraceRepaint).
 */

/**
 * What a meter draws: its band and whether it is amber, as one comparable key.
 *
 * @param {import('./format.js').CardMeterText} meter - The meter's text.
 * @returns {string} The key.
 */
const meterDrawnKey = ({band, isWait}) => `${band}:${isWait}`;

/**
 * Whether a snapshot has a reading for both traces: a snapshot with a CPU and a memory figure. Without one of them
 * (no snapshot yet, or the sampler's first Sample after a start, which has no CPU figure) a figure reads "no data".
 *
 * @param {import('../pulseClient.js').Snapshot|null} snapshot - The snapshot shown.
 * @returns {boolean} True where neither trace's figure reads "no data".
 */
const hasBothTraceReadings = snapshot =>
    (snapshot?.cpuBusyPercent ?? null) !== null && (snapshot?.memory ?? null) !== null;

export class CardRepaintPlanner {
    /**
     * Starts unfrozen and undimmed, with nothing recorded and nothing drawn.
     */
    constructor() {
        this._isFrozen = false;
        /** @type {ShownState|null} */
        this._latestShownState = null;
        /** @type {string[]|symbol} */
        this._drawnMeterKeys = NOTHING_DRAWN_YET;
        this._isDrawnDimmed = false;
        /** As the monitor tile's: renders since the traces were redrawn, and whether the last had both readings. */
        this._traceRepaintCounter = new TraceRepaintCounter();
        /** Whether the card was mapped again since the traces were last redrawn (noteMapped). */
        this._isMappedSinceTraceRepaint = false;
    }

    /** @returns {boolean} True while the card is frozen. */
    get isFrozen() {
        return this._isFrozen;
    }

    /**
     * Records the state the card should show, and plans its render unless the card is frozen.
     *
     * @param {ShownState} shownState - The latest snapshot, its clock label and Swapping.
     * @returns {RepaintPlan|null} What to repaint now, or null while frozen (recorded only).
     */
    show(shownState) {
        this._latestShownState = shownState;
        return this._isFrozen ? null : this._planRender({isSampleRender: true});
    }

    /**
     * Records that the card was mapped again (shown as the overview closes, or first shown): the next render counts
     * as the first since a reveal, so it redraws the traces, whose histories moved on while nothing was told.
     *
     * @returns {void}
     */
    noteMapped() {
        this._isMappedSinceTraceRepaint = true;
    }

    /**
     * Freezes or unfreezes the card, planning a render of the latest recorded state at once either way: freezing
     * renders it dimmed, unfreezing undimmed. Setting the state the card already has plans nothing, and so does a
     * change with nothing recorded yet.
     *
     * @param {boolean} isFrozen - True while a window covers the card.
     * @returns {RepaintPlan|null} The freeze's or the reveal's render, or null.
     */
    setFrozen(isFrozen) {
        if (isFrozen === this._isFrozen)
            return null;
        this._isFrozen = isFrozen;
        if (this._latestShownState === null)
            return null;
        return this._planRender({isSampleRender: false});
    }

    /**
     * Plans the frozen card's periodic repaint (extension.js asks every FROZEN_REPAINT_INTERVAL_SECONDS while the card
     * counts as covered): the latest recorded state, still dimmed. A card misjudged as covered then shows numbers at
     * most that old, dimmed, rather than stale ones.
     *
     * @returns {RepaintPlan|null} The dimmed render, or null when unfrozen (an unfrozen card renders every snapshot
     *     already) or with nothing recorded yet.
     */
    repaintFrozen() {
        if (!this._isFrozen || this._latestShownState === null)
            return null;
        return this._planRender({isSampleRender: false});
    }

    /**
     * Plans a render of the latest recorded state, dimmed while the card is frozen. Each meter's band and amber are
     * compared with what it last drew, and a change of dim redraws them all, since each draws at the new opacity. The
     * traces are redrawn as _decideTraceRepaint says. The new states are recorded as drawn: card.js applies every plan
     * it is given.
     *
     * @param {object} render - Which render it is.
     * @param {boolean} render.isSampleRender - True for a Sample's render; false for the freeze, a frozen repaint or
     *     the reveal.
     * @returns {RepaintPlan} The plan.
     */
    _planRender({isSampleRender}) {
        const {snapshot, lastGoodClockLabel, isSwapping} = this._latestShownState;
        const text = cardText(snapshot, lastGoodClockLabel, machineConditions(snapshot, isSwapping));
        const isDimmed = this._isFrozen;
        const isDimChanged = isDimmed !== this._isDrawnDimmed;
        const meterKeys = text.meters.map(meterDrawnKey);
        const haveMetersDrawn = this._drawnMeterKeys !== NOTHING_DRAWN_YET;
        const changedMeterIndexes = meterKeys.flatMap((meterKey, meterIndex) => {
            const isUnchanged = !isDimChanged && haveMetersDrawn && meterKey === this._drawnMeterKeys[meterIndex];
            return isUnchanged ? [] : [meterIndex];
        });
        this._drawnMeterKeys = meterKeys;
        this._isDrawnDimmed = isDimmed;
        const isTraceRepainted = this._decideTraceRepaint(isSampleRender, snapshot);
        return {text, changedMeterIndexes, isDimmed, isDimChanged, isTraceRepainted};
    }

    /**
     * Whether a render redraws the traces, as lib/traceRaster.js TraceRepaintCounter counts it: every other render,
     * and always the first since a reveal or a layout (here a render that is not a Sample's, a Sample with no data, and
     * the first render since the card was mapped again) and the first with both readings after one without. The count
     * starts again at each redraw.
     *
     * @param {boolean} isSampleRender - True for a Sample's render.
     * @param {import('../pulseClient.js').Snapshot|null} snapshot - The snapshot rendered.
     * @returns {boolean} True where the traces are redrawn.
     */
    _decideTraceRepaint(isSampleRender, snapshot) {
        const hasReading = hasBothTraceReadings(snapshot);
        const isFirstSinceRevealOrLayout = !isSampleRender || !hasReading || this._isMappedSinceTraceRepaint;
        const isTraceRepainted = this._traceRepaintCounter.countRender({hasReading, isFirstSinceRevealOrLayout});
        if (isTraceRepainted)
            this._isMappedSinceTraceRepaint = false;
        return isTraceRepainted;
    }
}
