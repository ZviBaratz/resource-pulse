// The pure decisions behind the desktop cards' covered check (extension.js): which windows can cover a card, whether
// the windows over it together hide all of it and which ones are over it, each drawn card on its own (the v2 card top
// right, or each tile of the cockpit's layer), how the windows it follows change, on which Sample covered cards are
// checked again (the backstop), when the fallback timeout runs (only while every card is covered and the service is
// silent), and when a frozen card is repainted. The cards sit above the wallpaper and below every window, so windows
// hide them most of the day; while they do, the extension freezes the card (dimmed, repainted only every
// FROZEN_REPAINT_INTERVAL_SECONDS) and releases the watches nothing seen needs.
//
// Rectangles are {x, y, width, height} in stage (logical) pixels: a window's frame rect and the card's placed position
// both are, under fractional scaling too, so they are compared directly. Pure: no Shell, St, Clutter or Meta import,
// so it runs under plain gjs.
import {COVER_BACKSTOP_TICKS, FROZEN_REPAINT_INTERVAL_SECONDS} from './constants.js';

const USEC_PER_SECOND = 1_000_000;
const FROZEN_REPAINT_INTERVAL_USEC = FROZEN_REPAINT_INTERVAL_SECONDS * USEC_PER_SECOND;

/**
 * @typedef {object} Rect
 * @property {number} x - Left edge.
 * @property {number} y - Top edge.
 * @property {number} width - Width; zero or less is no area.
 * @property {number} height - Height; zero or less is no area.
 */

/**
 * Says whether a rectangle has any area.
 *
 * @param {Rect} rect - The rectangle.
 * @returns {boolean} True when it is wider and taller than zero.
 */
function hasArea(rect) {
    return rect.width > 0 && rect.height > 0;
}

/**
 * Says whether two rectangles share some area. Rectangles that only touch, along an edge or at a corner, do not, and
 * neither does one with no area.
 *
 * @param {Rect} firstRect - One rectangle (a window's frame).
 * @param {Rect} secondRect - The other (the primary monitor).
 * @returns {boolean} True when they overlap.
 */
export function doRectsOverlap(firstRect, secondRect) {
    if (!hasArea(firstRect) || !hasArea(secondRect))
        return false;
    const isOverlappingHorizontally = firstRect.x < secondRect.x + secondRect.width &&
        secondRect.x < firstRect.x + firstRect.width;
    const isOverlappingVertically = firstRect.y < secondRect.y + secondRect.height &&
        secondRect.y < firstRect.y + firstRect.height;
    return isOverlappingHorizontally && isOverlappingVertically;
}

/**
 * Which rectangles share area with a card: the windows over it, whether or not one alone contains it. While the card
 * is covered the extension follows them (their moves, resizes, workspace changes and closing), since a move of any of
 * them can open part of it. A window that only touches the card is not over it, and a card with no area yet (not
 * sized) has none.
 *
 * @param {object} layout - The card and the windows.
 * @param {Rect} layout.rect - The card.
 * @param {Rect[]} layout.windowRects - The frames of the windows that can cover it (canWindowCoverCard).
 * @returns {number[]} The indexes in windowRects of those over the card, in order.
 */
export function indexesOfRectsOverlappingRect({rect, windowRects}) {
    return windowRects.flatMap((windowRect, windowIndex) => (doRectsOverlap(windowRect, rect) ? [windowIndex] : []));
}

/**
 * What a window leaves open of one part of a card: the part less the window, as at most four rectangles inside the
 * part, each kept only if it has area: the band above the window and the band below it, each the part's full width,
 * and between them what lies left and right of it.
 *
 * @param {Rect} partRect - A part of the card still open; the window overlaps it.
 * @param {Rect} windowRect - The window.
 * @returns {Rect[]} What stays open of the part.
 */
function partLessWindow(partRect, windowRect) {
    const partRight = partRect.x + partRect.width;
    const partBottom = partRect.y + partRect.height;
    const windowRight = windowRect.x + windowRect.width;
    const windowBottom = windowRect.y + windowRect.height;
    const middleTop = Math.max(partRect.y, windowRect.y);
    const middleBottom = Math.min(partBottom, windowBottom);
    const middleHeight = middleBottom - middleTop;
    const pieces = [
        {x: partRect.x, y: partRect.y, width: partRect.width, height: windowRect.y - partRect.y},
        {x: partRect.x, y: windowBottom, width: partRect.width, height: partBottom - windowBottom},
        {x: partRect.x, y: middleTop, width: windowRect.x - partRect.x, height: middleHeight},
        {x: windowRight, y: middleTop, width: partRight - windowRight, height: middleHeight},
    ];
    return pieces.filter(hasArea);
}

/**
 * The parts of a card no window hides: the card cut by each window in turn, every part it overlaps replaced by what
 * it leaves open (partLessWindow). Only comparisons and differences of edges, no sum of areas and no tolerance, so a
 * card at fractional stage pixels is judged exactly, and any area left open, however thin, is a part: the safe
 * direction, which would rather paint a card nobody sees than freeze one somebody can. It stops as soon as nothing is
 * left. The stacking order plays no part: the cards lie below every window. A card with no area has no part.
 *
 * @param {Rect} cardRect - The card.
 * @param {Rect[]} windowRects - The frames of the windows that can cover it (canWindowCoverCard).
 * @returns {Rect[]} The parts left open, in no promised order; none when the windows together hide the card.
 */
export function uncoveredPartsOfRect(cardRect, windowRects) {
    let openParts = hasArea(cardRect) ? [cardRect] : [];
    for (const windowRect of windowRects) {
        if (openParts.length === 0)
            break;
        openParts = openParts.flatMap(partRect =>
            (doRectsOverlap(partRect, windowRect) ? partLessWindow(partRect, windowRect) : [partRect]));
    }
    return openParts;
}

/**
 * Says whether the card is fully covered: the windows over it together hide all of it, edges included
 * (uncoveredPartsOfRect leaves nothing), whether one window does or several between them, such as two tiled side by
 * side. Any part left open, however thin, counts as visible: the safe direction. A card with no area yet (not sized)
 * is never covered.
 *
 * @param {Rect} cardRect - The card.
 * @param {Rect[]} windowRects - The frames of the windows that can cover it (canWindowCoverCard).
 * @returns {boolean} True when they leave no part of it open.
 */
export function isRectFullyCovered(cardRect, windowRects) {
    return hasArea(cardRect) && uncoveredPartsOfRect(cardRect, windowRects).length === 0;
}

/**
 * How the windows the extension follows must change for a new covering set: follow those it does not hold yet,
 * release those that no longer cover the card, and touch none of the rest, so a cover check that finds the same
 * windows connects and disconnects nothing. Windows are compared by identity (the extension's are Meta.Window
 * objects; anything works here).
 *
 * @param {object} windows - The windows held and the ones covering the card now.
 * @param {object[]} windows.heldWindows - The windows followed now.
 * @param {object[]} windows.coveringWindows - The windows that cover the card now.
 * @returns {{windowsToFollow: object[], windowsToRelease: object[]}} The windows to connect to and to disconnect
 *     from.
 */
export function coveringWindowChanges({heldWindows, coveringWindows}) {
    const heldWindowSet = new Set(heldWindows);
    const coveringWindowSet = new Set(coveringWindows);
    return {
        windowsToFollow: [...coveringWindowSet].filter(coveringWindow => !heldWindowSet.has(coveringWindow)),
        windowsToRelease: [...heldWindowSet].filter(heldWindow => !coveringWindowSet.has(heldWindow)),
    };
}

/**
 * Says whether a Sample must check the cover at once (the cover backstop). A visible card is checked on every Sample,
 * so a window moved over it from the keyboard, which no signal reports, is seen within a tick. A covered card is
 * checked on its windows' signals instead, and by a Sample only once COVER_BACKSTOP_TICKS have passed since its last
 * check: a backstop for what no signal reports.
 *
 * @param {object} state - The cover and the count.
 * @param {boolean} state.isCovered - The card is covered now.
 * @param {number} state.ticksSinceCoverCheck - Samples (history notifications) since the cover was last checked,
 *     this one included.
 * @returns {boolean} True when this Sample must check the cover.
 */
export function isCoverBackstopDue({isCovered, ticksSinceCoverCheck}) {
    return !isCovered || ticksSinceCoverCheck >= COVER_BACKSTOP_TICKS;
}

/** What the cover fallback timeout must do (coverFallbackTimerChange). */
export const CoverFallbackTimerChange = Object.freeze({START: 'start', STOP: 'stop', NONE: 'none'});

/**
 * Says whether a window's state lets it cover a card: an ordinary window or a dialog (so never ding's desktop
 * window, which spans the whole screen, nor a dock or a popup), not minimized, showing (not hidden by "show desktop"),
 * and on the active workspace or on all of them. Only such a window's frame is read, and it counts when that frame
 * overlaps the monitor the cards are on (doRectsOverlap).
 *
 * @param {object} windowState - What the Shell glue read from the window.
 * @param {boolean} windowState.isNormalOrDialog - Its type is Meta.WindowType.NORMAL or DIALOG.
 * @param {boolean} windowState.isMinimized - It is minimized.
 * @param {boolean} windowState.isShowing - It shows on its workspace (showing_on_its_workspace()).
 * @param {boolean} windowState.isOnActiveWorkspace - It is on the active workspace, or on every workspace.
 * @returns {boolean} True when it can cover the card.
 */
export function canWindowCoverCard({isNormalOrDialog, isMinimized, isShowing, isOnActiveWorkspace}) {
    return Boolean(isNormalOrDialog && !isMinimized && isShowing && isOnActiveWorkspace);
}

/**
 * What the cover fallback timeout must do. A covered card is checked again by its windows' signals and by the
 * Samples' backstop (isCoverBackstopDue), but with the service silent no Sample comes, so the timeout runs exactly
 * while the card is covered and the service is not live: the stall watchdog's no data starts it, and the next Sample
 * (live again) or the reveal stops it. It never runs while Samples flow.
 *
 * @param {object} state - The cover, the service and the timeout.
 * @param {boolean} state.isCovered - The card is covered now.
 * @param {boolean} state.isServiceLive - The client is drawing the service's Samples (PulseClient isLive).
 * @param {boolean} state.isTimerRunning - The timeout is running.
 * @returns {string} CoverFallbackTimerChange.START when covered, not live and not running; STOP when running and the
 *     card is visible or the service live; else NONE.
 */
export function coverFallbackTimerChange({isCovered, isServiceLive, isTimerRunning}) {
    const isTimerWanted = isCovered && !isServiceLive;
    if (isTimerWanted && !isTimerRunning)
        return CoverFallbackTimerChange.START;
    if (!isTimerWanted && isTimerRunning)
        return CoverFallbackTimerChange.STOP;
    return CoverFallbackTimerChange.NONE;
}

/**
 * Says whether the frozen card must be repainted now: FROZEN_REPAINT_INTERVAL_SECONDS have passed since it was last
 * painted while frozen, by the freeze itself or by the previous frozen repaint. Asked on every Sample while the card is
 * covered, and by the fallback timeout while the service is silent. A card misjudged as covered then shows the
 * client's latest numbers, dimmed, at most that old, never stale ones silently.
 *
 * @param {object} times - Monotonic clock readings, in microseconds.
 * @param {number} times.lastFrozenPaintAtUsec - When the frozen card was last painted.
 * @param {number} times.nowUsec - Now.
 * @returns {boolean} True from FROZEN_REPAINT_INTERVAL_SECONDS after that paint on, never before.
 */
export function isFrozenRepaintDue({lastFrozenPaintAtUsec, nowUsec}) {
    return nowUsec - lastFrozenPaintAtUsec >= FROZEN_REPAINT_INTERVAL_USEC;
}

/**
 * Says whether a card is covered: a fullscreen window fills the monitor the card is on, or the windows over the card
 * together hide all of it (isRectFullyCovered).
 *
 * @param {object} surroundings - What the Shell glue read.
 * @param {boolean} surroundings.isMonitorInFullscreen - The card's monitor (the primary one for the v2 card, the
 *     cockpit monitor for the cockpit's cards) is fullscreen.
 * @param {Rect} surroundings.cardRect - The card.
 * @param {Rect[]} surroundings.windowRects - The frames of the windows that can cover it.
 * @returns {boolean} True when covered.
 */
export function isCardCovered({isMonitorInFullscreen, cardRect, windowRects}) {
    return isMonitorInFullscreen === true || isRectFullyCovered(cardRect, windowRects);
}

/**
 * Checks every drawn card on its own against the same monitor and windows (isCardCovered), and finds the windows to
 * follow: those over any covered card (indexesOfRectsOverlappingRect), once each, since a move of any of them can
 * open part of it. A window over a visible card only is not followed: a visible card is checked on every tick.
 * "Covered", for the backstop and the fallback timeout, means every drawn card is covered, which no card drawn (a
 * layout naming none this release knows) counts as: nothing is then checked on every tick, and no watch is held for
 * it.
 *
 * @param {object} surroundings - What the Shell glue read.
 * @param {Array<{cardId: string, rect: Rect}>} surroundings.cards - Each drawn card and its rectangle.
 * @param {boolean} surroundings.isMonitorInFullscreen - The cards' monitor is fullscreen.
 * @param {Rect[]} surroundings.windowRects - The frames of the windows that can cover a card on that monitor.
 * @returns {{isEveryCardCovered: boolean, coveredCardIds: string[], visibleCardIds: string[],
 *     coveringWindowIndexes: number[]}} The cover of each card, in the cards' order, and the indexes in windowRects of
 *     the windows over any covered card, ascending.
 */
export function cardsCover({cards, isMonitorInFullscreen, windowRects}) {
    const coveredCardIds = [];
    const visibleCardIds = [];
    const coveringWindowIndexSet = new Set();
    for (const {cardId, rect: cardRect} of cards) {
        const isCovered = isCardCovered({isMonitorInFullscreen, cardRect, windowRects});
        (isCovered ? coveredCardIds : visibleCardIds).push(cardId);
        if (!isCovered)
            continue;
        for (const windowIndex of indexesOfRectsOverlappingRect({rect: cardRect, windowRects}))
            coveringWindowIndexSet.add(windowIndex);
    }
    return {
        isEveryCardCovered: visibleCardIds.length === 0,
        coveredCardIds,
        visibleCardIds,
        coveringWindowIndexes: [...coveringWindowIndexSet].sort((firstIndex, secondIndex) => firstIndex - secondIndex),
    };
}

/**
 * When each frozen card was last painted, after a cover check: a card covered now that had no stamp was frozen just
 * now, which paints it, so it is stamped now; one covered before keeps its stamp (the frozen repaint counts from it);
 * a card no longer covered has none (its reveal repainted it).
 *
 * @param {object} cover - The stamps and the cover.
 * @param {Object<string, number>} cover.stampsByCardId - Each frozen card's last paint (monotonic µs) before it.
 * @param {string[]} cover.coveredCardIds - The cards covered now.
 * @param {number} cover.nowUsec - Now, monotonic µs.
 * @returns {Object<string, number>} The stamps after the check, one per covered card.
 */
export function frozenPaintStamps({stampsByCardId, coveredCardIds, nowUsec}) {
    return Object.fromEntries(coveredCardIds.map(cardId => [cardId, stampsByCardId[cardId] ?? nowUsec]));
}
