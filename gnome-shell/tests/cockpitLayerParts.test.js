// lib/cockpitLayerParts.js: which plates and tiles the cockpit's layer holds for a layout, and how each is laid out
// from one composition and one read of the cockpit's lengths.
import {test, assertEqual} from './harness.js';
import {LAYOUTS, TEMPLATE_GROUPS, layoutOf} from './cockpitCompositionFixtures.js';
import {cockpitComposition} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitComposition.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {
    DEFAULT_COCKPIT_LENGTHS, annunciatorCellHeightPx, cockpitLayerPartsOf, cockpitPartLayoutFailureContext,
    cockpitPlacementOf, cockpitPlateLayout, cockpitTileLayout, isSameCockpitPlacement,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitLayerParts.js';
import {LineKind} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredLengths.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsFlow.js';

/** One read of the cockpit's lengths, each part told from the others by a value of its own. */
const LINE_BOXES_PX = Object.freeze({[LineKind.ANNUNCIATOR]: 13, [LineKind.ROW]: 18, [LineKind.DETAIL]: 17});
const READ_LENGTHS = Object.freeze({
    sheet: DEFAULT_COCKPIT_SIZES,
    sessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
    lineBoxesPx: LINE_BOXES_PX,
    textWidthsPx: Object.freeze({
        monitor: Object.freeze({figure: 164, unit: 32, detail: 173, meterName: 37, meterPercent: 41}),
        heaviest: Object.freeze({rankingName: 117, rankingValue: 57}),
        sessions: Object.freeze({age: 45, memory: 56, nameBesideStrip: 169, fullName: 268}),
    }),
    countSlotWidthPx: 138,
});
const FULL_HD_WORK_AREA = Object.freeze({x: 0, y: 32, width: 1920, height: 1048});

/**
 * @param {object[]} groups - A layout's groups.
 * @param {object} [workArea] - The work area; a full HD monitor's unless given.
 * @returns {object} The layout's composition there, with two columns of Sessions held.
 */
function compositionOf(groups, workArea = FULL_HD_WORK_AREA) {
    return cockpitComposition({workArea, groups, sizes: READ_LENGTHS.sheet, sessionsColumnCount: 2});
}

/**
 * @param {object[]} groups - A layout's groups.
 * @param {string} cardId - A card the layout draws.
 * @param {object} [lengths] - The read; READ_LENGTHS unless given.
 * @returns {object} That tile's layout on the full HD work area.
 */
function tileLayoutOf(groups, cardId, lengths = READ_LENGTHS) {
    const composition = compositionOf(groups);
    const tile = composition.tiles.find(candidate => candidate.cardId === cardId);
    const hasSessionsTile = composition.sessions !== null;
    return cockpitTileLayout({tile, lengths, hasSessionsTile});
}

test('cockpitLayerParts: the template\'s layer holds one plate a group, each with its group\'s captions and cards ' +
    'under the id plate:<the group\'s place>, and the four tiles in the layout\'s order', () => {
    const {plates, tileCardIds} = cockpitLayerPartsOf(TEMPLATE_GROUPS);
    assertEqual({
        tileCardIds,
        plates: plates.map(({plateId, groupIndex, plateCaptions}) =>
            [plateId, groupIndex, plateCaptions.groupCaption, plateCaptions.drawnCardIds]),
    }, {
        tileCardIds: ['system', 'apps', 'connections', 'sessions'],
        plates: [
            ['plate:0', 0, TEMPLATE_GROUPS[0].caption, ['system', 'apps', 'connections']],
            ['plate:1', 1, TEMPLATE_GROUPS[1].caption, ['sessions']],
        ],
    });
});

test('cockpitLayerParts: a group that draws no card has no plate, and the plates after it keep their groups\' ' +
    'places: with an unknown card\'s group first, the plates are plate:1 and plate:2, each with its own group\'s ' +
    'captions, as the composition names them', () => {
    const groups = layoutOf(['weather'], ['system', 'apps'], ['sessions', 'system']);
    const {plates, tileCardIds} = cockpitLayerPartsOf(groups);
    assertEqual({
        tileCardIds,
        plates: plates.map(({plateId, groupIndex, plateCaptions}) =>
            [plateId, groupIndex, plateCaptions.groupCaption, plateCaptions.drawnCardIds]),
        compositionsPlates: compositionOf(groups).plates.map(plate => plate.groupIndex),
    }, {
        // The second `system` is drawn once, at its first place.
        tileCardIds: ['system', 'apps', 'sessions'],
        plates: [['plate:1', 1, 'G1', ['system', 'apps']], ['plate:2', 2, 'G2', ['sessions']]],
        compositionsPlates: [1, 2],
    });
});

test('cockpitLayerParts: a plate keeps its id through a layout change that keeps its group\'s place (a card ' +
    'added, a caption changed), and a layout that draws no card, or is no list, holds no part', () => {
    const idsOf = groups => cockpitLayerPartsOf(groups).plates.map(plate => plate.plateId);
    const withACardMore = TEMPLATE_GROUPS.map((group, groupIndex) =>
        groupIndex === 1 ? {...group, caption: 'Another caption', cards: [...group.cards, 'weather']} : group);
    const noPart = {plates: [], tileCardIds: []};
    assertEqual({
        template: idsOf(TEMPLATE_GROUPS), withACardMore: idsOf(withACardMore),
        oneGroupOfFour: idsOf(LAYOUTS.oneGroupOfFour),
        noKnownCard: cockpitLayerPartsOf(layoutOf(['weather'], [])), notAList: cockpitLayerPartsOf(null),
    }, {
        template: ['plate:0', 'plate:1'], withACardMore: ['plate:0', 'plate:1'], oneGroupOfFour: ['plate:0'],
        noKnownCard: noPart, notAList: noPart,
    });
});

test('cockpitLayerParts: each tile is handed its rectangle\'s size, its form and the lengths of the read the ' +
    'composition was computed with: the monitor its form, the line boxes and the now column its own text widths ' +
    'make; Heaviest its rows, its text widths and the sheet\'s stop; Connections its form; Sessions its columns, ' +
    'the flow\'s lengths, its text widths and the sheet\'s gap between two columns', () => {
    assertEqual({
        monitor: tileLayoutOf(TEMPLATE_GROUPS, 'system'),
        heaviest: tileLayoutOf(TEMPLATE_GROUPS, 'apps'),
        connections: tileLayoutOf(TEMPLATE_GROUPS, 'connections'),
        sessions: tileLayoutOf(TEMPLATE_GROUPS, 'sessions'),
    }, {
        monitor: {
            widthPx: 760, heightPx: 384, form: 'wide', hasAgentsTrack: true, lineBoxesPx: LINE_BOXES_PX,
            // The figure, the gap to its unit and the unit: 164 + 6 + 32, wider than the detail line's 173.
            nowColumnWidthPx: 202,
        },
        heaviest: {
            widthPx: 760, heightPx: 328, rankingRowCount: 10, lineBoxesPx: LINE_BOXES_PX,
            textWidthsPx: READ_LENGTHS.textWidthsPx.heaviest, stopWidthPx: DEFAULT_COCKPIT_SIZES.heaviest.stopWidthPx,
        },
        connections: {widthPx: 760, heightPx: 56, connectionsForm: 'line', lineBoxesPx: LINE_BOXES_PX},
        sessions: {
            widthPx: 1080, heightPx: 800, columnCount: 2, lengths: DEFAULT_SESSIONS_TILE_LENGTHS,
            lineBoxesPx: LINE_BOXES_PX, textWidthsPx: READ_LENGTHS.textWidthsPx.sessions,
            columnGapPx: DEFAULT_COCKPIT_SIZES.sessions.columnGapPx,
        },
    });
});

test('cockpitLayerParts: the checks queue\'s tile is handed its rectangle\'s size and the line boxes, in the agents ' +
    'group or the machine group; the layer holds it and its group\'s plate carries Checks held', () => {
    const inTheAgents = [TEMPLATE_GROUPS[0], {...TEMPLATE_GROUPS[1], cards: ['sessions', 'checks']}];
    const inTheMachine = [{...TEMPLATE_GROUPS[0], cards: [...TEMPLATE_GROUPS[0].cards, 'checks']}, TEMPLATE_GROUPS[1]];
    const {plates, tileCardIds} = cockpitLayerPartsOf(inTheAgents);
    const sizesOf = layout => [layout.heightPx, layout.lineBoxesPx, Object.keys(layout).sort()];
    assertEqual({
        agents: sizesOf(tileLayoutOf(inTheAgents, 'checks')),
        machine: sizesOf(tileLayoutOf(inTheMachine, 'checks')),
        tileCardIds,
        lastCaptions: plates.map(({plateCaptions}) => plateCaptions.captions.at(-1)),
    }, {
        agents: [72, LINE_BOXES_PX, ['heightPx', 'lineBoxesPx', 'widthPx']],
        machine: [72, LINE_BOXES_PX, ['heightPx', 'lineBoxesPx', 'widthPx']],
        tileCardIds: ['system', 'apps', 'connections', 'sessions', 'checks'],
        lastCaptions: ['Stale', 'Checks held'],
    });
});

test('cockpitLayerParts: the monitor draws its agents track only where the layout draws the Sessions tile, ' +
    'whatever form it takes: a layout with no sessions card hands it none', () => {
    assertEqual({
        withSessions: tileLayoutOf(TEMPLATE_GROUPS, 'system').hasAgentsTrack,
        withoutSessions: tileLayoutOf(LAYOUTS.noSessionsCard, 'system').hasAgentsTrack,
        formWithoutSessions: tileLayoutOf(LAYOUTS.noSessionsCard, 'system').form,
    }, {withSessions: true, withoutSessions: false, formWithoutSessions: 'wide'});
});

test('cockpitLayerParts: a plate is handed its rectangle\'s size, whether its legend is short, the measured ' +
    '"Waiting on you" slot and a cell\'s height, the annunciator\'s line box and the cell\'s fixed 5 px', () => {
    const [machinePlate] = compositionOf(TEMPLATE_GROUPS).plates;
    const narrowPlate = {...machinePlate, width: 300, isLegendShort: true};
    assertEqual({
        whole: cockpitPlateLayout({plate: machinePlate, lengths: READ_LENGTHS}),
        short: cockpitPlateLayout({plate: narrowPlate, lengths: READ_LENGTHS}),
    }, {
        whole: {widthPx: 760, heightPx: 26, isLegendShort: false, countSlotWidthPx: 138, cellHeightPx: 18},
        short: {widthPx: 300, heightPx: 26, isLegendShort: true, countSlotWidthPx: 138, cellHeightPx: 18},
    });
});

test('cockpitLayerParts: a cell\'s height is the annunciator\'s line box, whole, and the cell\'s fixed part; it is ' +
    'not known where the line box was not read', () => {
    const heightWith = annunciatorLineBoxPx => annunciatorCellHeightPx({[LineKind.ANNUNCIATOR]: annunciatorLineBoxPx});
    assertEqual({
        read: [13, 17, 19.2].map(heightWith),
        notRead: [null, undefined, NaN, 0, -4, '13'].map(heightWith),
        noLineBoxes: [annunciatorCellHeightPx(null), annunciatorCellHeightPx(undefined), annunciatorCellHeightPx('lines')],
    }, {read: [18, 22, 25], notRead: [null, null, null, null, null, null], noLineBoxes: [null, null, null]});
});

test('cockpitLayerParts: the lengths with nothing measured are the composition\'s default sizes with the ' +
    'monitor\'s heights held to its need at the default text size, the Sessions tile\'s default lengths, and ' +
    'nothing read; each tile and plate laid out from them takes its own defaults', () => {
    const {sheet, sessionsLengths, lineBoxesPx, textWidthsPx, plateLegendWidthsPx, countSlotWidthPx} =
        DEFAULT_COCKPIT_LENGTHS;
    const [machinePlate] = compositionOf(TEMPLATE_GROUPS).plates;
    assertEqual({
        monitorHeights: sheet.monitor.heightPxByForm,
        othersAreTheDefaults: JSON.stringify({...sheet, monitor: {...sheet.monitor, heightPxByForm: null}}) ===
            JSON.stringify({...DEFAULT_COCKPIT_SIZES, monitor: {...DEFAULT_COCKPIT_SIZES.monitor, heightPxByForm: null}}),
        isFrozen: Object.isFrozen(DEFAULT_COCKPIT_LENGTHS),
        rest: {sessionsLengths, lineBoxesPx, textWidthsPx, plateLegendWidthsPx, countSlotWidthPx},
        monitorNowColumnPx: tileLayoutOf(TEMPLATE_GROUPS, 'system', DEFAULT_COCKPIT_LENGTHS).nowColumnWidthPx,
        heaviestTextWidthsPx: tileLayoutOf(TEMPLATE_GROUPS, 'apps', DEFAULT_COCKPIT_LENGTHS).textWidthsPx,
        plate: cockpitPlateLayout({plate: machinePlate, lengths: DEFAULT_COCKPIT_LENGTHS}),
    }, {
        monitorHeights: {wide: 388, medium: 355, small: 333}, othersAreTheDefaults: true, isFrozen: true,
        rest: {
            sessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS, lineBoxesPx: null, textWidthsPx: {},
            plateLegendWidthsPx: [], countSlotWidthPx: null,
        },
        // The default text size's column: the figure's 128, the gap's 6 and the unit's 26.
        monitorNowColumnPx: 160,
        heaviestTextWidthsPx: undefined,
        plate: {widthPx: 760, heightPx: 26, isLegendShort: false, countSlotWidthPx: null, cellHeightPx: null},
    });
});

test('cockpitLayerParts: a placement asked of the layer is the one it already made only on the same monitor, by ' +
    'the very composition and with lengths of the same values: a read again that measures the same gives new ' +
    'objects and places nothing, while one length changed, a composition computed again or another monitor places ' +
    'again; nothing is made before the first placement, nor after a new layout forgot it', () => {
    const cockpitMonitorIndex = 1;
    const composition = compositionOf(TEMPLATE_GROUPS);
    const made = cockpitPlacementOf(cockpitMonitorIndex, composition, READ_LENGTHS);
    const lengthsReadAgainTheSame = JSON.parse(JSON.stringify(READ_LENGTHS));
    const lengthsWithATallerRow = {...READ_LENGTHS, lineBoxesPx: {...LINE_BOXES_PX, [LineKind.ROW]: 19}};
    const isMade = (monitorIndex, askedComposition, lengths) =>
        isSameCockpitPlacement(made, cockpitPlacementOf(monitorIndex, askedComposition, lengths));
    assertEqual({
        theSameAgain: isMade(cockpitMonitorIndex, composition, READ_LENGTHS),
        lengthsReadAgainTheSame: isMade(cockpitMonitorIndex, composition, lengthsReadAgainTheSame),
        areTheLengthsReadAgainNewObjects: lengthsReadAgainTheSame.lineBoxesPx !== READ_LENGTHS.lineBoxesPx,
        aLengthChanged: isMade(cockpitMonitorIndex, composition, lengthsWithATallerRow),
        composedAgain: isMade(cockpitMonitorIndex, compositionOf(TEMPLATE_GROUPS), READ_LENGTHS),
        anotherMonitor: isMade(cockpitMonitorIndex + 1, composition, READ_LENGTHS),
        noneMadeYet: isSameCockpitPlacement(null, made),
    }, {
        theSameAgain: true, lengthsReadAgainTheSame: true, areTheLengthsReadAgainNewObjects: true,
        aLengthChanged: false, composedAgain: false, anotherMonitor: false, noneMadeYet: false,
    });
});

test('cockpitLayerParts: the journal line for a part that could not be laid out at a placement names the part, ' +
    'so each tile and each plate has a context, and with it a rate limit, of its own, and none is the draws\' ' +
    'one', () => {
    const partIds = ['system', 'apps', 'connections', 'sessions', 'plate:0', 'plate:1'];
    const contexts = partIds.map(cockpitPartLayoutFailureContext);
    assertEqual({
        contexts,
        distinctCount: new Set(contexts).size,
        isAnyTheDrawsOwn: contexts.includes('cockpit layer could not draw a part'),
    }, {
        contexts: partIds.map(partId => `cockpit layer could not lay out its part ${partId} at a placement`),
        distinctCount: partIds.length,
        isAnyTheDrawsOwn: false,
    });
});
