// Rows for the in-shell probe of the nested harness's `perf` request (nested/perf-probe.js). The harness sends that
// file's text through the nested shell's Eval; here the same text is evaluated under plain gjs against fakes of the
// shell's objects (Main.extensionManager, global.stage, the extension's indicator, graphs, mark, card and client, a
// clock and St's settings), with the same free names in scope and in strict mode, as the shell's Eval runs it; the
// mark's rule and the waiting fades' are the extension's own files, which the probe imports. What they pin is what
// keeps the probe from lying: it refuses, naming each missing part, rather than attach to nothing and count zero; it
// counts from zero at every attach, once per event; it attaches again, to the new objects, after the extension is
// enabled again; and it counts the mark's, the caption plates' and the waiting bay's fades by St's own rule, one a
// part, and their fading changes by the extension's.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
import {isSameMarkFace, markFaceOf} from '../extensions/resource-pulse@zvibaratz.github.io/lib/markFace.js';

const PROBE_URI = GLib.uri_resolve_relative(import.meta.url, './nested/perf-probe.js', GLib.UriFlags.NONE);
const [PROBE_PATH] = GLib.filename_from_uri(PROBE_URI);
/** The function the probe's text declares, which the harness calls with one request. */
const PROBE_FUNCTION_NAME = 'resourcePulsePerfProbe';
const EXTENSION_UUID = 'resource-pulse@zvibaratz.github.io';
/** Clutter.OffscreenRedirect's values, as the shell's Clutter has them. */
const OFFSCREEN_REDIRECT = Object.freeze({AUTOMATIC_FOR_OPACITY: 1, ALWAYS: 2, ON_IDLE: 4});
/** Every part the probe attaches to with the extension enabled, by the name it reports a missing one under. */
const ALL_PART_NAMES = [
    'extension', 'indicator', 'cpuGraphArea', 'memoryGraphArea', 'card', 'client', 'mark', 'markRing', 'markDisc',
];
/** The indicator's parts the probe reads, which go with it. */
const INDICATOR_PART_NAMES = ['indicator', 'cpuGraphArea', 'memoryGraphArea', 'mark', 'markRing', 'markDisc'];
/** The two facts an enabled read answers, as the fake shell starts: the card visible, the indicator mapped. */
const VISIBLE_AND_SHOWN = Object.freeze({isCardVisible: true, isIndicatorMapped: true});
/** What an enabled read answers of the mark in a window where it did not change. */
const NO_MARK_CHANGE = Object.freeze({markFace: 'none', markFades: 0, markFadingChanges: 0, markMostFadeFrames: 0});
/** What an enabled read answers of the cockpit's fades in a window with none (or with no cockpit layer). */
const NO_COCKPIT_FADES = Object.freeze({
    plateFades: 0, plateFadingChanges: 0, plateMostFadeFrames: 0, bayFades: 0, bayFadingChanges: 0,
    bayMostFadeFrames: 0, frozenFades: 0,
});
/** The extension's directory, whose lib/markFace.js the probe imports, as the shell's extension manager holds it. */
const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const EXTENSION_DIRECTORY = Gio.File.new_for_uri(EXTENSION_DIRECTORY_URI);
/** A directory with no extension in it: the probe's import of the mark's rule from it fails. */
const NO_EXTENSION_DIRECTORY = Gio.File.new_for_path('/nonexistent/resource-pulse-extension');
/** The nested monitor's frame interval at 60 Hz, and at half that rate, in microseconds. */
const FRAME_INTERVAL_US = 16667;
const HALF_RATE_FRAME_INTERVAL_US = 2 * FRAME_INTERVAL_US;
/** When a row's first fade starts: after the clock's zero, which the probe takes as no fade running. */
const FADE_START_US = 1000000;
/** Long after any fade has ended. */
const LONG_AFTER_FADE_US = 10 * FADE_START_US;
/** Half-way through the 200 ms fade of a node St held as the probe attached, at the clock's zero. */
const WITHIN_HELD_FADE_US = 100000;

/**
 * The probe's source, read when a row runs (a missing file then fails that row, not the whole run).
 *
 * @returns {string} The text of nested/perf-probe.js.
 */
function readProbeSource() {
    const [, contentBytes] = Gio.File.new_for_path(PROBE_PATH).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/** A GObject-like signal source: connect and emit by signal name, and how many handlers each signal has. */
class FakeSignalSource {
    constructor() {
        this._handlersBySignal = new Map();
    }

    /**
     * Connects a handler, as GObject's connect does.
     *
     * @param {string} signalName - The signal.
     * @param {Function} callback - Its handler.
     * @returns {number} A handler id.
     */
    connect(signalName, callback) {
        const handlers = this._handlersBySignal.get(signalName) ?? [];
        handlers.push(callback);
        this._handlersBySignal.set(signalName, handlers);
        return handlers.length;
    }

    /**
     * Emits a signal some number of times, calling every handler connected to it each time.
     *
     * @param {string} signalName - The signal.
     * @param {number} times - How many emissions.
     * @returns {void}
     */
    emit(signalName, times) {
        for (let emission = 0; emission < times; emission++) {
            for (const handler of this._handlersBySignal.get(signalName) ?? [])
                handler(this);
        }
    }

    /**
     * How many handlers a signal has: a probe that connected twice would count every event twice.
     *
     * @param {string} signalName - The signal.
     * @returns {number} How many handlers are connected to it.
     */
    handlerCount(signalName) {
        return (this._handlersBySignal.get(signalName) ?? []).length;
    }
}

/** The client's history listeners, as PulseClient keeps them. */
class FakeClient {
    constructor() {
        this.historyListeners = [];
    }

    /**
     * Adds a history listener, as PulseClient.addHistoryListener does.
     *
     * @param {Function} callback - Told once per Sample that appended to the histories.
     * @returns {number} A listener id.
     */
    addHistoryListener(callback) {
        this.historyListeners.push(callback);
        return this.historyListeners.length;
    }

    /**
     * Tells every history listener of some number of Samples, one call each.
     *
     * @param {number} sampleCount - How many Samples to append.
     * @returns {void}
     */
    appendSamples(sampleCount) {
        for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex++)
            this.historyListeners.forEach(listener => listener());
    }
}

/**
 * A theme node as St's style-changed hands the probe one: its transition-duration, and whether it paints as another.
 *
 * @param {string} paint - What it paints: two nodes paint the same when this is.
 * @param {number} durationMs - Its transition-duration.
 * @returns {object} The node.
 */
function makeThemeNode(paint, durationMs) {
    return {
        paint,
        get_transition_duration: () => durationMs,
        paint_equal(otherNode) {
            return otherNode !== null && otherNode.paint === this.paint;
        },
    };
}

/** The mark's nodes the rows style a widget with: lit at once, before its fade, and fading in. */
const LIT_NODE = makeThemeNode('lit', 0);
const BEFORE_FADE_NODE = makeThemeNode('unlit', 0);
const FADING_IN_NODE = makeThemeNode('lit', 200);
/** The fading node's paint under another slot's node: a new node that paints the same. */
const FADING_IN_UNDER_ANOTHER_SLOT_NODE = makeThemeNode('lit', 200);
/** A node that paints otherwise than the fading one, with a duration: St only changes a fade running then. */
const REPAINTED_FADING_NODE = makeThemeNode('brighter', 200);

/**
 * An St widget whose fades the probe follows (the mark's ring or disc, a plate's cell, a row's amber edge or age
 * cell): mapped, styled by St, telling style-changed and its mapping.
 */
class FakeStWidget extends FakeSignalSource {
    constructor() {
        super();
        this.mapped = true;
        this._themeNode = LIT_NODE;
    }

    /**
     * The node St styled it with, as St.Widget.get_theme_node answers.
     *
     * @returns {object} From makeThemeNode.
     */
    get_theme_node() {
        return this._themeNode;
    }

    /**
     * The node St styled it with, as St.Widget.peek_theme_node answers: unlike get_theme_node, it never styles the
     * widget. The fake always holds one; St answers null where it holds none.
     *
     * @returns {object} From makeThemeNode.
     */
    peek_theme_node() {
        return this._themeNode;
    }

    /**
     * Styles it with a node, telling style-changed as St does.
     *
     * @param {object} themeNode - From makeThemeNode.
     * @returns {void}
     */
    restyle(themeNode) {
        this._themeNode = themeNode;
        this.emit('style-changed', 1);
    }

    /**
     * Maps or unmaps it, telling notify::mapped as Clutter does.
     *
     * @param {boolean} isMapped - Mapped after.
     * @returns {void}
     */
    setMapped(isMapped) {
        this.mapped = isMapped;
        this.emit('notify::mapped', 1);
    }
}

/** The top bar's mark as machineMark.js keeps its face: the same face again changes nothing. */
class FakeMark {
    constructor() {
        this._ring = new FakeStWidget();
        this._disc = new FakeStWidget();
        this._shownFace = markFaceOf({isRingLit: false, waitingCount: 0});
    }

    /**
     * Shows a new face, as MachineMarkSlot.setMark does (its actors left out).
     *
     * @param {{isRingLit: boolean, waitingCount: number, mayFade: boolean}} reading - What is lit.
     * @returns {void}
     */
    setMark({isRingLit, waitingCount}) {
        const face = markFaceOf({isRingLit, waitingCount});
        if (!isSameMarkFace(this._shownFace, face))
            this._shownFace = face;
    }
}

/**
 * One enable's worth of the extension's parts.
 *
 * @returns {{indicator: object, cpuArea: FakeSignalSource, memoryArea: FakeSignalSource, mark: FakeMark,
 *     card: object, client: FakeClient}} The parts, and the two graphs' drawing areas and the mark on their own.
 */
function makeExtensionParts() {
    const cpuArea = new FakeSignalSource();
    const memoryArea = new FakeSignalSource();
    const mark = new FakeMark();
    return {
        // Mapped, as a shown indicator is; Clutter's mapped property.
        indicator: {
            _cpuGraph: {drawingArea: cpuArea}, _memoryGraph: {drawingArea: memoryArea}, _machineMark: mark,
            mapped: true,
        },
        cpuArea,
        memoryArea,
        mark,
        card: {redirect: OFFSCREEN_REDIRECT.ALWAYS, get_offscreen_redirect() {
            return this.redirect;
        }},
        client: new FakeClient(),
    };
}

/**
 * A fake nested shell: the stage, the extension's object holding the given parts, a clock, St's settings, and the
 * names the probe uses.
 *
 * @param {object|null} parts - From makeExtensionParts, or null for an extension whose parts are all gone.
 * @param {object} [options] - How the shell differs from a healthy one.
 * @param {object} [options.extensionDirectory] - The extension's directory (EXTENSION_DIRECTORY by default).
 * @returns {{stage: FakeSignalSource, extension: object, scope: object, setLookupAnswersNothing: Function,
 *     clock: {nowUs: number}, stSettings: {enable_animations: boolean}}} The shell; `extension` is the object whose
 *     fields a row may replace, `clock` and `stSettings` what the probe reads the time and St's animations from.
 */
function makeFakeShell(parts, {extensionDirectory = EXTENSION_DIRECTORY} = {}) {
    const stage = new FakeSignalSource();
    const extension = {
        _indicator: parts?.indicator ?? null,
        _card: parts?.card ?? null,
        _client: parts?.client ?? null,
        // The extension's own until its first cover check
        // (IS_ANY_PART_VISIBLE_BEFORE_COVER_CHECK), kept while disabled.
        _isAnyPartVisible: true,
    };
    let doesLookupFindExtension = true;
    const extensionEntry = {stateObj: extension, dir: extensionDirectory};
    const extensionManager = {
        lookup: uuid => (uuid === EXTENSION_UUID && doesLookupFindExtension ? extensionEntry : undefined),
    };
    const clock = {nowUs: 0};
    const stSettings = {enable_animations: true};
    const fakeGi = {
        Clutter: {OffscreenRedirect: OFFSCREEN_REDIRECT},
        GLib: {get_monotonic_time: () => clock.nowUs},
        St: {Settings: {get: () => stSettings}},
    };
    return {
        stage,
        extension,
        clock,
        stSettings,
        scope: {
            Main: {extensionManager},
            global: {stage},
            imports: {gi: fakeGi},
            globalThis: {},
        },
        setLookupAnswersNothing: () => {
            doesLookupFindExtension = false;
        },
    };
}

/**
 * Attaches the probe with the extension enabled and waits for its imports of the mark's rule and the waiting fades'
 * to settle, as a window's warm-up gives them time to in the shell.
 *
 * @param {object} shell - From makeFakeShell.
 * @returns {Promise<object>} The attach's answer.
 */
async function attachEnabledWithRule(shell) {
    const attachAnswer = runProbe(shell.scope, 'attach-enabled');
    const probeState = shell.scope.globalThis.__resourcePulsePerfProbe;
    await probeState?.markRuleImport;
    await probeState?.waitingRuleImport;
    return attachAnswer;
}

/**
 * Runs the probe's text with one request, as the harness sends it: the text, then a call of its function, evaluated
 * in strict mode with the shell's free names (Main, global, imports, globalThis) bound to the fake's.
 *
 * @param {object} scope - The fake shell's names.
 * @param {string} request - The request.
 * @returns {object} The probe's answer.
 */
function runProbe(scope, request) {
    const probeCode = `${readProbeSource()}\n${PROBE_FUNCTION_NAME}(${JSON.stringify(request)});`;
    // The probe is a script for the shell's Eval, not a module, so it is run the way Eval runs it: a direct eval of
    // this repository's own file, with a fixed function body (nothing is interpolated into it) that binds the names.
    // eslint-disable-next-line no-new-func
    const evaluateInShellScope = new Function('Main', 'global', 'imports', 'globalThis', 'probeCode',
        "'use strict'; return eval(probeCode);");
    const {Main, global, imports, globalThis: probeGlobal} = scope;
    return evaluateInShellScope(Main, global, imports, probeGlobal, probeCode);
}

/**
 * How many handlers the probe has on every source of a fake shell.
 *
 * @param {object} shell - From makeFakeShell.
 * @param {object} parts - Its parts.
 * @param {FakeStWidget[]} [markWidgets] - The mark's ring and disc (the mark's own by default; a row that takes
 *     one away passes them as they were made).
 * @returns {{stage: number, cpuArea: number, memoryArea: number, client: number, markWidgets: number[],
 *     isSetMarkWrapped: boolean}} Handler counts: each mark widget's style-changed and notify::mapped together.
 */
function handlerCounts(shell, parts, markWidgets = [parts.mark._ring, parts.mark._disc]) {
    return {
        stage: shell.stage.handlerCount('after-paint'),
        cpuArea: parts.cpuArea.handlerCount('repaint'),
        memoryArea: parts.memoryArea.handlerCount('repaint'),
        client: parts.client.historyListeners.length,
        markWidgets: markWidgets.map(markWidget =>
            markWidget.handlerCount('style-changed') + markWidget.handlerCount('notify::mapped')),
        isSetMarkWrapped: Object.hasOwn(parts.mark, 'setMark'),
    };
}

test('perf probe: attach-enabled refuses, naming each missing part, and connects nothing', () => {
    /** @type {Object<string, (shell: object, parts: object) => void>} How each case takes a part away. */
    const removals = {
        'no-extension': shell => shell.setLookupAnswersNothing(),
        'extension-without-card-visibility': shell => {
            delete shell.extension._isAnyPartVisible;
        },
        'no-indicator': shell => {
            shell.extension._indicator = null;
        },
        'indicator-without-mapped': (_shell, parts) => {
            delete parts.indicator.mapped;
        },
        'no-cpu-graph-area': (_shell, parts) => {
            delete parts.indicator._cpuGraph.drawingArea;
        },
        'no-memory-graph-area': (_shell, parts) => {
            parts.indicator._memoryGraph = null;
        },
        'no-card': shell => {
            shell.extension._card = null;
        },
        'card-without-redirect': (_shell, parts) => {
            delete parts.card.get_offscreen_redirect;
        },
        'no-client': shell => {
            shell.extension._client = null;
        },
        'client-without-history-listeners': shell => {
            shell.extension._client = {};
        },
        'no-mark': (_shell, parts) => {
            parts.indicator._machineMark = null;
        },
        'mark-without-face': (_shell, parts) => {
            delete parts.mark._shownFace;
        },
        'no-ring': (_shell, parts) => {
            parts.mark._ring = null;
        },
        'disc-without-theme-node': (_shell, parts) => {
            parts.mark._disc = new FakeSignalSource();
        },
    };
    const outcomes = {};
    for (const [caseName, removePart] of Object.entries(removals)) {
        const parts = makeExtensionParts();
        const shell = makeFakeShell(parts);
        const markWidgetsAsMade = [parts.mark._ring, parts.mark._disc];
        removePart(shell, parts);
        const answer = runProbe(shell.scope, 'attach-enabled');
        outcomes[caseName] = {
            refused: typeof answer.refused === 'string' && answer.refused.length > 0,
            missing: answer.missing,
            handlers: handlerCounts(shell, parts, markWidgetsAsMade),
        };
    }
    const nothingConnected = {
        stage: 0, cpuArea: 0, memoryArea: 0, client: 0, markWidgets: [0, 0], isSetMarkWrapped: false,
    };
    const refusal = missing => ({refused: true, missing, handlers: nothingConnected});
    assertEqual(outcomes, {
        'no-extension': refusal(ALL_PART_NAMES),
        'extension-without-card-visibility': refusal(['extension']),
        'no-indicator': refusal(INDICATOR_PART_NAMES),
        'indicator-without-mapped': refusal(['indicator']),
        'no-cpu-graph-area': refusal(['cpuGraphArea']),
        'no-memory-graph-area': refusal(['memoryGraphArea']),
        'no-card': refusal(['card']),
        'card-without-redirect': refusal(['card']),
        'no-client': refusal(['client']),
        'client-without-history-listeners': refusal(['client']),
        'no-mark': refusal(['mark', 'markRing', 'markDisc']),
        'mark-without-face': refusal(['mark']),
        'no-ring': refusal(['markRing']),
        'disc-without-theme-node': refusal(['markDisc']),
    });
});

test('perf probe: attach-disabled refuses while the extension has parts, and once they are gone counts frames ' +
    'only', () => {
    const parts = makeExtensionParts();
    const enabledShell = makeFakeShell(parts);
    const refusedAnswer = runProbe(enabledShell.scope, 'attach-disabled');
    const disabledShell = makeFakeShell(null);
    const attachAnswer = runProbe(disabledShell.scope, 'attach-disabled');
    disabledShell.stage.emit('after-paint', 3);
    const readAnswer = runProbe(disabledShell.scope, 'read');
    // The extension enabled again during the window: its counts are void.
    disabledShell.extension._client = new FakeClient();
    const enabledMeanwhileAnswer = runProbe(disabledShell.scope, 'read');
    assertEqual({
        whileEnabled: {
            refused: typeof refusedAnswer.refused,
            stageHandlers: enabledShell.stage.handlerCount('after-paint'),
        },
        attached: attachAnswer.attached,
        saysFramesOnly: typeof attachAnswer.counts === 'string' && attachAnswer.counts.startsWith('frames only'),
        read: readAnswer,
        enabledMeanwhile: typeof enabledMeanwhileAnswer.refused,
    }, {
        whileEnabled: {refused: 'string', stageHandlers: 0},
        attached: 'disabled',
        saysFramesOnly: true,
        read: {mode: 'disabled', frames: 3},
        enabledMeanwhile: 'string',
    });
});

test('perf probe: attach-enabled counts frames, Samples and both graphs\' paints from zero, once each, and a read ' +
    'answers the card\'s redirect', async () => {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    const firstAttach = await attachEnabledWithRule(shell);
    shell.stage.emit('after-paint', 2);
    parts.client.appendSamples(3);
    parts.cpuArea.emit('repaint', 2);
    parts.memoryArea.emit('repaint', 1);
    const firstRead = runProbe(shell.scope, 'read');
    const secondAttach = runProbe(shell.scope, 'attach-enabled');
    const zeroedRead = runProbe(shell.scope, 'read');
    parts.card.redirect = OFFSCREEN_REDIRECT.ON_IDLE;
    shell.stage.emit('after-paint', 1);
    const otherRedirectRead = runProbe(shell.scope, 'read');
    assertEqual({
        firstAttach, firstRead, secondAttach, zeroedRead, otherRedirectRead, handlers: handlerCounts(shell, parts),
    }, {
        firstAttach: {attached: 'enabled', reattached: true},
        firstRead: {
            mode: 'enabled', frames: 2, samples: 3, topbarPaints: 3, cardRedirect: 'ALWAYS', ...NO_MARK_CHANGE,
            ...NO_COCKPIT_FADES, ...VISIBLE_AND_SHOWN,
        },
        secondAttach: {attached: 'enabled', reattached: false},
        zeroedRead: {
            mode: 'enabled', frames: 0, samples: 0, topbarPaints: 0, cardRedirect: 'ALWAYS', ...NO_MARK_CHANGE,
            ...NO_COCKPIT_FADES, ...VISIBLE_AND_SHOWN,
        },
        otherRedirectRead: {
            mode: 'enabled', frames: 1, samples: 0, topbarPaints: 0, cardRedirect: '4', ...NO_MARK_CHANGE,
            ...NO_COCKPIT_FADES, ...VISIBLE_AND_SHOWN,
        },
        handlers: {stage: 1, cpuArea: 1, memoryArea: 1, client: 1, markWidgets: [2, 2], isSetMarkWrapped: true},
    });
});

test('perf probe: after the extension is enabled again it attaches to the new parts, and a read refuses parts that ' +
    'changed since the attach', async () => {
    const oldParts = makeExtensionParts();
    const shell = makeFakeShell(oldParts);
    await attachEnabledWithRule(shell);
    const newParts = makeExtensionParts();
    shell.extension._indicator = newParts.indicator;
    shell.extension._card = newParts.card;
    shell.extension._client = newParts.client;
    const staleRead = runProbe(shell.scope, 'read');
    const reattach = runProbe(shell.scope, 'attach-enabled');
    // The old parts are gone; whatever they still report must not count, a fade of the old mark's ring included.
    shell.clock.nowUs = FADE_START_US;
    oldParts.cpuArea.emit('repaint', 5);
    oldParts.client.appendSamples(5);
    oldParts.mark._ring.restyle(BEFORE_FADE_NODE);
    oldParts.mark._ring.restyle(FADING_IN_NODE);
    oldParts.mark.setMark({isRingLit: true, waitingCount: 0, mayFade: true});
    newParts.cpuArea.emit('repaint', 1);
    newParts.memoryArea.emit('repaint', 1);
    newParts.client.appendSamples(2);
    const newRead = runProbe(shell.scope, 'read');
    assertEqual({
        staleRead: typeof staleRead.refused, reattach, newRead,
        newHandlers: handlerCounts(shell, newParts), stageHandlers: shell.stage.handlerCount('after-paint'),
    }, {
        staleRead: 'string',
        reattach: {attached: 'enabled', reattached: true},
        newRead: {
            mode: 'enabled', frames: 0, samples: 2, topbarPaints: 2, cardRedirect: 'ALWAYS', ...NO_MARK_CHANGE,
            ...NO_COCKPIT_FADES, ...VISIBLE_AND_SHOWN,
        },
        newHandlers: {stage: 1, cpuArea: 1, memoryArea: 1, client: 1, markWidgets: [2, 2], isSetMarkWrapped: true},
        stageHandlers: 1,
    });
});

test('perf probe: a read answers whether the card counts as visible and whether the indicator is mapped, as they ' +
    'are at the end of the window, and refuses when either, or the mark\'s face, cannot be read', async () => {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    await attachEnabledWithRule(shell);
    // Covered and hidden after the attach, as topbar-hidden-covered is: the read answers them as they are now.
    shell.extension._isAnyPartVisible = false;
    parts.indicator.mapped = false;
    const coveredAndHiddenRead = runProbe(shell.scope, 'read');
    delete shell.extension._isAnyPartVisible;
    const noCardVisibilityRead = runProbe(shell.scope, 'read');
    shell.extension._isAnyPartVisible = false;
    delete parts.indicator.mapped;
    const noMappedRead = runProbe(shell.scope, 'read');
    parts.indicator.mapped = true;
    const shownFace = parts.mark._shownFace;
    delete parts.mark._shownFace;
    const noMarkFaceRead = runProbe(shell.scope, 'read');
    parts.mark._shownFace = shownFace;
    const factsOf = answer => ({isCardVisible: answer.isCardVisible, isIndicatorMapped: answer.isIndicatorMapped});
    const refusalOf = answer => ({refused: typeof answer.refused, missing: answer.missing});
    assertEqual({
        coveredAndHidden: factsOf(coveredAndHiddenRead),
        noCardVisibility: refusalOf(noCardVisibilityRead),
        noMapped: refusalOf(noMappedRead),
        noMarkFace: refusalOf(noMarkFaceRead),
    }, {
        coveredAndHidden: {isCardVisible: false, isIndicatorMapped: false},
        noCardVisibility: {refused: 'string', missing: ['extension']},
        noMapped: {refused: 'string', missing: ['indicator']},
        noMarkFace: {refused: 'string', missing: ['mark']},
    });
});

/**
 * Lights a widget as the extension fades it in, as St styles it: mapped (from dark, for the mark's), with the class
 * before its fade, then the fading class.
 *
 * @param {FakeStWidget} widget - The mark's ring or disc, dark; or a plate's cell or a row's edge or age cell.
 * @returns {void}
 */
function fadeInWidget(widget) {
    widget.setMapped(true);
    widget.restyle(BEFORE_FADE_NODE);
    widget.restyle(FADING_IN_NODE);
}

/**
 * Paints the stage once at each of some times, the clock set to each in turn.
 *
 * @param {object} shell - From makeFakeShell.
 * @param {number[]} timesUs - The times of the frames.
 * @returns {void}
 */
function paintFramesAt(shell, timesUs) {
    for (const timeUs of timesUs) {
        shell.clock.nowUs = timeUs;
        shell.stage.emit('after-paint', 1);
    }
}

/**
 * Frame times at a steady interval after a start: start + interval, start + 2 × interval, and so on.
 *
 * @param {number} startUs - The start.
 * @param {number} intervalUs - The interval.
 * @param {number} frameCount - How many frames.
 * @returns {number[]} The times.
 */
function frameTimesAfter(startUs, intervalUs, frameCount) {
    return Array.from({length: frameCount}, (_unused, frameIndex) => startUs + (frameIndex + 1) * intervalUs);
}

test('perf probe: a fade of the mark counts as St starts one (a mapped widget restyled to a node that paints ' +
    'otherwise and has a transition-duration, St\'s animations on, no fade running), not its first style after a ' +
    'map, a restyle that paints the same or has no duration, one with a duration while a fade runs, unmapped or with ' +
    'animations off; a restyle with no duration or an unmap ends a running fade', async () => {
    /** @type {Object<string, (shell: object, parts: object) => void>} What each case does to the mark, dark. */
    const cases = {
        'fade-in': (_shell, parts) => fadeInWidget(parts.mark._ring),
        'both-fade-in': (_shell, parts) => {
            fadeInWidget(parts.mark._ring);
            fadeInWidget(parts.mark._disc);
        },
        'lit-at-once': (_shell, parts) => {
            parts.mark._ring.setMapped(true);
            parts.mark._ring.restyle(LIT_NODE);
        },
        'repainted-without-duration': (_shell, parts) => {
            parts.mark._ring.setMapped(true);
            parts.mark._ring.restyle(BEFORE_FADE_NODE);
            parts.mark._ring.restyle(LIT_NODE);
        },
        'same-paint-after-the-fade': (shell, parts) => {
            fadeInWidget(parts.mark._ring);
            shell.clock.nowUs = LONG_AFTER_FADE_US;
            parts.mark._ring.restyle(FADING_IN_UNDER_ANOTHER_SLOT_NODE);
        },
        'repainted-with-a-duration-while-fading': (_shell, parts) => {
            fadeInWidget(parts.mark._ring);
            parts.mark._ring.restyle(REPAINTED_FADING_NODE);
        },
        'faded-again-while-fading': (_shell, parts) => {
            fadeInWidget(parts.mark._ring);
            parts.mark._ring.restyle(BEFORE_FADE_NODE);
            parts.mark._ring.restyle(FADING_IN_NODE);
        },
        'asked-after-the-fade': (shell, parts) => {
            fadeInWidget(parts.mark._ring);
            shell.clock.nowUs = LONG_AFTER_FADE_US;
            parts.mark._ring.restyle(BEFORE_FADE_NODE);
            parts.mark._ring.restyle(FADING_IN_NODE);
        },
        'dark-mid-fade-then-faded-again': (_shell, parts) => {
            fadeInWidget(parts.mark._ring);
            parts.mark._ring.setMapped(false);
            fadeInWidget(parts.mark._ring);
        },
        // St restyles a widget from no node at its map when its style changed while it was unmapped, as the mark's
        // going dark changes its class; with no such change St keeps the node, which the probe does not tell apart
        // (perf-probe.js's header).
        'first-style-after-a-map-with-a-duration': (shell, parts) => {
            fadeInWidget(parts.mark._ring);
            shell.clock.nowUs = LONG_AFTER_FADE_US;
            parts.mark._ring.setMapped(false);
            parts.mark._ring.setMapped(true);
            parts.mark._ring.restyle(REPAINTED_FADING_NODE);
        },
        'restyled-unmapped': (_shell, parts) => {
            parts.mark._ring.restyle(BEFORE_FADE_NODE);
            parts.mark._ring.restyle(FADING_IN_NODE);
        },
        'animations-off': (shell, parts) => {
            shell.stSettings.enable_animations = false;
            fadeInWidget(parts.mark._ring);
        },
    };
    const fadesByCase = {};
    for (const [caseName, changeMark] of Object.entries(cases)) {
        const parts = makeExtensionParts();
        const shell = makeFakeShell(parts);
        // Both dark before the attach, as the mark starts.
        parts.mark._ring.mapped = false;
        parts.mark._disc.mapped = false;
        await attachEnabledWithRule(shell);
        shell.clock.nowUs = FADE_START_US;
        changeMark(shell, parts);
        fadesByCase[caseName] = runProbe(shell.scope, 'read').markFades;
    }
    assertEqual(fadesByCase, {
        'fade-in': 1, 'both-fade-in': 2, 'lit-at-once': 0, 'repainted-without-duration': 0,
        'same-paint-after-the-fade': 1, 'repainted-with-a-duration-while-fading': 1, 'faded-again-while-fading': 2,
        'asked-after-the-fade': 2,
        'dark-mid-fade-then-faded-again': 2, 'first-style-after-a-map-with-a-duration': 1, 'restyled-unmapped': 0,
        'animations-off': 0,
    });
});

test('perf probe: a fade\'s frames are the stage\'s from its start until one 60 Hz frame after its end; a read ' +
    'answers the most any one fade drew, one still running included, and an attach zeroes it', async () => {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    parts.mark._ring.mapped = false;
    parts.mark._disc.mapped = false;
    await attachEnabledWithRule(shell);
    const readFadeFrames = () => {
        const answer = runProbe(shell.scope, 'read');
        return {frames: answer.frames, fades: answer.markFades, mostFadeFrames: answer.markMostFadeFrames};
    };
    shell.clock.nowUs = FADE_START_US;
    fadeInWidget(parts.mark._ring);
    const ringFrameTimes = frameTimesAfter(FADE_START_US, FRAME_INTERVAL_US, 14);
    paintFramesAt(shell, ringFrameTimes.slice(0, 5));
    const midFade = readFadeFrames();
    paintFramesAt(shell, ringFrameTimes.slice(5));
    const afterRingFade = readFadeFrames();
    // The disc fades at half the rate: fewer frames, so the most stays the ring's.
    const discFadeStartUs = LONG_AFTER_FADE_US;
    shell.clock.nowUs = discFadeStartUs;
    fadeInWidget(parts.mark._disc);
    paintFramesAt(shell, frameTimesAfter(discFadeStartUs, HALF_RATE_FRAME_INTERVAL_US, 8));
    const afterDiscFade = readFadeFrames();
    runProbe(shell.scope, 'attach-enabled');
    const afterAttach = readFadeFrames();
    assertEqual({midFade, afterRingFade, afterDiscFade, afterAttach}, {
        midFade: {frames: 5, fades: 1, mostFadeFrames: 5},
        // 200 ms and one 60 Hz frame after it hold twelve of the fourteen frames 16.667 ms apart.
        afterRingFade: {frames: 14, fades: 1, mostFadeFrames: 12},
        afterDiscFade: {frames: 22, fades: 2, mostFadeFrames: 12},
        afterAttach: {frames: 0, fades: 0, mostFadeFrames: 0},
    });
});

test('perf probe: a change of the mark\'s face counts as fading when the extension\'s own rule fades its ring or ' +
    'disc in, given the call\'s own mayFade; the class\'s setMark still draws it, and a read answers the face shown',
async () => {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    await attachEnabledWithRule(shell);
    const fadingChangesAfterEach = [];
    const readings = [
        {isRingLit: true, waitingCount: 0, mayFade: true},
        {isRingLit: true, waitingCount: 2, mayFade: true},
        {isRingLit: true, waitingCount: 3, mayFade: true},
        {isRingLit: false, waitingCount: 0, mayFade: true},
        {isRingLit: false, waitingCount: 4, mayFade: false},
        {isRingLit: true, waitingCount: 0, mayFade: true},
        {isRingLit: true, waitingCount: 0, mayFade: true},
    ];
    const facesShown = [];
    for (const reading of readings) {
        parts.mark.setMark(reading);
        facesShown.push(parts.mark._shownFace.kind);
        fadingChangesAfterEach.push(runProbe(shell.scope, 'read').markFadingChanges);
    }
    const finalAnswer = runProbe(shell.scope, 'read');
    assertEqual({facesShown, fadingChangesAfterEach, markFace: finalAnswer.markFace}, {
        facesShown: ['ring', 'disc', 'disc', 'none', 'disc', 'ring', 'ring'],
        // Nothing to the ring and the ring to the disc fade; the disc's new count, going dark, a lighting that may
        // not fade, the disc back to the ring and the same face again do not.
        fadingChangesAfterEach: [1, 2, 2, 2, 2, 2, 2],
        markFace: 'ring',
    });
});

test('perf probe: a read refuses while the mark\'s rule is not loaded, when it could not be loaded, and when a ' +
    'change of the mark\'s face came before it loaded, naming why; an attach after it loads zeroes that', async () => {
    const reasonOf = answer => answer.refused ?? 'answered';
    const unloadableRuleUri = NO_EXTENSION_DIRECTORY.resolve_relative_path('lib/markFace.js').get_uri();
    const unloadableRuleRefusalStart = `the mark's rule could not be loaded: could not import ${unloadableRuleUri}`;
    const notLoadedParts = makeExtensionParts();
    const notLoadedShell = makeFakeShell(notLoadedParts);
    runProbe(notLoadedShell.scope, 'attach-enabled');
    const notLoadedYet = reasonOf(runProbe(notLoadedShell.scope, 'read'));
    notLoadedParts.mark.setMark({isRingLit: true, waitingCount: 0, mayFade: true});
    await notLoadedShell.scope.globalThis.__resourcePulsePerfProbe.markRuleImport;
    await notLoadedShell.scope.globalThis.__resourcePulsePerfProbe.waitingRuleImport;
    const changeBeforeTheRule = reasonOf(runProbe(notLoadedShell.scope, 'read'));
    runProbe(notLoadedShell.scope, 'attach-enabled');
    const afterAttachAgain = runProbe(notLoadedShell.scope, 'read');
    const unloadableShell = makeFakeShell(makeExtensionParts(), {extensionDirectory: NO_EXTENSION_DIRECTORY});
    await attachEnabledWithRule(unloadableShell);
    const couldNotLoad = reasonOf(runProbe(unloadableShell.scope, 'read'));
    assertEqual({
        notLoadedYet: notLoadedYet.includes('lib/markFace.js) is not loaded yet'),
        changeBeforeTheRule: changeBeforeTheRule.includes('1 changes of the mark\'s face came before its rule loaded'),
        afterAttachAgain: {markFace: afterAttachAgain.markFace, markFadingChanges: afterAttachAgain.markFadingChanges},
        couldNotLoad: couldNotLoad.startsWith(unloadableRuleRefusalStart),
    }, {
        notLoadedYet: true,
        changeBeforeTheRule: true,
        afterAttachAgain: {markFace: 'ring', markFadingChanges: 0},
        couldNotLoad: true,
    });
});

test('perf probe: a read before any attach, and an unknown request, are refused', () => {
    const shell = makeFakeShell(makeExtensionParts());
    const readFirst = runProbe(shell.scope, 'read');
    const unknownRequest = runProbe(shell.scope, 'detach-everything');
    assertEqual({readFirst: typeof readFirst.refused, unknownRequest: typeof unknownRequest.refused},
        {readFirst: 'string', unknownRequest: 'string'});
});

/** The cockpit's card ids as the nested fixture's layout draws them, in the layer's order. */
const COCKPIT_CARD_IDS = ['system', 'apps', 'connections', 'sessions'];
/** The fixture's groups that draw a card, by their indexes: the layer draws a caption plate for each. */
const PLATE_GROUP_INDEXES = [0, 1];
/** Clutter's offscreen redirect of none, which the layer keeps. */
const NO_REDIRECT = 0;

/**
 * A fake part of the layer, a tile or a plate, drawing through its own texture as the cockpit wants unless told
 * otherwise.
 *
 * @returns {{redirect: number, get_offscreen_redirect: function(): number}} The part.
 */
function makeFakeLayerPart() {
    return {
        redirect: OFFSCREEN_REDIRECT.ALWAYS,
        get_offscreen_redirect() {
            return this.redirect;
        },
    };
}

/** A cell's shapes as lib/plateCells.js names them: "Waiting on you" lit is the filled one. */
const UNLIT_SHAPE = 'unlit';
const FILLED_SHAPE = 'filled';
const OUTLINE_SHAPE = 'outline';
/** The cells of each fake plate: "Waiting on you", then Stale. */
const PLATE_CELL_COUNT = 2;
/** The rows the fake Sessions tile builds at its first placement. */
const FIRST_ROW_COUNT = 3;

/**
 * A fake caption plate, drawing through its own texture, as cockpitCaptionPlate.js keeps its cells (each its St
 * widget and its shape) and its render gate's state.
 *
 * @returns {object} The plate: setShapes(shapes, draw) gives the next draw its cells' shapes and draws.
 */
function makeFakePlate() {
    return {
        ...makeFakeLayerPart(),
        _cells: Array.from({length: PLATE_CELL_COUNT}, () => ({cell: new FakeStWidget(), shape: UNLIT_SHAPE})),
        _renderGate: {isFrozen: false},
        _nextShapes: null,
        setShapes(shapes, draw) {
            this._nextShapes = shapes;
            this._drawCells(draw);
        },
        // The plate's one draw, as far as its cells' shapes go (their classes are the rows' to restyle).
        _drawCells(_draw) {
            this._cells.forEach((cellActors, cellIndex) => {
                cellActors.shape = this._nextShapes[cellIndex];
            });
        },
    };
}

/**
 * A fake Sessions tile, drawing through its own texture, as sessionsTile.js keeps its waiting bay's state, its render
 * gate's and its columns' rows, each row's amber edge and age cell an St widget, and the columns' row builder.
 *
 * @returns {object} The tile: its sessions draw takes {rowCount, waitingCount}, builds rows up to rowCount through
 *     the columns' builder, and draws the bay where a session waits.
 */
function makeFakeSessionsTile() {
    const columns = {
        _rows: [],
        _addRow() {
            this._rows.push({_waitEdge: new FakeStWidget(), _age: new FakeStWidget()});
        },
    };
    for (let rowIndex = 0; rowIndex < FIRST_ROW_COUNT; rowIndex++)
        columns._addRow();
    return {
        ...makeFakeLayerPart(),
        _columns: columns,
        _isBayDrawn: false,
        _hasDrawnSourceState: false,
        _renderGate: {isFrozen: false},
        _renderSessions({rowCount, waitingCount}, _draw) {
            while (this._columns._rows.length < rowCount)
                this._columns._addRow();
            this._isBayDrawn = waitingCount > 0;
            this._hasDrawnSourceState = true;
        },
    };
}

/**
 * A fake cockpit layer drawing the given cards and a caption plate for each of PLATE_GROUP_INDEXES, as cockpitLayer.js
 * holds them: every tile under its card id and every plate under "plate:<group index>" in one map, the plates listed
 * too; the plates and the Sessions tile with what the probe follows their fades by. Its pacing's fallback timeout is
 * not armed.
 *
 * @param {string[]} cardIds - The drawn card ids, in the layer's order.
 * @returns {{layer: object, partsById: Map<string, object>}} The layer, and its parts by id.
 */
function makeFakeLayer(cardIds) {
    const plates = PLATE_GROUP_INDEXES.map(groupIndex => ({plateId: `plate:${groupIndex}`, groupIndex}));
    const newPart = partId => {
        if (partId.startsWith('plate:'))
            return makeFakePlate();
        return partId === 'sessions' ? makeFakeSessionsTile() : makeFakeLayerPart();
    };
    const partIds = [...cardIds, ...plates.map(plate => plate.plateId)];
    const partsById = new Map(partIds.map(partId => [partId, newPart(partId)]));
    const layer = {
        redirect: NO_REDIRECT,
        get_offscreen_redirect() {
            return this.redirect;
        },
        get drawnCardIds() {
            return cardIds.filter(cardId => partsById.has(cardId));
        },
        _partsById: partsById,
        _plates: plates,
        _pacing: {_fallbackSourceId: null},
    };
    return {layer, partsById};
}

/**
 * Gives a fake shell's extension the cockpit fields read-cockpit reads: a layer (or none), the visible part ids (tiles'
 * and plates'), no cover fallback armed, and a dropdown pacing with no fallback armed.
 *
 * @param {object} shell - From makeFakeShell.
 * @param {object} parts - Its parts.
 * @param {object|null} layer - From makeFakeLayer, or null for no layer.
 * @param {string[]} visiblePartIds - The extension's _visiblePartIds.
 * @returns {void}
 */
function addFakeCockpit(shell, parts, layer, visiblePartIds) {
    shell.extension._layer = layer;
    shell.extension._visiblePartIds = visiblePartIds;
    shell.extension._coverFallbackSourceId = null;
    parts.indicator._dropdownSessions = {_sessionsPacing: {_fallbackSourceId: null}};
}

test('perf probe: read-cockpit answers the cockpit\'s visible tiles\' and drawn card ids sorted (the visible ' +
    'caption plates left out, as perf judges the tiles), each part\'s redirect (the layer\'s own, every tile\'s, ' +
    'the monitor\'s among them, and every caption plate\'s under one plain word) and no armed fallback, as they are ' +
    'at the end of the window', () => {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    const {layer} = makeFakeLayer(COCKPIT_CARD_IDS);
    addFakeCockpit(shell, parts, layer, ['sessions', 'plate:1', 'apps', 'system', 'plate:0', 'connections']);
    runProbe(shell.scope, 'attach-enabled');
    const visibleAnswer = runProbe(shell.scope, 'read-cockpit');
    // Covered after the attach, as the covered states are: the answer reads the ids as they are now.
    shell.extension._visiblePartIds = [];
    const coveredAnswer = runProbe(shell.scope, 'read-cockpit');
    // Every tile covered and a plate peeking above them.
    shell.extension._visiblePartIds = ['plate:0'];
    const onlyAPlateAnswer = runProbe(shell.scope, 'read-cockpit');
    const expectedRedirects = {
        layer: 'NONE', system: 'ALWAYS', apps: 'ALWAYS', connections: 'ALWAYS', sessions: 'ALWAYS',
        'plate-0': 'ALWAYS', 'plate-1': 'ALWAYS',
    };
    const plainWordPattern = /^[A-Za-z0-9_-]+$/;
    const expectedAnswer = visibleCardIds => ({
        mode: 'enabled', visibleCardIds, layerCardIds: ['apps', 'connections', 'sessions', 'system'],
        cockpitRedirects: expectedRedirects, armedCockpitTimers: [],
    });
    assertEqual({
        visibleAnswer, coveredAnswer, onlyAPlateAnswer,
        partsInOrder: Object.keys(visibleAnswer.cockpitRedirects),
        isEveryPartAPlainWord: Object.keys(visibleAnswer.cockpitRedirects).every(part => plainWordPattern.test(part)),
    }, {
        visibleAnswer: expectedAnswer(['apps', 'connections', 'sessions', 'system']),
        coveredAnswer: expectedAnswer([]),
        onlyAPlateAnswer: expectedAnswer([]),
        partsInOrder: ['layer', 'system', 'apps', 'connections', 'sessions', 'plate-0', 'plate-1'],
        isEveryPartAPlainWord: true,
    });
});

test('perf probe: read-cockpit names each armed fallback timeout (the cover check\'s, the layer\'s pacing\'s, the ' +
    'dropdown\'s), a redirect that is neither ALWAYS nor none by its number, and a tile\'s or a plate\'s of none as ' +
    'NONE', () => {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    const {layer, partsById} = makeFakeLayer(COCKPIT_CARD_IDS);
    addFakeCockpit(shell, parts, layer, COCKPIT_CARD_IDS);
    runProbe(shell.scope, 'attach-enabled');
    const armedOneAtATime = {};
    const armers = {
        'cover-fallback': () => {
            shell.extension._coverFallbackSourceId = 41;
        },
        'layer-pacing-fallback': () => {
            layer._pacing._fallbackSourceId = 42;
        },
        'dropdown-pacing-fallback': () => {
            parts.indicator._dropdownSessions._sessionsPacing._fallbackSourceId = 43;
        },
    };
    for (const [timerName, arm] of Object.entries(armers)) {
        shell.extension._coverFallbackSourceId = null;
        layer._pacing._fallbackSourceId = null;
        parts.indicator._dropdownSessions._sessionsPacing._fallbackSourceId = null;
        arm();
        armedOneAtATime[timerName] = runProbe(shell.scope, 'read-cockpit').armedCockpitTimers;
    }
    Object.values(armers).forEach(arm => arm());
    partsById.get('apps').redirect = OFFSCREEN_REDIRECT.AUTOMATIC_FOR_OPACITY;
    partsById.get('system').redirect = NO_REDIRECT;
    partsById.get('plate:1').redirect = NO_REDIRECT;
    layer.redirect = OFFSCREEN_REDIRECT.ALWAYS;
    const allArmedAnswer = runProbe(shell.scope, 'read-cockpit');
    assertEqual({
        armedOneAtATime,
        allArmed: allArmedAnswer.armedCockpitTimers,
        redirects: allArmedAnswer.cockpitRedirects,
    }, {
        armedOneAtATime: {
            'cover-fallback': ['cover-fallback'],
            'layer-pacing-fallback': ['layer-pacing-fallback'],
            'dropdown-pacing-fallback': ['dropdown-pacing-fallback'],
        },
        allArmed: ['cover-fallback', 'layer-pacing-fallback', 'dropdown-pacing-fallback'],
        redirects: {
            layer: 'ALWAYS', system: 'NONE', apps: '1', connections: 'ALWAYS', sessions: 'ALWAYS',
            'plate-0': 'ALWAYS', 'plate-1': 'NONE',
        },
    });
});

test('perf probe: read-cockpit with no layer (the v2 card top right) answers null drawn ids and redirects, and with ' +
    'no sessions item no dropdown timer', () => {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    addFakeCockpit(shell, parts, null, ['system']);
    parts.indicator._dropdownSessions._sessionsPacing = null;
    runProbe(shell.scope, 'attach-enabled');
    assertEqual(runProbe(shell.scope, 'read-cockpit'), {
        mode: 'enabled', visibleCardIds: ['system'], layerCardIds: null, cockpitRedirects: null,
        armedCockpitTimers: [],
    });
});

test('perf probe: read-cockpit refuses with nothing attached, in the disabled mode, after the parts changed, and when ' +
    'a field it reads is not there, naming each', () => {
    /** @type {Object<string, (shell: object, parts: object, layer: object) => void>} How each case breaks a field. */
    const removals = {
        extensionLayer: shell => {
            delete shell.extension._layer;
        },
        extensionVisiblePartIds: shell => {
            shell.extension._visiblePartIds = 'apps';
        },
        extensionCoverFallback: shell => {
            delete shell.extension._coverFallbackSourceId;
        },
        layerParts: (_shell, _parts, layer) => {
            delete layer._partsById;
        },
        layerPlates: (_shell, _parts, layer) => {
            delete layer._plates;
        },
        layerRedirect: (_shell, _parts, layer) => {
            delete layer.get_offscreen_redirect;
        },
        layerPacing: (_shell, _parts, layer) => {
            layer._pacing = {};
        },
        dropdownPacing: (_shell, parts) => {
            delete parts.indicator._dropdownSessions._sessionsPacing;
        },
        dropdownPacingTimer: (_shell, parts) => {
            parts.indicator._dropdownSessions._sessionsPacing = {};
        },
    };
    const refusalOf = answer => ({refused: typeof answer.refused, missing: answer.missing});
    // With nothing attached in the enabled mode, the reason is that one: the parts check would refuse it too.
    const modeRefusalOf = answer => ({refused: answer.refused?.includes('attach-enabled comes before it') ?? false});
    const outcomes = {};
    for (const [caseName, removeField] of Object.entries(removals)) {
        const parts = makeExtensionParts();
        const shell = makeFakeShell(parts);
        const {layer} = makeFakeLayer(COCKPIT_CARD_IDS);
        addFakeCockpit(shell, parts, layer, COCKPIT_CARD_IDS);
        runProbe(shell.scope, 'attach-enabled');
        removeField(shell, parts, layer);
        outcomes[caseName] = refusalOf(runProbe(shell.scope, 'read-cockpit'));
    }
    const freshParts = makeExtensionParts();
    const freshShell = makeFakeShell(freshParts);
    addFakeCockpit(freshShell, freshParts, makeFakeLayer(COCKPIT_CARD_IDS).layer, COCKPIT_CARD_IDS);
    outcomes.nothingAttached = modeRefusalOf(runProbe(freshShell.scope, 'read-cockpit'));
    const disabledShell = makeFakeShell(null);
    runProbe(disabledShell.scope, 'attach-disabled');
    outcomes.disabledMode = modeRefusalOf(runProbe(disabledShell.scope, 'read-cockpit'));
    runProbe(freshShell.scope, 'attach-enabled');
    freshShell.extension._card = makeExtensionParts().card;
    outcomes.partsChanged = refusalOf(runProbe(freshShell.scope, 'read-cockpit'));
    const missingField = fieldKey => ({refused: 'string', missing: [fieldKey]});
    assertEqual(outcomes, {
        extensionLayer: missingField('extensionLayer'),
        extensionVisiblePartIds: missingField('extensionVisiblePartIds'),
        extensionCoverFallback: missingField('extensionCoverFallback'),
        layerParts: missingField('layerParts'),
        layerPlates: missingField('layerParts'),
        layerRedirect: missingField('layerRedirect'),
        layerPacing: missingField('layerPacing'),
        dropdownPacing: missingField('dropdownPacing'),
        dropdownPacingTimer: missingField('dropdownPacing'),
        nothingAttached: {refused: true},
        disabledMode: {refused: true},
        partsChanged: {refused: 'string'},
    });
});

/**
 * A fake shell whose extension has a cockpit layer drawing every card, attached in the enabled mode with its rules
 * loaded.
 *
 * @param {function({plates: object[], sessionsTile: object}): void} [prepareBeforeAttach] - What the extension does
 *     to the cockpit before the attach, as it draws before `perf` starts; nothing when not given.
 * @returns {Promise<{shell: object, parts: object, plates: object[], sessionsTile: object, partsById: Map}>} The
 *     shell, its parts, the layer's two plates, its Sessions tile and its parts by id.
 */
async function attachedCockpitShell(prepareBeforeAttach = () => {}) {
    const parts = makeExtensionParts();
    const shell = makeFakeShell(parts);
    const {layer, partsById} = makeFakeLayer(COCKPIT_CARD_IDS);
    addFakeCockpit(shell, parts, layer, COCKPIT_CARD_IDS);
    const plates = PLATE_GROUP_INDEXES.map(groupIndex => partsById.get(`plate:${groupIndex}`));
    const sessionsTile = partsById.get('sessions');
    prepareBeforeAttach({plates, sessionsTile});
    await attachEnabledWithRule(shell);
    return {shell, parts, plates, sessionsTile, partsById};
}

/**
 * Lights every given row's amber edge and age cell, as the columns fade a waiting bay in.
 *
 * @param {object[]} rows - The rows, from the fake Sessions tile's columns.
 * @returns {void}
 */
function fadeInRows(rows) {
    for (const row of rows) {
        fadeInWidget(row._waitEdge);
        fadeInWidget(row._age);
    }
}

test('perf probe: with a cockpit layer, a caption plate\'s fade and the waiting bay\'s count as St starts them, one ' +
    'a part: a plate\'s two cells at once are one fade, two plates two; a bay of three rows lit at once one, rows ' +
    'the columns build after the attach (at a placement, or in a draw) followed too; a fade of a frozen part counts ' +
    'as frozen as well', async () => {
    /** @type {Object<string, (cockpit: object) => void>} What each case does to the cockpit, nothing lit. */
    const cases = {
        'plate-cell': ({plates}) => fadeInWidget(plates[0]._cells[0].cell),
        'plate-both-cells-at-once': ({plates}) => plates[0]._cells.forEach(cellActors => fadeInWidget(cellActors.cell)),
        'two-plates': ({plates}) => plates.forEach(plate => fadeInWidget(plate._cells[0].cell)),
        'plate-again-after-its-fade': ({shell, plates}) => {
            fadeInWidget(plates[0]._cells[0].cell);
            shell.clock.nowUs = LONG_AFTER_FADE_US;
            fadeInWidget(plates[0]._cells[0].cell);
        },
        'bay-three-rows-at-once': ({sessionsTile}) => fadeInRows(sessionsTile._columns._rows),
        'bay-row-built-at-a-placement': ({sessionsTile}) => {
            sessionsTile._columns._addRow();
            fadeInRows(sessionsTile._columns._rows.slice(FIRST_ROW_COUNT));
        },
        'bay-row-built-in-a-draw': ({sessionsTile}) => {
            sessionsTile._renderSessions({rowCount: FIRST_ROW_COUNT + 2, waitingCount: 1}, {isLiveDraw: true});
            fadeInRows(sessionsTile._columns._rows.slice(FIRST_ROW_COUNT));
        },
        'frozen-plate': ({plates}) => {
            plates[0]._renderGate.isFrozen = true;
            fadeInWidget(plates[0]._cells[0].cell);
        },
        'frozen-bay': ({sessionsTile}) => {
            sessionsTile._renderGate.isFrozen = true;
            fadeInRows(sessionsTile._columns._rows);
        },
    };
    const countsByCase = {};
    for (const [caseName, changeCockpit] of Object.entries(cases)) {
        const cockpit = await attachedCockpitShell();
        cockpit.shell.clock.nowUs = FADE_START_US;
        changeCockpit(cockpit);
        const {plateFades, bayFades, frozenFades, markFades} = runProbe(cockpit.shell.scope, 'read');
        countsByCase[caseName] = [plateFades, bayFades, frozenFades, markFades].join('/');
    }
    // plate fades / bay fades / frozen fades / the mark's.
    assertEqual(countsByCase, {
        'plate-cell': '1/0/0/0', 'plate-both-cells-at-once': '1/0/0/0', 'two-plates': '2/0/0/0',
        'plate-again-after-its-fade': '2/0/0/0', 'bay-three-rows-at-once': '0/1/0/0',
        'bay-row-built-at-a-placement': '0/1/0/0', 'bay-row-built-in-a-draw': '0/1/0/0', 'frozen-plate': '1/0/1/0',
        'frozen-bay': '0/1/1/0',
    });
});

test('perf probe: a widget followed after its last style change, as a plate\'s cell put dark before the attach, ' +
    'counts its next fade from the node St styled it with (St.Widget.peek_theme_node), as St starts it; one followed ' +
    'unmapped starts from none, as after an unmap, and so counts none where St, its style unchanged while unmapped, ' +
    'starts one', async () => {
    /** @type {Object<string, function(FakeStWidget): void>} How each case leaves a plate's cell before the attach. */
    const cellStatesBeforeAttach = {
        'unlit-and-mapped': cell => cell.restyle(BEFORE_FADE_NODE),
        'lit-and-mapped': cell => cell.restyle(LIT_NODE),
        // The probe's undercount its header names: St keeps the node of a widget whose style did not change while it
        // was unmapped, and fades this one, where the probe, told nothing of what changed meanwhile, starts from none.
        'unlit-and-unmapped': cell => {
            cell.restyle(BEFORE_FADE_NODE);
            cell.mapped = false;
        },
    };
    const plateFadesByCase = {};
    for (const [caseName, leaveCellBeforeAttach] of Object.entries(cellStatesBeforeAttach)) {
        const cockpit = await attachedCockpitShell(({plates}) => leaveCellBeforeAttach(plates[0]._cells[0].cell));
        const cell = cockpit.plates[0]._cells[0].cell;
        cockpit.shell.clock.nowUs = FADE_START_US;
        cell.setMapped(true);
        // The plate lights a cell in one restyle, from its unlit classes to the filled and fading ones.
        cell.restyle(FADING_IN_NODE);
        plateFadesByCase[caseName] = runProbe(cockpit.shell.scope, 'read').plateFades;
    }
    assertEqual(plateFadesByCase, {'unlit-and-mapped': 1, 'lit-and-mapped': 0, 'unlit-and-unmapped': 0});
});

test('perf probe: a widget followed while the node St holds has a duration takes a fade as running for that ' +
    'duration from the attach, since St shows no one a running fade: a restyle in that time that paints otherwise ' +
    'counts none, as it only changes a running fade in St, and one after it is a new fade', async () => {
    /** @type {Object<string, number>} When each case restyles the cell, the attach at the clock's zero. */
    const restyleTimesUs = {'within-the-held-fade': WITHIN_HELD_FADE_US, 'after-the-held-fade': FADE_START_US};
    const plateFadesByCase = {};
    for (const [caseName, restyleTimeUs] of Object.entries(restyleTimesUs)) {
        const cockpit = await attachedCockpitShell(({plates}) => plates[0]._cells[0].cell.restyle(FADING_IN_NODE));
        cockpit.shell.clock.nowUs = restyleTimeUs;
        cockpit.plates[0]._cells[0].cell.restyle(REPAINTED_FADING_NODE);
        plateFadesByCase[caseName] = runProbe(cockpit.shell.scope, 'read').plateFades;
    }
    assertEqual(plateFadesByCase, {'within-the-held-fade': 0, 'after-the-held-fade': 1});
});

test('perf probe: each kind\'s longest fade is its own: a plate\'s one fade draws twelve frames as the mark\'s ' +
    'does, a row joining the bay\'s running fade counts its frames until the later end, and the mark\'s stays none',
async () => {
    const {shell, plates, sessionsTile} = await attachedCockpitShell();
    const readMostFrames = () => {
        const answer = runProbe(shell.scope, 'read');
        return [answer.markMostFadeFrames, answer.plateMostFadeFrames, answer.bayMostFadeFrames, answer.bayFades];
    };
    shell.clock.nowUs = FADE_START_US;
    fadeInWidget(plates[0]._cells[0].cell);
    paintFramesAt(shell, frameTimesAfter(FADE_START_US, FRAME_INTERVAL_US, 14));
    const afterPlateFade = readMostFrames();
    const bayFadeStartUs = LONG_AFTER_FADE_US;
    const joinedRowStartUs = bayFadeStartUs + 100000;
    const bayFrameTimes = frameTimesAfter(bayFadeStartUs, FRAME_INTERVAL_US, 25);
    shell.clock.nowUs = bayFadeStartUs;
    fadeInRows(sessionsTile._columns._rows.slice(0, 1));
    paintFramesAt(shell, bayFrameTimes.slice(0, 5));
    shell.clock.nowUs = joinedRowStartUs;
    fadeInRows(sessionsTile._columns._rows.slice(1, 2));
    paintFramesAt(shell, bayFrameTimes.slice(5));
    const afterBayFade = readMostFrames();
    assertEqual({afterPlateFade, afterBayFade}, {
        afterPlateFade: [0, 12, 0, 0],
        // The joined row's fade ends 300 ms after the bay's started, and one 60 Hz frame after that: eighteen frames.
        afterBayFade: [0, 12, 18, 1],
    });
});

test('perf probe: a plate\'s draw is a fading change when the extension\'s rule fades a cell in, given the draw\'s ' +
    'own mayFade and isLiveDraw, and the bay\'s sessions draw when it fades the bay in, never at the tile\'s first ' +
    'state; the class\'s draws still draw', async () => {
    const {shell, plates, sessionsTile} = await attachedCockpitShell();
    const live = {mayFade: true, isLiveDraw: true};
    const plateDraws = [
        [[FILLED_SHAPE, UNLIT_SHAPE], live],
        [[FILLED_SHAPE, OUTLINE_SHAPE], live],
        [[UNLIT_SHAPE, UNLIT_SHAPE], live],
        [[FILLED_SHAPE, UNLIT_SHAPE], {mayFade: false, isLiveDraw: true}],
        [[UNLIT_SHAPE, UNLIT_SHAPE], live],
        [[FILLED_SHAPE, UNLIT_SHAPE], {mayFade: true, isLiveDraw: false}],
        [[UNLIT_SHAPE, OUTLINE_SHAPE], live],
        [[FILLED_SHAPE, OUTLINE_SHAPE], live],
        [[FILLED_SHAPE, OUTLINE_SHAPE], live],
    ];
    const plateFadingChangesAfterEach = plateDraws.map(([shapes, draw]) => {
        plates[0].setShapes(shapes, draw);
        return runProbe(shell.scope, 'read').plateFadingChanges;
    });
    const bayDraws = [
        [0, true], [1, true], [2, true], [0, true], [1, false], [0, true], [1, true],
    ];
    const bayFadingChangesAfterEach = bayDraws.map(([waitingCount, isLiveDraw]) => {
        sessionsTile._renderSessions({rowCount: FIRST_ROW_COUNT, waitingCount}, {isLiveDraw});
        return runProbe(shell.scope, 'read').bayFadingChanges;
    });
    const firstStateShell = await attachedCockpitShell();
    firstStateShell.sessionsTile._renderSessions({rowCount: FIRST_ROW_COUNT, waitingCount: 1}, {isLiveDraw: true});
    assertEqual({
        plateFadingChangesAfterEach,
        shapesDrawn: plates[0]._cells.map(cellActors => cellActors.shape),
        bayFadingChangesAfterEach,
        isBayDrawn: sessionsTile._isBayDrawn,
        bayAsTheFirstState: runProbe(firstStateShell.shell.scope, 'read').bayFadingChanges,
    }, {
        // Lit live; Stale outlined beside it; dark; lit where it may not fade; dark; lit in a draw not live; Stale
        // alone; lit live beside Stale; the same again.
        plateFadingChangesAfterEach: [1, 1, 1, 1, 1, 1, 1, 2, 2],
        shapesDrawn: [FILLED_SHAPE, OUTLINE_SHAPE],
        // The first list (the tile's first state) shows none waiting; then the bay appears live, a session joins, it
        // goes, it comes back in a draw not live, goes, and appears live again.
        bayFadingChangesAfterEach: [0, 1, 1, 1, 1, 1, 2],
        isBayDrawn: true,
        bayAsTheFirstState: 0,
    });
});

test('perf probe: with a cockpit layer, attach-enabled refuses, naming it, a plate or a Sessions tile it cannot ' +
    'follow; a read refuses when a new layout built the cockpit\'s parts again, while the waiting fades\' rule is ' +
    'not loaded, and when a change it judges came before it loaded; an attach on the same cockpit attaches nothing ' +
    'again', async () => {
    /** @type {Object<string, (layer: object, partsById: Map) => void>} How each case breaks the cockpit. */
    const breakages = {
        noPlateDraw: (_layer, partsById) => {
            delete partsById.get('plate:0')._drawCells;
        },
        noPlateGate: (_layer, partsById) => {
            delete partsById.get('plate:1')._renderGate;
        },
        noPlateList: layer => {
            layer._plates = null;
        },
        noRowBuilder: (_layer, partsById) => {
            delete partsById.get('sessions')._columns._addRow;
        },
        noRowAge: (_layer, partsById) => {
            delete partsById.get('sessions')._columns._rows[1]._age;
        },
        noBayState: (_layer, partsById) => {
            delete partsById.get('sessions')._isBayDrawn;
        },
        noSessionsTile: (_layer, partsById) => {
            partsById.set('sessions', null);
        },
    };
    const refusals = {};
    for (const [caseName, breakCockpit] of Object.entries(breakages)) {
        const parts = makeExtensionParts();
        const shell = makeFakeShell(parts);
        const {layer, partsById} = makeFakeLayer(COCKPIT_CARD_IDS);
        addFakeCockpit(shell, parts, layer, COCKPIT_CARD_IDS);
        breakCockpit(layer, partsById);
        const answer = runProbe(shell.scope, 'attach-enabled');
        refusals[caseName] = {refused: typeof answer.refused, missing: answer.missing};
    }
    const reasonOf = answer => answer.refused ?? 'answered';
    const rebuiltPlate = await attachedCockpitShell();
    const sameCockpitAttach = runProbe(rebuiltPlate.shell.scope, 'attach-enabled');
    rebuiltPlate.partsById.set('plate:0', makeFakePlate());
    const afterPlatesRebuilt = reasonOf(runProbe(rebuiltPlate.shell.scope, 'read'));
    const rebuiltAttach = runProbe(rebuiltPlate.shell.scope, 'attach-enabled');
    const rebuiltTile = await attachedCockpitShell();
    rebuiltTile.partsById.set('sessions', makeFakeSessionsTile());
    const afterTileRebuilt = reasonOf(runProbe(rebuiltTile.shell.scope, 'read'));
    const notLoadedParts = makeExtensionParts();
    const notLoadedShell = makeFakeShell(notLoadedParts);
    const notLoadedLayer = makeFakeLayer(COCKPIT_CARD_IDS);
    addFakeCockpit(notLoadedShell, notLoadedParts, notLoadedLayer.layer, COCKPIT_CARD_IDS);
    runProbe(notLoadedShell.scope, 'attach-enabled');
    await notLoadedShell.scope.globalThis.__resourcePulsePerfProbe.markRuleImport;
    const notLoadedYet = reasonOf(runProbe(notLoadedShell.scope, 'read'));
    notLoadedLayer.partsById.get('plate:0').setShapes([FILLED_SHAPE, UNLIT_SHAPE], {mayFade: true, isLiveDraw: true});
    await notLoadedShell.scope.globalThis.__resourcePulsePerfProbe.waitingRuleImport;
    const changeBeforeTheRule = reasonOf(runProbe(notLoadedShell.scope, 'read'));
    const cannotFollow = partKey => ({refused: 'string', missing: [partKey]});
    assertEqual({
        refusals,
        sameCockpitAttach,
        afterPlatesRebuilt: afterPlatesRebuilt.startsWith('the cockpit\'s parts changed during the window'),
        rebuiltAttach,
        afterTileRebuilt: afterTileRebuilt.startsWith('the cockpit\'s parts changed during the window'),
        notLoadedYet: notLoadedYet.includes('lib/fadeIn.js) is not loaded yet'),
        changeBeforeTheRule: changeBeforeTheRule.startsWith('1 changes of a plate\'s cells or of the waiting bay'),
    }, {
        refusals: {
            noPlateDraw: cannotFollow('cockpitPlates'), noPlateGate: cannotFollow('cockpitPlates'),
            noPlateList: cannotFollow('cockpitPlates'), noRowBuilder: cannotFollow('sessionsTile'),
            noRowAge: cannotFollow('sessionsTile'), noBayState: cannotFollow('sessionsTile'),
            noSessionsTile: cannotFollow('sessionsTile'),
        },
        sameCockpitAttach: {attached: 'enabled', reattached: false},
        afterPlatesRebuilt: true,
        rebuiltAttach: {attached: 'enabled', reattached: true},
        afterTileRebuilt: true,
        notLoadedYet: true,
        changeBeforeTheRule: true,
    });
});
