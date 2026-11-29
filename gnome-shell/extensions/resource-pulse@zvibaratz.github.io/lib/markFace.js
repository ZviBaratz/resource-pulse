// What the top bar's mark shows: an amber disc with the waiting count while a session waits on you, else an amber
// ring while any other caption is lit, else nothing. The disc says how many; the ring says look; the dropdown and the
// hover label say at what, with the true count.
//
// - The count is drawn as it is up to DISC_COUNT_LIMIT; from there the disc says DISC_COUNT_LIMIT, since 16 px holds
//   two digits at most. From TWO_DIGIT_COUNT its words are a size smaller.
// - With the cockpit service gone the count is no longer known (lib/cockpitCaptions.js gives none), so the disc gives
//   way to the ring, which the Stale captions light.
// - A mark that starts needing you fades in over FADE_IN_DURATION_MS, once: nothing, or the ring, becoming the disc,
//   and nothing becoming the ring (markLightingOf). Nothing else fades: the disc giving way to the ring (whose caption
//   was lit under it), a mark going dark and a new count are at once. The fade is St's own cross-fade of a style
//   change (the stylesheet's transition-duration), so nothing here or in the shell runs a timer for it.
// - Nothing fades as the mark is first drawn after an enable, which is a reveal (mayMarkFade): a change that comes
//   with a half of the captions giving its first state since the enable, or from a half that has given none, shows
//   at once. The error goes the safe way: a real lighting that arrives with a half's first state is at once, never a
//   late fade.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.

/** What the mark shows. */
export const MarkKind = Object.freeze({
    NONE: 'none',
    RING: 'ring',
    DISC: 'disc',
});

/** The most the disc says: two digits. */
export const DISC_COUNT_LIMIT = 99;
/** The least count whose words are two digits, and a size smaller. */
export const TWO_DIGIT_COUNT = 10;

/**
 * @typedef {object} MarkFace
 * @property {string} kind - A MarkKind.
 * @property {string} countText - The disc's words; '' unless the disc shows.
 * @property {boolean} isTwoDigitCount - The disc's words are two digits, and take the smaller size.
 */

/** Nothing shown, and the ring: one frozen face each, so an unchanged mark always gives the same one. */
const NO_MARK = Object.freeze({kind: MarkKind.NONE, countText: '', isTwoDigitCount: false});
const RING_MARK = Object.freeze({kind: MarkKind.RING, countText: '', isTwoDigitCount: false});

/**
 * The mark for the lit captions: the disc with the count while one or more sessions wait, else the ring while any
 * caption is lit, else nothing.
 *
 * @param {object} reading - What is lit.
 * @param {boolean} reading.isRingLit - Any caption is lit (the waiting caption included).
 * @param {number} reading.waitingCount - How many sessions wait on you (lib/cockpitCaptions.js); 0 for none. Anything
 *     that is not a whole number of 1 or more counts as none.
 * @returns {MarkFace} The mark, frozen.
 */
export function markFaceOf({isRingLit, waitingCount}) {
    if (Number.isInteger(waitingCount) && waitingCount >= 1) {
        const shownCount = Math.min(waitingCount, DISC_COUNT_LIMIT);
        return Object.freeze({
            kind: MarkKind.DISC, countText: String(shownCount), isTwoDigitCount: shownCount >= TWO_DIGIT_COUNT,
        });
    }
    return isRingLit ? RING_MARK : NO_MARK;
}

/**
 * Whether two faces draw the same: the same kind and the same words.
 *
 * @param {MarkFace|null} shownFace - The face shown, or null before the first.
 * @param {MarkFace} nextFace - The face to show.
 * @returns {boolean} True when nothing would change.
 */
export function isSameMarkFace(shownFace, nextFace) {
    return shownFace !== null && shownFace.kind === nextFace.kind && shownFace.countText === nextFace.countText;
}

/** How the ring or the disc changes with the face (markLightingOf). */
export const MarkLighting = Object.freeze({
    /** Shown unlit, then lit: St cross-fades it in over FADE_IN_DURATION_MS. */
    FADE_IN: 'fade-in',
    /** Lit, then shown: with no earlier style to fade from, St lights it at once. */
    AT_ONCE: 'at-once',
    /** Hidden at once: nothing going dark fades. */
    DARK: 'dark',
    /** As it was. */
    UNCHANGED: 'unchanged',
});

/** How long a mark takes to fade in, in ms: the transition-duration St reads from the stylesheet's fading class. */
export const FADE_IN_DURATION_MS = 200;

/** Each kind's rank in what it asks of you: a change to a higher rank starts needing you. */
const KIND_RANKS = Object.freeze({[MarkKind.NONE]: 0, [MarkKind.RING]: 1, [MarkKind.DISC]: 2});

/**
 * @typedef {object} MarkLightingChange
 * @property {string} ring - The ring's MarkLighting.
 * @property {string} disc - The disc's MarkLighting.
 */

/**
 * Whether a change of the mark may fade: only when each half of the captions that changed in it had given its first
 * state since the enable before this change. A change that comes with a half's first state, or from a half that has
 * given none (the cockpit's clock-judged staleness with no cockpit event yet, say), is part of the mark's first draw
 * after an enable, which is a reveal, and shows at once.
 *
 * @param {object} join - What changed in the captions' join, and what each half had given before it.
 * @param {boolean} join.isMachineHalfChanged - The machine's lit captions changed.
 * @param {boolean} join.hasMachineHalfReported - The client had given a Sample or a state since the enable.
 * @param {boolean} join.isCockpitHalfChanged - The cockpit's half changed.
 * @param {boolean} join.hasCockpitHalfReported - The cockpit client had given an event since the enable.
 * @returns {boolean} True when the change may fade.
 */
export function mayMarkFade({isMachineHalfChanged, hasMachineHalfReported, isCockpitHalfChanged,
    hasCockpitHalfReported}) {
    const isMachineHalfSettled = !isMachineHalfChanged || hasMachineHalfReported;
    const isCockpitHalfSettled = !isCockpitHalfChanged || hasCockpitHalfReported;
    return isMachineHalfSettled && isCockpitHalfSettled;
}

/**
 * How each mark changes from the face shown to the next. A mark that starts needing you fades in, where the change
 * may fade: nothing, or the ring, becoming the disc, and nothing becoming the ring. A mark shown by any other change,
 * the disc giving way to the ring whose caption was lit under it, or by a change that may not fade (mayMarkFade), is
 * lit at once. A mark no longer shown goes dark at once, and a new count changes neither mark's lighting (only the
 * disc's words).
 *
 * @param {MarkFace} shownFace - The face shown.
 * @param {MarkFace} nextFace - The face to show.
 * @param {object} options - How the change came.
 * @param {boolean} options.mayFade - The change may fade (mayMarkFade).
 * @returns {MarkLightingChange} Each mark's lighting, frozen.
 */
export function markLightingOf(shownFace, nextFace, {mayFade}) {
    const isStartingToNeedYou = mayFade === true && KIND_RANKS[nextFace.kind] > KIND_RANKS[shownFace.kind];
    return Object.freeze({
        ring: lightingOfMark({
            wasShown: shownFace.kind === MarkKind.RING, isShown: nextFace.kind === MarkKind.RING, isStartingToNeedYou,
        }),
        disc: lightingOfMark({
            wasShown: shownFace.kind === MarkKind.DISC, isShown: nextFace.kind === MarkKind.DISC, isStartingToNeedYou,
        }),
    });
}

/**
 * One mark's lighting: as it was while it stays shown or hidden; dark once hidden; faded in where it is shown because
 * the face starts needing you and the change may fade, else lit at once.
 *
 * @param {object} change - The mark's change.
 * @param {boolean} change.wasShown - The mark is shown now.
 * @param {boolean} change.isShown - The mark is shown with the next face.
 * @param {boolean} change.isStartingToNeedYou - The next face asks more of you than the one shown, in a change that
 *     may fade.
 * @returns {string} A MarkLighting.
 */
function lightingOfMark({wasShown, isShown, isStartingToNeedYou}) {
    if (wasShown === isShown)
        return MarkLighting.UNCHANGED;
    if (!isShown)
        return MarkLighting.DARK;
    return isStartingToNeedYou ? MarkLighting.FADE_IN : MarkLighting.AT_ONCE;
}
