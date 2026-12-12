// lib/monitorPresentBoxes.js: each of the monitor tile's lanes' present in the now column, the area where a pointer
// reads the lane's tooltip, from the tile's geometry (lib/monitorGeometry.js) and St's line boxes; none for a lane
// with no history to read.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as monitorPresentBoxes from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorPresentBoxes.js';
import {monitorGeometry} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorGeometry.js';
import {LineKind} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredLengths.js';

/** St's line boxes at text scaling 1, as the geometry's own rows use them. */
const LINE_BOXES_PX = {
    [LineKind.ROW]: 18, [LineKind.DETAIL]: 17, [LineKind.LABEL]: 16, [LineKind.SCALE]: 14, [LineKind.FIGURE]: 63,
    [LineKind.FIGURE_SMALL]: 54,
};
/** The now column the layout's default sheet gives. */
const NOW_COLUMN_WIDTH_PX = 184;

/**
 * The present boxes of the wide form at 760 × 388 with a history and the agents track (its now column from 552, 184
 * wide; CPU's figure at 26 and its line at 89; memory's figure at 135 and its lines at 198 and 215; the meters at 256,
 * 279 and 302; the agents strip at 329), changed.
 *
 * @param {object} [changes] - What differs in the geometry.
 * @returns {object} monitorPresentBoxes' answer.
 */
function presentBoxesOf(changes = {}) {
    const geometry = monitorGeometry({
        widthPx: 760, heightPx: 388, form: 'wide', hasPressureHistory: true, hasAgentsTrack: true,
        lineBoxesPx: LINE_BOXES_PX, nowColumnWidthPx: NOW_COLUMN_WIDTH_PX, ...changes,
    });
    return monitorPresentBoxes.monitorPresentBoxes({
        geometry, lineBoxesPx: LINE_BOXES_PX, nowColumnWidthPx: NOW_COLUMN_WIDTH_PX,
    });
}

/**
 * @param {object} box - A box.
 * @returns {number[]} Its x, y, width and height.
 */
const boxOf = ({x, y, width, height}) => [x, y, width, height];

test('monitorPresentBoxes: each lane\'s present, in the lanes\' order: a trace\'s figure and its lines across the ' +
    'now column; a strip\'s meter row, its meter, name and percentage, to the column\'s end, from its name\'s top, a ' +
    'meter row high; the agents strip\'s present line, a meter row high', () =>
    assertEqual(presentBoxesOf().map(boxOf), [
        [552, 26, 184, 80], [552, 135, 184, 97],
        [552, 254, 184, 23], [552, 277, 184, 23], [552, 300, 184, 23],
        [552, 327, 184, 23],
    ]));

test('monitorPresentBoxes: without a pressure history the meters\' presents have no room, as the strips have none, ' +
    'so no pointer reads a five-minute peak there is no history for beside a live percentage; the agents present ' +
    'stands beside the agents strip, now under the traces', () =>
    assertEqual(presentBoxesOf({hasPressureHistory: false}).slice(2).map(boxOf), [
        [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [552, 270, 184, 23],
    ]));

test('monitorPresentBoxes: the medium and small forms have no agents present: no room, so no pointer reaches it', () =>
    assertEqual([{form: 'medium', heightPx: 355}, {form: 'small', heightPx: 333}]
        .map(changes => boxOf(presentBoxesOf(changes)[5])), [[0, 0, 0, 0], [0, 0, 0, 0]]));

test('monitorPresentBoxes: the lanes\' presents never overlap one another', () => {
    const overlaps = boxes => boxes.flatMap((box, index) => boxes.slice(index + 1).filter(other =>
        box.x < other.x + other.width && other.x < box.x + box.width &&
        box.y < other.y + other.height && other.y < box.y + box.height).map(() => index));
    assertEqual([presentBoxesOf(), presentBoxesOf({hasPressureHistory: false}),
        presentBoxesOf({form: 'small', heightPx: 333})].map(overlaps), [[], [], []]);
});
