// Which captions a group's caption plate carries: the group's own caption, then each annunciator whose evidence the
// group draws, each in a fixed place, lit or not. The annunciators are the one list's captions, by the same ids and in
// its order (lib/cockpitCaptions.js CAPTION_ORDER), so a plate names them as the hover label and the dropdown do.
//
// - The system card's tile brings CPU wait, Mem wait, IO wait and Swapping.
// - The connections card brings Offline and Mount.
// - The sessions card brings "Waiting on you", which keeps one width with or without its count.
// - A group that draws any of the machine's tiles (system, apps, connections), or the sessions tile, carries one
//   "Stale": one, not two, where it draws both. It stands for the list's Machine stale and Agents stale, which
//   stand last in it too.
// - The checks queue's tile brings "Checks held", after Stale: a caption of the plates' own, which the hover label
//   and the dropdown do not name, since they do not show the queue. It is lit by the queue (the layer's
//   lib/plateCells.js plateLightsWithChecksHeld), not by the indicator's answer.
//
// A card is drawn once, at the first place the layout names an id this release draws: a second cell of the same id,
// in that group or a later one, and an id it does not draw, bring nothing. A group that draws no card has no plate.
// The checks queue's tile is drawn only beside another tile of its group, as the composition places it
// (lib/cockpitCompositionGroups.js): a group that would draw it alone draws nothing and has no plate, and the tile is
// then drawn nowhere.
// The groups are read as the protocol's lenient reader gives them, and anything else is taken as drawing nothing.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.
import {CAPTION_ORDER, CockpitCaption} from './cockpitCaptions.js';
import {COCKPIT_APPS_CARD_ID, COCKPIT_DRAWN_CARD_IDS, COCKPIT_SESSIONS_CARD_ID, COCKPIT_SYSTEM_CARD_ID}
    from './constants.js';
import {MachineCaption} from './machineCaptions.js';

/** The connections card's id, as the layout names it (lib/constants.js COCKPIT_DRAWN_CARD_IDS). */
const CONNECTIONS_CARD_ID = 'connections';
/** The checks queue's card id, as the layout names it. */
const CHECKS_CARD_ID = 'checks';

/**
 * The annunciators' words on a plate, before the layer upper-cases them: the list's own ids, and the plate's one
 * "Stale" for its two Stale captions.
 */
export const PlateCaption = Object.freeze({
    CPU_WAIT: MachineCaption.CPU_WAIT,
    MEM_WAIT: MachineCaption.MEM_WAIT,
    IO_WAIT: MachineCaption.IO_WAIT,
    SWAPPING: MachineCaption.SWAPPING,
    OFFLINE: CockpitCaption.OFFLINE,
    MOUNT: CockpitCaption.MOUNT,
    WAITING_ON_YOU: CockpitCaption.WAITING,
    STALE: 'Stale',
    CHECKS_HELD: 'Checks held',
});

/** The captions each card's tile brings to its group's plate; a plate stands them in CAPTION_ORDER. */
const CAPTIONS_BY_CARD_ID = Object.freeze({
    [COCKPIT_SYSTEM_CARD_ID]: Object.freeze([
        PlateCaption.CPU_WAIT, PlateCaption.MEM_WAIT, PlateCaption.IO_WAIT, PlateCaption.SWAPPING,
    ]),
    [COCKPIT_APPS_CARD_ID]: Object.freeze([]),
    [CONNECTIONS_CARD_ID]: Object.freeze([PlateCaption.OFFLINE, PlateCaption.MOUNT]),
    [COCKPIT_SESSIONS_CARD_ID]: Object.freeze([PlateCaption.WAITING_ON_YOU]),
    [CHECKS_CARD_ID]: Object.freeze([]),
});

/**
 * @typedef {object} PlateCaptions
 * @property {string} groupCaption - The group's caption as the layout gives it ('' where it is not a string).
 * @property {string[]} captions - The annunciators, in their places: PlateCaption values, in CAPTION_ORDER, then
 *     Stale, then Checks held where the group draws the checks queue's tile.
 * @property {string[]} drawnCardIds - The cards the group draws, frozen (drawnCardIdsByGroup), which tell whose
 *     sources its Stale stands for; with its captions in one value, so a plate is never handed another group's.
 */

/**
 * The cards each group draws, by the group's place in `groups`: each known card once, at its first place. Each
 * group's plate carries its own (plateCaptionsByGroup), which its cells read to tell whose evidence it holds.
 *
 * @param {*} groups - The layout's groups, `[{id, caption, columns, cards}]`.
 * @returns {Array<Set<string>>} One set a group, empty where it draws nothing (a group that would draw the checks
 *     queue's tile alone among them); none where `groups` is not a list.
 */
export function drawnCardIdsByGroup(groups) {
    if (!Array.isArray(groups))
        return [];
    const placedCardIds = new Set();
    return groups.map(group => {
        const drawnCardIds = new Set();
        const cardIds = group !== null && typeof group === 'object' && Array.isArray(group.cards) ? group.cards : [];
        // Once every card is placed nothing more can be drawn, so a layout of any length costs one pass.
        if (placedCardIds.size === COCKPIT_DRAWN_CARD_IDS.length)
            return drawnCardIds;
        for (const cardId of cardIds) {
            if (!COCKPIT_DRAWN_CARD_IDS.includes(cardId) || placedCardIds.has(cardId))
                continue;
            placedCardIds.add(cardId);
            drawnCardIds.add(cardId);
        }
        // The checks tile takes its group's width and has none of its own: alone it is placed nowhere.
        const isChecksTileAlone = drawnCardIds.size === 1 && drawnCardIds.has(CHECKS_CARD_ID);
        return isChecksTileAlone ? new Set() : drawnCardIds;
    });
}

/**
 * The captions each group's plate carries, by the group's place in `groups`.
 *
 * @param {*} groups - The layout's groups, `[{id, caption, columns, cards}]`, as the lenient reader gives them.
 * @returns {Array<PlateCaptions|null>} One entry a group: its plate's captions, or null where it draws no card and
 *     so has no plate. Empty where `groups` is not a list.
 */
export function plateCaptionsByGroup(groups) {
    return drawnCardIdsByGroup(groups).map((drawnCardIds, groupIndex) => {
        if (drawnCardIds.size === 0)
            return null;
        const caption = groups[groupIndex].caption;
        const broughtCaptions = new Set([...drawnCardIds].flatMap(cardId => CAPTIONS_BY_CARD_ID[cardId]));
        // The list's two Stale captions are brought by no card, so they fall out here; the plate's one Stale follows
        // the list's captions, and Checks held, the plates' own, stands after it.
        const captions = CAPTION_ORDER.filter(listedCaption => broughtCaptions.has(listedCaption));
        const checksCaptions = drawnCardIds.has(CHECKS_CARD_ID) ? [PlateCaption.CHECKS_HELD] : [];
        return {
            groupCaption: typeof caption === 'string' ? caption : '',
            captions: [...captions, PlateCaption.STALE, ...checksCaptions],
            drawnCardIds: Object.freeze([...drawnCardIds]),
        };
    });
}
