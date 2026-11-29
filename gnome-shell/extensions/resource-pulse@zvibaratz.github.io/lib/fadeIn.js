// What fades in as it starts needing you, and what shows at once: the one fade the cockpit draws, in three places.
// The top bar's mark is lib/markFace.js's; a caption plate's "Waiting on you" cell and the Sessions tile's waiting
// bay are waitingLightingOf's. Each fades once, over FADE_IN_DURATION_MS, by St's own cross-fade of a style change
// (the stylesheet's transition-duration), so nothing in the shell runs a timer for it.
//
// - A fade is the move from showing nothing that waits on you to showing something that does: an unlit "Waiting on
//   you" filled, and no waiting bay to one. Everything else shows at once: a new count, a row joining a bay already
//   drawn, anything going dark.
// - It fades only in a live draw: an update drawn as it comes, its part mapped and unfrozen. A part drawn at a reveal,
//   at its mapping, by a frozen repaint or at a placement shows what it draws at once, since it was not on screen as
//   it changed, or did not change.
// - And only where the change may fade: never as a part draws the first state given it since it was built, which
//   comes with an enable or the cockpit's first answer, so what waited before a lock shows again at once at the
//   unlock (lib/markFace.js mayMarkFade for the plates; the Sessions tile's own first state for its bay).
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.

/** How a part changes as what waits on you changes (waitingLightingOf, lib/markFace.js markLightingOf). */
export const FadeLighting = Object.freeze({
    /** Shown unlit, then lit: St cross-fades it in over FADE_IN_DURATION_MS. */
    FADE_IN: 'fade-in',
    /** Lit with no earlier style to fade from, or by a style with no duration: St shows it at once. */
    AT_ONCE: 'at-once',
    /** Unlit at once: nothing going dark fades. */
    DARK: 'dark',
    /** As it was. */
    UNCHANGED: 'unchanged',
});

/** How long a part takes to fade in, in ms: the transition-duration St reads from the stylesheet's fading class. */
export const FADE_IN_DURATION_MS = 200;

/** A plate's cell, a waiting row's amber edge or its age cell lighting: the stylesheet gives it FADE_IN_DURATION_MS. */
export const WAITING_FADE_IN_STYLE_CLASS = 'rp-waiting-fade-in';
/** A waiting row's amber edge or age cell shown but not yet lit: transparent, so its fade has a style to start from. */
export const WAITING_BEFORE_FADE_STYLE_CLASS = 'rp-waiting-before-fade';

/**
 * How a part that shows what waits on you changes: a plate's "Waiting on you" cell (filled while a session waits), or
 * the Sessions tile's waiting bay (drawn while it lists one). It fades in as it starts showing it, in a live draw of a
 * change that may fade; it is lit at once as it starts showing it otherwise; it goes dark at once as it stops; and it
 * is unchanged while it keeps either state, a new count or a row joining the bay included.
 *
 * @param {object} change - The part's change, and how it is drawn.
 * @param {boolean} change.wasWaitingShown - The part shows that somebody waits on you now.
 * @param {boolean} change.isWaitingShown - It shows it after this draw.
 * @param {boolean} change.mayFade - The change may fade: false where it comes with a first state (lib/markFace.js
 *     mayMarkFade for a plate; for the bay, the first state given the Sessions tile since it was built).
 * @param {boolean} change.isLiveDraw - The draw is an update drawn as it comes, the part mapped and unfrozen; false
 *     for a reveal, a mapping, a frozen repaint or a placement.
 * @returns {string} A FadeLighting.
 */
export function waitingLightingOf({wasWaitingShown, isWaitingShown, mayFade, isLiveDraw}) {
    if (wasWaitingShown === isWaitingShown)
        return FadeLighting.UNCHANGED;
    if (!isWaitingShown)
        return FadeLighting.DARK;
    const isFading = mayFade === true && isLiveDraw === true;
    return isFading ? FadeLighting.FADE_IN : FadeLighting.AT_ONCE;
}
