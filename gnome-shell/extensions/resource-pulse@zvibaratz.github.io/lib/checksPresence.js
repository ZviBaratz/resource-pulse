// Where the checks queue's tile is drawn at all, and when its checks are watched. Pure: no Gio, GLib or Shell import,
// so it runs under plain gjs.
//
// - A layout may name `checks` (lib/constants.js COCKPIT_DRAWN_CARD_IDS), and the checks are asked for only where it
//   does (cockpitChecksSource.js). Where the sampler says there is nothing to draw (it is from before the queue, or
//   the machine has no checks gate: samplerChecksClient.js isAbsent), the cockpit is drawn from the layout without the
//   card (layoutWithoutTheChecksCard), so it is composed and drawn exactly as a layout that never named it.
// - The checks are watched only while the tile, or the plate whose "Checks held" stands for it, is seen outside the
//   overview (isChecksWatchWanted): covered, the sampler sends nothing.

/** The checks queue's card id, as a layout names it. */
export const CHECKS_CARD_ID = 'checks';

/**
 * @param {*} layout - A layout, as the lenient reader gives one (lib/cockpitProtocol.js parseLayout), or null.
 * @returns {boolean} True where one of its groups names the checks queue's card.
 */
export function layoutNamesTheChecksCard(layout) {
    const groups = layout?.groups;
    if (!Array.isArray(groups))
        return false;
    return groups.some(group => Array.isArray(group?.cards) && group.cards.includes(CHECKS_CARD_ID));
}

/**
 * The layout as the cockpit draws it where there is no checks queue: every group as it is, the checks queue's card
 * taken out of each that names it. A group left with no card stays, as an empty group does, and draws nothing.
 *
 * @param {object} layout - A layout that names the checks queue's card.
 * @returns {object} A frozen copy of it without that card; the layout itself where it does not name it.
 */
export function layoutWithoutTheChecksCard(layout) {
    if (!layoutNamesTheChecksCard(layout))
        return layout;
    const groups = layout.groups.map(group => {
        if (!Array.isArray(group?.cards) || !group.cards.includes(CHECKS_CARD_ID))
            return group;
        return Object.freeze({...group, cards: Object.freeze(group.cards.filter(cardId => cardId !== CHECKS_CARD_ID))});
    });
    return Object.freeze({...layout, groups: Object.freeze(groups)});
}

/**
 * Whether the checks are to be watched: while the tile, or the plate that carries its "Checks held", is found visible
 * by the cover check and the overview does not hide the cockpit.
 *
 * @param {object} cover - What is seen.
 * @param {string[]} cover.visiblePartIds - The layer's parts the cover check found visible.
 * @param {string[]} cover.checksPartIds - The tile's card id and its plate's id, where the layer holds them.
 * @param {boolean} cover.isOverviewVisible - The overview is showing.
 * @returns {boolean} True while something that draws the checks can be seen.
 */
export function isChecksWatchWanted({visiblePartIds, checksPartIds, isOverviewVisible}) {
    return !isOverviewVisible && checksPartIds.some(partId => visiblePartIds.includes(partId));
}
