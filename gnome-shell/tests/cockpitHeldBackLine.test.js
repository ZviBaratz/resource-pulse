// lib/cockpitHeldBackLine.js: the journal line for a cockpit that is not drawn on its work area, in its four wordings.
import {test, assertEqual} from './harness.js';
import {LAYOUTS, SIZES_WITH_ST_LINE_BOXES, TEMPLATE_GROUPS, copyOfDefaultSizes} from './cockpitCompositionFixtures.js';
import {cockpitHeldBackLine} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitHeldBackLine.js';
import {
    LEAST_WORK_AREA_SEARCH_BOUND_PX, leastCockpitWorkAreas,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitLeastWorkAreas.js';

/** A work area that holds neither arrangement of the template: the 1024 x 768 monitor's, under a 32 px top bar. */
const SMALL_WORK_AREA = Object.freeze({x: 0, y: 32, width: 1024, height: 736});
/** A full HD monitor's work area under the same top bar. */
const FULL_HD_WORK_AREA = Object.freeze({x: 0, y: 32, width: 1920, height: 1048});
/** A layout whose one card no release draws. */
const UNKNOWN_CARD_LAYOUT = Object.freeze([{id: 'g', caption: 'G', columns: 1, cards: ['weather']}]);
/** What every wording ends with. */
const CONSEQUENCE = 'so the card is drawn top right';

test('cockpitHeldBackLine: a layout drawn both side by side and stacked names both least work areas, side by side ' +
    'first, and the work area\'s size', () => {
    assertEqual({
        template: cockpitHeldBackLine({workArea: SMALL_WORK_AREA, groups: TEMPLATE_GROUPS}),
        noSystemCard: cockpitHeldBackLine({
            workArea: {x: 0, y: 0, width: 640, height: 480}, groups: LAYOUTS.noSystemCard,
        }),
    }, {
        template: 'the cockpit needs a work area at least 1280x658, or 648x978 with its groups stacked, for this ' +
            `layout (it is 1024x736), ${CONSEQUENCE}`,
        noSystemCard: 'the cockpit needs a work area at least 1120x386, or 648x642 with its groups stacked, for this ' +
            `layout (it is 640x480), ${CONSEQUENCE}`,
    });
});

test('cockpitHeldBackLine: a layout drawn in one arrangement only names that one least work area, and nothing ' +
    'about stacking', () => {
    assertEqual({
        leastWorkAreas: leastCockpitWorkAreas(LAYOUTS.noSessionsCard),
        line: cockpitHeldBackLine({workArea: {x: 0, y: 0, width: 640, height: 700}, groups: LAYOUTS.noSessionsCard}),
    }, {
        leastWorkAreas: [{arrangement: 'stacked', width: 648, height: 730}],
        line: `the cockpit needs a work area at least 648x730 for this layout (it is 640x700), ${CONSEQUENCE}`,
    });
});

test('cockpitHeldBackLine: a layout that names no card this release draws says so, whatever the work area and the ' +
    'sizes: a group of an unknown card, no group, and groups that are not a list', () => {
    const noCardLine = `the cockpit's layout names no card this release draws, ${CONSEQUENCE}`;
    assertEqual({
        unknownCard: cockpitHeldBackLine({workArea: FULL_HD_WORK_AREA, groups: UNKNOWN_CARD_LAYOUT}),
        noGroup: cockpitHeldBackLine({workArea: SMALL_WORK_AREA, groups: []}),
        notAList: cockpitHeldBackLine({workArea: SMALL_WORK_AREA, groups: null}),
        brokenSizes: cockpitHeldBackLine({workArea: FULL_HD_WORK_AREA, groups: UNKNOWN_CARD_LAYOUT, sizes: {}}),
    }, {unknownCard: noCardLine, noGroup: noCardLine, notAList: noCardLine, brokenSizes: noCardLine});
});

test('cockpitHeldBackLine: sizes with which no arrangement is drawn on any work area up to the search\'s bound say ' +
    'that the cockpit cannot be drawn at these text sizes, and name the work area: a margin as long as the bound, ' +
    'a margin that needs a work area past the bound, and sizes the composition cannot use', () => {
    const neverDrawnLine = 'the cockpit cannot be drawn for this layout at these text sizes (the work area is ' +
        `1920x1048), ${CONSEQUENCE}`;
    const sizesWithMarginPx = marginPx => ({...copyOfDefaultSizes(), marginPx});
    assertEqual({
        marginOfTheBound: cockpitHeldBackLine({
            workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS,
            sizes: sizesWithMarginPx(LEAST_WORK_AREA_SEARCH_BOUND_PX),
        }),
        drawnOnlyPastTheBound: cockpitHeldBackLine({
            workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS, sizes: sizesWithMarginPx(8000),
        }),
        brokenSizes: cockpitHeldBackLine({workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS, sizes: {}}),
        noSizes: cockpitHeldBackLine({workArea: FULL_HD_WORK_AREA, groups: TEMPLATE_GROUPS, sizes: null}),
    }, {
        marginOfTheBound: neverDrawnLine, drawnOnlyPastTheBound: neverDrawnLine, brokenSizes: neverDrawnLine,
        noSizes: neverDrawnLine,
    });
});

test('cockpitHeldBackLine: the least work areas are the given sizes\': the template with St\'s line boxes needs 4 px ' +
    'more height than with the default sizes, which are used where no sizes are given', () => {
    const lineWithSizes = sizes => cockpitHeldBackLine({workArea: SMALL_WORK_AREA, groups: TEMPLATE_GROUPS, sizes});
    assertEqual({
        stLineBoxes: leastCockpitWorkAreas(TEMPLATE_GROUPS, SIZES_WITH_ST_LINE_BOXES),
        withStLineBoxes: lineWithSizes(SIZES_WITH_ST_LINE_BOXES),
        withNoSizesGiven: lineWithSizes(undefined) === lineWithSizes(copyOfDefaultSizes()),
    }, {
        stLineBoxes: [
            {arrangement: 'side-by-side', width: 1280, height: 662}, {arrangement: 'stacked', width: 648, height: 982},
        ],
        withStLineBoxes: 'the cockpit needs a work area at least 1280x662, or 648x982 with its groups stacked, for ' +
            `this layout (it is 1024x736), ${CONSEQUENCE}`,
        withNoSizesGiven: true,
    });
});

test('cockpitHeldBackLine: a work area that is no object, or whose lengths are not finite numbers, never throws: ' +
    'its size is named as not known', () => {
    const lineOn = workArea => cockpitHeldBackLine({workArea, groups: LAYOUTS.noSessionsCard});
    const lineOfUnknownSize = 'the cockpit needs a work area at least 648x730 for this layout (its size is not ' +
        `known), ${CONSEQUENCE}`;
    assertEqual({
        none: lineOn(null),
        notAnObject: lineOn('1024x736'),
        notANumber: lineOn({x: 0, y: 0, width: NaN, height: 736}),
        infinite: lineOn({x: 0, y: 0, width: 1024, height: Infinity}),
        noInputs: cockpitHeldBackLine(null),
    }, {
        none: lineOfUnknownSize, notAnObject: lineOfUnknownSize, notANumber: lineOfUnknownSize,
        infinite: lineOfUnknownSize, noInputs: `the cockpit's layout names no card this release draws, ${CONSEQUENCE}`,
    });
});
