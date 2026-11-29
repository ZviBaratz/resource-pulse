// The cockpit's composition, kept with what it was composed from, and the count of Sessions' columns held after one
// of the moments it may change at. Pure: no Gio, GLib or Shell import, so it runs under plain gjs.
//
// One composition (lib/cockpitComposition.js) answers both whether the cockpit is drawn on its work area and where
// each plate and tile goes. Whoever places the cockpit asks for it at every event that may have moved something, and
// most events move nothing. So the last composition is kept with its inputs, and composed again only when one of
// them differs:
// - the work area, by its four numbers: another monitor's work area differs in its place at the least;
// - the layout's groups, by their JSON, so a layout changed in place and given again is read again;
// - the sizes, taken as unchanged while they are the same object, and otherwise by their JSON, so a read of the
//   text's lengths that came out equal composes nothing. The sizes are not to be changed in place;
// - each plate's legend width, by their JSON;
// - the count of Sessions' columns held.
// An event that changes none of them costs the comparison. A composition that draws nothing is kept the same way,
// so a cockpit its work area holds back is composed once and not at every event.
//
// The count of Sessions' columns is the one input that follows the sessions, so it is held, and decided only at a
// moment (SessionsColumnCountMoment): while a tile is seen, sessions that no longer fit are counted on a "+N more"
// line and the columns stay where they are. None is held until the sessions are known and a Sessions tile is drawn.
import {cockpitComposition} from './cockpitComposition.js';
import {sessionsColumnCountToHold} from './sessionsColumnCount.js';
import {SESSION_GROUP_ORDER} from './sessionOrder.js';
import {sessionsInGroups} from './sessionsTileContent.js';

/**
 * The count the Sessions tile's rule starts from where none is held (lib/sessionsColumnCount.js): the count a
 * composition is asked with to learn whether the cockpit draws a Sessions tile at all.
 */
const FIRST_SESSIONS_COLUMN_COUNT = 1;

/**
 * The moments the count of Sessions' columns may change at:
 * - LAID_OUT: the cockpit is laid out (its layer added, or its layout, its work area or monitor, or its text's
 *   lengths changed), when the composition moves anyway;
 * - RETURN_FROM_WHOLLY_UNSEEN: the cockpit comes back from being wholly unseen, when nobody was looking at it;
 * - UNLOCK: the sessions are first known after an enable that drew the cockpit from the layout kept across enables,
 *   before any answer of the service.
 */
export const SessionsColumnCountMoment = Object.freeze({
    LAID_OUT: 'laid-out',
    RETURN_FROM_WHOLLY_UNSEEN: 'return-from-wholly-unseen',
    UNLOCK: 'unlock',
});

/**
 * @param {*} value - Any value.
 * @returns {boolean} Whether it is an object, and not null.
 */
function isObject(value) {
    return value !== null && typeof value === 'object';
}

/**
 * A value's JSON, as the key two values are compared by.
 *
 * @param {*} value - An input of a composition.
 * @returns {string|null} Its JSON text; null for a value JSON cannot write (one that holds itself, or a BigInt), which
 *     then equals nothing, itself included, and is composed again each time.
 */
function jsonKeyOf(value) {
    try {
        return JSON.stringify(value) ?? null;
    } catch (error) {
        // TypeError is all JSON.stringify throws of its own: a value that holds itself, or a BigInt.
        if (error instanceof TypeError)
            return null;
        throw error;
    }
}

/**
 * A work area as it is kept: its four numbers, copied, so one changed in place afterwards is seen to differ.
 *
 * @param {*} workArea - The caller's work area.
 * @returns {{x: *, y: *, width: *, height: *}|null} The copy; null for a work area that is not an object.
 */
function keptWorkAreaOf(workArea) {
    if (!isObject(workArea))
        return null;
    const {x, y, width, height} = workArea;
    return {x, y, width, height};
}

/**
 * @param {{x: *, y: *, width: *, height: *}|null} keptWorkArea - A work area as kept (keptWorkAreaOf).
 * @param {{x: *, y: *, width: *, height: *}|null} workArea - Another, the same way.
 * @returns {boolean} Whether both are work areas of the same four numbers; none equals nothing.
 */
function isSameWorkArea(keptWorkArea, workArea) {
    if (keptWorkArea === null || workArea === null)
        return false;
    return keptWorkArea.x === workArea.x && keptWorkArea.y === workArea.y &&
        keptWorkArea.width === workArea.width && keptWorkArea.height === workArea.height;
}

/**
 * The composition last computed, with the inputs it was computed from.
 */
export class KeptCockpitComposition {
    /**
     * Keeps nothing yet: the first composition asked for is computed.
     *
     * @param {object} [options] - What it composes with.
     * @param {function(object): object} [options.compose] - Computes a composition from its inputs:
     *     cockpitComposition unless given.
     */
    constructor({compose = cockpitComposition} = {}) {
        this._compose = compose;
        /**
         * The last composition and what it was composed from, or null: the work area's four numbers, the groups'
         * JSON, the sizes with their JSON once it was needed, the legends' JSON and the count held.
         */
        this._kept = null;
    }

    /** @returns {object|null} The composition last computed, drawn or not; null before the first, and after a drop. */
    get composition() {
        return this._kept?.composition ?? null;
    }

    /**
     * Says whether the kept composition was placed from these inputs: the same work area, layout, sizes and legends,
     * whatever count of Sessions' columns is held. Where it was not, the cockpit is laid out anew, which is one of
     * the moments the count may change at.
     *
     * @param {object} placementInputs - A composition's inputs (compositionFor); its `sessionsColumnCount` is not
     *     read.
     * @returns {boolean} True when a composition is kept and each of the four equals what it was composed from;
     *     false with none kept, and for inputs that are not an object or cannot be compared.
     */
    isPlacedFrom(placementInputs) {
        const kept = this._kept;
        if (kept === null || !isObject(placementInputs))
            return false;
        const {workArea, groups, sizes, plateLegendWidthsPx} = placementInputs;
        if (!isSameWorkArea(kept.workArea, keptWorkAreaOf(workArea)))
            return false;
        const groupsJson = jsonKeyOf(groups);
        if (groupsJson === null || groupsJson !== kept.groupsJson)
            return false;
        const legendsJson = jsonKeyOf(plateLegendWidthsPx);
        if (legendsJson !== kept.legendsJson)
            return false;
        return this._areKeptSizes(sizes);
    }

    /**
     * The composition for these inputs: the kept one, the same object, where every input equals what it was composed
     * from (the module's header says how each is compared); otherwise a new one, which is then the kept one. Whatever
     * the composing function throws is not caught, and what was kept before then stays.
     *
     * @param {object} inputs - cockpitComposition's inputs. Inputs that are not an object are composed each time.
     * @param {{x: number, y: number, width: number, height: number}} inputs.workArea - The cockpit monitor's work
     *     area.
     * @param {Array<{id: string, cards: string[]}>} inputs.groups - The layout's groups.
     * @param {object} [inputs.sizes] - The lengths to compose with.
     * @param {Array<number|null>|Object<number, number>} [inputs.plateLegendWidthsPx] - Each plate's legend width.
     * @param {number} [inputs.sessionsColumnCount] - The count of Sessions' columns held.
     * @returns {object} The composition, as cockpitComposition gives it.
     */
    compositionFor(inputs) {
        const isKeptOne = isObject(inputs) && this.isPlacedFrom(inputs) &&
            Object.is(inputs.sessionsColumnCount, this._kept.sessionsColumnCount);
        if (isKeptOne)
            return this._kept.composition;
        const composition = this._compose(inputs);
        const {workArea, groups, sizes, plateLegendWidthsPx, sessionsColumnCount} = isObject(inputs) ? inputs : {};
        this._kept = {
            composition, workArea: keptWorkAreaOf(workArea), groupsJson: jsonKeyOf(groups), sizes, sizesJson: undefined,
            legendsJson: jsonKeyOf(plateLegendWidthsPx), sessionsColumnCount,
        };
        return composition;
    }

    /**
     * Keeps nothing any more, so the next composition asked for is computed: for a cockpit with no layout to draw.
     *
     * @returns {void}
     */
    drop() {
        this._kept = null;
    }

    /**
     * Says whether sizes equal the kept composition's: the same object, or another of the same JSON, which then
     * takes the kept one's place, so the next comparison with it is by identity again.
     *
     * @param {*} sizes - The sizes of a composition's inputs.
     * @returns {boolean} Whether they equal the kept sizes.
     */
    _areKeptSizes(sizes) {
        const kept = this._kept;
        if (sizes === kept.sizes)
            return true;
        if (kept.sizesJson === undefined)
            kept.sizesJson = jsonKeyOf(kept.sizes);
        const sizesJson = jsonKeyOf(sizes);
        if (sizesJson === null || sizesJson !== kept.sizesJson)
            return false;
        kept.sizes = sizes;
        return true;
    }
}

/**
 * How many sessions each state holds, as a count of Sessions' columns is decided from them: the Sessions tile's own
 * counts, of the rows the source's reader kept and never the source's `counts`, so the columns are decided from what
 * the tile lists.
 *
 * @param {{herdrRunning: boolean|null, rows: Array<{state: string}>|null}|null} [sessionsSource] - The cockpit's
 *     sessions source while it can be read (lib/agentsTrack.js cockpitSessionsSource): null before the service's
 *     first answer, with the service gone, and while the source is stale.
 * @returns {Object<string, number>|null} Each state's count, every state present. With herdr not running the
 *     sessions are known and there are none, so every count is 0, as with no session. Null where the sessions are
 *     not known: no source, one that is not an object, or one whose rows are not a list.
 */
export function sessionCountByStateOf(sessionsSource) {
    if (!isObject(sessionsSource))
        return null;
    if (sessionsSource.herdrRunning === false)
        return Object.fromEntries(SESSION_GROUP_ORDER.map(state => [state, 0]));
    const {rows} = sessionsSource;
    return Array.isArray(rows) ? sessionsInGroups(rows).sessionCountByState : null;
}

/**
 * The count of Sessions' columns to hold after one of its moments (SessionsColumnCountMoment), by the tile's own
 * rule (lib/sessionsColumnCount.js sessionsColumnCountToHold): each count it weighs is asked of a composition of the
 * cockpit as it is placed, with that count held. A handful of compositions at the most.
 *
 * @param {object} [situation] - The count, the sessions and the cockpit. With none, nothing is held.
 * @param {number|null} [situation.heldColumnCount] - The count held; null or undefined where none is.
 * @param {Object<string, number>|null} [situation.sessionCountByState] - The sessions (sessionCountByStateOf); null
 *     where they are not known.
 * @param {object} [situation.placementInputs] - What the cockpit is placed from: a composition's `workArea`, `groups`,
 *     `sizes` and `plateLegendWidthsPx`. Its `sessionsColumnCount`, if it has one, is not read.
 * @param {object} [situation.sessionsLengths] - The Sessions tile's lengths, from the same read as the sizes; its
 *     default lengths where left out.
 * @param {function(object): object} [situation.compose] - Computes a composition: cockpitComposition unless given.
 * @returns {number|null} The count to hold, a whole number from 1, or null for none. A count is first held only
 *     with the sessions known and a Sessions tile drawn, so the first decision that holds one is the fresh one, the
 *     fewest columns that list every session, where a single column held before would gain one only by the rule for
 *     a count that wavers. So with no count held it is nothing where the sessions are not known, where the
 *     composition draws no Sessions tile or draws nothing (a layout with no sessions card, a cockpit its work area
 *     holds back), and with no placement inputs. A count that is held stays through each of those.
 */
export function sessionsColumnCountAtMoment(situation) {
    const {heldColumnCount, sessionCountByState, placementInputs, sessionsLengths, compose = cockpitComposition} =
        isObject(situation) ? situation : {};
    const isCountHeld = heldColumnCount !== null && heldColumnCount !== undefined;
    if (!isObject(sessionCountByState) && !isCountHeld)
        return null;
    // Each count's composition is asked for once: the first count's is read here and by the rule.
    const sessionsBoxByCount = new Map();
    const sessionsBoxFor = isObject(placementInputs)
        ? sessionsColumnCount => {
            if (!sessionsBoxByCount.has(sessionsColumnCount)) {
                const composition = compose({...placementInputs, sessionsColumnCount});
                sessionsBoxByCount.set(sessionsColumnCount, composition.sessions ?? null);
            }
            return sessionsBoxByCount.get(sessionsColumnCount);
        }
        : null;
    if (!isCountHeld && !isSessionsTileDrawnFor(sessionsBoxFor))
        return null;
    return sessionsColumnCountToHold({heldColumnCount, sessionCountByState, sessionsBoxFor, lengths: sessionsLengths});
}

/**
 * @param {(function(number): (object|null))|null} sessionsBoxFor - The composition's Sessions tile held to a column
 *     count; null with nothing to compose from.
 * @returns {boolean} Whether the cockpit as it is placed draws a Sessions tile, asked at the first count the tile's
 *     rule starts from with none held (lib/sessionsColumnCount.js sessionsColumnCountToHold).
 */
function isSessionsTileDrawnFor(sessionsBoxFor) {
    return sessionsBoxFor !== null && isObject(sessionsBoxFor(FIRST_SESSIONS_COLUMN_COUNT));
}
