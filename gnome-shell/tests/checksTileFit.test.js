// What fits each line of the checks queue's tile (lib/checksTileFit.js), from text widths given by hand, and the one
// height the tile has in every state.
import {test, assertEqual} from './harness.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as checksTileFit from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksTileFit.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {
    CHECKS_TILE_FIXED_HEIGHT_PX,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/drawingConstants.js';

/** The laptop's column, the agents column of a narrower screen, and the narrowest the composition gives the tile. */
const LAPTOP_TILE_WIDTH_PX = 892;
const NARROWER_TILE_WIDTH_PX = 564;
const NARROWEST_TILE_WIDTH_PX = 440;
/** The tiles' row line box at the default text size. */
const ROW_LINE_PX = 18;
/**
 * The widths St gives the waiting line's texts at the default text size: "18 checks waiting", then "billing tables"
 * and "24m", "pre-commit" and "24m", "just check" and "22m", "e2e smoke" and "18m", and "+14 more".
 */
const WAITING_LEAD_PX = 114;
const WAITING_ITEMS_PX = [[87, 24], [80, 24], [68, 24], [73, 24]];
const MORE_PX = 56;
/** "npm test" and "17m"; "1 h" and "now". */
const RUNNING_ITEM_PX = [56, 24];
const SCALE_WIDTHS_PX = {startPx: 18, endPx: 26};
const WAITING_COUNT = 18;

/**
 * @param {number} tileWidthPx - The tile's width.
 * @returns {number} How many waiting checks its second line names, with the widths above.
 */
function waitingNamedAt(tileWidthPx) {
    return checksTileFit.checksNamedCountThatFits({
        lineWidthPx: checksTileFit.checksTileContentWidthPx(tileWidthPx), leadWidthPx: WAITING_LEAD_PX,
        itemWidthsPx: WAITING_ITEMS_PX.map(([labelPx, agePx]) => checksTileFit.checksItemWidthPx({labelPx, agePx})),
        totalCount: WAITING_COUNT, moreWidthPx: MORE_PX,
    });
}

test('checks tile fit: the waiting line names four at the laptop\'s 892 px, two at 564 and one at 440, from the ' +
    'widths of its texts', () => {
    assertEqual([LAPTOP_TILE_WIDTH_PX, NARROWER_TILE_WIDTH_PX, NARROWEST_TILE_WIDTH_PX].map(waitingNamedAt), [4, 2, 1]);
});

test('checks tile fit: what fits follows the text, not the width: at the laptop\'s width, wider labels name fewer, ' +
    'and wider still, one', () => {
    const fitWithLabelsOf = labelPx => checksTileFit.checksNamedCountThatFits({
        lineWidthPx: checksTileFit.checksTileContentWidthPx(LAPTOP_TILE_WIDTH_PX), leadWidthPx: WAITING_LEAD_PX,
        itemWidthsPx: Array(4).fill(checksTileFit.checksItemWidthPx({labelPx, agePx: 24})), totalCount: WAITING_COUNT,
        moreWidthPx: MORE_PX,
    });
    assertEqual([60, 200, 300].map(fitWithLabelsOf), [4, 2, 1]);
});

test('checks tile fit: "+N more" always has its room, but the last check needs none: two waiting both fit where one ' +
    'and "+1 more" would not leave room for the second', () => {
    const lineWidthPx = WAITING_LEAD_PX + 22 + 111 + 22 + 104;
    const fit = totalCount => checksTileFit.checksNamedCountThatFits({
        lineWidthPx, leadWidthPx: WAITING_LEAD_PX, itemWidthsPx: [111, 104].slice(0, totalCount), totalCount,
        moreWidthPx: MORE_PX,
    });
    assertEqual([fit(2), fit(1)], [2, 1]);
});

test('checks tile fit: the label line names one running check however narrow, and leaves the hour strip\'s block ' +
    'its room: the strip as wide as a session\'s, between "1 h" and "now"', () => {
    const hourBlockWidthPx = checksTileFit.checksHourBlockWidthPx(SCALE_WIDTHS_PX);
    const runningWidthPx = checksTileFit.checksItemWidthPx({labelPx: RUNNING_ITEM_PX[0], agePx: RUNNING_ITEM_PX[1]});
    const runningNamedAt = tileWidthPx => checksTileFit.checksNamedCountThatFits({
        lineWidthPx: checksTileFit.checksLabelLineRoomPx({
            contentWidthPx: checksTileFit.checksTileContentWidthPx(tileWidthPx), hourBlockWidthPx,
        }),
        leadWidthPx: 0, itemWidthsPx: [runningWidthPx, runningWidthPx], totalCount: 3, moreWidthPx: 18,
        leastNamedCount: 1,
    });
    assertEqual({
        hourBlockWidthPx, running: [LAPTOP_TILE_WIDTH_PX, NARROWEST_TILE_WIDTH_PX, 100].map(runningNamedAt),
        roomAt440: checksTileFit.checksLabelLineRoomPx({
            contentWidthPx: checksTileFit.checksTileContentWidthPx(NARROWEST_TILE_WIDTH_PX), hourBlockWidthPx,
        }),
    }, {hourBlockWidthPx: 18 + 10 + 120 + 10 + 26, running: [2, 1, 1], roomAt440: 400 - 22 - 10 - 184});
});

test('checks tile fit: a width that is not a number names none, but the least asked for; an alone check is wider by ' +
    '"alone" and its gap', () => {
    const fit = leastNamedCount => checksTileFit.checksNamedCountThatFits({
        lineWidthPx: Number.NaN, leadWidthPx: 0, itemWidthsPx: [50, 50], totalCount: 2, moreWidthPx: 20,
        leastNamedCount,
    });
    assertEqual([fit(0), fit(1), checksTileFit.checksItemWidthPx({labelPx: 50, agePx: 20}),
        checksTileFit.checksItemWidthPx({labelPx: 50, agePx: 20, alonePx: 33})], [0, 1, 76, 115]);
});

test('checks tile fit: one height in every state: the border, the padding above, the label line, the gap, the ' +
    'waiting line and the padding below make the composition\'s 72 px at the default row line', () => {
    assertEqual([CHECKS_TILE_FIXED_HEIGHT_PX + 2 * ROW_LINE_PX, DEFAULT_COCKPIT_SIZES.checks.heightPx], [72, 72]);
});
