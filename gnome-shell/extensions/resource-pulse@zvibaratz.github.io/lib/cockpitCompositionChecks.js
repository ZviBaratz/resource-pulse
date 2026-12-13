// Where the checks queue's tile stands in the cockpit's composition, and what gives it its room. Pure: no Gio, GLib or
// Shell import, so it runs under plain gjs.
//
// The tile has one height in every state (sizes.checks.heightPx) and no width of its own.
// - In a column (side by side and stacked) it is a band at the foot of its group, as wide as the column, with the gap
//   between bands above it (lib/cockpitCompositionColumn.js). Where its column holds Sessions, Sessions gives it the
//   height.
// - In a column that draws the monitor the monitor's form never steps down for it: the column is fitted with the
//   tile on the steps at which the monitor is wide, and where none fits, or where the column without the tile would
//   not have the monitor wide either, the column is composed as if the layout did not name it. So a layout with the
//   tile in the machine's group needs no more room than without it. The one exception is a tile in the group that
//   draws Sessions and not the monitor, as stacked: Sessions gives it the height, and it is always drawn.
// - In a column without the monitor it is always drawn, and takes its room as any tile does.
// - With the tile in its column, Heaviest's ranking shows its most rows, one more than its fewest, or its fewest: the
//   rows between are skipped, and the height they would take is left under the composition. On a work area just tall
//   enough for the three bands, the tile then stands clear of a dock that reserves no room.
// - In one row it stands under Heaviest where its group draws Heaviest, and otherwise under the group's last tile, in
//   that tile's width, which gives it the band's height. The monitor's height is its form's, so a group whose last
//   tile is the monitor leaves the tile out, and so does a tile that would be left under its least height.
import {COCKPIT_TILE_CARD_ID, MONITOR_FORMS_LARGEST_FIRST} from './cockpitCompositionGroups.js';
import {cockpitTileRectangle, fitCockpitColumn} from './cockpitCompositionColumn.js';

const WIDE_MONITOR_FORM = MONITOR_FORMS_LARGEST_FIRST[0];

/**
 * @param {Array<{cardIds: string[]}>} columnGroups - A column's groups.
 * @returns {object|undefined} The group that draws the checks tile, or undefined where none does.
 */
function checksGroupOf(columnGroups) {
    return columnGroups.find(group => group.cardIds.includes(COCKPIT_TILE_CARD_ID.CHECKS));
}

/**
 * The column without its checks tile, kept in the composition's facts so that its plans are memoised as the column's
 * are (lib/cockpitCompositionColumn.js).
 *
 * @param {Array<object>} columnGroups - A column's groups, one of which draws the checks tile.
 * @param {object} compositionFacts - The composition's facts.
 * @returns {Array<object>} The same groups, the checks tile taken out of its group.
 */
function columnWithoutTheChecksTile(columnGroups, compositionFacts) {
    const {columnsWithoutTheChecksTile} = compositionFacts;
    let groupsWithoutIt = columnsWithoutTheChecksTile.get(columnGroups);
    if (groupsWithoutIt === undefined) {
        groupsWithoutIt = columnGroups.map(group => ({
            ...group, cardIds: group.cardIds.filter(cardId => cardId !== COCKPIT_TILE_CARD_ID.CHECKS),
        }));
        columnsWithoutTheChecksTile.set(columnGroups, groupsWithoutIt);
    }
    return groupsWithoutIt;
}

/**
 * Fits a column into a height, the checks tile where it stands in it by the rules above; a column without the tile
 * is fitted as fitCockpitColumn fits it.
 *
 * @param {Array<object>} columnGroups - The column's groups, top to bottom.
 * @param {number} widthPx - The column's width.
 * @param {number} heightBudgetPx - The height it may take, plates included.
 * @param {boolean} isSessionsHeld - Whether Sessions' height is held at each step.
 * @param {object} compositionFacts - The composition's facts.
 * @returns {object|null} fitCockpitColumn's result, of the column with the tile or without it; null where neither fits.
 */
export function fitColumnWithItsChecksTile(columnGroups, widthPx, heightBudgetPx, isSessionsHeld, compositionFacts) {
    const checksGroup = checksGroupOf(columnGroups);
    if (checksGroup === undefined)
        return fitCockpitColumn(columnGroups, widthPx, heightBudgetPx, isSessionsHeld, compositionFacts);
    const {mostRowCount, leastRowCount} = compositionFacts.sizes.heaviest;
    const isRowCountKept = rankingRowCount => rankingRowCount === mostRowCount || rankingRowCount <= leastRowCount + 1;
    const drawsTheMonitor = group => group.cardIds.includes(COCKPIT_TILE_CARD_ID.MONITOR);
    const isInTheSessionsGroupAlone = checksGroup.cardIds.includes(COCKPIT_TILE_CARD_ID.SESSIONS) &&
        !drawsTheMonitor(checksGroup);
    if (isInTheSessionsGroupAlone || !columnGroups.some(drawsTheMonitor)) {
        return fitCockpitColumn(columnGroups, widthPx, heightBudgetPx, isSessionsHeld, compositionFacts,
            step => isRowCountKept(step.rankingRowCount));
    }
    const groupsWithoutIt = columnWithoutTheChecksTile(columnGroups, compositionFacts);
    const fitWithoutIt = fitCockpitColumn(groupsWithoutIt, widthPx, heightBudgetPx, isSessionsHeld, compositionFacts);
    if (fitWithoutIt === null || fitWithoutIt.step.monitorForm !== WIDE_MONITOR_FORM)
        return fitWithoutIt;
    const fitWithIt = fitCockpitColumn(columnGroups, widthPx, heightBudgetPx, isSessionsHeld, compositionFacts,
        step => step.monitorForm === WIDE_MONITOR_FORM && isRowCountKept(step.rankingRowCount));
    return fitWithIt ?? fitWithoutIt;
}

/**
 * The tile the checks tile stands under in one row: Heaviest where its group draws Heaviest, else the group's last
 * tile.
 *
 * @param {Array<object>} groupTiles - The group's other tiles in one row, left to right.
 * @returns {object} The tile.
 */
function oneRowHostOf(groupTiles) {
    const heaviest = groupTiles.find(tile => tile.cardId === COCKPIT_TILE_CARD_ID.HEAVIEST);
    return heaviest ?? groupTiles[groupTiles.length - 1];
}

/**
 * What the tile the checks tile stands under becomes with the band's height taken from it, or null where it cannot
 * give that height: the monitor, whose height is its form's, and a tile left under its least height. Heaviest's
 * ranking then shows the rows its height holds, up to its most.
 *
 * @param {object} host - The tile, as one row places it.
 * @param {number} hostHeightPx - Its height less the band and the gap above it.
 * @param {object} sizes - The sizes in whole pixels.
 * @returns {object|null} The tile, shortened, or null.
 */
function shortenedOneRowHost(host, hostHeightPx, sizes) {
    const {heaviest, connections, sessions} = sizes;
    if (host.cardId === COCKPIT_TILE_CARD_ID.HEAVIEST) {
        const rowsHeightPx = hostHeightPx - heaviest.fixedHeightPx;
        const rowsInTheHeightCount = Math.floor(rowsHeightPx / Math.max(1, heaviest.rowHeightPx));
        const rankingRowCount = Math.min(heaviest.mostRowCount, rowsInTheHeightCount);
        return rankingRowCount < heaviest.leastRowCount ? null : {...host, height: hostHeightPx, rankingRowCount};
    }
    const leastHeightPxByCardId = {
        [COCKPIT_TILE_CARD_ID.CONNECTIONS]: connections.listLeastHeightPx,
        [COCKPIT_TILE_CARD_ID.SESSIONS]: sessions.leastHeightPx,
    };
    const leastHeightPx = leastHeightPxByCardId[host.cardId];
    if (leastHeightPx === undefined || hostHeightPx < leastHeightPx)
        return null;
    return {...host, height: hostHeightPx};
}

/**
 * One row's tiles of one group with the checks tile placed under the tile it stands under, in that tile's width and
 * the gap between bands below it; the group's tiles as they are where it draws no checks tile or leaves it out.
 *
 * @param {Array<object>} groupTiles - The group's other tiles in one row, left to right, from cockpitTileRectangle.
 * @param {{groupIndex: number, groupId: *, cardIds: string[]}} group - The group.
 * @param {{monitorForm: string, rankingRowCount: number}} step - The row's step.
 * @param {object} sizes - The sizes in whole pixels.
 * @returns {Array<object>} The group's tiles, column by column from the left, each column from the top.
 */
export function oneRowTilesWithTheChecksTile(groupTiles, group, step, sizes) {
    if (!group.cardIds.includes(COCKPIT_TILE_CARD_ID.CHECKS) || groupTiles.length === 0)
        return groupTiles;
    const host = oneRowHostOf(groupTiles);
    const bandPx = sizes.gaps.betweenBandsPx + sizes.checks.heightPx;
    const shortenedHost = shortenedOneRowHost(host, host.height - bandPx, sizes);
    if (shortenedHost === null)
        return groupTiles;
    const checksTopPx = host.y + host.height - sizes.checks.heightPx;
    const checksRectangle = [host.x, checksTopPx, host.width, sizes.checks.heightPx];
    const checksTile = cockpitTileRectangle(COCKPIT_TILE_CARD_ID.CHECKS, group, checksRectangle, step, null);
    return groupTiles.flatMap(tile => tile === host ? [shortenedHost, checksTile] : [tile]);
}
