// lib/keptCockpitComposition.js: the cockpit's composition kept with what it was composed from, the sessions' counts
// a count of columns is decided from, and the count held after one of its moments.
import {test, assertEqual} from './harness.js';
import {LAYOUTS, SIZES_WITH_ST_LINE_BOXES, TEMPLATE_GROUPS, copyOfDefaultSizes} from './cockpitCompositionFixtures.js';
import {cockpitComposition} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitComposition.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {
    KeptCockpitComposition, SessionsColumnCountMoment, sessionCountByStateOf, sessionsColumnCountAtMoment,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/keptCockpitComposition.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsFlow.js';

/** A full HD monitor's work area under a 32 px top bar, and a second monitor's of the same size to its right. */
const FULL_HD_WORK_AREA = Object.freeze({x: 0, y: 32, width: 1920, height: 1048});
const SECOND_MONITOR_WORK_AREA = Object.freeze({...FULL_HD_WORK_AREA, x: 1920});
/** A work area that holds neither arrangement of the template. */
const SMALL_WORK_AREA = Object.freeze({x: 0, y: 32, width: 1024, height: 736});
/** Each group's legend width, as the measurer gives them for the template's two plates. */
const LEGEND_WIDTHS_PX = Object.freeze([520, 260]);
const NO_SESSION = Object.freeze({blocked: 0, working: 0, done: 0, idle: 0, unknown: 0});

/**
 * @returns {object} The inputs of one composition of the template on the full HD work area: new objects each call,
 *     but the sizes, which are the default ones.
 */
function templateInputs() {
    return {
        workArea: {...FULL_HD_WORK_AREA}, groups: TEMPLATE_GROUPS.map(group => ({...group, cards: [...group.cards]})),
        sizes: DEFAULT_COCKPIT_SIZES, plateLegendWidthsPx: [...LEGEND_WIDTHS_PX], sessionsColumnCount: 2,
    };
}

/**
 * A kept composition whose compositions are counted.
 *
 * @returns {{kept: KeptCockpitComposition, composedInputs: object[]}} It, and the inputs of each composition it
 *     computed, in order.
 */
function countedKeptComposition() {
    const composedInputs = [];
    const kept = new KeptCockpitComposition({
        compose: inputs => {
            composedInputs.push(inputs);
            return cockpitComposition(inputs);
        },
    });
    return {kept, composedInputs};
}

/**
 * Composes the template once, then once more with one input changed.
 *
 * @param {function(object): object} changedInputsOf - The second composition's inputs, from fresh template inputs.
 * @returns {{compositionCount: number, isKeptOneGivenAgain: boolean, isPlacedFromTheChange: boolean}} How many
 *     compositions were computed, whether the second answer is the first's object, and whether the first composition
 *     counted as placed from the second's inputs.
 */
function composedAgainAfter(changedInputsOf) {
    const {kept, composedInputs} = countedKeptComposition();
    const firstComposition = kept.compositionFor(templateInputs());
    const changedInputs = changedInputsOf(templateInputs());
    const isPlacedFromTheChange = kept.isPlacedFrom(changedInputs);
    const secondComposition = kept.compositionFor(changedInputs);
    return {
        compositionCount: composedInputs.length, isKeptOneGivenAgain: secondComposition === firstComposition,
        isPlacedFromTheChange,
    };
}

/** What a change to an input that places the cockpit gives: composed again, and not placed from the new inputs. */
const COMPOSED_AGAIN_AND_PLACED_ANEW = Object.freeze({
    compositionCount: 2, isKeptOneGivenAgain: false, isPlacedFromTheChange: false,
});

/**
 * @param {number} sessionCount - How many rows.
 * @param {string} state - Their state.
 * @returns {Array<{id: string, name: string, state: string}>} That many session rows in one state.
 */
function sessionRows(sessionCount, state) {
    return Array.from({length: sessionCount}, (_unused, rowIndex) => {
        const id = `${state}-${rowIndex}`;
        return {id, name: id, state, idleSeconds: rowIndex, memoryBytes: 1024};
    });
}

/**
 * @param {Object<string, number>} sessionCountByState - How many rows each state has.
 * @returns {{herdrRunning: boolean, rows: object[], counts: null}} A sessions source with those rows.
 */
function sessionsSourceOf(sessionCountByState) {
    const rows = Object.entries(sessionCountByState)
        .flatMap(([state, sessionCount]) => sessionRows(sessionCount, state));
    return {herdrRunning: true, rows, counts: null};
}

/**
 * The count held after a moment, for the template on the full HD work area unless a change says otherwise.
 *
 * @param {number|null} heldColumnCount - The count held.
 * @param {Object<string, number>|null} sessionCountByState - The sessions, or null where they are not known.
 * @param {object} [change] - Placement inputs to replace.
 * @returns {number|null} The count to hold, or null for none.
 */
function countAfterMoment(heldColumnCount, sessionCountByState, change = {}) {
    const {sessionsColumnCount: _unused, ...placementInputs} = {...templateInputs(), ...change};
    return sessionsColumnCountAtMoment({
        heldColumnCount, sessionCountByState, placementInputs, sessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
    });
}

test('KeptCockpitComposition: an event that changes no input composes nothing: the kept composition is given ' +
    'again, counted, for inputs that are new objects of the same values', () => {
    const {kept, composedInputs} = countedKeptComposition();
    const firstComposition = kept.compositionFor(templateInputs());
    const laterCompositions = [1, 2, 3].map(() => kept.compositionFor(templateInputs()));
    assertEqual({
        compositionCount: composedInputs.length,
        areKeptOnesGivenAgain: laterCompositions.every(composition => composition === firstComposition),
        isDrawn: firstComposition.isDrawn, isKept: kept.composition === firstComposition,
        isPlacedFromTheSame: kept.isPlacedFrom(templateInputs()),
        isTheEngines: JSON.stringify(firstComposition) === JSON.stringify(cockpitComposition(templateInputs())),
    }, {
        compositionCount: 1, areKeptOnesGivenAgain: true, isDrawn: true, isKept: true, isPlacedFromTheSame: true,
        isTheEngines: true,
    });
});

test('KeptCockpitComposition: a change of the work area composes again: its size, and its place alone, as on ' +
    'another monitor of the same size', () => {
    assertEqual({
        size: composedAgainAfter(inputs => ({...inputs, workArea: {...FULL_HD_WORK_AREA, height: 1047}})),
        place: composedAgainAfter(inputs => ({...inputs, workArea: {...SECOND_MONITOR_WORK_AREA}})),
    }, {size: COMPOSED_AGAIN_AND_PLACED_ANEW, place: COMPOSED_AGAIN_AND_PLACED_ANEW});
});

test('KeptCockpitComposition: a change of the layout composes again: another layout, a card added to a group, and ' +
    'a caption alone', () => {
    const withAGroupChanged = change => inputs => {
        const groups = inputs.groups.map((group, groupIndex) => groupIndex === 0 ? {...group, ...change} : group);
        return {...inputs, groups};
    };
    assertEqual({
        anotherLayout: composedAgainAfter(inputs => ({...inputs, groups: LAYOUTS.noSystemCard})),
        aCardAdded: composedAgainAfter(withAGroupChanged({cards: [...TEMPLATE_GROUPS[0].cards, 'weather']})),
        aCaptionAlone: composedAgainAfter(withAGroupChanged({caption: 'Another caption'})),
    }, {
        anotherLayout: COMPOSED_AGAIN_AND_PLACED_ANEW, aCardAdded: COMPOSED_AGAIN_AND_PLACED_ANEW,
        aCaptionAlone: COMPOSED_AGAIN_AND_PLACED_ANEW,
    });
});

test('KeptCockpitComposition: a change of the sizes composes again, and sizes that are another object of the same ' +
    'values, as a read that came out equal gives, compose nothing', () => {
    assertEqual({
        otherSizes: composedAgainAfter(inputs => ({...inputs, sizes: SIZES_WITH_ST_LINE_BOXES})),
        equalSizesOfAnotherIdentity: composedAgainAfter(inputs => ({...inputs, sizes: copyOfDefaultSizes()})),
    }, {
        otherSizes: COMPOSED_AGAIN_AND_PLACED_ANEW,
        equalSizesOfAnotherIdentity: {compositionCount: 1, isKeptOneGivenAgain: true, isPlacedFromTheChange: true},
    });
});

test('KeptCockpitComposition: a change of one plate\'s legend width composes again, as does a legend no longer ' +
    'known', () => {
    assertEqual({
        aWiderLegend: composedAgainAfter(inputs => ({...inputs, plateLegendWidthsPx: [LEGEND_WIDTHS_PX[0], 261]})),
        aLegendNotKnown: composedAgainAfter(inputs => ({...inputs, plateLegendWidthsPx: [LEGEND_WIDTHS_PX[0], null]})),
        noLegends: composedAgainAfter(inputs => ({...inputs, plateLegendWidthsPx: undefined})),
    }, {
        aWiderLegend: COMPOSED_AGAIN_AND_PLACED_ANEW, aLegendNotKnown: COMPOSED_AGAIN_AND_PLACED_ANEW,
        noLegends: COMPOSED_AGAIN_AND_PLACED_ANEW,
    });
});

test('KeptCockpitComposition: a change of the held count composes again, and the cockpit is still placed from the ' +
    'same work area, layout, sizes and legends', () => {
    assertEqual(composedAgainAfter(inputs => ({...inputs, sessionsColumnCount: 1})), {
        compositionCount: 2, isKeptOneGivenAgain: false, isPlacedFromTheChange: true,
    });
});

test('KeptCockpitComposition: inputs changed in place after a composition are read again: a group\'s cards, and ' +
    'the work area\'s width', () => {
    const {kept, composedInputs} = countedKeptComposition();
    const inputs = templateInputs();
    kept.compositionFor(inputs);
    inputs.groups[0].cards.pop();
    const afterTheCards = kept.compositionFor(inputs);
    inputs.workArea.width = 1600;
    const isPlacedFromTheNarrowerWorkArea = kept.isPlacedFrom(inputs);
    const afterTheWidth = kept.compositionFor(inputs);
    assertEqual({
        compositionCount: composedInputs.length, tileCountAfterTheCards: afterTheCards.tiles.length,
        isPlacedFromTheNarrowerWorkArea, isNarrower: afterTheWidth.bounds.width < afterTheCards.bounds.width,
    }, {compositionCount: 3, tileCountAfterTheCards: 3, isPlacedFromTheNarrowerWorkArea: false, isNarrower: true});
});

test('KeptCockpitComposition: a composition that draws nothing is kept as a drawn one is, so a cockpit held back ' +
    'by its work area composes once', () => {
    const {kept, composedInputs} = countedKeptComposition();
    const heldBackInputs = () => ({...templateInputs(), workArea: {...SMALL_WORK_AREA}});
    const compositions = [1, 2, 3].map(() => kept.compositionFor(heldBackInputs()));
    assertEqual({
        compositionCount: composedInputs.length, first: compositions[0],
        areKeptOnesGivenAgain: compositions.every(composition => composition === compositions[0]),
    }, {compositionCount: 1, first: {isDrawn: false, reason: 'too-small'}, areKeptOnesGivenAgain: true});
});

test('KeptCockpitComposition: nothing is kept before the first composition, nor after a drop, which composes ' +
    'again for the same inputs', () => {
    const {kept, composedInputs} = countedKeptComposition();
    const before = {composition: kept.composition, isPlacedFrom: kept.isPlacedFrom(templateInputs())};
    kept.compositionFor(templateInputs());
    kept.drop();
    const afterTheDrop = {composition: kept.composition, isPlacedFrom: kept.isPlacedFrom(templateInputs())};
    kept.compositionFor(templateInputs());
    assertEqual({before, afterTheDrop, compositionCount: composedInputs.length}, {
        before: {composition: null, isPlacedFrom: false}, afterTheDrop: {composition: null, isPlacedFrom: false},
        compositionCount: 2,
    });
});

test('KeptCockpitComposition: what the composing function throws is thrown on, and what was kept before stays: ' +
    'the composition kept is still given for the inputs it was composed from, composing nothing, and the inputs ' +
    'that threw are composed again when asked again', () => {
    const composedInputs = [];
    let isComposingBroken = false;
    const kept = new KeptCockpitComposition({
        compose: inputs => {
            composedInputs.push(inputs);
            if (isComposingBroken)
                throw new Error('no composition');
            return cockpitComposition(inputs);
        },
    });
    const keptComposition = kept.compositionFor(templateInputs());
    const inputsOnAnotherMonitor = () => ({...templateInputs(), workArea: {...SECOND_MONITOR_WORK_AREA}});
    isComposingBroken = true;
    let thrownMessage = null;
    try {
        kept.compositionFor(inputsOnAnotherMonitor());
    } catch (error) {
        thrownMessage = error.message;
    }
    const afterTheThrow = {
        isTheKeptOneHeld: kept.composition === keptComposition,
        isPlacedFromItsInputs: kept.isPlacedFrom(templateInputs()),
        isPlacedFromTheInputsThatThrew: kept.isPlacedFrom(inputsOnAnotherMonitor()),
        isTheKeptOneGivenAgain: kept.compositionFor(templateInputs()) === keptComposition,
        compositionCount: composedInputs.length,
    };
    isComposingBroken = false;
    const composedAfterwards = kept.compositionFor(inputsOnAnotherMonitor());
    assertEqual({
        thrownMessage, afterTheThrow, isComposedAfterwards: composedAfterwards.isDrawn,
        compositionCount: composedInputs.length,
    }, {
        thrownMessage: 'no composition',
        afterTheThrow: {
            isTheKeptOneHeld: true, isPlacedFromItsInputs: true, isPlacedFromTheInputsThatThrew: false,
            isTheKeptOneGivenAgain: true, compositionCount: 2,
        },
        isComposedAfterwards: true,
        compositionCount: 3,
    });
});

test('KeptCockpitComposition: inputs it cannot key never throw and are composed each time: a layout JSON cannot ' +
    'write, a work area that is no object, and no inputs at all', () => {
    const {kept, composedInputs} = countedKeptComposition();
    const circularGroup = {id: 'machine', caption: 'Machine', columns: 1, cards: ['system']};
    circularGroup.itself = circularGroup;
    const circularInputs = () => ({...templateInputs(), groups: [circularGroup]});
    const compositions = [
        kept.compositionFor(circularInputs()), kept.compositionFor(circularInputs()),
        kept.compositionFor({...templateInputs(), workArea: null}), kept.compositionFor(null),
    ];
    assertEqual({
        compositionCount: composedInputs.length, isDrawn: compositions.map(composition => composition.isDrawn),
        isPlacedFromNoInputs: kept.isPlacedFrom(null),
    }, {compositionCount: 4, isDrawn: [true, true, false, false], isPlacedFromNoInputs: false});
});

test('KeptCockpitComposition: with no composing function given, it composes with the cockpit\'s own', () => {
    const kept = new KeptCockpitComposition();
    assertEqual(kept.compositionFor(templateInputs()), cockpitComposition(templateInputs()));
});

test('SessionsColumnCountMoment: the three moments a count of columns is decided at, by name', () => {
    assertEqual({moments: SessionsColumnCountMoment, isFrozen: Object.isFrozen(SessionsColumnCountMoment)}, {
        moments: {LAID_OUT: 'laid-out', RETURN_FROM_WHOLLY_UNSEEN: 'return-from-wholly-unseen', UNLOCK: 'unlock'},
        isFrozen: true,
    });
});

test('sessionCountByStateOf: the counts are the rows\', never the source\'s own counts, and a row in a state no ' +
    'group has is counted nowhere', () => {
    const source = sessionsSourceOf({blocked: 2, working: 3, idle: 4});
    source.rows.push({id: 'odd', name: 'odd', state: 'constructor'});
    source.counts = {blocked: 40, working: 40, done: 40, idle: 40, unknown: 40};
    assertEqual(sessionCountByStateOf(source), {blocked: 2, working: 3, done: 0, idle: 4, unknown: 0});
});

test('sessionCountByStateOf: with herdr not running, and with no session, the sessions are known and there are ' +
    'none: every count is 0', () => {
    assertEqual({
        herdrNotRunning: sessionCountByStateOf({herdrRunning: false, rows: null, counts: null}),
        herdrNotRunningWithRowsLeft: sessionCountByStateOf({...sessionsSourceOf({idle: 5}), herdrRunning: false}),
        noSession: sessionCountByStateOf(sessionsSourceOf({})),
    }, {herdrNotRunning: NO_SESSION, herdrNotRunningWithRowsLeft: NO_SESSION, noSession: NO_SESSION});
});

test('sessionCountByStateOf: the sessions are not known with no source, with one that is no object, and with one ' +
    'whose rows are no list', () => {
    assertEqual({
        noSource: sessionCountByStateOf(null), leftOut: sessionCountByStateOf(undefined),
        notAnObject: sessionCountByStateOf('sessions'),
        rowsNotAList: sessionCountByStateOf({herdrRunning: true, rows: null, counts: {idle: 3}}),
        herdrUnreadAndNoRows: sessionCountByStateOf({herdrRunning: null, rows: null}),
    }, {noSource: null, leftOut: null, notAnObject: null, rowsNotAList: null, herdrUnreadAndNoRows: null});
});

test('sessionsColumnCountAtMoment: with no count held, the template on a full HD work area takes the fewest ' +
    'columns that list every session: one for 33 idle sessions, two for 34', () => {
    assertEqual([33, 34].map(idleCount => countAfterMoment(null, {...NO_SESSION, idle: idleCount})), [1, 2]);
});

test('sessionsColumnCountAtMoment: a count held keeps its columns while the sessions waver: one held to 34 and two ' +
    'from 35, two held down to 31 and one from 30', () => {
    assertEqual({
        oneHeld: [34, 35].map(idleCount => countAfterMoment(1, {...NO_SESSION, idle: idleCount})),
        twoHeld: [31, 30].map(idleCount => countAfterMoment(2, {...NO_SESSION, idle: idleCount})),
    }, {oneHeld: [1, 2], twoHeld: [2, 1]});
});

test('sessionsColumnCountAtMoment: sessions that are not known keep the count held, and hold nothing where none ' +
    'is held', () => {
    assertEqual({twoHeld: countAfterMoment(2, null), noneHeld: countAfterMoment(null, null)},
        {twoHeld: 2, noneHeld: null});
});

test('sessionsColumnCountAtMoment: with herdr not running the sessions are known and none, so two columns held ' +
    'come down to one, where sessions not known would keep both', () => {
    const herdrNotRunning = sessionCountByStateOf({herdrRunning: false, rows: null});
    assertEqual({herdrNotRunning: countAfterMoment(2, herdrNotRunning), notKnown: countAfterMoment(2, null)}, {
        herdrNotRunning: 1, notKnown: 2,
    });
});

test('sessionsColumnCountAtMoment: with the sessions known, a composition with no Sessions tile, one that draws ' +
    'nothing, and no placement inputs at all keep the count held, and hold nothing where none is held: a count ' +
    'is first held for a Sessions tile that is drawn; with no situation at all nothing is held', () => {
    const everydayDesk = {blocked: 2, working: 7, done: 1, idle: 32, unknown: 0};
    const withNoPlacementInputs = heldColumnCount =>
        sessionsColumnCountAtMoment({heldColumnCount, sessionCountByState: everydayDesk});
    assertEqual({
        noSessionsTile: [2, null].map(held => countAfterMoment(held, everydayDesk, {groups: LAYOUTS.noSessionsCard})),
        notDrawn: [2, null].map(held => countAfterMoment(held, everydayDesk, {workArea: SMALL_WORK_AREA})),
        noPlacementInputs: [2, null].map(withNoPlacementInputs),
        noSituation: sessionsColumnCountAtMoment(null),
    }, {noSessionsTile: [2, null], notDrawn: [2, null], noPlacementInputs: [2, null], noSituation: null});
});

test('sessionsColumnCountAtMoment: a cockpit held back by its work area holds no count though the sessions are ' +
    'known, with herdr running or not, so the first laying out that draws the Sessions tile decides afresh: on ' +
    'the full HD work area 34 idle sessions then take two columns, where a single column held from the small ' +
    'work area would have stayed; and each count is asked of one composition, the first one too', () => {
    const thirtyFourIdle = {...NO_SESSION, idle: 34};
    const herdrNotRunning = sessionCountByStateOf({herdrRunning: false, rows: null});
    const heldWhileHeldBack = countAfterMoment(null, thirtyFourIdle, {workArea: SMALL_WORK_AREA});
    const composedCounts = [];
    const {sessionsColumnCount: _unused, ...placementInputs} = templateInputs();
    const firstDrawnCount = sessionsColumnCountAtMoment({
        heldColumnCount: heldWhileHeldBack, sessionCountByState: thirtyFourIdle, placementInputs,
        sessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
        compose: inputs => {
            composedCounts.push(inputs.sessionsColumnCount);
            return cockpitComposition(inputs);
        },
    });
    assertEqual({
        heldWhileHeldBack,
        heldWhileHeldBackWithHerdrNotRunning: countAfterMoment(null, herdrNotRunning, {workArea: SMALL_WORK_AREA}),
        firstDrawnCount,
        fromASingleColumnHeld: countAfterMoment(1, thirtyFourIdle),
        isEachCountComposedOnce: new Set(composedCounts).size === composedCounts.length,
        firstCountComposed: composedCounts[0],
    }, {
        heldWhileHeldBack: null, heldWhileHeldBackWithHerdrNotRunning: null, firstDrawnCount: 2,
        fromASingleColumnHeld: 1, isEachCountComposedOnce: true, firstCountComposed: 1,
    });
});

test('sessionsColumnCountAtMoment: decided with the sessions not known, the count held stays, and where none is ' +
    'held nothing is held, so that the first decision with the sessions known is the fresh one, the fewest ' +
    'columns that list every session: 34 idle sessions then take two columns, where a single column held would ' +
    'stay, by the rule that adds a column only for three sessions or more unlisted', () => {
    const thirtyFourIdle = {...NO_SESSION, idle: 34};
    const heldAfterNotKnown = [null, 1, 2].map(held => countAfterMoment(held, null));
    assertEqual({
        heldAfterNotKnown,
        firstWithTheSessionsKnown: countAfterMoment(heldAfterNotKnown[0], thirtyFourIdle),
        fromASingleColumnHeld: countAfterMoment(1, thirtyFourIdle),
        withNoPlacementInputs: sessionsColumnCountAtMoment({heldColumnCount: null, sessionCountByState: null}),
    }, {heldAfterNotKnown: [null, 1, 2], firstWithTheSessionsKnown: 2, fromASingleColumnHeld: 1,
        withNoPlacementInputs: null});
});

test('sessionsColumnCountAtMoment: each count is asked of a composition of the placement inputs given, with that ' +
    'count held: the work area, the layout, the sizes and the legends as they are', () => {
    const composedInputs = [];
    const {sessionsColumnCount: _unused, ...placementInputs} = templateInputs();
    const count = sessionsColumnCountAtMoment({
        heldColumnCount: 2, sessionCountByState: {...NO_SESSION, idle: 12}, placementInputs,
        sessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
        compose: inputs => {
            composedInputs.push(inputs);
            return cockpitComposition(inputs);
        },
    });
    const {workArea, groups, sizes, plateLegendWidthsPx} = placementInputs;
    assertEqual({
        count, heldCountsAsked: composedInputs.map(inputs => inputs.sessionsColumnCount),
        areThePlacementInputsGiven: composedInputs.every(inputs => inputs.workArea === workArea &&
            inputs.groups === groups && inputs.sizes === sizes && inputs.plateLegendWidthsPx === plateLegendWidthsPx),
    }, {count: 1, heldCountsAsked: [2, 1], areThePlacementInputsGiven: true});
});

test('sessionsColumnCountAtMoment: the Sessions tile\'s lengths given decide what a column lists: rows twice as ' +
    'high take the second column for 20 idle sessions, which the default lengths list in one', () => {
    const tallRows = Object.fromEntries(Object.entries(DEFAULT_SESSIONS_TILE_LENGTHS.rowHeightPxByState)
        .map(([state, rowHeightPx]) => [state, 2 * rowHeightPx]));
    const lengthsWithTallRows = {...DEFAULT_SESSIONS_TILE_LENGTHS, rowHeightPxByState: tallRows};
    const {sessionsColumnCount: _unused, ...placementInputs} = templateInputs();
    const countWith = sessionsLengths => sessionsColumnCountAtMoment({
        heldColumnCount: null, sessionCountByState: {...NO_SESSION, idle: 20}, placementInputs, sessionsLengths,
    });
    assertEqual({
        tallRows: countWith(lengthsWithTallRows), defaultLengths: countWith(DEFAULT_SESSIONS_TILE_LENGTHS),
        noLengthsGiven: countWith(undefined),
    }, {tallRows: 2, defaultLengths: 1, noLengthsGiven: 1});
});
