// lib/measuredMonitorHeights.js: the layout's sheet with each of the monitor's three heights held to what the tile
// needs, at the line boxes St gave in the nested shell at text scaling 1, 1.25 and 1.5, and at odd ones.
import {test, assertEqual} from './harness.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {LineKind, measuredSheet} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredLengths.js';
import {
    sheetHoldingMonitorHeightNeeds,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredMonitorHeights.js';
import {monitorHeightNeedPx} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorGeometry.js';

/**
 * @param {number[]} heightsPx - The annunciator, group caption, scale, label, group heading, detail, row, waiting
 *     name, title, figure and small figure line boxes, in that order.
 * @returns {object} The line boxes, keyed by LineKind value.
 */
function lineBoxes([annunciator, groupCaption, scale, label, groupHeading, detail, row, waitingName, title, figure,
    smallFigure]) {
    return {
        [LineKind.ANNUNCIATOR]: annunciator, [LineKind.GROUP_CAPTION]: groupCaption, [LineKind.SCALE]: scale,
        [LineKind.LABEL]: label, [LineKind.GROUP_HEADING]: groupHeading, [LineKind.GROUP_HEADING_COUNT]: groupHeading,
        [LineKind.DETAIL]: detail, [LineKind.ROW]: row, [LineKind.WAITING_NAME]: waitingName, [LineKind.TITLE]: title,
        [LineKind.FIGURE]: figure, [LineKind.FIGURE_SMALL]: smallFigure,
    };
}

/** St's line boxes at text scaling 1, 1.25 and 1.5 (Ubuntu Sans 11 pt), every kind a length needs. */
const ST_LINE_BOXES_BY_SCALING = Object.freeze({
    1: lineBoxes([13, 15, 14, 16, 16, 17, 18, 21, 23, 63, 54]),
    1.25: lineBoxes([17, 18, 17, 19, 20, 21, 23, 26, 30, 79, 67]),
    1.5: lineBoxes([20, 22, 21, 22, 23, 25, 27, 31, 35, 95, 81]),
});
const TEXT_SCALINGS = [1, 1.25, 1.5];
const FORMS = ['wide', 'medium', 'small'];
/** A ranking's fewest rows in a composition, beside which Connections stands as a list. */
const LEAST_RANKING_ROW_COUNT = DEFAULT_COCKPIT_SIZES.heaviest.leastRowCount;

/**
 * The sheet a read gives at one text scaling: its heights measured, then the monitor's held to its need.
 *
 * @param {number} scaling - 1, 1.25 or 1.5.
 * @returns {{measured: object, held: object, lineBoxesPx: object}} The measured sheet, the held one and the lines.
 */
function sheetsAtScaling(scaling) {
    const lineBoxesPx = ST_LINE_BOXES_BY_SCALING[scaling];
    const measured = measuredSheet(DEFAULT_COCKPIT_SIZES, lineBoxesPx).sheet;
    return {measured, held: sheetHoldingMonitorHeightNeeds(measured, lineBoxesPx), lineBoxesPx};
}

test('measuredMonitorHeights: at St\'s line boxes of text scaling 1, 1.25 and 1.5 no form\'s sheet height is under ' +
    'what the tile needs there, where the heights\' own sums are 17 to 57 px under it at 1.25 and 1.5', () => {
    const shortfallsPx = heightPxByFormOf => TEXT_SCALINGS.map(scaling => {
        const sheets = sheetsAtScaling(scaling);
        const {lineBoxesPx} = sheets;
        return FORMS.map(form => monitorHeightNeedPx({form, lineBoxesPx}) - heightPxByFormOf(sheets)[form]);
    });
    assertEqual({
        held: shortfallsPx(({held}) => held.monitor.heightPxByForm),
        measuredAlone: shortfallsPx(({measured}) => measured.monitor.heightPxByForm),
    }, {
        held: [[0, 0, 0], [0, 0, 0], [0, 0, 0]],
        measuredAlone: [[0, 0, 2], [17, 20, 20], [51, 57, 55]],
    });
});

test('measuredMonitorHeights: at text scaling 1 the wide and medium forms keep their heights, 388 and 355, and the ' +
    'small form gains the 2 px its figures need, 333; at 1.25 they are 439, 405 and 381, at 1.5 504, 469 and 443', () =>
    assertEqual(TEXT_SCALINGS.map(scaling => {
        const {heightPxByForm} = sheetsAtScaling(scaling).held.monitor;
        return FORMS.map(form => heightPxByForm[form]);
    }), [[388, 355, 333], [439, 405, 381], [504, 469, 443]]));

test('measuredMonitorHeights: the Connections list\'s least height is never over Heaviest at its fewest rows, at ' +
    'the same three text scalings, so a pair\'s row holds the list', () =>
    assertEqual(TEXT_SCALINGS.map(scaling => {
        const {heaviest, connections} = sheetsAtScaling(scaling).held;
        const heaviestAtItsFewestRowsPx = heaviest.fixedHeightPx + LEAST_RANKING_ROW_COUNT * heaviest.rowHeightPx;
        return [connections.listLeastHeightPx, heaviestAtItsFewestRowsPx,
            connections.listLeastHeightPx <= heaviestAtItsFewestRowsPx];
    }), [[232, 233, true], [232, 274, true], [232, 307, true]]));

test('measuredMonitorHeights: only the monitor\'s heights change: every other length comes through as it is, the ' +
    'sheet handed in is left as it was, and the copy is frozen along the path it sets', () => {
    const {measured, held} = sheetsAtScaling(1.5);
    const measuredBefore = JSON.stringify(measured);
    const jsonWithoutMonitorHeights = sheet =>
        JSON.stringify({...sheet, monitor: {...sheet.monitor, heightPxByForm: null}});
    assertEqual({
        othersAreTheSame: jsonWithoutMonitorHeights(held) === jsonWithoutMonitorHeights(measured),
        isSheetLeftAsItWas: JSON.stringify(sheetsAtScaling(1.5).measured) === measuredBefore,
        isCopy: held !== measured,
        frozen: [Object.isFrozen(held), Object.isFrozen(held.monitor), Object.isFrozen(held.monitor.heightPxByForm)],
        sharesWhatItDidNotSet: held.heaviest === measured.heaviest,
    }, {
        othersAreTheSame: true, isSheetLeftAsItWas: true, isCopy: true, frozen: [true, true, true],
        sharesWhatItDidNotSet: true,
    });
});

test('measuredMonitorHeights: a sheet whose heights already hold the need is given back itself, and a form over ' +
    'its need keeps its height', () => {
    const lineBoxesPx = ST_LINE_BOXES_BY_SCALING[1];
    const tallSheet = {monitor: {heightPxByForm: {wide: 600, medium: 355, small: 333}}};
    const held = sheetHoldingMonitorHeightNeeds(tallSheet, lineBoxesPx);
    assertEqual({isItself: held === tallSheet, heights: held.monitor.heightPxByForm},
        {isItself: true, heights: {wide: 600, medium: 355, small: 333}});
});

test('measuredMonitorHeights: line boxes that were not read hold the need at the default text size\'s, which the ' +
    'tile draws with then: the default sheet\'s 384, 352 and 328 become 388, 355 and 333', () => {
    const heightsWith = lineBoxesPx =>
        sheetHoldingMonitorHeightNeeds(DEFAULT_COCKPIT_SIZES, lineBoxesPx).monitor.heightPxByForm;
    const atTheDefaultTextSize = {wide: 388, medium: 355, small: 333};
    assertEqual({
        defaults: DEFAULT_COCKPIT_SIZES.monitor.heightPxByForm, none: heightsWith(null),
        notAnObject: heightsWith('lines'),
        everyKindUnread: heightsWith(Object.fromEntries(Object.values(LineKind).map(lineKind => [lineKind, null]))),
    }, {
        defaults: {wide: 384, medium: 352, small: 328}, none: atTheDefaultTextSize, notAnObject: atTheDefaultTextSize,
        everyKindUnread: atTheDefaultTextSize,
    });
});

test('measuredMonitorHeights: a sheet with no height for a form takes the need there, one that is not an object ' +
    'gives the needs alone, and a need past 32 768 px leaves the sheet\'s height', () => {
    const lineBoxesPx = ST_LINE_BOXES_BY_SCALING[1];
    const hugeLineBoxesPx = {...lineBoxesPx, [LineKind.FIGURE]: 32768, [LineKind.FIGURE_SMALL]: 32768};
    const sheetWithHeights = heightPxByForm => ({monitor: {heightPxByForm}});
    assertEqual({
        noHeightForAForm: sheetHoldingMonitorHeightNeeds(sheetWithHeights({wide: NaN, small: '333'}), lineBoxesPx),
        notAnObject: sheetHoldingMonitorHeightNeeds(null, lineBoxesPx),
        needPastTheBound: sheetHoldingMonitorHeightNeeds(sheetWithHeights({wide: 388, medium: 355, small: 333}),
            hugeLineBoxesPx),
    }, {
        noHeightForAForm: sheetWithHeights({wide: 388, small: 333, medium: 355}),
        notAnObject: sheetWithHeights({wide: 388, medium: 355, small: 333}),
        needPastTheBound: sheetWithHeights({wide: 388, medium: 355, small: 333}),
    });
});
