// lib/cockpitCompositionChecks.js: where the checks queue's tile stands in the cockpit's composition, and what gives
// it its room, on the screens the cockpit is drawn for, at each length at which it changes, and along walks of the work
// area; and the least work areas of the layouts that name it.
import {test, assertEqual} from './harness.js';
import {cockpitComposition} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitComposition.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {leastCockpitWorkAreas} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitLeastWorkAreas.js';
import {
    COMPOSITION_TRADE, WALKED_LENGTH, compositionFaults, newWalkRecord, walkCompositions,
} from './cockpitCompositionProperties.js';
import {
    CHECKS_LAYOUTS, SIZES_WITH_ST_LINE_BOXES, TEMPLATE_GROUPS, composeAt, layoutOf, placementsOf, tileOf,
} from './cockpitCompositionFixtures.js';

const TOP_BAR_HEIGHT_PX = 32;
/** The checks tile's height at the default text size: what every row below finds it drawn at. */
const CHECKS_TILE_HEIGHT_PX = 72;
/** The most faults a row shows, so that a broken rule names its first few places and not thousands. */
const FAULTS_SHOWN = 5;
/** The grid of work areas the rules are checked at: every arrangement, and each length at which the tile changes. */
const GRID_WIDTHS_PX = Object.freeze([720, 1080, 1280, 1366, 1440, 1536, 1672, 1920, 2560, 3440, 3840]);
const GRID_HEIGHTS_PX = Object.freeze([
    658, 688, 736, 801, 802, 806, 807, 868, 897, 898, 902, 903, 928, 969, 970, 974, 975, 1080, 1280, 1440, 1920, 2160,
]);
/** The held counts the grid is checked with. */
const GRID_HELD_COLUMN_COUNTS = Object.freeze([1, 3]);
/** The walks: their ranges, and the other length each is run at. */
const WALKED_HEIGHTS_PX = Object.freeze({from: 300, to: 1800});
const WIDTHS_WALKED_ALONG_PX = Object.freeze([1080, 1536, 1920]);
const WALKED_WIDTHS_PX = Object.freeze({from: 600, to: 3600});
const HEIGHTS_WALKED_ALONG_PX = Object.freeze([928, 1080, 1440]);
/** The one-pixel walk that finds where the tile changes: a laptop panel's width, and the heights walked. */
const THRESHOLD_WALK_WIDTH_PX = 1536;
const THRESHOLD_WALK_HEIGHTS_PX = Object.freeze({from: 600, to: 1200});

/**
 * @param {Array<object>} groups - A layout.
 * @returns {Array<object>} The same layout without the checks tile: what a layout that names it is compared with.
 */
function withoutTheChecksTile(groups) {
    return groups.map(group => ({...group, cards: group.cards.filter(cardId => cardId !== 'checks')}));
}

/**
 * @param {object} composition - A composition.
 * @returns {object|null} Its checks tile's rectangle, or null where it draws none.
 */
function checksRectangleOf(composition) {
    const checks = tileOf(composition, 'checks');
    return checks === null ? null : `${checks.x},${checks.y} ${checks.width}x${checks.height}`;
}

/**
 * The gaps a composition leaves above and below it in a work area under a top bar.
 *
 * @param {object} composition - A drawn composition.
 * @param {number} workAreaHeightPx - The work area's height.
 * @returns {{abovePx: number, belowPx: number}} The gaps.
 */
function gapsAboveAndBelowOf(composition, workAreaHeightPx) {
    const abovePx = composition.bounds.y - TOP_BAR_HEIGHT_PX;
    return {abovePx, belowPx: workAreaHeightPx - abovePx - composition.bounds.height};
}

// ---------------------------------------------------------------------------------------------------------------
// The screens the cockpit is drawn for
// ---------------------------------------------------------------------------------------------------------------

test('cockpitCompositionChecks: on a 1536 x 928 work area under a top bar, the checks tile in the machine group ' +
    'stands under Connections across the group, Heaviest at seven rows, with 24 px above the composition and 54 ' +
    'below it; with St\'s line boxes, the lengths the guide quotes, 24 and 49, 16 less than the template has', () => {
    const composition = composeAt(1536, 928, {groups: CHECKS_LAYOUTS.inTheMachineGroup, y: TOP_BAR_HEIGHT_PX});
    const gapsWithStLineBoxesOf = groups => gapsAboveAndBelowOf(composeAt(1536, 928,
        {groups, sizes: SIZES_WITH_ST_LINE_BOXES, y: TOP_BAR_HEIGHT_PX}), 928);
    assertEqual({
        ...placementsOf(composition), gaps: gapsAboveAndBelowOf(composition, 928),
        gapsWithStLineBoxes: gapsWithStLineBoxesOf(CHECKS_LAYOUTS.inTheMachineGroup),
        templateGapsWithStLineBoxes: gapsWithStLineBoxesOf(TEMPLATE_GROUPS),
    }, {
        arrangement: 'side-by-side',
        plates: ['machine 24,56 892x26', 'agents 948,56 564x26'],
        tiles: ['system 24,90 892x384 wide', 'apps 24,490 892x256 7', 'connections 24,762 892x56 line',
            'checks 24,834 892x72 null', 'sessions 948,90 564x816 1'],
        gaps: {abovePx: 24, belowPx: 54},
        gapsWithStLineBoxes: {abovePx: 24, belowPx: 49},
        templateGapsWithStLineBoxes: {abovePx: 24, belowPx: 65},
    });
});

test('cockpitCompositionChecks: on the same work area, the checks tile in the agents group stands under Sessions ' +
    'across its column, and Sessions gives it the height: 712 high, the machine as it is without the tile', () => {
    const composition = composeAt(1536, 928, {groups: CHECKS_LAYOUTS.inTheAgentsGroup, y: TOP_BAR_HEIGHT_PX});
    assertEqual({...placementsOf(composition), gaps: gapsAboveAndBelowOf(composition, 928)}, {
        arrangement: 'side-by-side',
        plates: ['machine 24,56 892x26', 'agents 948,56 564x26'],
        tiles: ['system 24,90 892x384 wide', 'apps 24,490 892x328 10', 'connections 24,834 892x56 line',
            'sessions 948,90 564x712 1', 'checks 948,818 564x72 null'],
        gaps: {abovePx: 24, belowPx: 70},
    });
});

test('cockpitCompositionChecks: on a 1366 x 768 screen under its top bar the checks tile in the machine group is ' +
    'left out and the composition is the template\'s, as on 1280 x 720; in the agents group it is drawn under ' +
    'Sessions, 526 wide', () => {
    const at = (width, height, groups) => composeAt(width, height, {groups, y: TOP_BAR_HEIGHT_PX});
    assertEqual({
        machine1366: at(1366, 736, CHECKS_LAYOUTS.inTheMachineGroup),
        machine1280: at(1280, 688, CHECKS_LAYOUTS.inTheMachineGroup),
        agents1366: placementsOf(at(1366, 736, CHECKS_LAYOUTS.inTheAgentsGroup)).tiles.slice(-2),
    }, {
        machine1366: at(1366, 736, TEMPLATE_GROUPS), machine1280: at(1280, 688, TEMPLATE_GROUPS),
        agents1366: ['sessions 816,90 526x552 1', 'checks 816,658 526x72 null'],
    });
});

test('cockpitCompositionChecks: on a 4K monitor at scale 1, 3840 x 2160, the checks tile stands under Connections, ' +
    '984 wide, Sessions as tall as the machine beside it; in the agents group under Sessions, 1080 wide', () => {
    const at = groups => placementsOf(composeAt(3840, 2160, {groups, heldColumnCount: 2})).tiles;
    assertEqual({machine: at(CHECKS_LAYOUTS.inTheMachineGroup), agents: at(CHECKS_LAYOUTS.inTheAgentsGroup)}, {
        machine: ['system 864,629 984x384 wide', 'apps 864,1029 984x328 10', 'connections 864,1373 984x56 line',
            'checks 864,1445 984x72 null', 'sessions 1896,629 1080x888 2'],
        agents: ['system 864,673 984x384 wide', 'apps 864,1073 984x328 10', 'connections 864,1417 984x56 line',
            'sessions 1896,673 1080x712 2', 'checks 1896,1401 1080x72 null'],
    });
});

test('cockpitCompositionChecks: on a 4K monitor at scale 2, a 1920 x 1080 work area, the checks tile stands under ' +
    'Connections, 760 wide, or under Sessions, 1080 wide', () => {
    const at = groups => placementsOf(composeAt(1920, 1080, {groups, heldColumnCount: 2})).tiles;
    assertEqual({machine: at(CHECKS_LAYOUTS.inTheMachineGroup), agents: at(CHECKS_LAYOUTS.inTheAgentsGroup)}, {
        machine: ['system 24,89 760x384 wide', 'apps 24,489 760x328 10', 'connections 24,833 760x56 line',
            'checks 24,905 760x72 null', 'sessions 816,89 1080x888 2'],
        agents: ['system 24,133 760x384 wide', 'apps 24,533 760x328 10', 'connections 24,877 760x56 line',
            'sessions 816,133 1080x712 2', 'checks 816,861 1080x72 null'],
    });
});

test('cockpitCompositionChecks: stacked on a 720 x 1280 portrait monitor, where the monitor is small, the checks tile ' +
    'in the machine group is left out; in the agents group Sessions gives it the height, 404 high', () => {
    const agents = composeAt(720, 1280, {groups: CHECKS_LAYOUTS.inTheAgentsGroup});
    assertEqual({
        machine: composeAt(720, 1280, {groups: CHECKS_LAYOUTS.inTheMachineGroup}),
        agents: placementsOf(agents).tiles.slice(-2), agentsBounds: agents.bounds,
    }, {
        machine: composeAt(720, 1280), agents: ['sessions 24,764 672x404 1', 'checks 24,1184 672x72 null'],
        agentsBounds: composeAt(720, 1280).bounds,
    });
});

test('cockpitCompositionChecks: stacked on a 1080 x 1920 portrait monitor, the checks tile in the machine group stands ' +
    'under Connections and Sessions gives it the height, so the composition is as tall as the template\'s', () => {
    const composition = composeAt(1080, 1920, {groups: CHECKS_LAYOUTS.inTheMachineGroup, heldColumnCount: 2});
    assertEqual({...placementsOf(composition), bounds: composition.bounds}, {
        arrangement: 'stacked',
        plates: ['machine 24,86 1032x26', 'agents 24,1040 1032x26'],
        tiles: ['system 24,120 1032x384 wide', 'apps 24,520 1032x328 10', 'connections 24,864 1032x56 line',
            'checks 24,936 1032x72 null', 'sessions 24,1074 1032x712 2'],
        bounds: composeAt(1080, 1920, {heldColumnCount: 2}).bounds,
    });
});

test('cockpitCompositionChecks: in one row on a 3440 x 1440 ultrawide, the checks tile stands under Heaviest, 624 ' +
    'wide, which shows eight rows of its ten; in the agents group under Sessions, 1616 wide', () => {
    const at = groups => placementsOf(composeAt(3440, 1440, {groups, heldColumnCount: 3})).tiles;
    assertEqual({machine: at(CHECKS_LAYOUTS.inTheMachineGroup), agents: at(CHECKS_LAYOUTS.inTheAgentsGroup)}, {
        machine: ['system 24,521 772x384 wide', 'apps 820,521 624x296 8', 'checks 820,833 624x72 null',
            'connections 1468,521 300x384 list', 'sessions 1800,521 1616x384 3'],
        agents: ['system 24,521 772x384 wide', 'apps 820,521 624x384 10', 'connections 1468,521 300x384 list',
            'sessions 1800,521 1616x296 3', 'checks 1800,833 1616x72 null'],
    });
});

test('cockpitCompositionChecks: the checks tile is 72 px high on every screen above, in either group, and its ' +
    'rectangle carries its card, its group and its place and size, and no form', () => {
    const screens = [[1536, 928, 1], [1366, 736, 1], [3840, 2160, 2], [1920, 1080, 2], [720, 1280, 1], [1080, 1920, 2],
        [3440, 1440, 3]];
    const heights = new Set();
    for (const [width, height, heldColumnCount] of screens) {
        for (const groups of [CHECKS_LAYOUTS.inTheMachineGroup, CHECKS_LAYOUTS.inTheAgentsGroup]) {
            const checks = tileOf(composeAt(width, height, {groups, heldColumnCount}), 'checks');
            if (checks !== null)
                heights.add(checks.height);
        }
    }
    const laptopChecks = tileOf(composeAt(1536, 928, {groups: CHECKS_LAYOUTS.inTheMachineGroup}), 'checks');
    assertEqual({heights: [...heights], laptopChecks}, {
        heights: [CHECKS_TILE_HEIGHT_PX],
        laptopChecks: {cardId: 'checks', groupIndex: 0, groupId: 'machine', x: 24, y: 802, width: 892, height: 72},
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Where it changes, found one pixel at a time
// ---------------------------------------------------------------------------------------------------------------

/**
 * Walks the height of a work area one pixel at a time and gives each height at which the machine's forms or the
 * checks tile change.
 *
 * @param {Array<object>} groups - The layout.
 * @param {object} sizes - The sizes.
 * @returns {string[]} Each change as `<height>: <arrangement>, <monitor form>, <rows> rows, tile or no tile`.
 */
function changesAlongTheHeight(groups, sizes) {
    const changes = [];
    let previousLine = null;
    for (let heightPx = THRESHOLD_WALK_HEIGHTS_PX.from; heightPx <= THRESHOLD_WALK_HEIGHTS_PX.to; heightPx++) {
        const composition = composeAt(THRESHOLD_WALK_WIDTH_PX, heightPx, {groups, sizes});
        const tileText = tileOf(composition, 'checks') === null ? 'no tile' : 'tile';
        const line = composition.isDrawn
            ? `${composition.arrangement}, ${tileOf(composition, 'system').monitorForm}, ` +
              `${tileOf(composition, 'apps').rankingRowCount} rows, ${tileText}`
            : 'not drawn';
        if (line !== previousLine)
            changes.push(`${heightPx}: ${line}`);
        previousLine = line;
    }
    return changes;
}

test('cockpitCompositionChecks: with St\'s line boxes, on a 1536 px wide work area, the checks tile in the machine ' +
    'group arrives at 807 px of height with the monitor wide over six rows; the three bands stand from 903 with seven ' +
    'rows, which they keep up to 974; ten rows from 975', () => {
    assertEqual(changesAlongTheHeight(CHECKS_LAYOUTS.inTheMachineGroup, SIZES_WITH_ST_LINE_BOXES), [
        '600: not drawn', '662: side-by-side, small, 6 rows, no tile', '686: side-by-side, medium, 6 rows, no tile',
        '719: side-by-side, wide, 6 rows, no tile', '807: side-by-side, wide, 6 rows, tile',
        '903: side-by-side, wide, 7 rows, tile', '975: side-by-side, wide, 10 rows, tile',
    ]);
});

test('cockpitCompositionChecks: at the default lengths the same changes come 5 px sooner: the tile at 802, seven rows ' +
    'from 898, ten from 970', () => {
    assertEqual(changesAlongTheHeight(CHECKS_LAYOUTS.inTheMachineGroup, DEFAULT_COCKPIT_SIZES), [
        '600: not drawn', '658: side-by-side, small, 6 rows, no tile', '682: side-by-side, medium, 6 rows, no tile',
        '714: side-by-side, wide, 6 rows, no tile', '802: side-by-side, wide, 6 rows, tile',
        '898: side-by-side, wide, 7 rows, tile', '970: side-by-side, wide, 10 rows, tile',
    ]);
});

test('cockpitCompositionChecks: on a 1536 px wide work area with St\'s line boxes, the tile\'s first height, 807, ' +
    'leaves 24 px over the composition and 24 under it, where at 806 it stands centred and raised, 39 and 88; at 974 ' +
    'the seven rows leave 35 over it and 84 under it', () => {
    const gapsAt = heightPx => {
        const composition = composeAt(1536, heightPx, {groups: CHECKS_LAYOUTS.inTheMachineGroup,
            sizes: SIZES_WITH_ST_LINE_BOXES, y: TOP_BAR_HEIGHT_PX});
        return gapsAboveAndBelowOf(composition, heightPx);
    };
    assertEqual([806, 807, 974].map(gapsAt), [{abovePx: 39, belowPx: 88}, {abovePx: 24, belowPx: 24},
        {abovePx: 35, belowPx: 84}]);
});

// ---------------------------------------------------------------------------------------------------------------
// What it takes, at a grid of work areas
// ---------------------------------------------------------------------------------------------------------------

/**
 * @param {object} composition - A drawn composition.
 * @returns {string} What the checks tile may not change: the arrangement, the monitor's form and place across, the
 *     plates across, Sessions' place across and columns, and every other tile's group.
 */
function whatTheTileMayNotChange(composition) {
    if (!composition.isDrawn)
        return `not drawn (${composition.reason})`;
    const monitor = tileOf(composition, 'system');
    const sessions = tileOf(composition, 'sessions');
    const plates = composition.plates.map(plate => `${plate.groupId} ${plate.x} ${plate.width}`);
    const groupsOfTiles = composition.tiles.filter(tile => tile.cardId !== 'checks')
        .map(tile => `${tile.cardId} of ${tile.groupId}`).sort();
    return [
        composition.arrangement, monitor && `${monitor.monitorForm} ${monitor.x} ${monitor.width}`,
        sessions && `${sessions.x} ${sessions.width} ${sessions.columnCount}`, ...plates, ...groupsOfTiles,
    ].join('; ');
}

/**
 * The faults of a layout that names the checks tile against the same layout without it, across the grid: where the
 * tile is left out the two compositions are the same; where it is drawn, it changes nothing but the tile and the room
 * it takes, and the composition keeps its own checks. Where the cockpit is drawn only without the tile, the tile's
 * room is what it lacks.
 *
 * @param {Array<object>} groups - The layout with the tile.
 * @returns {{faults: string[], drawnCount: number, leftOutCount: number, drawnOnlyWithoutCount: number}} The faults,
 *     where the tile was drawn or left out, and where only the layout without it was drawn.
 */
function changesOnlyByTheTileFaults(groups) {
    const groupsWithout = withoutTheChecksTile(groups);
    const record = {faults: [], drawnCount: 0, leftOutCount: 0, drawnOnlyWithoutCount: 0};
    for (const width of GRID_WIDTHS_PX) {
        for (const height of GRID_HEIGHTS_PX) {
            for (const heldColumnCount of GRID_HELD_COLUMN_COUNTS) {
                const workArea = {x: 0, y: TOP_BAR_HEIGHT_PX, width, height};
                const withIt = cockpitComposition({workArea, groups, sessionsColumnCount: heldColumnCount});
                const without = cockpitComposition({
                    workArea, groups: groupsWithout, sessionsColumnCount: heldColumnCount,
                });
                const where = `${width}x${height}, ${heldColumnCount} held`;
                const sizes = DEFAULT_COCKPIT_SIZES;
                record.faults.push(...compositionFaults(withIt, {workArea, groups, sizes, heldColumnCount})
                    .map(fault => `${fault}, at ${where}`));
                if (!withIt.isDrawn && without.isDrawn) {
                    record.drawnOnlyWithoutCount++;
                    continue;
                }
                if (tileOf(withIt, 'checks') === null) {
                    record.leftOutCount += withIt.isDrawn ? 1 : 0;
                    if (JSON.stringify(withIt) !== JSON.stringify(without))
                        record.faults.push(`the tile is left out, and not as the layout without it, at ${where}`);
                    continue;
                }
                record.drawnCount++;
                const [mayNotChangeWith, mayNotChangeWithout] = [withIt, without].map(whatTheTileMayNotChange);
                if (mayNotChangeWith !== mayNotChangeWithout)
                    record.faults.push(`${mayNotChangeWith} with the tile, ${mayNotChangeWithout} without, at ${where}`);
            }
        }
    }
    return {...record, faults: record.faults.slice(0, FAULTS_SHOWN)};
}

test('cockpitCompositionChecks: at a grid of work areas, each layout that names the checks tile keeps every ' +
    'composition\'s own checks; where the tile is left out it is the layout without it, and where it is drawn it ' +
    'changes no arrangement, no monitor form, no plate, nor Sessions\' place or columns; only with the tile in the ' +
    'agents group does the cockpit need more room, the stack 88 px more height', () => {
    const results = Object.fromEntries(Object.entries(CHECKS_LAYOUTS).map(([name, groups]) =>
        [name, changesOnlyByTheTileFaults(groups)]));
    assertEqual(results, {
        inTheMachineGroup: {faults: [], drawnCount: 350, leftOutCount: 76, drawnOnlyWithoutCount: 0},
        inTheAgentsGroup: {faults: [], drawnCount: 416, leftOutCount: 0, drawnOnlyWithoutCount: 10},
        firstInTheMachineGroup: {faults: [], drawnCount: 350, leftOutCount: 76, drawnOnlyWithoutCount: 0},
        inOneGroupOfFive: {faults: [], drawnCount: 350, leftOutCount: 92, drawnOnlyWithoutCount: 0},
        withConnectionsBesideTheMachine: {faults: [], drawnCount: 232, leftOutCount: 142, drawnOnlyWithoutCount: 0},
        inAGroupOfItsOwn: {faults: [], drawnCount: 0, leftOutCount: 426, drawnOnlyWithoutCount: 0},
    });
});

test('cockpitCompositionChecks: the tile named first in the machine group stands where it stands named last', () => {
    const at = groups => placementsOf(composeAt(1536, 928, {groups})).tiles;
    assertEqual(at(CHECKS_LAYOUTS.firstInTheMachineGroup), at(CHECKS_LAYOUTS.inTheMachineGroup));
});

test('cockpitCompositionChecks: a group of the checks tile alone draws nothing, has no plate and takes no room', () => {
    assertEqual(placementsOf(composeAt(1536, 928, {groups: CHECKS_LAYOUTS.inAGroupOfItsOwn})),
        placementsOf(composeAt(1536, 928)));
});

test('cockpitCompositionChecks: version skew: a card id a release does not know, as `checks` is to every release ' +
    'before this one, composes as the layout without it, in the machine group or the agents group: nothing drawn ' +
    'for it and no room taken, so an older copy of the code a layout reaches before the next login draws as before',
() => {
    const withAnUnknownCard = groups => groups.map(group => ({...group, cards: [...group.cards, 'weather']}));
    const withAnUnknownCardInTheAgentsGroup = TEMPLATE_GROUPS.map((group, groupIndex) =>
        (groupIndex === 1 ? {...group, cards: [...group.cards, 'weather']} : group));
    const at = groups => placementsOf(composeAt(1536, 928, {groups}));
    assertEqual([
        at(withAnUnknownCard(TEMPLATE_GROUPS)), at(withAnUnknownCard(TEMPLATE_GROUPS).slice(1)),
        at(withAnUnknownCardInTheAgentsGroup),
    ], [at(TEMPLATE_GROUPS), at(TEMPLATE_GROUPS.slice(1)), at(TEMPLATE_GROUPS)]);
});

/** The room "Checks held" takes in its plate's legend, as a read gives it: its cell and the gap before it. */
const CHECKS_HELD_CAPTION_ROOM_PX = 104;
/** The template's two plates' legends, as a read gives them, and the same with the machine plate's "Checks held". */
const TEMPLATE_LEGENDS_PX = Object.freeze([610, 300]);
const LEGENDS_WITH_CHECKS_HELD_PX = Object.freeze([610 + CHECKS_HELD_CAPTION_ROOM_PX, 300]);

test('cockpitCompositionChecks: where the tile in the machine group is left out, as on a 1366 x 768 screen, its ' +
    'plate\'s "Checks held" takes no room: with the legends a read gives and the room it gives that caption, the ' +
    'composition is the template\'s with the template\'s legends; where the tile is drawn the plate is as wide as ' +
    'its legend with the caption; with no room known for it (the default sizes) the legend is taken whole', () => {
    const sizes = {...DEFAULT_COCKPIT_SIZES,
        checks: {...DEFAULT_COCKPIT_SIZES.checks, heldCaptionRoomPx: CHECKS_HELD_CAPTION_ROOM_PX}};
    const at = (width, height, groups, plateLegendWidthsPx) =>
        composeAt(width, height, {groups, sizes, plateLegendWidthsPx, y: TOP_BAR_HEIGHT_PX});
    assertEqual({
        leftOut: at(1366, 736, CHECKS_LAYOUTS.inTheMachineGroup, LEGENDS_WITH_CHECKS_HELD_PX),
        drawnPlates: placementsOf(at(1536, 928, CHECKS_LAYOUTS.inTheMachineGroup, LEGENDS_WITH_CHECKS_HELD_PX)).plates,
        withNoRoomKnown: composeAt(1366, 736, {groups: CHECKS_LAYOUTS.inTheMachineGroup,
            plateLegendWidthsPx: LEGENDS_WITH_CHECKS_HELD_PX, y: TOP_BAR_HEIGHT_PX}).plates[0].width,
    }, {
        leftOut: at(1366, 736, TEMPLATE_GROUPS, TEMPLATE_LEGENDS_PX),
        drawnPlates: ['machine 24,56 714x26', 'agents 948,56 300x26'],
        withNoRoomKnown: 610 + CHECKS_HELD_CAPTION_ROOM_PX,
    });
});

test('cockpitCompositionChecks: in one group of five, side by side under one plate, the checks tile stands in the ' +
    'machine\'s column, under Connections', () => {
    assertEqual(placementsOf(composeAt(1920, 1080, {groups: CHECKS_LAYOUTS.inOneGroupOfFive, heldColumnCount: 2})), {
        arrangement: 'side-by-side',
        plates: ['g0 24,55 1872x26'],
        tiles: ['system 24,89 768x384 wide', 'apps 24,489 768x328 10', 'connections 24,833 768x56 line',
            'checks 24,905 768x72 null', 'sessions 816,89 1080x888 2'],
    });
});

test('cockpitCompositionChecks: in a group of Connections beside the monitor\'s group, the tile stands under ' +
    'Connections where the monitor stays wide with it, Heaviest giving rows; on 1366 x 768 it is left out, the ' +
    'composition the layout\'s without it', () => {
    const at = (width, height, groups) => placementsOf(composeAt(width, height, {groups, y: TOP_BAR_HEIGHT_PX}));
    const groups = CHECKS_LAYOUTS.withConnectionsBesideTheMachine;
    assertEqual({laptop: at(1536, 928, groups).tiles, small: at(1366, 736, groups)}, {
        laptop: ['system 24,90 892x384 wide', 'apps 24,490 892x232 6', 'connections 24,788 892x56 line',
            'checks 24,860 892x72 null', 'sessions 948,90 564x842 1'],
        small: at(1366, 736, withoutTheChecksTile(groups)),
    });
});

test('cockpitCompositionChecks: in one row, the tile stands under the last tile of a group that draws no Heaviest, ' +
    'Connections here; a group whose last tile is the monitor leaves it out, since the monitor\'s height is its form\'s',
() => {
    const underConnections = layoutOf(['system', 'connections', 'checks'], ['apps'], ['sessions']);
    const underTheMonitor = layoutOf(['system', 'checks'], ['apps', 'connections'], ['sessions']);
    const at = groups => placementsOf(composeAt(3440, 1440, {groups, heldColumnCount: 3}));
    assertEqual({underConnections: at(underConnections).tiles, underTheMonitor: at(underTheMonitor)}, {
        underConnections: ['system 24,521 764x384 wide', 'connections 812,521 300x296 list', 'checks 812,833 300x72 null',
            'apps 1144,521 624x384 10', 'sessions 1800,521 1616x384 3'],
        underTheMonitor: at(withoutTheChecksTile(underTheMonitor)),
    });
});

test('cockpitCompositionChecks: in the agents group the tile is drawn wherever the cockpit is drawn', () => {
    const notDrawnThere = [];
    for (const width of GRID_WIDTHS_PX) {
        for (const height of GRID_HEIGHTS_PX) {
            const composition = composeAt(width, height, {groups: CHECKS_LAYOUTS.inTheAgentsGroup});
            if (composition.isDrawn && tileOf(composition, 'checks') === null)
                notDrawnThere.push(`${width}x${height}`);
        }
    }
    assertEqual(notDrawnThere, []);
});

// ---------------------------------------------------------------------------------------------------------------
// The least work areas
// ---------------------------------------------------------------------------------------------------------------

test('leastCockpitWorkAreas: the checks tile in the machine group needs no more room than the template, since it is ' +
    'left out first; in the agents group the stack needs 88 px more height, side by side none', () => {
    assertEqual({
        machine: leastCockpitWorkAreas(CHECKS_LAYOUTS.inTheMachineGroup),
        agents: leastCockpitWorkAreas(CHECKS_LAYOUTS.inTheAgentsGroup),
    }, {
        machine: leastCockpitWorkAreas(TEMPLATE_GROUPS),
        agents: [
            {arrangement: 'side-by-side', width: 1280, height: 658}, {arrangement: 'stacked', width: 648, height: 1066},
        ],
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Walks
// ---------------------------------------------------------------------------------------------------------------

/**
 * Walks every layout that names the checks tile along one length, at each of the other's lengths, with one column of
 * Sessions held and with three.
 *
 * @param {string} growingLength - A WALKED_LENGTH.
 * @param {{from: number, to: number}} walkedRangePx - The growing length's range.
 * @param {number[]} fixedLengthsPx - The other length's values.
 * @param {object} sizes - The sizes.
 * @returns {object} What a walk row reads of the walks' record.
 */
function walkEveryChecksLayout(growingLength, walkedRangePx, fixedLengthsPx, sizes) {
    const record = newWalkRecord();
    for (const [layoutName, groups] of Object.entries(CHECKS_LAYOUTS)) {
        for (const heldColumnCount of GRID_HELD_COLUMN_COUNTS) {
            for (const fixedLengthPx of fixedLengthsPx) {
                walkCompositions({
                    groups, layoutName, sizes, growingLength, fixedLengthPx,
                    fromPx: walkedRangePx.from, toPx: walkedRangePx.to, heldColumnCount,
                }, record);
            }
        }
    }
    return {
        compositionCount: record.compositionCount,
        faults: record.faults.slice(0, FAULTS_SHOWN),
        arrangementChanges: [...record.arrangementChanges.keys()].sort(),
        tradesMet: [...record.tradesMet.keys()].sort(),
    };
}

/**
 * @param {{from: number, to: number}} walkedRangePx - A walk's range.
 * @param {number[]} fixedLengthsPx - The other length's values.
 * @returns {number} How many compositions walkEveryChecksLayout checks.
 */
function walkedCompositionCount(walkedRangePx, fixedLengthsPx) {
    const walkCount = Object.keys(CHECKS_LAYOUTS).length * GRID_HELD_COLUMN_COUNTS.length * fixedLengthsPx.length;
    return walkCount * (walkedRangePx.to - walkedRangePx.from + 1);
}

test('cockpitCompositionChecks walks: along the height, one pixel at a time from 300 to 1800 px at three widths, ' +
    'each layout that names the checks tile keeps every composition\'s own checks, never loses a drawn cockpit or ' +
    'the tile once drawn, and inside one arrangement nothing falls but where the tile arrives', () => {
    for (const sizes of [DEFAULT_COCKPIT_SIZES, SIZES_WITH_ST_LINE_BOXES]) {
        assertEqual(walkEveryChecksLayout(WALKED_LENGTH.HEIGHT, WALKED_HEIGHTS_PX, WIDTHS_WALKED_ALONG_PX, sizes), {
            compositionCount: walkedCompositionCount(WALKED_HEIGHTS_PX, WIDTHS_WALKED_ALONG_PX),
            faults: [],
            arrangementChanges: ['side-by-side to stacked as the height grows'],
            tradesMet: [COMPOSITION_TRADE.CONNECTIONS_GOES_TO_ONE_LINE, COMPOSITION_TRADE.CHECKS_TILE_ARRIVES].sort(),
        });
    }
});

test('cockpitCompositionChecks walks: along the width, one pixel at a time from 600 to 3600 px at three heights, ' +
    'each layout that names the checks tile keeps every composition\'s own checks, and inside one arrangement ' +
    'nothing falls but at the trades the template makes', () => {
    const walks = walkEveryChecksLayout(WALKED_LENGTH.WIDTH, WALKED_WIDTHS_PX, HEIGHTS_WALKED_ALONG_PX,
        DEFAULT_COCKPIT_SIZES);
    assertEqual(walks, {
        compositionCount: walkedCompositionCount(WALKED_WIDTHS_PX, HEIGHTS_WALKED_ALONG_PX),
        faults: [],
        arrangementChanges: ['side-by-side to one-row as the width grows', 'stacked to side-by-side as the width grows'],
        tradesMet: [COMPOSITION_TRADE.SESSIONS_GAINS_A_COLUMN, COMPOSITION_TRADE.A_COLUMN_REACHES_THE_PAIR_WIDTH].sort(),
    });
});

test('cockpitCompositionChecks walks: the checks find a checks tile out of place, of another height, or left out ' +
    'where its group draws neither the monitor nor is in one row', () => {
    const groups = CHECKS_LAYOUTS.inTheAgentsGroup;
    const workArea = {x: 0, y: 0, width: 1536, height: 928};
    const composition = cockpitComposition({workArea, groups});
    const doctoredWith = change => {
        const tiles = composition.tiles.map(tile => tile.cardId === 'checks' ? change(tile) : tile)
            .filter(tile => tile !== null);
        return compositionFaults({...composition, tiles}, {workArea, groups, sizes: DEFAULT_COCKPIT_SIZES}).length > 0;
    };
    assertEqual({
        asComposed: compositionFaults(composition, {workArea, groups, sizes: DEFAULT_COCKPIT_SIZES}),
        movedUp: doctoredWith(tile => ({...tile, y: tile.y - 4})),
        narrower: doctoredWith(tile => ({...tile, width: tile.width - 4})),
        taller: doctoredWith(tile => ({...tile, y: tile.y - 4, height: tile.height + 4})),
        leftOut: doctoredWith(() => null),
    }, {asComposed: [], movedUp: true, narrower: true, taller: true, leftOut: true});
});
