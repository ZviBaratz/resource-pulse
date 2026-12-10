// lib/plotMomentPlaces.js: where the moment under the pointer stands on the monitor tile: the line's three pieces, a
// dot on each trace, and each chip between its row's own words, from the tile's geometry and the words' extents.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as plotMomentPlaces from '../extensions/resource-pulse@zvibaratz.github.io/lib/plotMomentPlaces.js';
import {monitorGeometry} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorGeometry.js';
import {LineKind} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredLengths.js';

/** St's line boxes at text scaling 1, as the geometry's own rows use them. */
const LINE_BOXES_PX = {
    [LineKind.ROW]: 18, [LineKind.DETAIL]: 17, [LineKind.LABEL]: 16, [LineKind.SCALE]: 14, [LineKind.FIGURE]: 63,
    [LineKind.FIGURE_SMALL]: 54,
};

/**
 * The wide form at 760 × 388 with a history and the agents track (its plot 24 to 524; CPU's trace 38 to 113,
 * memory's 147 to 222; the strips at 256, 279 and 302, 14 high; the agents strip at 329; the axis at 356), changed.
 *
 * @param {object} [changes] - What differs.
 * @returns {object} The geometry.
 */
function geometryOf(changes = {}) {
    return monitorGeometry({
        widthPx: 760, heightPx: 388, form: 'wide', hasPressureHistory: true, hasAgentsTrack: true,
        lineBoxesPx: LINE_BOXES_PX, nowColumnWidthPx: 184, ...changes,
    });
}

/**
 * The row words' extents as the layout last allocated them, for the wide form: "CPU" ends at 55 and "100%" starts at
 * 490; "Memory" ends at 84 and "30.3 GiB" starts at 468; "Waiting on" ends at 100; each label row 18 high, the axis
 * row 16.
 */
const ROW_WORDS_PX = Object.freeze({
    cpu: {nameRightPx: 55, scaleLeftPx: 490, topPx: 18, heightPx: 18},
    memory: {nameRightPx: 84, scaleLeftPx: 468, topPx: 127, heightPx: 18},
    waitingOn: {nameRightPx: 100, topPx: 236, heightPx: 18},
    axis: {topPx: 356, heightPx: 16},
});
/** Each chip's size once its text is set. */
const CHIP_SIZES_PX = Object.freeze({
    cpu: {widthPx: 40, heightPx: 20}, memory: {widthPx: 64, heightPx: 20}, strips: {widthPx: 220, heightPx: 20},
    time: {widthPx: 200, heightPx: 18},
});

/**
 * The places at a slot of the wide form with every chip and both dots, changed.
 *
 * @param {object} changes - What differs.
 * @returns {object} plotMomentPlaces' answer.
 */
function placesAt(changes) {
    return plotMomentPlaces.plotMomentPlaces({
        geometry: geometryOf(), rowWordsPx: ROW_WORDS_PX, slot: 75, isLineShown: true,
        dotFractions: {cpu: 0.6, memory: 0.5}, chipSizesPx: CHIP_SIZES_PX, ...changes,
    });
}

/**
 * @param {{x: number, y: number}|null} place - A chip's place.
 * @returns {number[]|null} Its left and top.
 */
const leftTopOf = place => (place === null ? null : [place.x, place.y]);

/**
 * @param {{x: number, y: number, width: number, height: number}|null} box - A box.
 * @returns {number[]|null} Its x, y, width and height.
 */
const boxOf = box => (box === null ? null : [box.x, box.y, box.width, box.height]);

test('plotMomentPlaces: the line stands at the slot\'s x on the plot, 1 px wide, in three pieces: CPU\'s trace, ' +
    'memory\'s, and from the first strip\'s top to the agents strip\'s foot; slot 0 at the plot\'s left edge, ' +
    'slot 149 its last pixel', () =>
    assertEqual([0, 75, 149].map(slot => placesAt({slot}).lineBoxes.map(boxOf)), [
        [[24, 38, 1, 75], [24, 147, 1, 75], [24, 256, 1, 87]],
        [[275, 38, 1, 75], [275, 147, 1, 75], [275, 256, 1, 87]],
        [[523, 38, 1, 75], [523, 147, 1, 75], [523, 256, 1, 87]],
    ]));

test('plotMomentPlaces: each dot is centred on the line at its trace\'s reading, as the trace draws a fraction ' +
    '(from the foot of the trace\'s box up); a lane without a reading has no dot', () => {
    const places = placesAt({});
    const gap = placesAt({dotFractions: {cpu: null, memory: 0}});
    assertEqual([boxOf(places.dotBoxes.cpu), boxOf(places.dotBoxes.memory), boxOf(gap.dotBoxes.cpu),
        boxOf(gap.dotBoxes.memory)], [[271, 64, 9, 9], [271, 180, 9, 9], null, [271, 218, 9, 9]]);
});

test('plotMomentPlaces: in the middle each chip is centred on the line, CPU\'s and memory\'s centred on their label ' +
    'rows, the strips\' on "Waiting on"\'s and the time\'s on the axis row', () =>
    assertEqual(Object.values(placesAt({}).chipPlaces).map(leftTopOf),
        [[256, 17], [244, 126], [166, 235], [176, 355]]));

test('plotMomentPlaces: at the left edge each chip is clamped after its row\'s name, 8 px clear, and the time chip ' +
    'to the plot\'s left edge', () =>
    assertEqual(Object.values(placesAt({slot: 0}).chipPlaces).map(leftTopOf),
        [[63, 17], [92, 126], [108, 235], [24, 355]]));

test('plotMomentPlaces: at the right edge CPU\'s and memory\'s chips end 8 px before their scale\'s label, the ' +
    'strips\' chip at the plot\'s right edge and the time chip 7 px before it, clear of "now"', () => {
    const chipPlaces = placesAt({slot: 149}).chipPlaces;
    assertEqual({
        lefts: Object.values(chipPlaces).map(place => place.x),
        rights: Object.entries(chipPlaces).map(([chip, place]) => place.x + CHIP_SIZES_PX[chip].widthPx),
    }, {lefts: [442, 396, 304, 317], rights: [482, 460, 524, 517]});
});

test('plotMomentPlaces: a chip wider than the room between its row\'s words stands after the name, never flipped to ' +
    'the line\'s other side', () =>
    assertEqual(leftTopOf(placesAt({slot: 149, chipSizesPx: {...CHIP_SIZES_PX, cpu: {widthPx: 500, heightPx: 20}}})
        .chipPlaces.cpu), [63, 17]));

test('plotMomentPlaces: the medium and small forms have no agents lane, so "Waiting on"\'s piece ends at the io ' +
    'strip\'s foot; without a pressure history it is the agents strip alone, or none', () => {
    const [medium, small] = ['medium', 'small'].map(form => geometryOf({form, heightPx: form === 'small' ? 333 : 355}));
    const piecesOf = geometry => placesAt({geometry}).lineBoxes.map(boxOf)[2];
    const ioFootOf = geometry => geometry.meterRows[2].stripBox.y + geometry.meterRows[2].stripBox.height;
    assertEqual([
        piecesOf(medium), piecesOf(small), piecesOf(geometryOf({hasPressureHistory: false})),
        piecesOf(geometryOf({hasPressureHistory: false, form: 'medium', heightPx: 355})),
    ], [
        [275, medium.meterRows[0].stripBox.y, 1, ioFootOf(medium) - medium.meterRows[0].stripBox.y],
        [275, small.meterRows[0].stripBox.y, 1, ioFootOf(small) - small.meterRows[0].stripBox.y],
        [275, 272, 1, 14],
        null,
    ]);
});

test('plotMomentPlaces: "Waiting on"\'s plot area is one box the plot\'s width over its whole piece, so a point ' +
    'between two strips is in it and moving down the strips never leaves it: from the first strip\'s top to the ' +
    'agents strip\'s foot, to the io strip\'s in the medium form, the agents strip alone without a pressure history, ' +
    'none with neither; the line\'s piece spans the same rows', () => {
    const contains = (box, xPx, yPx) =>
        xPx >= box.x && xPx < box.x + box.width && yPx >= box.y && yPx < box.y + box.height;
    const wide = geometryOf();
    const wideBox = plotMomentPlaces.plotMomentWaitingOnBox(wide);
    const betweenCpuAndMemoryStripsYPx = 274;
    const medium = geometryOf({form: 'medium', heightPx: 355});
    const ioStripBox = medium.meterRows[2].stripBox;
    assertEqual({
        wide: boxOf(wideBox),
        isPointBetweenStripsInIt: contains(wideBox, 300, betweenCpuAndMemoryStripsYPx),
        piece: boxOf(placesAt({}).lineBoxes[2]),
        medium: boxOf(plotMomentPlaces.plotMomentWaitingOnBox(medium)),
        agentsAlone: boxOf(plotMomentPlaces.plotMomentWaitingOnBox(geometryOf({hasPressureHistory: false}))),
        neither: plotMomentPlaces.plotMomentWaitingOnBox(
            geometryOf({hasPressureHistory: false, form: 'medium', heightPx: 355})),
    }, {
        wide: [24, 256, 500, 87],
        isPointBetweenStripsInIt: true,
        piece: [275, 256, 1, 87],
        medium: [
            medium.plotLeftPx, medium.meterRows[0].stripBox.y, medium.plotWidthPx,
            ioStripBox.y + ioStripBox.height - medium.meterRows[0].stripBox.y,
        ],
        agentsAlone: [24, 272, 500, 14],
        neither: null,
    });
});

test('plotMomentPlaces: with no line (the sampler silent) there is no piece, no dot and no lane chip; the time chip ' +
    'alone stands on the axis row, centred on the pointer\'s slot', () => {
    const places = placesAt({isLineShown: false, chipSizesPx: {cpu: null, memory: null, strips: null,
        time: CHIP_SIZES_PX.time}});
    assertEqual([places.lineBoxes, places.dotBoxes, Object.values(places.chipPlaces).map(leftTopOf)],
        [[null, null, null], {cpu: null, memory: null}, [null, null, null, [176, 355]]]);
});

test('plotMomentPlaces: a chip without words (no size) has no place', () =>
    assertEqual(Object.values(placesAt({chipSizesPx: {...CHIP_SIZES_PX, strips: null}}).chipPlaces).map(leftTopOf),
        [[256, 17], [244, 126], null, [176, 355]]));

test('plotMomentPlaces: every place is a whole pixel, at every slot', () => {
    const fractionsBySlot = slot => ({cpu: slot / 149, memory: 1 - slot / 149});
    const numbers = Array.from({length: 150}, (_unused, slot) => placesAt({slot, dotFractions: fractionsBySlot(slot)}))
        .flatMap(places => [...places.lineBoxes.flatMap(boxOf), ...Object.values(places.dotBoxes).flatMap(boxOf),
            ...Object.values(places.chipPlaces).flatMap(leftTopOf)]);
    assertEqual(numbers.filter(value => !Number.isInteger(value)), []);
});
