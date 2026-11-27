// cockpitLengthsMeasurer.js run under plain gjs: St is handed in, so a fake St, a fake theme context and a fake
// caller's actor stand in for the shell's. The rows hold what the measurer leaves on them: the handlers it connects,
// the hidden parent each read builds under the caller's actor, and what a read that throws leaves behind.
import {test, assertEqual} from './harness.js';
import {CockpitLengthsMeasurer} from '../extensions/resource-pulse@zvibaratz.github.io/cockpitLengthsMeasurer.js';
import {DEFAULT_COCKPIT_SIZES} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitCompositionSizes.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsFlow.js';

/** Every fake label's natural height. */
const FAKE_LINE_HEIGHT_PX = 18;
/** Every fake label's width for each character of its text. */
const FAKE_CHARACTER_WIDTH_PX = 7;
/** What a fake label that cannot be made throws. */
const LABEL_FAILURE_MESSAGE = 'a label could not be made';
/** The label whose making throws, by its place in the read: one in the middle of the first read. */
const FAILING_LABEL_NUMBER = 3;

/** A GObject's connect and disconnect, with the handlers it holds counted. */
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
 * text, the making of one of which may throw.
 *
 * @param {object} [options] - The fake's faults.
 * @param {number|null} [options.failingLabelNumber] - The label, by the order of making, whose making throws.
 * @returns {{Widget: Function, Label: Function}} The namespace.
 */
function fakeSt({failingLabelNumber = null} = {}) {
    let labelsMade = 0;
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
            labelsMade++;
            if (labelsMade === failingLabelNumber)
                throw new Error(LABEL_FAILURE_MESSAGE);
            this.styleClass = styleClass;
            this.text = text;
        }

        ensure_style() {}

        get_preferred_height() {
            return [FAKE_LINE_HEIGHT_PX, FAKE_LINE_HEIGHT_PX];
        }

        get_preferred_width() {
            const widthPx = this.text.length * FAKE_CHARACTER_WIDTH_PX;
            return [widthPx, widthPx];
        }
    }
    return {Widget, Label};
}

/**
 * The measurer's parameters, against the composition's default sizes and the tile's default lengths.
 *
 * @param {object} St - The fake St.
 * @returns {{St: object, parentActor: FakeParentActor, themeContext: FakeSignalSource, defaultSheet: object,
 *     defaultSessionsLengths: object}} The parameters.
 */
function measurerParameters(St) {
    return {
        St, parentActor: new FakeParentActor(), themeContext: new FakeSignalSource(),
        defaultSheet: DEFAULT_COCKPIT_SIZES, defaultSessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
    };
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

test('cockpitLengthsMeasurer.js: a first read that throws (a label that cannot be made) throws out of the ' +
    'constructor and leaves no handler on the theme context or the caller\'s actor, and no hidden parent under it, ' +
    'since nothing holds the measurer to destroy it', () => {
    const parameters = measurerParameters(fakeSt({failingLabelNumber: FAILING_LABEL_NUMBER}));
    let thrownMessage = null;
    try {
        new CockpitLengthsMeasurer(parameters);
    } catch (error) {
        thrownMessage = error.message;
    }
    assertEqual({thrownMessage, ...leftBehind(parameters)},
        {thrownMessage: LABEL_FAILURE_MESSAGE, themeHandlers: 0, parentHandlers: 0, childrenLeft: 0});
});

test('cockpitLengthsMeasurer.js: a measurer made listens to the theme\'s changed and to its actor\'s destroy, ' +
    'leaves no hidden parent once its read is done, and destroy lets both handlers go', () => {
    const parameters = measurerParameters(fakeSt());
    const measurer = new CockpitLengthsMeasurer(parameters);
    const made = leftBehind(parameters);
    measurer.destroy();
    assertEqual({made, destroyed: leftBehind(parameters)}, {
        made: {themeHandlers: 1, parentHandlers: 1, childrenLeft: 0},
        destroyed: {themeHandlers: 0, parentHandlers: 0, childrenLeft: 0},
    });
});
