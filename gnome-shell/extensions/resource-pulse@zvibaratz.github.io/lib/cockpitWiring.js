// The pure decisions behind the cockpit's wiring (extension.js, cockpitLayer.js, cockpitSourceDrawing.js and the
// dropdown in indicator.js): whether the cockpit's layer is drawn and which layout is kept across enables,
// where the v2 card goes, which surfaces a cover leaves seen, whether the cockpit is wholly unseen and when it
// returns from that, what a cockpit client event changes and when,
// what a data card draws, which sources a tick pulls on suspicion, which frozen cards a tick repaints,
// and whether the dropdown shows its Sessions tile. The glue reads the shell and the clients
// into the plain inputs below, calls these, and assigns. Pure: no Gio, GLib, Shell, St, Clutter or Meta import, so it
// runs under plain gjs.
//
// A layout the layer could not be built from, rebuilt from or placed with never takes the extension down:
// the extension remembers it for that enable, and it is neither drawn again while the client holds it (a layer drawn
// since from another layout is removed when it comes back) nor kept for the next enable. "Holds it" is the client's
// own notion of the same layout, the same JSON (lib/jsonFields.js isSameAsJson): the client holds a new object after
// every answer, and tells a layout event only when the JSON differs.
//
// Nor is the layer drawn on a cockpit monitor whose work area does not hold the layout's grid: the layout decides with
// the work area, since the grid needs room for the columns and rows the layout uses, each wide enough for the cards'
// content (lib/cockpitGrid.js isCockpitGridDrawable). The v2 card then stays top right, as with no layout, until the
// grid fits again, which the extension asks on every placement (a dock brings the grid back) and on every layout
// event it hears. A layout the service could not read is one journal line (cockpitConfigErrorLine).
//
// The same decisions from the cockpit's composition stand beside the grid's (cockpitLayerChangeForComposition,
// isCockpitHeldBack, cockpitHeldBackLineStep): one composition says both whether the cockpit is drawn on its work
// area and where each part goes (lib/cockpitComposition.js), so the layer is decided from it for the monitor chosen
// now, and only the journal line waits for DisplayConfig's answer.
import {
    COCKPIT_SNAPSHOT_CARD_IDS, COCKPIT_SOURCE_NAMES_BY_CARD_ID, CockpitClientEventType, CockpitClientState,
    CockpitSourcesCause,
} from './constants.js';
import {isCockpitGridDrawable} from './cockpitGrid.js';
import {COCKPIT_SOURCE_NAMES} from './cockpitProtocol.js';
import {isSameAsJson} from './jsonFields.js';
import {isFrozenRepaintDue} from './visibility.js';

/** What a cockpit client event does to the layer (cockpitLayerChange). */
export const CockpitLayerChange = Object.freeze({ADD: 'add', REMOVE: 'remove', REBUILD: 'rebuild', NONE: 'none'});

/**
 * When the cards are given what a cockpit client event brought (cockpitEventEffect):
 * - NOW: drawn at once;
 * - NEXT_TICK: on the next Sample, the fallback timeout already armed;
 * - NEXT_TICK_WITH_FALLBACK: on the next Sample, arming the one-shot fallback for a silent sampler;
 * - NEVER: the event changes nothing a card draws.
 */
export const CockpitApplyTiming = Object.freeze({
    NOW: 'now', NEXT_TICK: 'next-tick', NEXT_TICK_WITH_FALLBACK: 'next-tick-with-fallback', NEVER: 'never',
});

/** What an event that changes nothing a card draws touches. */
const NO_EFFECT = Object.freeze({timing: CockpitApplyTiming.NEVER, sourceNames: Object.freeze([])});

/**
 * The cockpit sources a card draws.
 *
 * @param {string} cardId - A card id; one the cockpit does not draw has none.
 * @returns {readonly string[]} Its sources, from COCKPIT_SOURCE_NAMES_BY_CARD_ID.
 */
function sourceNamesDrawnBy(cardId) {
    return COCKPIT_SOURCE_NAMES_BY_CARD_ID[cardId] ?? [];
}

/**
 * Says whether the cockpit's layer is drawn: while a layout is known (the one cached from the last enable,
 * or one the service sent; the service gone keeps it, so the grid stays) and the cockpit is not SKIPPED (not
 * configured). Otherwise the v2 card is drawn top right on the primary monitor, as without a cockpit.
 *
 * @param {object} cockpit - What the cockpit client knows.
 * @param {string} cockpit.clientState - Its CockpitClientState.
 * @param {object|null} cockpit.layout - Its layout (lib/cockpitProtocol.js parseLayout's shape), or null.
 * @returns {boolean} True while the layer is drawn.
 */
export function isCockpitLayerWanted({clientState, layout}) {
    return layout !== null && clientState !== CockpitClientState.SKIPPED;
}

/**
 * The layout the extension keeps across enables (as it keeps the last good clock label): the one the layer is drawn
 * from, so the next enable rebuilds the grid at once; none once the cockpit is SKIPPED, so a user who removed the
 * cockpit's config does not see the grid for a moment after each unlock; and none when it is the layout that failed to
 * build in this enable, so the next enable starts without it, draws the v2 card, and tries the layout the
 * service then sends once.
 *
 * @param {object} cockpit - What the cockpit client knows, and the extension.
 * @param {string} cockpit.clientState - The client's CockpitClientState.
 * @param {object|null} cockpit.layout - The client's layout, or null.
 * @param {object|null} cockpit.failedLayout - The layout the layer could not be built, rebuilt or placed with in this
 *     enable, or null.
 * @returns {object|null} The layout to seed the next client with, or null.
 */
export function cockpitLayoutToKeep({clientState, layout, failedLayout}) {
    return isLayoutToDraw({clientState, layout, failedLayout}) ? layout : null;
}

/**
 * Says whether a layout is one to draw: wanted (isCockpitLayerWanted) and not the one that failed to draw in this
 * enable, whatever its monitor's work area.
 *
 * @param {object} situation - The client and the extension.
 * @param {string} situation.clientState - The client's CockpitClientState.
 * @param {object|null} situation.layout - The client's layout, or null.
 * @param {object|null} situation.failedLayout - The layout that failed in this enable, or null.
 * @returns {boolean} True for a layout to draw.
 */
function isLayoutToDraw({clientState, layout, failedLayout}) {
    return isCockpitLayerWanted({clientState, layout}) && !isSameAsJson(layout, failedLayout);
}

/**
 * Says whether the client's layout is one to draw (wanted, and not the one that failed to draw in this enable): the
 * layouts a composition is computed for, and the cockpit's text measured for.
 *
 * @param {object} situation - The client and the extension.
 * @param {string} situation.clientState - The client's CockpitClientState.
 * @param {object|null} situation.layout - The client's layout, or null.
 * @param {object|null} situation.failedLayout - The layout that failed in this enable, or null.
 * @returns {boolean} True for a layout to draw.
 */
export function isCockpitLayoutToDraw({clientState, layout, failedLayout}) {
    return isLayoutToDraw({clientState, layout, failedLayout});
}

/**
 * What a cockpit client event, or a placement, does to the layer: removes it once it is not wanted, while the client
 * holds the layout that failed to draw in this enable (that one is not tried again until the client holds
 * another, and a layer drawn since from another layout goes when it comes back, so the v2 card is drawn top right, as
 * when it first failed, never the grid of a layout the client no longer holds), or while the grid does not fit its
 * monitor's work area (the v2 card top right, as with no layout); otherwise adds it if it is not shown,
 * rebuilds a shown layer's grid on a layout event (its cards kept, re-placed), and otherwise nothing.
 *
 * @param {object} situation - The layer, the client and the extension.
 * @param {boolean} situation.isLayerShown - The layer exists now.
 * @param {string} situation.clientState - The client's CockpitClientState.
 * @param {object|null} situation.layout - The client's layout, or null.
 * @param {boolean} situation.isLayoutEvent - The event is a layout event.
 * @param {object|null} situation.failedLayout - The layout the layer could not be built, rebuilt or placed with in
 *     this enable, or null.
 * @param {boolean} situation.isGridDrawable - The layout's grid may be drawn on the cockpit monitor's work area
 *     (isCockpitGridDrawableNow).
 * @returns {string} One of CockpitLayerChange's values.
 */
export function cockpitLayerChange({isLayerShown, clientState, layout, isLayoutEvent, failedLayout, isGridDrawable}) {
    const isLayerWanted = isLayoutToDraw({clientState, layout, failedLayout}) && isGridDrawable;
    if (!isLayerWanted)
        return isLayerShown ? CockpitLayerChange.REMOVE : CockpitLayerChange.NONE;
    if (!isLayerShown)
        return CockpitLayerChange.ADD;
    return isLayoutEvent ? CockpitLayerChange.REBUILD : CockpitLayerChange.NONE;
}

/**
 * Says whether the grid is held back by its work area: a layout would be drawn (wanted, and not the one
 * that failed in this enable) but the grid does not fit its monitor's work area, so the v2 card is drawn top right
 * instead. The extension writes one journal line as this becomes true.
 *
 * @param {object} situation - The client, the extension and the grid's fit.
 * @param {string} situation.clientState - The client's CockpitClientState.
 * @param {object|null} situation.layout - The client's layout, or null.
 * @param {object|null} situation.failedLayout - The layout that failed in this enable, or null.
 * @param {boolean} situation.isGridDrawable - The grid may be drawn on the cockpit monitor's work area.
 * @returns {boolean} True while the grid is held back by its work area alone.
 */
export function isCockpitGridHeldBack({clientState, layout, failedLayout, isGridDrawable}) {
    return isLayoutToDraw({clientState, layout, failedLayout}) && !isGridDrawable;
}

/**
 * Says whether the grid may be drawn on the cockpit monitor as the extension knows it now: when its work
 * area holds the layout's grid, the layout deciding with the work area (lib/cockpitGrid.js isCockpitGridDrawable: the
 * columns and rows it uses, each wide enough for the cards' content); with no monitor at all, since the layer is then
 * not placed and stays as it is; and while DisplayConfig's answer could still move it to another monitor
 * (lib/cockpitMonitor.js isCockpitMonitorChoiceSettled), so the layer is drawn on the fallback monitor until that
 * answer, asked for as the layer is decided, brings the placement that decides. The groups are read only in the
 * first case.
 *
 * @param {object} monitor - The cockpit monitor as chosen now, and the layout drawn on it.
 * @param {{width: number, height: number}|null} monitor.workArea - Its work area, or null with no monitor.
 * @param {Array<{columns: number, cards: string[]}>} monitor.groups - The layout's groups.
 * @param {boolean} monitor.isMonitorChoiceSettled - No DisplayConfig answer could move the grid to another monitor.
 * @returns {boolean} True when the grid may be drawn.
 */
export function isCockpitGridDrawableNow({workArea, groups, isMonitorChoiceSettled}) {
    return workArea === null || !isMonitorChoiceSettled || isCockpitGridDrawable(workArea, groups);
}

/**
 * Says whether a composition leaves the cockpit drawable where the extension is to draw it now: it draws the
 * cockpit, or there is none, which is how the extension says that there is no monitor at all, and so no work area to
 * compose on. The layer is then not placed and stays as it is.
 *
 * @param {{isDrawn: boolean}|null} composition - The composition for the cockpit monitor's work area
 *     (lib/cockpitComposition.js), or null with no monitor.
 * @returns {boolean} True when the composition does not keep the layer away.
 */
function isDrawableByComposition(composition) {
    return composition === null || composition.isDrawn === true;
}

/**
 * What a cockpit client event, or a placement, does to the layer, decided from the one composition that also places
 * it (lib/cockpitComposition.js, for the work area of the monitor chosen now):
 * - a layout that is not to be drawn (not wanted, or the one that failed to draw in this enable) removes a shown
 *   layer, whatever the composition;
 * - a composition that draws nothing, whatever its reason, keeps the layer away: removed while shown, never added,
 *   so the v2 card is drawn top right, as with no layout;
 * - otherwise the layer is added if it is not shown, rebuilt on a layout event, and else left as it is.
 *
 * The composition is for the monitor the rule picks now. While DisplayConfig's answer could still move the cockpit to
 * the monitor its layout names, that is the fallback monitor: the layer is drawn there if the cockpit fits, and the
 * answer then moves it. Nothing waits for the answer but the journal line (cockpitHeldBackLineStep).
 *
 * While the shell is starting up its panels are not yet in the work area, so no layer is added then: one added on
 * the larger work area could be taken away again a moment later. The first decision once the shell has started up
 * adds it. A layer already shown is decided as at any other time.
 *
 * @param {object} situation - The layer, the client, the extension and the composition.
 * @param {boolean} situation.isLayerShown - The layer exists now.
 * @param {string} situation.clientState - The client's CockpitClientState.
 * @param {object|null} situation.layout - The client's layout, or null.
 * @param {boolean} situation.isLayoutEvent - The event is a layout event.
 * @param {object|null} situation.failedLayout - The layout the layer could not be built, rebuilt or placed with in
 *     this enable, or null.
 * @param {{isDrawn: boolean}|null} situation.composition - The composition for the cockpit monitor's work area; null
 *     with no monitor at all, or no layout to compose.
 * @param {boolean} situation.isShellStartingUp - The shell has not finished starting up.
 * @returns {string} One of CockpitLayerChange's values.
 */
export function cockpitLayerChangeForComposition({
    isLayerShown, clientState, layout, isLayoutEvent, failedLayout, composition, isShellStartingUp,
}) {
    const isLayerWanted = isLayoutToDraw({clientState, layout, failedLayout}) && isDrawableByComposition(composition);
    if (!isLayerWanted)
        return isLayerShown ? CockpitLayerChange.REMOVE : CockpitLayerChange.NONE;
    if (!isLayerShown)
        return isShellStartingUp ? CockpitLayerChange.NONE : CockpitLayerChange.ADD;
    return isLayoutEvent ? CockpitLayerChange.REBUILD : CockpitLayerChange.NONE;
}

/**
 * Says whether the cockpit is held back by its work area: a layout would be drawn (wanted, and not the one that
 * failed in this enable) but its composition draws nothing there, so the v2 card is drawn top right instead. Not
 * with no monitor, when there is no composition; and not while the shell is starting up, when the work area is not
 * yet the one the cockpit will be judged on.
 *
 * @param {object} situation - The client, the extension and the composition.
 * @param {string} situation.clientState - The client's CockpitClientState.
 * @param {object|null} situation.layout - The client's layout, or null.
 * @param {object|null} situation.failedLayout - The layout that failed in this enable, or null.
 * @param {{isDrawn: boolean}|null} situation.composition - The composition for the cockpit monitor's work area, or
 *     null.
 * @param {boolean} situation.isShellStartingUp - The shell has not finished starting up.
 * @returns {boolean} True while the cockpit is held back by its work area alone.
 */
export function isCockpitHeldBack({clientState, layout, failedLayout, composition, isShellStartingUp}) {
    return isLayoutToDraw({clientState, layout, failedLayout}) && !isDrawableByComposition(composition) &&
        !isShellStartingUp;
}

/**
 * Whether the journal line for a held-back cockpit (lib/cockpitHeldBackLine.js) is to be written now, and whether it
 * then counts as written: once as the cockpit becomes held back, and not again while that lasts.
 *
 * The line waits for the monitor's choice to be settled (lib/cockpitMonitor.js isCockpitMonitorChoiceSettled): while
 * DisplayConfig's answer could still move the cockpit to the monitor its layout names, the monitor it is held back
 * on is only the fallback, and a line would name a monitor the layout does not mean. A read that failed counts as
 * settled, on the fallback: no answer is then coming. A cockpit no longer held back forgets the line, so the next
 * time writes it again.
 *
 * @param {object} situation - The cockpit, the monitor's choice and the line.
 * @param {boolean} situation.isHeldBack - The cockpit is held back by its work area now (isCockpitHeldBack).
 * @param {boolean} situation.isMonitorChoiceSettled - No DisplayConfig answer could move the cockpit to another
 *     monitor.
 * @param {boolean} situation.hasDisplayConfigReadFailed - The last DisplayConfig read failed, and none was asked
 *     since.
 * @param {boolean} situation.isLineWritten - The line was written since the cockpit became held back.
 * @returns {{isLineToWrite: boolean, isLineWritten: boolean}} Whether to write the line now, and whether it counts
 *     as written from now on.
 */
export function cockpitHeldBackLineStep({
    isHeldBack, isMonitorChoiceSettled, hasDisplayConfigReadFailed, isLineWritten,
}) {
    if (!isHeldBack)
        return {isLineToWrite: false, isLineWritten: false};
    const isChoiceFinal = isMonitorChoiceSettled || hasDisplayConfigReadFailed;
    const isLineToWrite = isChoiceFinal && !isLineWritten;
    return {isLineToWrite, isLineWritten: isLineWritten || isLineToWrite};
}

/**
 * The journal line for a cockpit client event that says the layout could not be read: a layout event with a config
 * error and no layout (cockpit.json missing or not valid, a half-typed save too), after which the grid goes and the
 * v2 card is drawn top right. The error is the service's config parser's, which names the field and passes any value
 * of the file through the display-name guard (lib/cockpitConfig.js), or 'missing', so it is safe to print.
 *
 * @param {object} event - The client's event: {type, names, cause}, {type, state} or {type, layout, configError}.
 * @returns {string|null} The line, without the logger's prefix; null for any other event.
 */
export function cockpitConfigErrorLine(event) {
    const isUnreadableLayout = event.type === CockpitClientEventType.LAYOUT && event.layout === null &&
        typeof event.configError === 'string';
    if (!isUnreadableLayout)
        return null;
    return `could not read the cockpit layout (${event.configError}), so the card is drawn top right`;
}

/**
 * Says whether the v2 card is held hidden: the layer is shown. Its monitor tile draws the machine where the layout
 * names a system card, and nothing does where it names none; either way the v2 card is drawn nowhere (out of the
 * background group), is kept frozen, and no cover check counts it. Top right with no layer, it is not.
 *
 * @param {object} layer - The layer.
 * @param {boolean} layer.isCockpitLayerShown - The layer exists now.
 * @returns {boolean} True while the v2 card is held hidden.
 */
export function isPulseCardHeldHidden({isCockpitLayerShown}) {
    return isCockpitLayerShown;
}

/** What every caption plate's id begins with among the layer's parts; no card id begins so. */
export const COCKPIT_PLATE_ID_PREFIX = 'plate:';

/**
 * A caption plate's id among the layer's parts, beside its tiles' card ids: by its group's place in the layout, so
 * a plate rebuilt for a layout that keeps its group's place keeps its id.
 *
 * @param {number} groupIndex - The group's place in the layout's groups.
 * @returns {string} `plate:<groupIndex>`.
 */
export function cockpitPlateId(groupIndex) {
    return `${COCKPIT_PLATE_ID_PREFIX}${groupIndex}`;
}

/**
 * Says whether a caption plate is frozen with its group: the group draws a tile, and every tile of it is frozen.
 * A plate stands above its group's first tile, and the cover check judges the tiles alone, so a plate is dimmed
 * with its whole group and shown as soon as one of its tiles is.
 *
 * @param {object} group - The plate's group and the layer's frozen parts.
 * @param {readonly string[]} group.groupCardIds - The cards the plate's group draws.
 * @param {Set<string>|readonly string[]} group.frozenCardIds - The ids of the tiles frozen now.
 * @returns {boolean} True while the plate is frozen.
 */
export function isPlateFrozenWithItsGroup({groupCardIds, frozenCardIds}) {
    const frozenIds = new Set(frozenCardIds);
    return groupCardIds.length > 0 && groupCardIds.every(cardId => frozenIds.has(cardId));
}

/**
 * Whether the sessions' first answer after an enable is a moment now, and whether it is still awaited
 * (lib/keptCockpitComposition.js SessionsColumnCountMoment.UNLOCK). An enable that draws the layer from the layout
 * kept across enables draws it before any answer of the service, with the count of Sessions' columns it had; the
 * first time the sessions are known after it, the count may change, once.
 *
 * @param {object} situation - The enable, the layer and the sessions.
 * @param {boolean} situation.isFirstAnswerAwaited - The enable drew the layer before any answer, and the sessions
 *     have not been known since.
 * @param {boolean} situation.isCockpitLayerShown - The layer exists now.
 * @param {boolean} situation.areSessionsKnown - The sessions are known now.
 * @returns {{isMoment: boolean, isFirstAnswerAwaited: boolean}} Whether the count is to be decided now, and whether
 *     the answer is awaited from now on: not once the sessions are known, whether or not a layer is shown (one added
 *     later is laid out, which is a moment of its own).
 */
export function sessionsFirstAnswerStep({isFirstAnswerAwaited, isCockpitLayerShown, areSessionsKnown}) {
    const isAnswered = isFirstAnswerAwaited && areSessionsKnown;
    return {isMoment: isAnswered && isCockpitLayerShown, isFirstAnswerAwaited: isFirstAnswerAwaited && !isAnswered};
}

/**
 * Which surfaces the cover leaves seen: a cockpit card (the layer shown, a card of it visible), which the cockpit's
 * watch and the layer's seen mark follow (the subscription is held whatever is seen); and a card that draws the
 * sampler's snapshot (the system or apps cell, or with no layer the v2 card top right, checked under the system
 * card's id), which the detail watch follows.
 *
 * @param {object} cover - The layer and the cover.
 * @param {boolean} cover.isCockpitLayerShown - The layer exists now.
 * @param {string[]} cover.visibleCardIds - The drawn cards the cover check found visible.
 * @returns {{isAnyCockpitCardVisible: boolean, isSnapshotCardVisible: boolean}} The two answers.
 */
export function cockpitSurfacesSeen({isCockpitLayerShown, visibleCardIds}) {
    return {
        isAnyCockpitCardVisible: isCockpitLayerShown && visibleCardIds.length > 0,
        isSnapshotCardVisible: visibleCardIds.some(cardId => COCKPIT_SNAPSHOT_CARD_IDS.includes(cardId)),
    };
}

/**
 * Says whether the cockpit is wholly unseen: no layer, the overview showing (it hides the layer), or no part of the
 * layer found visible by the cover check. It judges whatever ids it is handed, of either kind of part.
 *
 * @param {object} cover - The layer, the cover and the overview.
 * @param {boolean} cover.isCockpitLayerShown - The layer exists now.
 * @param {string[]} cover.visiblePartIds - The layer's parts the cover check found visible.
 * @param {boolean} cover.isOverviewVisible - The overview is showing.
 * @returns {boolean} True while nothing of the cockpit can be seen.
 */
export function isCockpitWhollyUnseen({isCockpitLayerShown, visiblePartIds, isOverviewVisible}) {
    return !isCockpitLayerShown || isOverviewVisible || visiblePartIds.length === 0;
}

/**
 * Says whether the cockpit has come back from being wholly unseen (isCockpitWhollyUnseen) between two cover checks:
 * a part found visible where the last check found none, or the overview closed over a visible part. Nobody was
 * looking at it meanwhile, so it is one of the moments the count of Sessions' columns may change at
 * (lib/keptCockpitComposition.js SessionsColumnCountMoment). A layer just added is no return: it is laid out, which
 * is a moment of its own. Nor is the overview closing over parts that are all covered.
 *
 * @param {object} checks - The two checks, each isCockpitWhollyUnseen's inputs.
 * @param {{isCockpitLayerShown: boolean, visiblePartIds: string[], isOverviewVisible: boolean}} checks.before - The
 *     last check.
 * @param {{isCockpitLayerShown: boolean, visiblePartIds: string[], isOverviewVisible: boolean}} checks.now - This one.
 * @returns {boolean} True when the layer was shown at both, was wholly unseen at the last and is not now.
 */
export function cockpitReturnsFromWhollyUnseen({before, now}) {
    const isLayerShownAtBoth = before.isCockpitLayerShown && now.isCockpitLayerShown;
    return isLayerShownAtBoth && isCockpitWhollyUnseen(before) && !isCockpitWhollyUnseen(now);
}

/**
 * When the cards wait for something drawn later: on the next Sample, arming the fallback timeout unless it is armed.
 *
 * @param {boolean} isFallbackArmed - The fallback timeout is armed.
 * @returns {string} CockpitApplyTiming.NEXT_TICK or NEXT_TICK_WITH_FALLBACK.
 */
function nextTickTiming(isFallbackArmed) {
    return isFallbackArmed ? CockpitApplyTiming.NEXT_TICK : CockpitApplyTiming.NEXT_TICK_WITH_FALLBACK;
}

/**
 * What a cockpit client event changes in what the cards draw, and when:
 * - a sources event's sources: drawn at once when a read the client asked for of itself brought them (the read a reveal
 *   or an owner's appearance makes: a revealed card must not show what it knew when it was covered); on the next
 *   Sample when a Changed or a pull brought them (one tick, one frame), with the fallback for a silent sampler;
 * - a state event touches every source: VANISHED (every card then says "no data since") on the next Sample, LIVE (a
 *   service back, whose read follows) at once, STARTING and SKIPPED nothing (SKIPPED removes the layer);
 * - a layout event draws nothing here: the layer is rebuilt from it and draws every card.
 *
 * @param {object} situation - The event and the fallback.
 * @param {object} situation.event - The event: {type, names, cause}, {type, state} or {type, layout, configError}.
 * @param {boolean} situation.isFallbackArmed - The fallback timeout is armed.
 * @returns {{timing: string, sourceNames: string[]}} A CockpitApplyTiming and the sources it touches.
 */
export function cockpitEventEffect({event, isFallbackArmed}) {
    if (event.type === CockpitClientEventType.SOURCES) {
        const isRead = event.cause === CockpitSourcesCause.READ;
        const timing = isRead ? CockpitApplyTiming.NOW : nextTickTiming(isFallbackArmed);
        return {timing, sourceNames: event.names};
    }
    if (event.type !== CockpitClientEventType.STATE)
        return NO_EFFECT;
    if (event.state === CockpitClientState.VANISHED)
        return {timing: nextTickTiming(isFallbackArmed), sourceNames: COCKPIT_SOURCE_NAMES};
    if (event.state === CockpitClientState.LIVE)
        return {timing: CockpitApplyTiming.NOW, sourceNames: COCKPIT_SOURCE_NAMES};
    return NO_EFFECT;
}

/**
 * The drawn cards that draw any of some sources, in drawn order: the cards a sources event redraws.
 *
 * @param {object} selection - The cards and the sources.
 * @param {string[]} selection.drawnCardIds - The card ids the layer draws.
 * @param {string[]} selection.sourceNames - The sources.
 * @returns {string[]} The card ids.
 */
export function cockpitCardIdsDrawing({drawnCardIds, sourceNames}) {
    return drawnCardIds.filter(cardId =>
        sourceNamesDrawnBy(cardId).some(sourceName => sourceNames.includes(sourceName)));
}

/**
 * What a data card draws: "no data since" the oldest stamp of its sources while the service is gone (the grid stays,
 * every data card says when it last had data) or while any of its sources is stale; with no stamp for one of them, a
 * plain "no data". Otherwise it draws its sources.
 *
 * @param {object} reading - The client and the card's sources.
 * @param {string} reading.clientState - The client's CockpitClientState.
 * @param {Array<{sampledAtUsec: number|null, isStale: boolean}>} reading.sources - Each source the card draws: its
 *     stamp, and whether the client judges it stale (sourceFreshness).
 * @returns {{isNoData: boolean, noDataSinceUsec: number|null}} Whether it draws no data, and since which wall-clock
 *     stamp (null for a plain "no data", and when it draws its sources).
 */
export function cockpitDataCardDrawing({clientState, sources}) {
    const isNoData = clientState === CockpitClientState.VANISHED || sources.some(source => source.isStale);
    if (!isNoData)
        return {isNoData: false, noDataSinceUsec: null};
    const stamps = sources.map(source => source.sampledAtUsec);
    const noDataSinceUsec = stamps.includes(null) || stamps.length === 0 ? null : Math.min(...stamps);
    return {isNoData: true, noDataSinceUsec};
}

/**
 * The sources a seen surface's Sample pulls on suspicion (pullIfSuspicious): every cockpit source a drawn card draws,
 * in COCKPIT_SOURCE_NAMES's order. A surface that is not seen takes no Sample (cockpitSourceDrawing.js
 * CockpitSourcePacing), so nothing is pulled while nothing of the cockpit can be seen.
 *
 * @param {object} situation - The cards.
 * @param {string[]} situation.drawnCardIds - The card ids the surface draws.
 * @returns {string[]} The source names to ask pullIfSuspicious about.
 */
export function cockpitSourceNamesToPull({drawnCardIds}) {
    const drawnSourceNames = new Set(drawnCardIds.flatMap(cardId => sourceNamesDrawnBy(cardId)));
    return COCKPIT_SOURCE_NAMES.filter(sourceName => drawnSourceNames.has(sourceName));
}

/**
 * The frozen cards whose dimmed repaint is due: FROZEN_REPAINT_INTERVAL_SECONDS after each one's last
 * paint (lib/visibility.js isFrozenRepaintDue). A card that draws the sampler's snapshot is repainted from the pulse
 * client's latest; a card that draws cockpit sources only while something of the cockpit is seen, since while nothing
 * is the layer holds what the service sends, so nothing it draws changed since the freeze.
 *
 * @param {object} situation - The frozen cards, the clock and whether the cockpit is seen.
 * @param {Object<string, number>} situation.frozenPaintedAtUsecByCardId - Each frozen card's last paint, monotonic µs.
 * @param {number} situation.nowUsec - Now, monotonic µs.
 * @param {boolean} situation.isCockpitSeen - A card of the cockpit can be seen, or the dropdown is open.
 * @returns {string[]} The ids of the cards to repaint, in the object's order.
 */
export function frozenCardsDueRepaint({frozenPaintedAtUsecByCardId, nowUsec, isCockpitSeen}) {
    return Object.entries(frozenPaintedAtUsecByCardId)
        .filter(([cardId, lastFrozenPaintAtUsec]) => {
            const isRepaintable = isCockpitSeen || sourceNamesDrawnBy(cardId).length === 0;
            return isRepaintable && isFrozenRepaintDue({lastFrozenPaintAtUsec, nowUsec});
        })
        .map(([cardId]) => cardId);
}

/**
 * Says whether the top-bar dropdown shows its Sessions tile: once the cockpit has answered, LIVE or
 * VANISHED (the service gone: the tile then says when it last had data). Never while STARTING, before any answer, nor
 * SKIPPED, with no cockpit configured, so a user without the cockpit sees v2's dropdown unchanged.
 *
 * @param {string} clientState - The cockpit client's CockpitClientState.
 * @returns {boolean} True while the sessions item is shown.
 */
export function isDropdownSessionsItemShown(clientState) {
    return clientState === CockpitClientState.LIVE || clientState === CockpitClientState.VANISHED;
}
