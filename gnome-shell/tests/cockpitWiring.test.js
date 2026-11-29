// lib/cockpitWiring.js: whether the cockpit's layer is drawn and what a layout keeps across enables, where the v2 card
// goes, which surfaces a cover leaves seen, whether the cockpit is wholly unseen and when it returns from that,
// what a client event changes and when, what a data card draws,
// which sources a tick pulls, and which frozen cards a tick repaints.
import {test, assertEqual} from './harness.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as wiring from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitWiring.js';
import * as constantsModule from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';

/** CockpitClientState's and CockpitClientEventType's values, written out. */
const STARTING = 'starting';
const SKIPPED = 'skipped';
const LIVE = 'live';
const VANISHED = 'vanished';
const STATE_EVENT = 'state';
const LAYOUT_EVENT = 'layout';
const SOURCES_EVENT = 'sources';
/** CockpitSourcesCause's values, written out. */
const READ = 'read';
const CHANGED = 'changed';
const PULL = 'pull';
/** CockpitApplyTiming's values, written out. */
const NOW = 'now';
const NEXT_TICK = 'next-tick';
const NEXT_TICK_WITH_FALLBACK = 'next-tick-with-fallback';
const NEVER = 'never';
const ALL_SOURCE_NAMES = ['sessions', 'network', 'mounts'];
const LAYOUT = {
    monitor: {vendor: 'ACM', product: 'ACME Display 27'},
    groups: [{id: 'machine', caption: 'MACHINE', columns: 2, cards: ['system', 'apps', 'connections']}],
};
/** LAYOUT edited: another grid, so another layout. */
const EDITED_LAYOUT = {
    monitor: LAYOUT.monitor,
    groups: [{id: 'machine', caption: 'MACHINE', columns: 2, cards: ['system', 'apps']}],
};
const USEC_PER_SECOND = 1_000_000;
/** FROZEN_REPAINT_INTERVAL_SECONDS (30), written out. */
const FROZEN_REPAINT_SECONDS = 30;
const FROZEN_AT_USEC = 5_000_000_000;
const ONE_USEC = 1;
const SAMPLED_AT_USEC = 1_794_000_001_000_000;
const LATER_SAMPLED_AT_USEC = 1_794_000_031_000_000;

test('cockpitWiring: the card ids, the sampler\'s cards and each card\'s cockpit sources are constants: system and ' +
    'apps draw no cockpit source, connections draws network and mounts, sessions sessions', () => {
    const {
        COCKPIT_SYSTEM_CARD_ID, COCKPIT_SESSIONS_CARD_ID, COCKPIT_SNAPSHOT_CARD_IDS, COCKPIT_SOURCE_NAMES_BY_CARD_ID,
    } = constantsModule;
    assertEqual({
        systemCardId: COCKPIT_SYSTEM_CARD_ID, sessionsCardId: COCKPIT_SESSIONS_CARD_ID,
        snapshotCardIds: COCKPIT_SNAPSHOT_CARD_IDS,
        sourceNamesByCardId: COCKPIT_SOURCE_NAMES_BY_CARD_ID,
        areFrozen: [COCKPIT_SNAPSHOT_CARD_IDS, COCKPIT_SOURCE_NAMES_BY_CARD_ID,
            ...Object.values(COCKPIT_SOURCE_NAMES_BY_CARD_ID ?? {})].map(value => Object.isFrozen(value)),
        fallbackSeconds: constantsModule.COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS,
    }, {
        systemCardId: 'system', sessionsCardId: 'sessions', snapshotCardIds: ['system', 'apps'],
        sourceNamesByCardId: {system: [], apps: [], connections: ['network', 'mounts'], sessions: ['sessions']},
        areFrozen: [true, true, true, true, true, true], fallbackSeconds: 3,
    });
});

test('cockpitWiring: the layer is drawn while a layout is known (cached or received, the service gone included) and ' +
    'the cockpit is not SKIPPED; the layout kept across enables is the one drawn', () => {
    const states = [STARTING, LIVE, VANISHED, SKIPPED];
    assertEqual({
        withLayout: states.map(clientState => wiring.isCockpitLayerWanted({clientState, layout: LAYOUT})),
        withoutLayout: states.map(clientState => wiring.isCockpitLayerWanted({clientState, layout: null})),
        keptWithLayout: states.map(clientState => wiring.cockpitLayoutToKeep({clientState, layout: LAYOUT})),
        keptWithoutLayout: states.map(clientState => wiring.cockpitLayoutToKeep({clientState, layout: null})),
    }, {
        withLayout: [true, true, true, false], withoutLayout: [false, false, false, false],
        keptWithLayout: [LAYOUT, LAYOUT, LAYOUT, null], keptWithoutLayout: [null, null, null, null],
    });
});

test('cockpitWiring: a client event adds the layer once it is wanted, removes it once it is not, rebuilds a shown ' +
    'layer on a layout event, and otherwise changes nothing (CockpitLayerChange, frozen)', () => {
    const change = (isLayerShown, clientState, layout, isLayoutEvent) =>
        wiring.cockpitLayerChange({isLayerShown, clientState, layout, isLayoutEvent, isGridDrawable: true});
    assertEqual({
        changes: wiring.CockpitLayerChange, isFrozen: Object.isFrozen(wiring.CockpitLayerChange),
        cachedAtEnable: change(false, STARTING, LAYOUT, false),
        firstLayoutArrives: change(false, LIVE, LAYOUT, true),
        skipped: change(true, SKIPPED, LAYOUT, false),
        layoutGone: change(true, LIVE, null, true),
        layoutEdited: change(true, LIVE, LAYOUT, true),
        sourcesWhileShown: change(true, LIVE, LAYOUT, false),
        vanishedWhileShown: change(true, VANISHED, LAYOUT, false),
        nothingKnown: change(false, STARTING, null, false),
        layoutEventWhileSkipped: change(false, SKIPPED, LAYOUT, true),
    }, {
        changes: {ADD: 'add', REMOVE: 'remove', REBUILD: 'rebuild', NONE: 'none'}, isFrozen: true,
        cachedAtEnable: 'add', firstLayoutArrives: 'add', skipped: 'remove', layoutGone: 'remove',
        layoutEdited: 'rebuild', sourcesWhileShown: 'none', vanishedWhileShown: 'none', nothingKnown: 'none',
        layoutEventWhileSkipped: 'none',
    });
});

/**
 * LAYOUT as the client holds it after a later answer: a new object with the same JSON (cockpitClient.js replaces its
 * layout object on every GetState answer and every Changed that carries one, and tells a layout event only when the
 * JSON differs).
 *
 * @returns {object} A copy of LAYOUT.
 */
function layoutFromALaterAnswer() {
    return JSON.parse(JSON.stringify(LAYOUT));
}

test('cockpitWiring: the layout that failed to build in this enable is not tried again while the client holds it ' +
    '(the same JSON in a new object, as the client tells a changed layout), on any event; another layout is added ' +
    'or rebuilt as usual, and a layer no longer wanted is still removed', () => {
    const change = (isLayerShown, clientState, layout, isLayoutEvent) =>
        wiring.cockpitLayerChange({
            isLayerShown, clientState, layout, isLayoutEvent, failedLayout: LAYOUT, isGridDrawable: true,
        });
    assertEqual({
        failedOneOnAState: change(false, LIVE, layoutFromALaterAnswer(), false),
        failedOneOnALayoutEvent: change(false, LIVE, layoutFromALaterAnswer(), true),
        anotherArrives: change(false, LIVE, EDITED_LAYOUT, true),
        anotherWhileShown: change(true, LIVE, EDITED_LAYOUT, true),
        skippedWhileShown: change(true, SKIPPED, layoutFromALaterAnswer(), false),
        goneWhileShown: change(true, LIVE, null, true),
    }, {
        failedOneOnAState: 'none', failedOneOnALayoutEvent: 'none',
        anotherArrives: 'add', anotherWhileShown: 'rebuild', skippedWhileShown: 'remove', goneWhileShown: 'remove',
    });
});

test('cockpitWiring: the layout that failed comes back while a layer drawn from another is shown: the layer is ' +
    'removed, so the v2 card is drawn top right as when it first failed, never the grid of a layout the client no ' +
    'longer holds', () => {
    const change = isLayoutEvent => wiring.cockpitLayerChange({
        isLayerShown: true, clientState: LIVE, layout: layoutFromALaterAnswer(), isLayoutEvent, failedLayout: LAYOUT,
        isGridDrawable: true,
    });
    assertEqual({onItsLayoutEvent: change(true), onALaterEvent: change(false)},
        {onItsLayoutEvent: 'remove', onALaterEvent: 'remove'});
});

test('cockpitWiring: the layout that failed to build in this enable is not kept for the next (the same JSON in a new ' +
    'object), which then starts with none and tries the layout the service sends once; another layout is kept', () => {
    const kept = (layout, failedLayout) => wiring.cockpitLayoutToKeep({clientState: LIVE, layout, failedLayout});
    assertEqual({
        failedOne: kept(layoutFromALaterAnswer(), LAYOUT),
        anotherAfterAFailure: kept(EDITED_LAYOUT, LAYOUT),
        noFailure: kept(LAYOUT, null),
    }, {failedOne: null, anotherAfterAFailure: EDITED_LAYOUT, noFailure: LAYOUT});
});

test('cockpitWiring: a work area too small for the grid keeps the layer away: never added, removed ' +
    'while shown on any event, and added again once the grid fits, as when no layout is known', () => {
    const change = (isLayerShown, clientState, layout, isLayoutEvent, isGridDrawable) => wiring.cockpitLayerChange({
        isLayerShown, clientState, layout, isLayoutEvent, failedLayout: null, isGridDrawable,
    });
    assertEqual({
        cachedAtEnable: change(false, STARTING, LAYOUT, false, false),
        firstLayoutArrives: change(false, LIVE, LAYOUT, true, false),
        shownOnAPlacement: change(true, LIVE, LAYOUT, false, false),
        shownOnALayoutEvent: change(true, LIVE, LAYOUT, true, false),
        fitsAgain: change(false, LIVE, LAYOUT, false, true),
        skippedAndTooSmall: change(true, SKIPPED, LAYOUT, false, false),
    }, {
        cachedAtEnable: 'none', firstLayoutArrives: 'none', shownOnAPlacement: 'remove', shownOnALayoutEvent: 'remove',
        fitsAgain: 'add', skippedAndTooSmall: 'remove',
    });
});

test('cockpitWiring: the grid is held back by its work area only while a layout would be drawn (wanted, not the one ' +
    'that failed) and does not fit; the journal line is written as that begins', () => {
    const isHeldBack = (clientState, layout, failedLayout, isGridDrawable) =>
        wiring.isCockpitGridHeldBack({clientState, layout, failedLayout, isGridDrawable});
    assertEqual({
        tooSmall: isHeldBack(LIVE, LAYOUT, null, false),
        cachedAndTooSmall: isHeldBack(STARTING, LAYOUT, null, false),
        fits: isHeldBack(LIVE, LAYOUT, null, true),
        noLayout: isHeldBack(LIVE, null, null, false),
        skipped: isHeldBack(SKIPPED, LAYOUT, null, false),
        theLayoutThatFailed: isHeldBack(LIVE, layoutFromALaterAnswer(), LAYOUT, false),
    }, {
        tooSmall: true, cachedAndTooSmall: true, fits: false, noLayout: false, skipped: false,
        theLayoutThatFailed: false,
    });
});

test('cockpitWiring: the grid may be drawn on its monitor\'s work area when the layout\'s columns and rows fit ' +
    'there, with no monitor at all (the layer stays as it is), and while DisplayConfig\'s answer could still move it ' +
    'to another monitor (the add asks for that answer, which decides); a settled choice the layout does not fit ' +
    'holds it back, so the layout decides with the work area', () => {
    const smallPanel = {x: 0, y: 32, width: 800, height: 600};
    const laptopPanel = {x: 0, y: 32, width: 1536, height: 928};
    const external = {x: 1536, y: 32, width: 1920, height: 1048};
    const threeRows = [{id: 'g', caption: 'G', columns: 1, cards: ['system', 'apps', 'sessions']}];
    const isDrawableNow = (workArea, isMonitorChoiceSettled, groups = LAYOUT.groups) =>
        wiring.isCockpitGridDrawableNow({workArea, groups, isMonitorChoiceSettled});
    assertEqual({
        settledAndTooSmall: isDrawableNow(smallPanel, true),
        settledAndFitsTheLaptop: isDrawableNow(laptopPanel, true),
        settledAndTooShortForThreeRows: isDrawableNow(laptopPanel, true, threeRows),
        settledAndFits: isDrawableNow(external, true),
        unsettledAndTooSmall: isDrawableNow(smallPanel, false),
        noMonitor: isDrawableNow(null, true),
    }, {
        settledAndTooSmall: false, settledAndFitsTheLaptop: true, settledAndTooShortForThreeRows: false,
        settledAndFits: true, unsettledAndTooSmall: true, noMonitor: true,
    });
});

/** Compositions as lib/cockpitComposition.js gives them: one that draws the cockpit, and each that draws nothing. */
const DRAWN_COMPOSITION = Object.freeze({isDrawn: true, arrangement: 'side-by-side', plates: [], tiles: []});
const TOO_SMALL_COMPOSITION = Object.freeze({isDrawn: false, reason: 'too-small'});
const NO_TILE_COMPOSITION = Object.freeze({isDrawn: false, reason: 'no-tile'});
const BAD_INPUT_COMPOSITION = Object.freeze({isDrawn: false, reason: 'bad-input'});
/** With no monitor at all there is no work area to compose on, and so no composition. */
const NO_COMPOSITION = null;

/**
 * The layer's change from a composition, for a layout wanted and not failed unless a change says otherwise.
 *
 * @param {object} situation - What differs from a live client holding LAYOUT, with no layer, once the shell has
 *     started up.
 * @returns {string} A CockpitLayerChange value.
 */
function changeForComposition(situation) {
    return wiring.cockpitLayerChangeForComposition({
        isLayerShown: false, clientState: LIVE, layout: LAYOUT, isLayoutEvent: false, failedLayout: null,
        composition: DRAWN_COMPOSITION, isShellStartingUp: false, ...situation,
    });
}

test('cockpitWiring: a composition that draws the cockpit adds the layer once its layout is wanted, rebuilds a ' +
    'shown layer on a layout event and otherwise changes nothing; a layout no longer wanted, or the one that ' +
    'failed in this enable, removes it whatever the composition', () => {
    assertEqual({
        cachedAtEnable: changeForComposition({clientState: STARTING}),
        firstLayoutArrives: changeForComposition({isLayoutEvent: true}),
        layoutEdited: changeForComposition({isLayerShown: true, isLayoutEvent: true}),
        sourcesWhileShown: changeForComposition({isLayerShown: true}),
        skipped: changeForComposition({isLayerShown: true, clientState: SKIPPED}),
        layoutGone: changeForComposition({isLayerShown: true, layout: null, composition: NO_COMPOSITION}),
        nothingKnown: changeForComposition({clientState: STARTING, layout: null, composition: NO_COMPOSITION}),
        theLayoutThatFailed: changeForComposition({layout: layoutFromALaterAnswer(), failedLayout: LAYOUT}),
        theLayoutThatFailedWhileShown:
            changeForComposition({isLayerShown: true, layout: layoutFromALaterAnswer(), failedLayout: LAYOUT}),
    }, {
        cachedAtEnable: 'add', firstLayoutArrives: 'add', layoutEdited: 'rebuild', sourcesWhileShown: 'none',
        skipped: 'remove', layoutGone: 'remove', nothingKnown: 'none', theLayoutThatFailed: 'none',
        theLayoutThatFailedWhileShown: 'remove',
    });
});

test('cockpitWiring: a composition that draws nothing keeps the layer away, whatever its reason (a work area too ' +
    'small, a layout that names no card this release draws, inputs it cannot use): never added, removed while ' +
    'shown on any event, and added again once a composition draws', () => {
    const changesFor = composition => [
        changeForComposition({composition, clientState: STARTING}),
        changeForComposition({composition, isLayoutEvent: true}),
        changeForComposition({composition, isLayerShown: true}),
        changeForComposition({composition, isLayerShown: true, isLayoutEvent: true}),
    ];
    const keptAway = ['none', 'none', 'remove', 'remove'];
    assertEqual({
        tooSmall: changesFor(TOO_SMALL_COMPOSITION), noTile: changesFor(NO_TILE_COMPOSITION),
        badInput: changesFor(BAD_INPUT_COMPOSITION), drawsAgain: changeForComposition({composition: DRAWN_COMPOSITION}),
    }, {tooSmall: keptAway, noTile: keptAway, badInput: keptAway, drawsAgain: 'add'});
});

test('cockpitWiring: the layer is decided from the composition for the monitor chosen now, with no word of whether ' +
    'DisplayConfig\'s answer could still move it: a fallback monitor too small for the cockpit has no layer while ' +
    'the answer is awaited, where the grid\'s decision drew one there; and one that holds it has the layer', () => {
    const whileTheAnswerIsAwaited = {isMonitorChoiceSettled: false};
    assertEqual({
        composed: [
            changeForComposition({...whileTheAnswerIsAwaited, composition: TOO_SMALL_COMPOSITION}),
            changeForComposition({...whileTheAnswerIsAwaited, composition: TOO_SMALL_COMPOSITION, isLayerShown: true}),
            changeForComposition({...whileTheAnswerIsAwaited, composition: DRAWN_COMPOSITION}),
        ],
        theGridsDecision: wiring.isCockpitGridDrawableNow({
            workArea: {x: 0, y: 32, width: 800, height: 600}, groups: LAYOUT.groups, ...whileTheAnswerIsAwaited,
        }),
    }, {composed: ['none', 'remove', 'add'], theGridsDecision: true});
});

test('cockpitWiring: with no monitor at all there is no composition, and the layer stays as it is: a shown one is ' +
    'neither removed nor placed, and one not shown is added and waits for a monitor', () => {
    assertEqual({
        shown: changeForComposition({composition: NO_COMPOSITION, isLayerShown: true}),
        shownOnALayoutEvent:
            changeForComposition({composition: NO_COMPOSITION, isLayerShown: true, isLayoutEvent: true}),
        notShown: changeForComposition({composition: NO_COMPOSITION}),
        notWanted: changeForComposition({composition: NO_COMPOSITION, isLayerShown: true, clientState: SKIPPED}),
    }, {shown: 'none', shownOnALayoutEvent: 'rebuild', notShown: 'add', notWanted: 'remove'});
});

test('cockpitWiring: while the shell is starting up, before its panels are in the work area, no layer is added, ' +
    'so none is drawn on a work area that is not the final one and taken away again; the first decision once it ' +
    'has started up adds it. A layer already shown is decided as at any other time', () => {
    const whileStartingUp = situation => changeForComposition({isShellStartingUp: true, ...situation});
    assertEqual({
        drawn: whileStartingUp({}),
        drawnOnALayoutEvent: whileStartingUp({isLayoutEvent: true}),
        cachedAtEnable: whileStartingUp({clientState: STARTING}),
        tooSmall: whileStartingUp({composition: TOO_SMALL_COMPOSITION}),
        onceStartedUp: changeForComposition({isShellStartingUp: false}),
        shownOnALayoutEvent: whileStartingUp({isLayerShown: true, isLayoutEvent: true}),
        shownAndTooSmall: whileStartingUp({composition: TOO_SMALL_COMPOSITION, isLayerShown: true}),
        shownAndNoLongerWanted: whileStartingUp({isLayerShown: true, layout: null, composition: NO_COMPOSITION}),
    }, {
        drawn: 'none', drawnOnALayoutEvent: 'none', cachedAtEnable: 'none', tooSmall: 'none', onceStartedUp: 'add',
        shownOnALayoutEvent: 'rebuild', shownAndTooSmall: 'remove', shownAndNoLongerWanted: 'remove',
    });
});

test('cockpitWiring: the cockpit is held back by its work area only while a layout would be drawn (wanted, not the ' +
    'one that failed), its composition draws nothing, and the shell has started up: not with no monitor, and not ' +
    'before the work area is the final one', () => {
    const isHeldBack = situation => wiring.isCockpitHeldBack({
        clientState: LIVE, layout: LAYOUT, failedLayout: null, composition: TOO_SMALL_COMPOSITION,
        isShellStartingUp: false, ...situation,
    });
    assertEqual({
        tooSmall: isHeldBack({}),
        cachedAndTooSmall: isHeldBack({clientState: STARTING}),
        noCardThisReleaseDraws: isHeldBack({composition: NO_TILE_COMPOSITION}),
        drawn: isHeldBack({composition: DRAWN_COMPOSITION}),
        noMonitor: isHeldBack({composition: NO_COMPOSITION}),
        noLayout: isHeldBack({layout: null, composition: NO_COMPOSITION}),
        skipped: isHeldBack({clientState: SKIPPED}),
        theLayoutThatFailed: isHeldBack({layout: layoutFromALaterAnswer(), failedLayout: LAYOUT}),
        whileStartingUp: isHeldBack({isShellStartingUp: true}),
    }, {
        tooSmall: true, cachedAndTooSmall: true, noCardThisReleaseDraws: true, drawn: false, noMonitor: false,
        noLayout: false, skipped: false, theLayoutThatFailed: false, whileStartingUp: false,
    });
});

/**
 * The held-back line's step, for a cockpit held back on a monitor whose choice is settled, its line not yet written,
 * unless a change says otherwise.
 *
 * @param {object} situation - What differs.
 * @returns {{isLineToWrite: boolean, isLineWritten: boolean}} The step.
 */
function heldBackLineStep(situation) {
    return wiring.cockpitHeldBackLineStep({
        isHeldBack: true, isMonitorChoiceSettled: true, hasDisplayConfigReadFailed: false, isLineWritten: false,
        ...situation,
    });
}

test('cockpitWiring: the held-back line is written once as the cockpit becomes held back on a monitor whose choice ' +
    'is settled, and not again while that lasts; a cockpit no longer held back forgets it, so the next time ' +
    'writes it again', () => {
    assertEqual({
        becomesHeldBack: heldBackLineStep({}),
        stillHeldBack: heldBackLineStep({isLineWritten: true}),
        noLongerHeldBack: heldBackLineStep({isHeldBack: false, isLineWritten: true}),
        neverHeldBack: heldBackLineStep({isHeldBack: false}),
    }, {
        becomesHeldBack: {isLineToWrite: true, isLineWritten: true},
        stillHeldBack: {isLineToWrite: false, isLineWritten: true},
        noLongerHeldBack: {isLineToWrite: false, isLineWritten: false},
        neverHeldBack: {isLineToWrite: false, isLineWritten: false},
    });
});

test('cockpitWiring: the held-back line waits for the monitor\'s choice to be settled: while DisplayConfig\'s ' +
    'answer could still move the cockpit to the monitor its layout names, a fallback monitor too small for it ' +
    'writes no line, and none counts as written, so the line is written once the answer settles the choice on a ' +
    'monitor that is too small as well', () => {
    const whileAwaited = heldBackLineStep({isMonitorChoiceSettled: false});
    const onceSettled = heldBackLineStep({isMonitorChoiceSettled: true, isLineWritten: whileAwaited.isLineWritten});
    assertEqual({whileAwaited, onceSettled}, {
        whileAwaited: {isLineToWrite: false, isLineWritten: false},
        onceSettled: {isLineToWrite: true, isLineWritten: true},
    });
});

test('cockpitWiring: a DisplayConfig read that failed counts as a settled choice, on the fallback monitor: no ' +
    'answer is then coming, so the line is written; and a line already written stays written while the choice is ' +
    'unsettled again, as after a monitors change', () => {
    assertEqual({
        readFailed: heldBackLineStep({isMonitorChoiceSettled: false, hasDisplayConfigReadFailed: true}),
        readFailedAndWritten:
            heldBackLineStep({isMonitorChoiceSettled: false, hasDisplayConfigReadFailed: true, isLineWritten: true}),
        writtenThenUnsettled: heldBackLineStep({isMonitorChoiceSettled: false, isLineWritten: true}),
    }, {
        readFailed: {isLineToWrite: true, isLineWritten: true},
        readFailedAndWritten: {isLineToWrite: false, isLineWritten: true},
        writtenThenUnsettled: {isLineToWrite: false, isLineWritten: true},
    });
});

test('cockpitWiring: a layout event that carries a config error and no layout (cockpit.json missing or not valid, ' +
    'a half-typed save too) gives one journal line naming the error, so the card is drawn top right; any other ' +
    'event gives none', () => {
    const line = event => wiring.cockpitConfigErrorLine(event);
    const layoutEvent = (layout, configError) => ({type: LAYOUT_EVENT, layout, configError});
    assertEqual({
        malformed: line(layoutEvent(null, 'config: malformed JSON')),
        missing: line(layoutEvent(null, 'missing')),
        readable: line(layoutEvent(LAYOUT, null)),
        neither: line(layoutEvent(null, null)),
        aLayoutBesideAnError: line(layoutEvent(LAYOUT, 'config: malformed JSON')),
        sources: line({type: SOURCES_EVENT, names: ['sessions'], cause: READ}),
        state: line({type: STATE_EVENT, state: LIVE}),
    }, {
        malformed: 'could not read the cockpit layout (config: malformed JSON), so the card is drawn top right',
        missing: 'could not read the cockpit layout (missing), so the card is drawn top right',
        readable: null, neither: null, aLayoutBesideAnError: null, sources: null, state: null,
    });
});

test('cockpitWiring: the v2 card is held hidden (not drawn, kept frozen) whenever the layer is shown, whose ' +
    'monitor tile draws the machine in its place, whatever cards the layout names; top right with no layer it is ' +
    'not', () => {
    const isHidden = (isCockpitLayerShown, drawnCardIds) =>
        wiring.isPulseCardHeldHidden({isCockpitLayerShown, drawnCardIds});
    assertEqual([
        isHidden(true, ['apps', 'connections', 'sessions']), isHidden(true, []),
        isHidden(true, ['system', 'apps']), isHidden(false, []), isHidden(false, ['apps']),
    ], [true, true, true, false, false]);
});

test('cockpitWiring: a plate\'s id is plate:<its group\'s place in the layout>, and no card id this release draws ' +
    'begins as one, so a part\'s id tells a plate from a tile', () => {
    assertEqual({
        prefix: wiring.COCKPIT_PLATE_ID_PREFIX,
        ids: [0, 1, 7].map(groupIndex => wiring.cockpitPlateId(groupIndex)),
        drawnCardIdsThatBeginAsAPlates: constantsModule.COCKPIT_DRAWN_CARD_IDS
            .filter(cardId => cardId.startsWith(wiring.COCKPIT_PLATE_ID_PREFIX)),
        drawnCardIdCount: constantsModule.COCKPIT_DRAWN_CARD_IDS.length,
    }, {prefix: 'plate:', ids: ['plate:0', 'plate:1', 'plate:7'], drawnCardIdsThatBeginAsAPlates: [], drawnCardIdCount: 4});
});

test('cockpitWiring: a plate is frozen with its group: while the group draws a tile and every tile of it is ' +
    'frozen; one tile revealed reveals it, another group\'s frozen tiles do not freeze it, and a group with no ' +
    'tile is not frozen', () => {
    const isFrozen = (groupCardIds, frozenCardIds) => wiring.isPlateFrozenWithItsGroup({groupCardIds, frozenCardIds});
    const machineCardIds = ['system', 'apps', 'connections'];
    assertEqual({
        everyTileFrozen: isFrozen(machineCardIds, ['connections', 'system', 'apps', 'sessions']),
        oneTileRevealed: isFrozen(machineCardIds, ['system', 'connections']),
        noTileFrozen: isFrozen(machineCardIds, []),
        anotherGroupsTilesFrozen: isFrozen(['sessions'], machineCardIds),
        itsOneTileFrozen: isFrozen(['sessions'], ['sessions']),
        aGroupWithNoTile: isFrozen([], ['system', 'apps', 'connections', 'sessions']),
        frozenAsASet: isFrozen(['sessions'], new Set(['sessions'])),
    }, {
        everyTileFrozen: true, oneTileRevealed: false, noTileFrozen: false, anotherGroupsTilesFrozen: false,
        itsOneTileFrozen: true, aGroupWithNoTile: false, frozenAsASet: true,
    });
});

test('cockpitWiring: a layout is one to draw while it is wanted and is not the one that failed in this enable ' +
    '(the same JSON in a new object), whatever its monitor holds', () => {
    const isToDraw = (clientState, layout, failedLayout) =>
        wiring.isCockpitLayoutToDraw({clientState, layout, failedLayout});
    assertEqual({
        live: isToDraw(LIVE, LAYOUT, null), cachedAtEnable: isToDraw(STARTING, LAYOUT, null),
        serviceGone: isToDraw(VANISHED, LAYOUT, null), skipped: isToDraw(SKIPPED, LAYOUT, null),
        noLayout: isToDraw(LIVE, null, null), theOneThatFailed: isToDraw(LIVE, layoutFromALaterAnswer(), LAYOUT),
        anotherAfterAFailure: isToDraw(LIVE, EDITED_LAYOUT, LAYOUT),
    }, {
        live: true, cachedAtEnable: true, serviceGone: true, skipped: false, noLayout: false, theOneThatFailed: false,
        anotherAfterAFailure: true,
    });
});

test('cockpitWiring: the sessions\' first answer after an enable that drew the layer before any answer is a ' +
    'moment the count of Sessions\' columns may change at, once: while it is awaited, the layer is shown and the ' +
    'sessions are known; it stays awaited while they are not known, and is no longer awaited once they are, ' +
    'layer or not', () => {
    const step = (isFirstAnswerAwaited, isCockpitLayerShown, areSessionsKnown) =>
        wiring.sessionsFirstAnswerStep({isFirstAnswerAwaited, isCockpitLayerShown, areSessionsKnown});
    assertEqual({
        firstAnswer: step(true, true, true),
        notKnownYet: step(true, true, false),
        knownWithNoLayer: step(true, false, true),
        notKnownWithNoLayer: step(true, false, false),
        notAwaited: [step(false, true, true), step(false, true, false), step(false, false, true)],
    }, {
        firstAnswer: {isMoment: true, isFirstAnswerAwaited: false},
        notKnownYet: {isMoment: false, isFirstAnswerAwaited: true},
        knownWithNoLayer: {isMoment: false, isFirstAnswerAwaited: false},
        notKnownWithNoLayer: {isMoment: false, isFirstAnswerAwaited: true},
        notAwaited: [1, 2, 3].map(() => ({isMoment: false, isFirstAnswerAwaited: false})),
    });
});

test('cockpitWiring: a cockpit card is seen while the layer is shown with a card visible; a card that draws the ' +
    'sampler\'s snapshot (the system or apps cell, or top right the v2 card) is seen for the detail watch', () => {
    const seen = (isCockpitLayerShown, visibleCardIds) =>
        wiring.cockpitSurfacesSeen({isCockpitLayerShown, visibleCardIds});
    assertEqual({
        v2CardVisible: seen(false, ['system']),
        v2CardCovered: seen(false, []),
        onlySessionsVisible: seen(true, ['sessions']),
        onlyAppsVisible: seen(true, ['apps']),
        systemAndConnectionsVisible: seen(true, ['system', 'connections']),
        everyCardCovered: seen(true, []),
    }, {
        v2CardVisible: {isAnyCockpitCardVisible: false, isSnapshotCardVisible: true},
        v2CardCovered: {isAnyCockpitCardVisible: false, isSnapshotCardVisible: false},
        onlySessionsVisible: {isAnyCockpitCardVisible: true, isSnapshotCardVisible: false},
        onlyAppsVisible: {isAnyCockpitCardVisible: true, isSnapshotCardVisible: true},
        systemAndConnectionsVisible: {isAnyCockpitCardVisible: true, isSnapshotCardVisible: true},
        everyCardCovered: {isAnyCockpitCardVisible: false, isSnapshotCardVisible: false},
    });
});

test('cockpitWiring: the cockpit is wholly unseen with no layer, with the overview showing, and with no part ' +
    'visible; a part visible with the layer shown and no overview is seen, whatever kind its id is', () => {
    const isWhollyUnseen = (isCockpitLayerShown, visiblePartIds, isOverviewVisible) =>
        wiring.isCockpitWhollyUnseen({isCockpitLayerShown, visiblePartIds, isOverviewVisible});
    assertEqual({
        noLayer: isWhollyUnseen(false, ['system'], false),
        overviewShowing: isWhollyUnseen(true, ['system', 'sessions'], true),
        noPartVisible: isWhollyUnseen(true, [], false),
        aTileVisible: isWhollyUnseen(true, ['sessions'], false),
        aPlateAloneVisible: isWhollyUnseen(true, ['plate:0'], false),
    }, {noLayer: true, overviewShowing: true, noPartVisible: true, aTileVisible: false, aPlateAloneVisible: false});
});

test('cockpitWiring: the cockpit returns from wholly unseen when a check finds a part visible where the last ' +
    'found none, and when the overview closes over a visible part; not from one part to two, not when the ' +
    'overview closes over covered parts, and not as the layer is added', () => {
    const state = (isCockpitLayerShown, visiblePartIds, isOverviewVisible) =>
        ({isCockpitLayerShown, visiblePartIds, isOverviewVisible});
    const isReturn = (before, now) => wiring.cockpitReturnsFromWhollyUnseen({before, now});
    assertEqual({
        noneSeenToOneSeen: isReturn(state(true, [], false), state(true, ['sessions'], false)),
        oneSeenToTwo: isReturn(state(true, ['sessions'], false), state(true, ['sessions', 'apps'], false)),
        overviewClosesOverASeenTile: isReturn(state(true, ['system'], true), state(true, ['system'], false)),
        overviewClosesOverCoveredTiles: isReturn(state(true, [], true), state(true, [], false)),
        overviewOpens: isReturn(state(true, ['system'], false), state(true, ['system'], true)),
        oneSeenToNone: isReturn(state(true, ['system'], false), state(true, [], false)),
        layerAddedWithATileSeen: isReturn(state(false, [], false), state(true, ['system'], false)),
        layerRemoved: isReturn(state(true, [], false), state(false, ['system'], false)),
        noLayerAtEither: isReturn(state(false, [], false), state(false, ['system'], false)),
    }, {
        noneSeenToOneSeen: true, oneSeenToTwo: false, overviewClosesOverASeenTile: true,
        overviewClosesOverCoveredTiles: false, overviewOpens: false, oneSeenToNone: false,
        layerAddedWithATileSeen: false, layerRemoved: false, noLayerAtEither: false,
    });
});

test('cockpitWiring: a read\'s sources are drawn at once; a Changed\'s and a pull\'s wait for the next tick, arming ' +
    'the fallback only when it is not armed (CockpitApplyTiming, frozen)', () => {
    const effect = (cause, isFallbackArmed) => wiring.cockpitEventEffect({
        event: {type: SOURCES_EVENT, names: ['network', 'mounts'], cause}, isFallbackArmed,
    });
    assertEqual({
        timings: wiring.CockpitApplyTiming, isFrozen: Object.isFrozen(wiring.CockpitApplyTiming),
        read: [effect(READ, false), effect(READ, true)],
        changed: [effect(CHANGED, false), effect(CHANGED, true)],
        pull: [effect(PULL, false), effect(PULL, true)],
    }, {
        timings: {NOW, NEXT_TICK, NEXT_TICK_WITH_FALLBACK, NEVER}, isFrozen: true,
        read: [{timing: NOW, sourceNames: ['network', 'mounts']}, {timing: NOW, sourceNames: ['network', 'mounts']}],
        changed: [
            {timing: NEXT_TICK_WITH_FALLBACK, sourceNames: ['network', 'mounts']},
            {timing: NEXT_TICK, sourceNames: ['network', 'mounts']},
        ],
        pull: [
            {timing: NEXT_TICK_WITH_FALLBACK, sourceNames: ['network', 'mounts']},
            {timing: NEXT_TICK, sourceNames: ['network', 'mounts']},
        ],
    });
});

test('cockpitWiring: a state event touches every source: VANISHED waits for the next tick with the pending sources, ' +
    'LIVE (a service back) is drawn at once, STARTING and SKIPPED draw nothing, and a layout event draws nothing ' +
    '(the layer is rebuilt from it)', () => {
    const stateEffect = state => wiring.cockpitEventEffect({event: {type: STATE_EVENT, state}, isFallbackArmed: false});
    assertEqual({
        vanished: stateEffect(VANISHED), live: stateEffect(LIVE), starting: stateEffect(STARTING),
        skipped: stateEffect(SKIPPED),
        layout: wiring.cockpitEventEffect({
            event: {type: LAYOUT_EVENT, layout: LAYOUT, configError: null}, isFallbackArmed: false,
        }),
    }, {
        vanished: {timing: NEXT_TICK_WITH_FALLBACK, sourceNames: ALL_SOURCE_NAMES},
        live: {timing: NOW, sourceNames: ALL_SOURCE_NAMES},
        starting: {timing: NEVER, sourceNames: []}, skipped: {timing: NEVER, sourceNames: []},
        layout: {timing: NEVER, sourceNames: []},
    });
});

test('cockpitWiring: the cards a source touches are the drawn cards that draw it, in drawn order', () => {
    const drawnCardIds = ['system', 'apps', 'connections', 'sessions'];
    const touched = sourceNames => wiring.cockpitCardIdsDrawing({drawnCardIds, sourceNames});
    assertEqual({
        mounts: touched(['mounts']), sessionsAndNetwork: touched(['sessions', 'network']), none: touched([]),
        all: touched(ALL_SOURCE_NAMES),
        sessionsNotDrawn: wiring.cockpitCardIdsDrawing({drawnCardIds: ['system', 'apps'], sourceNames: ['sessions']}),
    }, {
        mounts: ['connections'], sessionsAndNetwork: ['connections', 'sessions'], none: [],
        all: ['connections', 'sessions'], sessionsNotDrawn: [],
    });
});

test('cockpitWiring: a data card draws no data while the service is gone or any of its sources is stale, since its ' +
    'oldest stamp (none when a source has none); otherwise it draws its sources', () => {
    const drawing = (clientState, sources) => wiring.cockpitDataCardDrawing({clientState, sources});
    const fresh = {sampledAtUsec: LATER_SAMPLED_AT_USEC, isStale: false};
    const older = {sampledAtUsec: SAMPLED_AT_USEC, isStale: false};
    const stale = {sampledAtUsec: LATER_SAMPLED_AT_USEC, isStale: true};
    const neverSampled = {sampledAtUsec: null, isStale: true};
    assertEqual({
        live: drawing(LIVE, [fresh, older]),
        vanished: drawing(VANISHED, [fresh, older]),
        oneStale: drawing(LIVE, [stale, older]),
        neverSampled: drawing(STARTING, [neverSampled]),
        vanishedWithOneNeverSampled: drawing(VANISHED, [fresh, {sampledAtUsec: null, isStale: true}]),
    }, {
        live: {isNoData: false, noDataSinceUsec: null},
        vanished: {isNoData: true, noDataSinceUsec: SAMPLED_AT_USEC},
        oneStale: {isNoData: true, noDataSinceUsec: SAMPLED_AT_USEC},
        neverSampled: {isNoData: true, noDataSinceUsec: null},
        vanishedWithOneNeverSampled: {isNoData: true, noDataSinceUsec: null},
    });
});

test('cockpitWiring: a seen surface\'s tick pulls on suspicion every cockpit source a drawn card draws, once each ' +
    'in protocol order (an unseen surface takes no Sample: cockpitSourceDrawing\'s rows)', () => {
    const toPull = drawnCardIds => wiring.cockpitSourceNamesToPull({drawnCardIds});
    assertEqual({
        everyCard: toPull(['system', 'apps', 'connections', 'sessions']),
        sessionsBeforeConnections: toPull(['sessions', 'connections']),
        connectionsOnly: toPull(['connections']),
        snapshotCardsOnly: toPull(['system', 'apps']),
        none: toPull([]),
    }, {
        everyCard: ALL_SOURCE_NAMES, sessionsBeforeConnections: ALL_SOURCE_NAMES,
        connectionsOnly: ['network', 'mounts'], snapshotCardsOnly: [], none: [],
    });
});

test('cockpitWiring: a frozen card is due its dimmed repaint 30 s after its last paint, not before; a card drawing ' +
    'cockpit sources only while something of the cockpit is seen, the sampler\'s cards always', () => {
    const due = (secondsSincePaint, isCockpitSeen, extraUsec = 0) => wiring.frozenCardsDueRepaint({
        frozenPaintedAtUsecByCardId: {system: FROZEN_AT_USEC, apps: FROZEN_AT_USEC, sessions: FROZEN_AT_USEC},
        nowUsec: FROZEN_AT_USEC + secondsSincePaint * USEC_PER_SECOND + extraUsec,
        isCockpitSeen,
    });
    assertEqual({
        justBefore: due(FROZEN_REPAINT_SECONDS, true, -ONE_USEC),
        atInterval: due(FROZEN_REPAINT_SECONDS, true),
        atIntervalUnseen: due(FROZEN_REPAINT_SECONDS, false),
        noneFrozen: wiring.frozenCardsDueRepaint({
            frozenPaintedAtUsecByCardId: {}, nowUsec: FROZEN_AT_USEC, isCockpitSeen: true,
        }),
    }, {
        justBefore: [], atInterval: ['system', 'apps', 'sessions'], atIntervalUnseen: ['system', 'apps'],
        noneFrozen: [],
    });
});

test('cockpitWiring: the dropdown\'s sessions item is shown only once the cockpit has answered: LIVE ' +
    'and VANISHED, never STARTING (no answer yet) or SKIPPED (no cockpit: the dropdown stays v2\'s)', () => {
    const clientStates = [STARTING, SKIPPED, LIVE, VANISHED];
    assertEqual(clientStates.map(clientState => wiring.isDropdownSessionsItemShown?.(clientState)),
        [false, false, true, true]);
});
