// cockpitLengthsMeasurer.js run under plain gjs: St is handed in, so a fake St, a fake theme context and a fake
// caller's actor stand in for the shell's. The rows hold when the measurer reads (lazily: at a getter's asking, and at
// a change only while a reader shows), whom it tells, and what it leaves on the shell's parts: the handlers it
// connects, the hidden parent each read builds under the caller's actor, and what a read that throws leaves behind.
import {test, assertEqual} from './harness.js';
import {CockpitLengthsMeasurer} from '../extensions/resource-pulse@zvibaratz.github.io/cockpitLengthsMeasurer.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {LineKind, measuredSheet} from '../extensions/resource-pulse@zvibaratz.github.io/lib/measuredLengths.js';
import {
    monitorHeightNeedPx, monitorNowColumnWidthPx, monitorWidthsPx,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/monitorGeometry.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsFlow.js';

/** Every fake label's natural height. */
const FAKE_LINE_HEIGHT_PX = 18;
/** Every fake label's width for each character of its text. */
const FAKE_CHARACTER_WIDTH_PX = 7;
/** What a fake label that cannot be made throws. */
const LABEL_FAILURE_MESSAGE = 'a label could not be made';
/** The label whose making throws, by its place in the reads: one in the middle of the first read. */
const FAILING_LABEL_NUMBER = 3;
/** The text scaling a change sets in the fake St: every label's height and width grow by it. */
const LARGER_TEXT_SCALING = 1.25;
/** The reader the rows show and hide, as the dropdown names itself. */
const DROPDOWN_READER_NAME = 'the dropdown';
/** A second reader, as the cockpit layer would name itself. */
const LAYER_READER_NAME = 'the cockpit layer';
/** The theme's `changed` signals of one burst, as every extension's stylesheet loaded at an unlock gives. */
const THEME_CHANGES_IN_A_BURST = 40;
/**
 * The line boxes St gives the monitor's lines at text scaling 1.5, by class: the figures are then taller than their
 * tracks, so each form needs more height than the sum of its lines.
 */
const LINE_HEIGHTS_AT_LARGER_TEXT_PX = Object.freeze({
    [LineKind.ROW]: 27, [LineKind.DETAIL]: 25, [LineKind.LABEL]: 22, [LineKind.SCALE]: 21, [LineKind.FIGURE]: 95,
    [LineKind.FIGURE_SMALL]: 81,
});
const MONITOR_FORMS = ['wide', 'medium', 'small'];

/** A GObject's connect, disconnect and emit, with the handlers it holds counted. */
class FakeSignalSource {
    constructor() {
        this._handlers = new Map();
        this._nextHandlerId = 1;
    }

    connect(signalName, callback) {
        const handlerId = this._nextHandlerId++;
        this._handlers.set(handlerId, {signalName, callback});
        return handlerId;
    }

    disconnect(handlerId) {
        if (!this._handlers.delete(handlerId))
            throw new Error(`no handler ${handlerId} to disconnect`);
    }

    emit(signalName) {
        for (const handler of [...this._handlers.values()].filter(entry => entry.signalName === signalName))
            handler.callback(this);
    }

    /** @returns {number} The handlers connected now. */
    get handlerCount() {
        return this._handlers.size;
    }
}

/** The caller's actor: on the stage, with its children counted. */
class FakeParentActor extends FakeSignalSource {
    constructor() {
        super();
        this.children = [];
    }

    get_stage() {
        return {};
    }

    add_child(child) {
        this.children.push(child);
        child.parent = this;
    }
}

/**
 * A fake St namespace: a Widget that leaves its parent when destroyed, and a Label whose natural size follows its
 * text and the fake's text scaling, the making of one of which may throw. It counts the labels made, so a row can
 * tell whether a read happened.
 *
 * @param {object} [options] - The fake's faults and its lines.
 * @param {number|null} [options.failingLabelNumber] - The label, by the order of making, whose making throws.
 * @param {Object<string, number>} [options.lineHeightPxByClass] - The natural height of a label of each class named;
 *     FAKE_LINE_HEIGHT_PX for any other.
 * @returns {{Widget: Function, Label: Function, labelsMade: number, textScaling: number}} The namespace, its count
 *     and its text scaling, which a row may change.
 */
function fakeSt({failingLabelNumber = null, lineHeightPxByClass = {}} = {}) {
    const namespace = {labelsMade: 0, textScaling: 1};
    class Widget {
        constructor(properties) {
            Object.assign(this, properties);
            this.children = [];
            this.parent = null;
        }

        add_child(child) {
            this.children.push(child);
            child.parent = this;
        }

        destroy() {
            if (this.parent !== null)
                this.parent.children = this.parent.children.filter(child => child !== this);
            this.parent = null;
        }
    }
    class Label {
        constructor({style_class: styleClass, text}) {
            namespace.labelsMade++;
            if (namespace.labelsMade === failingLabelNumber)
                throw new Error(LABEL_FAILURE_MESSAGE);
            this.styleClass = styleClass;
            this.text = text;
        }

        ensure_style() {}

        get_preferred_height() {
            const lineHeightPx = lineHeightPxByClass[this.styleClass] ?? FAKE_LINE_HEIGHT_PX;
            const heightPx = lineHeightPx * namespace.textScaling;
            return [heightPx, heightPx];
        }

        get_preferred_width() {
            const widthPx = this.text.length * FAKE_CHARACTER_WIDTH_PX * namespace.textScaling;
            return [widthPx, widthPx];
        }
    }
    return Object.assign(namespace, {Widget, Label});
}

/**
 * The measurer's parameters, against the composition's default sizes and the tile's default lengths, with a count of
 * the times it tells its caller.
 *
 * @param {object} St - The fake St.
 * @returns {{St: object, parentActor: FakeParentActor, themeContext: FakeSignalSource, defaultSheet: object,
 *     defaultSessionsLengths: object, onLengthsChanged: Function, toldCount: number}} The parameters.
 */
function measurerParameters(St) {
    const parameters = {
        St, parentActor: new FakeParentActor(), themeContext: new FakeSignalSource(),
        defaultSheet: DEFAULT_COCKPIT_SIZES, defaultSessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS, toldCount: 0,
    };
    parameters.onLengthsChanged = () => parameters.toldCount++;
    return parameters;
}

/**
 * A measurer made against a fake St and fake shell parts.
 *
 * @param {object} [fakeOptions] - The fake St's faults and lines (fakeSt).
 * @returns {{measurer: CockpitLengthsMeasurer, St: object, parameters: object}} The measurer, its St and its
 *     parameters.
 */
function newMeasurer(fakeOptions) {
    const St = fakeSt(fakeOptions);
    const parameters = measurerParameters(St);
    return {measurer: new CockpitLengthsMeasurer(parameters), St, parameters};
}

/**
 * A stand-in for what queues a call before the next frame (the shell's laters, in the extension): it keeps each call
 * queued under a handle, counts them, records each handle removed, and runs what is queued when a row says a frame
 * comes.
 *
 * @returns {{queue: function(function(): void): number, remove: function(number): void, runFrame: function(): void,
 *     queuedCount: number, queuedInAll: number, removedHandles: number[], lastQueuedCall: (function(): void)|null}}
 *     The stand-in; `lastQueuedCall` is kept though its handle was removed, so a row can run it all the same.
 */
function fakeFrameQueue() {
    const callsByHandle = new Map();
    const frameQueue = {queuedInAll: 0, removedHandles: [], lastQueuedCall: null};
    frameQueue.queue = queuedCall => {
        frameQueue.queuedInAll++;
        frameQueue.lastQueuedCall = queuedCall;
        callsByHandle.set(frameQueue.queuedInAll, queuedCall);
        return frameQueue.queuedInAll;
    };
    frameQueue.remove = handle => {
        frameQueue.removedHandles.push(handle);
        callsByHandle.delete(handle);
    };
    frameQueue.runFrame = () => {
        const queuedCalls = [...callsByHandle.values()];
        callsByHandle.clear();
        queuedCalls.forEach(queuedCall => queuedCall());
    };
    Object.defineProperty(frameQueue, 'queuedCount', {get: () => callsByHandle.size});
    return frameQueue;
}

/**
 * A measurer made as the extension makes it: the cockpit layer's reads of a theme change may wait for the next
 * frame, through a stand-in for the shell's laters, and the dropdown's may not. The layer shows, and the measurer
 * has read once, as after the layer's first decision.
 *
 * @returns {{measurer: CockpitLengthsMeasurer, St: object, parameters: object, frameQueue: object,
 *     labelsOfOneRead: number}} The measurer, its St, its parameters, the stand-in and how many labels one read makes.
 */
function newMeasurerOfAShownLayer() {
    const St = fakeSt();
    const frameQueue = fakeFrameQueue();
    const parameters = {
        ...measurerParameters(St),
        frameReads: {readerNames: [LAYER_READER_NAME], queue: frameQueue.queue, remove: frameQueue.remove},
    };
    parameters.onLengthsChanged = () => parameters.toldCount++;
    const measurer = new CockpitLengthsMeasurer(parameters);
    measurer.setReaderShowing(LAYER_READER_NAME, true);
    askForSessionsLengths(measurer);
    return {measurer, St, parameters, frameQueue, labelsOfOneRead: St.labelsMade};
}

/**
 * Asks a measurer for its Sessions tile's lengths, as the dropdown does at its build and its open.
 *
 * @param {CockpitLengthsMeasurer} measurer - The measurer.
 * @returns {object} The lengths.
 */
function askForSessionsLengths(measurer) {
    return measurer.sessionsLengths;
}

/**
 * Whether a step read the labels, and how often the caller was told, from the counts before and after it.
 *
 * @param {{St: object, parameters: object}} made - A measurer's St and parameters (newMeasurer).
 * @param {function(): void} step - The step.
 * @returns {{read: boolean, told: number}} Whether any label was made in it, and the times the caller was told.
 */
function readingsOfStep({St, parameters}, step) {
    const labelsBefore = St.labelsMade;
    const toldBefore = parameters.toldCount;
    step();
    return {read: St.labelsMade > labelsBefore, told: parameters.toldCount - toldBefore};
}

/**
 * What a measurer leaves on the theme context and the caller's actor.
 *
 * @param {{parentActor: FakeParentActor, themeContext: FakeSignalSource}} parameters - What it was made with.
 * @returns {{themeHandlers: number, parentHandlers: number, childrenLeft: number}} The handlers and the children.
 */
function leftBehind({parentActor, themeContext}) {
    return {
        themeHandlers: themeContext.handlerCount, parentHandlers: parentActor.handlerCount,
        childrenLeft: parentActor.children.length,
    };
}

test('cockpitLengthsMeasurer.js: made, it reads nothing (no label is built) and listens to the theme\'s changed and ' +
    'to its actor\'s destroy; its first read is the first getter\'s asking, which tells nobody; a second getter ' +
    'answers the same read', () => {
    const made = newMeasurer();
    const listening = leftBehind(made.parameters);
    assertEqual({
        madeRead: made.St.labelsMade > 0,
        listening,
        firstGetter: readingsOfStep(made, () => made.measurer.sessionsLengths),
        secondGetter: readingsOfStep(made, () => made.measurer.lineBoxesPx),
    }, {
        madeRead: false,
        listening: {themeHandlers: 1, parentHandlers: 1, childrenLeft: 0},
        firstGetter: {read: true, told: 0},
        secondGetter: {read: false, told: 0},
    });
});

test('cockpitLengthsMeasurer.js: with no reader showing, a theme\'s changed, a measureAgain and a setGroups read ' +
    'nothing and tell nobody; they mark the read stale, and the next getter reads again, once, at the new text size, ' +
    'still telling nobody', () => {
    const made = newMeasurer();
    const lineBoxesBefore = made.measurer.lineBoxesPx;
    made.St.textScaling = LARGER_TEXT_SCALING;
    assertEqual({
        changed: readingsOfStep(made, () => made.parameters.themeContext.emit('changed')),
        measureAgain: readingsOfStep(made, () => made.measurer.measureAgain()),
        setGroups: readingsOfStep(made, () => made.measurer.setGroups([])),
        nextGetter: readingsOfStep(made, () => made.measurer.sessionsLengths),
        getterAfter: readingsOfStep(made, () => made.measurer.sheet),
        lineBoxesMoved: JSON.stringify(made.measurer.lineBoxesPx) !== JSON.stringify(lineBoxesBefore),
    }, {
        changed: {read: false, told: 0}, measureAgain: {read: false, told: 0}, setGroups: {read: false, told: 0},
        nextGetter: {read: true, told: 0}, getterAfter: {read: false, told: 0}, lineBoxesMoved: true,
    });
});

test('cockpitLengthsMeasurer.js: while a reader shows, a theme\'s changed reads at once and tells the caller once ' +
    'when the lengths moved, and not when they did not; once the reader no longer shows, a change only marks the ' +
    'read stale again', () => {
    const made = newMeasurer();
    made.measurer.setReaderShowing(DROPDOWN_READER_NAME, true);
    askForSessionsLengths(made.measurer);
    made.St.textScaling = LARGER_TEXT_SCALING;
    const moved = readingsOfStep(made, () => made.parameters.themeContext.emit('changed'));
    const unmoved = readingsOfStep(made, () => made.parameters.themeContext.emit('changed'));
    made.measurer.setReaderShowing(DROPDOWN_READER_NAME, false);
    assertEqual({moved, unmoved, hidden: readingsOfStep(made, () => made.parameters.themeContext.emit('changed'))}, {
        moved: {read: true, told: 1}, unmoved: {read: true, told: 0}, hidden: {read: false, told: 0},
    });
});

test('cockpitLengthsMeasurer.js: while the cockpit layer alone shows, a burst of the theme\'s changed reads nothing ' +
    'at once and queues one call before the next frame, however many came; that call reads once, and tells the ' +
    'caller once when the lengths moved and not when they did not; a frame with nothing queued reads nothing', () => {
    const made = newMeasurerOfAShownLayer();
    const {frameQueue} = made;
    const burstOf = signalCount => () => {
        for (let signalIndex = 0; signalIndex < signalCount; signalIndex++)
            made.parameters.themeContext.emit('changed');
    };
    made.St.textScaling = LARGER_TEXT_SCALING;
    const movedBurst = readingsOfStep(made, burstOf(5));
    const queuedAfterTheBurst = frameQueue.queuedCount;
    const labelsBeforeTheFrame = made.St.labelsMade;
    const movedFrame = readingsOfStep(made, () => frameQueue.runFrame());
    const readsInTheFrame = (made.St.labelsMade - labelsBeforeTheFrame) / made.labelsOfOneRead;
    const unmovedBurst = readingsOfStep(made, burstOf(3));
    const unmovedFrame = readingsOfStep(made, () => frameQueue.runFrame());
    assertEqual({
        movedBurst, queuedAfterTheBurst, movedFrame, readsInTheFrame, unmovedBurst, unmovedFrame,
        queuedInAll: frameQueue.queuedInAll,
        emptyFrame: readingsOfStep(made, () => frameQueue.runFrame()),
    }, {
        movedBurst: {read: false, told: 0}, queuedAfterTheBurst: 1, movedFrame: {read: true, told: 1},
        readsInTheFrame: 1, unmovedBurst: {read: false, told: 0}, unmovedFrame: {read: true, told: 0},
        queuedInAll: 2, emptyFrame: {read: false, told: 0},
    });
});

test('cockpitLengthsMeasurer.js: a getter asked between the theme\'s changed and the frame gives the new lengths ' +
    'at once, so a placement made meanwhile uses them, telling nobody; the queued call then reads nothing more, ' +
    'and still tells the caller once, since what the getters give has changed since it was last told', () => {
    const made = newMeasurerOfAShownLayer();
    const lineBoxesBefore = made.measurer.lineBoxesPx;
    made.St.textScaling = LARGER_TEXT_SCALING;
    made.parameters.themeContext.emit('changed');
    let lineBoxesAtThePlacement = null;
    const placementMeanwhile = readingsOfStep(made, () => {
        lineBoxesAtThePlacement = made.measurer.lineBoxesPx;
    });
    const frame = readingsOfStep(made, () => made.frameQueue.runFrame());
    assertEqual({
        placementMeanwhile, frame,
        hasThePlacementTheNewLengths: JSON.stringify(lineBoxesAtThePlacement) !== JSON.stringify(lineBoxesBefore),
        areTheyTheLengthsAfterTheFrame:
            JSON.stringify(lineBoxesAtThePlacement) === JSON.stringify(made.measurer.lineBoxesPx),
    }, {
        placementMeanwhile: {read: true, told: 0}, frame: {read: false, told: 1},
        hasThePlacementTheNewLengths: true, areTheyTheLengthsAfterTheFrame: true,
    });
});

test('cockpitLengthsMeasurer.js: a call queued for the next frame is removed when the measurer is destroyed, and ' +
    'when its actor is; had it run all the same, it would read nothing and tell nobody', () => {
    const queuedThenStoppedBy = stop => {
        const made = newMeasurerOfAShownLayer();
        made.St.textScaling = LARGER_TEXT_SCALING;
        made.parameters.themeContext.emit('changed');
        const queuedBeforeTheStop = made.frameQueue.queuedCount;
        stop(made);
        return {
            queuedBeforeTheStop, queuedAfterTheStop: made.frameQueue.queuedCount,
            removedHandles: made.frameQueue.removedHandles,
            hadItRunAllTheSame: readingsOfStep(made, () => made.frameQueue.lastQueuedCall()),
        };
    };
    const stoppedState = {
        queuedBeforeTheStop: 1, queuedAfterTheStop: 0, removedHandles: [1],
        hadItRunAllTheSame: {read: false, told: 0},
    };
    assertEqual({
        destroyed: queuedThenStoppedBy(made => made.measurer.destroy()),
        actorDestroyed: queuedThenStoppedBy(made => made.parameters.parentActor.emit('destroy')),
    }, {destroyed: stoppedState, actorDestroyed: stoppedState});
});

test('cockpitLengthsMeasurer.js: with the dropdown showing (its menu open), alone or beside the layer, a theme\'s ' +
    'changed reads at once and queues nothing; one that comes while a read is queued for the layer removes the ' +
    'queued call, reads at once and tells the caller once, not once more at the frame', () => {
    const made = newMeasurerOfAShownLayer();
    const {frameQueue} = made;
    made.St.textScaling = LARGER_TEXT_SCALING;
    made.parameters.themeContext.emit('changed');
    const queuedForTheLayer = frameQueue.queuedCount;
    made.measurer.setReaderShowing(DROPDOWN_READER_NAME, true);
    const withTheMenuOpen = readingsOfStep(made, () => made.parameters.themeContext.emit('changed'));
    const queuedWithTheMenuOpen = frameQueue.queuedCount;
    const frameAfter = readingsOfStep(made, () => frameQueue.runFrame());
    made.measurer.setReaderShowing(LAYER_READER_NAME, false);
    const dropdownAlone = readingsOfStep(made, () => made.parameters.themeContext.emit('changed'));
    assertEqual({
        queuedForTheLayer, withTheMenuOpen, queuedWithTheMenuOpen, removedHandles: frameQueue.removedHandles,
        frameAfter, dropdownAlone, queuedInAll: frameQueue.queuedInAll,
    }, {
        queuedForTheLayer: 1, withTheMenuOpen: {read: true, told: 1}, queuedWithTheMenuOpen: 0, removedHandles: [1],
        frameAfter: {read: false, told: 0}, dropdownAlone: {read: true, told: 0}, queuedInAll: 1,
    });
});

test('cockpitLengthsMeasurer.js: a layer that no longer shows by the frame is read nothing for: the queued call ' +
    'leaves the read stale for the next getter. A measureAgain and a setGroups are read at once while the layer ' +
    'shows, as before, and so is a theme\'s changed for a measurer handed nothing to queue with', () => {
    const hiddenByTheFrame = newMeasurerOfAShownLayer();
    hiddenByTheFrame.St.textScaling = LARGER_TEXT_SCALING;
    hiddenByTheFrame.parameters.themeContext.emit('changed');
    hiddenByTheFrame.measurer.setReaderShowing(LAYER_READER_NAME, false);
    const frameWithNoReader = readingsOfStep(hiddenByTheFrame, () => hiddenByTheFrame.frameQueue.runFrame());
    const nextGetter = readingsOfStep(hiddenByTheFrame, () => hiddenByTheFrame.measurer.sessionsLengths);
    const shown = newMeasurerOfAShownLayer();
    const withNoQueue = newMeasurer();
    withNoQueue.measurer.setReaderShowing(LAYER_READER_NAME, true);
    askForSessionsLengths(withNoQueue.measurer);
    assertEqual({
        frameWithNoReader, nextGetter,
        measureAgain: readingsOfStep(shown, () => shown.measurer.measureAgain()),
        setGroups: readingsOfStep(shown, () => shown.measurer.setGroups([])),
        queuedByThose: shown.frameQueue.queuedInAll,
        changedWithNoQueue: readingsOfStep(withNoQueue, () => withNoQueue.parameters.themeContext.emit('changed')),
    }, {
        frameWithNoReader: {read: false, told: 0}, nextGetter: {read: true, told: 0},
        measureAgain: {read: true, told: 0}, setGroups: {read: true, told: 0}, queuedByThose: 0,
        changedWithNoQueue: {read: true, told: 0},
    });
});

/**
 * What one readAgainIfStale does: whether it read the labels, how often the caller was told, and its answer.
 *
 * @param {{measurer: CockpitLengthsMeasurer, St: object, parameters: object}} made - From newMeasurer.
 * @returns {{read: boolean, told: number, answer: boolean}} The readings and the answer.
 */
function readAgainOf(made) {
    let answer = null;
    const readings = readingsOfStep(made, () => {
        answer = made.measurer.readAgainIfStale();
    });
    return {...readings, answer};
}

/**
 * A measurer of a shown layer whose reader no longer shows, as while every part of the cockpit is covered, after a
 * burst of the theme's `changed`, at the larger text size or at the same one.
 *
 * @param {boolean} isTextLarger - The text size moved before the burst.
 * @returns {{made: object, burst: {read: boolean, told: number}}} The measurer and what the burst read.
 */
function coveredLayerAfterABurst(isTextLarger) {
    const made = newMeasurerOfAShownLayer();
    made.measurer.setReaderShowing(LAYER_READER_NAME, false);
    if (isTextLarger)
        made.St.textScaling = LARGER_TEXT_SCALING;
    const burst = readingsOfStep(made, () => {
        for (let changeIndex = 0; changeIndex < THEME_CHANGES_IN_A_BURST; changeIndex++)
            made.parameters.themeContext.emit('changed');
    });
    return {made, burst};
}

test('cockpitLengthsMeasurer.js: with the layer\'s reader hidden, a burst of the theme\'s changed reads nothing and ' +
    'queues nothing; readAgainIfStale then reads once and tells the caller once where the lengths moved (true), ' +
    'reads once and tells nothing where they did not (false), and once fresh reads nothing; a read queued while the ' +
    'layer showed is taken off the queue by it; a measurer that never read, or stopped, reads nothing; lengths a ' +
    'getter\'s read moved in between, telling nobody, are told by it once, without reading again', () => {
    const moved = coveredLayerAfterABurst(true);
    const unmoved = coveredLayerAfterABurst(false);
    const queuedThenHidden = newMeasurerOfAShownLayer();
    queuedThenHidden.St.textScaling = LARGER_TEXT_SCALING;
    queuedThenHidden.parameters.themeContext.emit('changed');
    queuedThenHidden.measurer.setReaderShowing(LAYER_READER_NAME, false);
    const neverRead = newMeasurer();
    neverRead.parameters.themeContext.emit('changed');
    const stopped = coveredLayerAfterABurst(true);
    stopped.made.measurer.destroy();
    // The dropdown's tile built while the cockpit is covered: its getter's read moves the lengths and tells nobody.
    const movedByAGetter = coveredLayerAfterABurst(true);
    const getterBetween = readingsOfStep(movedByAGetter.made,
        () => askForSessionsLengths(movedByAGetter.made.measurer));
    assertEqual({
        burst: moved.burst, queuedByTheBurst: moved.made.frameQueue.queuedInAll,
        movedReadAgain: readAgainOf(moved.made), movedReadAgainOnceFresh: readAgainOf(moved.made),
        unmovedReadAgain: readAgainOf(unmoved.made),
        queuedThenHiddenReadAgain: readAgainOf(queuedThenHidden),
        queuedCallsLeft: queuedThenHidden.frameQueue.queuedCount,
        neverReadReadAgain: readAgainOf(neverRead), stoppedReadAgain: readAgainOf(stopped.made),
        getterBetween, movedByAGetterReadAgain: readAgainOf(movedByAGetter.made),
        movedByAGetterReadAgainOnceTold: readAgainOf(movedByAGetter.made),
    }, {
        burst: {read: false, told: 0}, queuedByTheBurst: 0,
        movedReadAgain: {read: true, told: 1, answer: true},
        movedReadAgainOnceFresh: {read: false, told: 0, answer: false},
        unmovedReadAgain: {read: true, told: 0, answer: false},
        queuedThenHiddenReadAgain: {read: true, told: 1, answer: true},
        queuedCallsLeft: 0,
        neverReadReadAgain: {read: false, told: 0, answer: false},
        stoppedReadAgain: {read: false, told: 0, answer: false},
        getterBetween: {read: true, told: 0},
        movedByAGetterReadAgain: {read: false, told: 1, answer: true},
        movedByAGetterReadAgainOnceTold: {read: false, told: 0, answer: false},
    });
});

test('cockpitLengthsMeasurer.js: lastReadLengths never reads and tells nothing: null before the first read; after ' +
    'a burst with no reader showing, the read as the getters gave it before, still stale, in copies of its own; the ' +
    'next getter then reads', () => {
    const neverRead = newMeasurer();
    let neverReadLengths;
    const neverReadStep = readingsOfStep(neverRead, () => {
        neverReadLengths = neverRead.measurer.lastReadLengths();
    });
    const made = newMeasurerOfAShownLayer();
    const {measurer} = made;
    const asTheGettersGave = {
        sheet: measurer.sheet, sessionsLengths: measurer.sessionsLengths, textWidthsPx: measurer.textWidthsPx,
        plateLegendWidthsPx: measurer.plateLegendWidthsPx, countSlotWidthPx: measurer.countSlotWidthPx,
        lineBoxesPx: measurer.lineBoxesPx,
    };
    measurer.setReaderShowing(LAYER_READER_NAME, false);
    made.St.textScaling = LARGER_TEXT_SCALING;
    made.parameters.themeContext.emit('changed');
    let staleLengths;
    const staleStep = readingsOfStep(made, () => {
        staleLengths = measurer.lastReadLengths();
    });
    const isStaleAfter = measurer._isStale;
    const secondLengths = measurer.lastReadLengths();
    const areCopies = staleLengths.plateLegendWidthsPx !== secondLengths.plateLegendWidthsPx &&
        staleLengths.lineBoxesPx !== secondLengths.lineBoxesPx &&
        staleLengths.textWidthsPx.sessions !== secondLengths.textWidthsPx.sessions;
    assertEqual({
        neverReadStep, neverReadLengths, staleStep, isAsTheGettersGave: JSON.stringify(staleLengths) ===
            JSON.stringify(asTheGettersGave), isStaleAfter, areCopies,
        nextGetter: readingsOfStep(made, () => askForSessionsLengths(measurer)),
    }, {
        neverReadStep: {read: false, told: 0}, neverReadLengths: null, staleStep: {read: false, told: 0},
        isAsTheGettersGave: true, isStaleAfter: true, areCopies: true, nextGetter: {read: true, told: 0},
    });
});

test('cockpitLengthsMeasurer.js: readers are counted by name: while one of two still shows, a measureAgain reads at ' +
    'once; a name shown twice is still one reader', () => {
    const made = newMeasurer();
    askForSessionsLengths(made.measurer);
    made.measurer.setReaderShowing(DROPDOWN_READER_NAME, true);
    made.measurer.setReaderShowing(DROPDOWN_READER_NAME, true);
    made.measurer.setReaderShowing(LAYER_READER_NAME, true);
    made.measurer.setReaderShowing(LAYER_READER_NAME, false);
    const oneStillShowing = readingsOfStep(made, () => made.measurer.measureAgain());
    made.measurer.setReaderShowing(DROPDOWN_READER_NAME, false);
    assertEqual({oneStillShowing, noneShowing: readingsOfStep(made, () => made.measurer.measureAgain())},
        {oneStillShowing: {read: true, told: 0}, noneShowing: {read: false, told: 0}});
});

test('cockpitLengthsMeasurer.js: a read that throws (a label that cannot be made) throws to the getter\'s asker and ' +
    'leaves no hidden parent under the caller\'s actor; destroy then lets both handlers go', () => {
    const made = newMeasurer({failingLabelNumber: FAILING_LABEL_NUMBER});
    let thrownMessage = null;
    try {
        askForSessionsLengths(made.measurer);
    } catch (error) {
        thrownMessage = error.message;
    }
    const afterTheThrow = leftBehind(made.parameters);
    made.measurer.destroy();
    assertEqual({thrownMessage, afterTheThrow, destroyed: leftBehind(made.parameters)}, {
        thrownMessage: LABEL_FAILURE_MESSAGE,
        afterTheThrow: {themeHandlers: 1, parentHandlers: 1, childrenLeft: 0},
        destroyed: {themeHandlers: 0, parentHandlers: 0, childrenLeft: 0},
    });
});

test('cockpitLengthsMeasurer.js: a measurer stopped (destroyed, or its actor destroyed) reads nothing from the ' +
    'stage: its getters answer the last read, or the defaults with every length named where it made none, and a ' +
    'reader showing changes nothing', () => {
    const neverRead = newMeasurer();
    neverRead.measurer.destroy();
    const readOnce = newMeasurer();
    const lengthsRead = readOnce.measurer.sessionsLengths;
    readOnce.measurer.setReaderShowing(DROPDOWN_READER_NAME, true);
    readOnce.parameters.parentActor.emit('destroy');
    readOnce.St.textScaling = LARGER_TEXT_SCALING;
    assertEqual({
        neverReadGetter: readingsOfStep(neverRead, () => neverRead.measurer.sessionsLengths),
        neverReadLengths: neverRead.measurer.sessionsLengths,
        neverReadAllNamed: neverRead.measurer.fallbackNames.length > 0,
        stoppedMeasureAgain: readingsOfStep(readOnce, () => readOnce.measurer.measureAgain()),
        stoppedLengths: readOnce.measurer.sessionsLengths,
        stoppedThemeHandlers: readOnce.parameters.themeContext.handlerCount,
    }, {
        neverReadGetter: {read: false, told: 0}, neverReadLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
        neverReadAllNamed: true, stoppedMeasureAgain: {read: false, told: 0}, stoppedLengths: lengthsRead,
        stoppedThemeHandlers: 0,
    });
});

test('cockpitLengthsMeasurer.js: a measurer made, read and destroyed lets both handlers go and leaves no hidden ' +
    'parent', () => {
    const made = newMeasurer();
    askForSessionsLengths(made.measurer);
    made.measurer.destroy();
    assertEqual(leftBehind(made.parameters), {themeHandlers: 0, parentHandlers: 0, childrenLeft: 0});
});

test('cockpitLengthsMeasurer.js: a read\'s sheet holds each monitor form at what the tile needs at the read\'s own ' +
    'line boxes: with figures taller than their tracks that is more than the sum of the form\'s lines, and the ' +
    'lines the tile is handed are the ones the need was counted from', () => {
    const {measurer} = newMeasurer({lineHeightPxByClass: LINE_HEIGHTS_AT_LARGER_TEXT_PX});
    const {sheet, lineBoxesPx} = measurer;
    const sumOfLinesPx = measuredSheet(DEFAULT_COCKPIT_SIZES, lineBoxesPx).sheet.monitor.heightPxByForm;
    assertEqual({
        heights: MONITOR_FORMS.map(form => sheet.monitor.heightPxByForm[form]),
        needs: MONITOR_FORMS.map(form => monitorHeightNeedPx({form, lineBoxesPx})),
        sumsOfLines: MONITOR_FORMS.map(form => sumOfLinesPx[form]),
        areTheLinesAsRead: MONITOR_FORMS.length > 0 && Object.entries(LINE_HEIGHTS_AT_LARGER_TEXT_PX)
            .every(([lineKind, lineHeightPx]) => lineBoxesPx[lineKind] === lineHeightPx),
    }, {heights: [504, 469, 443], needs: [504, 469, 443], sumsOfLines: [453, 412, 388], areTheLinesAsRead: true});
});

test('cockpitLengthsMeasurer.js: a read gives the monitor its text widths, and the sheet\'s three monitor widths ' +
    'are the tile\'s own sums with the now column those widths make, so the composition and the tile hold one ' +
    'column from one read', () => {
    const {measurer} = newMeasurer();
    const {sheet, textWidthsPx} = measurer;
    const nowColumnWidthPx = monitorNowColumnWidthPx(textWidthsPx.monitor);
    const {monitor: sheetMonitor} = sheet;
    assertEqual({
        // The fake St gives each character 7 px: "888.8", "GiB", "swap 88.8 · 88.8 in RAM", "cpu" and "100%".
        monitorTextWidthsPx: textWidthsPx.monitor,
        nowColumnWidthPx,
        sheetWidths: [
            sheetMonitor.leastWidthPx, sheetMonitor.leastWidthBesideAnotherColumnPx, sheetMonitor.stopWidthPx,
        ],
        tilesOwnSums: Object.values(monitorWidthsPx(nowColumnWidthPx)),
        isNamedAsFallenBack: measurer.fallbackNames.some(name => name.includes('monitor')),
    }, {
        monitorTextWidthsPx: {figure: 35, unit: 21, detail: 161, meterName: 21, meterPercent: 28},
        nowColumnWidthPx: 161, sheetWidths: [537, 737, 961], tilesOwnSums: [537, 737, 961], isNamedAsFallenBack: false,
    });
});

test('cockpitLengthsMeasurer.js: a measurer that never read gives a sheet whose monitor heights hold the tile\'s ' +
    'need at the default text size\'s lines, 388, 355 and 333, and every other length the default sheet\'s', () => {
    const {measurer} = newMeasurer();
    measurer.destroy();
    const {sheet} = measurer;
    const jsonWithoutMonitorHeights = sizes =>
        JSON.stringify({...sizes, monitor: {...sizes.monitor, heightPxByForm: null}});
    assertEqual({
        heights: sheet.monitor.heightPxByForm,
        othersAreTheDefaults: jsonWithoutMonitorHeights(sheet) === jsonWithoutMonitorHeights(DEFAULT_COCKPIT_SIZES),
        areTheHeightsNamedAsFallenBack: MONITOR_FORMS.every(form =>
            measurer.fallbackNames.includes(`monitor.heightPxByForm.${form}`)),
    }, {
        heights: {wide: 388, medium: 355, small: 333}, othersAreTheDefaults: true,
        areTheHeightsNamedAsFallenBack: true,
    });
});
