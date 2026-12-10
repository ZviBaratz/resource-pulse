// Rows for the in-shell probe that counts the steps of the moment on the monitor tile's plots for the nested harness's
// `perf --pointer` (nested/moment-probe.js). The harness sends that file's text through the nested shell's Eval; here
// the same text is evaluated under plain gjs against a fake of the shell's objects (Main.extensionManager, the
// extension's cockpit layer, its monitor tile's moment and the line's first piece), with the same free names in scope
// and in strict mode, as the shell's Eval runs it. What they pin is what keeps the count honest: a step is a move of
// the line, counted once whichever coordinates moved; a draw that leaves the line where it stood counts none; a line
// it cannot find, or one gone during the window, is could-not-judge, never a count of zero; and no handler outlives a
// read or a detach.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';

const PROBE_URI = GLib.uri_resolve_relative(import.meta.url, './nested/moment-probe.js', GLib.UriFlags.NONE);
const [PROBE_PATH] = GLib.filename_from_uri(PROBE_URI);
/** The function the probe's text declares, which the harness calls with one request and its options. */
const PROBE_FUNCTION_NAME = 'resourcePulseMomentProbe';
const EXTENSION_UUID = 'resource-pulse@zvibaratz.github.io';
const OK = 'ok';
const COULD_NOT_JUDGE = 'could-not-judge';
/** Where the fake line first stands, and a slot's pitch on a 750 px plot, whole: the line's left at each slot. */
const FIRST_LINE_X_PX = 1575;
const LINE_TOP_Y_PX = 400;
const SLOT_PITCH_PX = 5;

/**
 * The probe's source, read when a row runs (a missing file then fails that row, not the whole run).
 *
 * @returns {string} The text of nested/moment-probe.js.
 */
function readProbeSource() {
    const [, contentBytes] = Gio.File.new_for_path(PROBE_PATH).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/**
 * A fake piece of the moment's line, as Clutter keeps an actor's fixed position: set_position notifies x and y each
 * only where it changed, an allocation may notify x again with no change, and destroy tells its handlers.
 */
class FakeLinePiece {
    constructor() {
        this._handlersById = new Map();
        this._nextHandlerId = 1;
        this._fixedPosition = null;
    }

    /**
     * @param {string} signalName - The signal.
     * @param {Function} callback - Its handler.
     * @returns {number} The handler's id.
     */
    connect(signalName, callback) {
        const handlerId = this._nextHandlerId++;
        this._handlersById.set(handlerId, {signalName, callback});
        return handlerId;
    }

    /**
     * @param {number} handlerId - A handler's id, as connect gave it.
     * @returns {void}
     */
    disconnect(handlerId) {
        if (!this._handlersById.delete(handlerId))
            throw new Error(`no handler ${handlerId} to disconnect`);
    }

    /**
     * Calls every handler of a signal, as GObject's emit does.
     *
     * @param {string} signalName - The signal.
     * @returns {void}
     */
    emit(signalName) {
        for (const {signalName: connectedSignal, callback} of [...this._handlersById.values()]) {
            if (connectedSignal === signalName)
                callback(this);
        }
    }

    /**
     * @returns {number} How many handlers are connected, to any signal.
     */
    handlerCount() {
        return this._handlersById.size;
    }

    /**
     * @returns {Array<boolean|number>} [isPositionSet, x, y], as clutter_actor_get_fixed_position gives them.
     */
    get_fixed_position() {
        return this._fixedPosition === null ? [false, 0, 0] : [true, ...this._fixedPosition];
    }

    /**
     * Stands the piece at a point, notifying each coordinate that changed.
     *
     * @param {number} x - Its left.
     * @param {number} y - Its top.
     * @returns {void}
     */
    set_position(x, y) {
        const [, oldX, oldY] = this.get_fixed_position();
        const wasSet = this._fixedPosition !== null;
        this._fixedPosition = [x, y];
        if (!wasSet || oldX !== x)
            this.emit('notify::x');
        if (!wasSet || oldY !== y)
            this.emit('notify::y');
    }

    /**
     * @returns {void}
     */
    destroy() {
        this.emit('destroy');
    }
}

/**
 * A fake nested shell whose extension draws a cockpit layer with a monitor tile whose moment has its line built.
 *
 * @returns {{line: FakeLinePiece, extension: object, moment: object, scope: object}} The shell: the line's first
 *     piece, the objects a row may change, and the names the probe uses.
 */
function makeFakeShell() {
    const line = new FakeLinePiece();
    line.set_position(FIRST_LINE_X_PX, LINE_TOP_Y_PX);
    const moment = {_actors: {linePieces: [line, new FakeLinePiece(), new FakeLinePiece()]}};
    const extension = {_layer: {_partsById: new Map([['system', {_plotMoment: moment}]])}};
    const extensionManager = {
        lookup: uuid => (uuid === EXTENSION_UUID && extension.isFound !== false ? {stateObj: extension} : undefined),
    };
    return {line, extension, moment, scope: {Main: {extensionManager}, global: {}, imports: {gi: {}}, globalThis: {}}};
}

/**
 * Runs the probe's text with one request, as the harness sends it: the text, then a call of its function with the
 * request and no options, evaluated in strict mode with the shell's free names bound to the fake's.
 *
 * @param {object} scope - The fake shell's names.
 * @param {string} request - The request.
 * @returns {object} The probe's answer.
 */
function runProbe(scope, request) {
    const probeCode = `${readProbeSource()}\n${PROBE_FUNCTION_NAME}(${JSON.stringify(request)}, {});`;
    // The probe is a script for the shell's Eval, not a module, so it is run the way Eval runs it: a direct eval of
    // this repository's own file, with a fixed function body (nothing is interpolated into it) that binds the names.
    // eslint-disable-next-line no-new-func
    const evaluateInShellScope = new Function('Main', 'global', 'imports', 'globalThis', 'probeCode',
        "'use strict'; return eval(probeCode);");
    const {Main, global, imports, globalThis: probeGlobal} = scope;
    return evaluateInShellScope(Main, global, imports, probeGlobal, probeCode);
}

/**
 * The line moved to a slot's place, as the moment's draw at a step stands it.
 *
 * @param {FakeLinePiece} line - The line's first piece.
 * @param {number} slotsRight - How many slots right of where it first stood.
 * @returns {void}
 */
function stepLineTo(line, slotsRight) {
    line.set_position(FIRST_LINE_X_PX + slotsRight * SLOT_PITCH_PX, LINE_TOP_Y_PX);
}

test('moment probe: counts each move of the moment\'s line once from an attach (a move of both coordinates once, ' +
    'a notify with no move none, a draw that leaves the line where it stood, as at a Sample, none), and a read ' +
    'answers the count and disconnects every handler', () => {
    const shell = makeFakeShell();
    const attachAnswer = runProbe(shell.scope, 'attach-moment');
    const handlersWhileAttached = shell.line.handlerCount();
    stepLineTo(shell.line, 0);
    stepLineTo(shell.line, 1);
    stepLineTo(shell.line, 1);
    shell.line.emit('notify::x');
    shell.line.set_position(FIRST_LINE_X_PX + 2 * SLOT_PITCH_PX, LINE_TOP_Y_PX + 1);
    stepLineTo(shell.line, 3);
    const readAnswer = runProbe(shell.scope, 'read-moment');
    const handlersAfterRead = shell.line.handlerCount();
    stepLineTo(shell.line, 4);
    const secondAttach = runProbe(shell.scope, 'attach-moment');
    const freshRead = runProbe(shell.scope, 'read-moment');
    assertEqual({
        attach: attachAnswer.verdict, handlersWhileAttached, read: [readAnswer.verdict, readAnswer.momentSteps],
        handlersAfterRead, fromZero: [secondAttach.verdict, freshRead.verdict, freshRead.momentSteps],
    }, {
        attach: OK, handlersWhileAttached: 3, read: [OK, 3], handlersAfterRead: 0, fromZero: [OK, OK, 0],
    });
});

test('moment probe: attach is could-not-judge, connecting nothing, where it cannot find the moment\'s line: no ' +
    'extension, no layer, no monitor tile, no moment, or a moment that has not built its actors yet (no pointer has ' +
    'been over a plot)', () => {
    /** @type {Object<string, function(object): void>} How each case takes a part away. */
    const breakings = {
        'no-extension': shell => {
            shell.extension.isFound = false;
        },
        'no-layer': shell => {
            shell.extension._layer = null;
        },
        'no-monitor-tile': shell => {
            shell.extension._layer._partsById.delete('system');
        },
        'no-moment': shell => {
            delete shell.extension._layer._partsById.get('system')._plotMoment;
        },
        'not-built-yet': shell => {
            shell.moment._actors = null;
        },
    };
    const outcomes = Object.fromEntries(Object.entries(breakings).map(([caseName, breakShell]) => {
        const shell = makeFakeShell();
        breakShell(shell);
        const answer = runProbe(shell.scope, 'attach-moment');
        return [caseName, `${answer.verdict}/${shell.line.handlerCount()}`];
    }));
    const couldNotJudgeConnectingNothing = `${COULD_NOT_JUDGE}/0`;
    assertEqual(outcomes, Object.fromEntries(Object.keys(breakings).map(caseName =>
        [caseName, couldNotJudgeConnectingNothing])));
});

test('moment probe: a read is could-not-judge with nothing attached, and after the line was destroyed or the moment ' +
    'built again during the window; detach ends a count and says so, a second finds none; an attach while one is ' +
    'attached ends that one first; an unknown request is could-not-judge', () => {
    const readFirst = runProbe(makeFakeShell().scope, 'read-moment');
    const destroyedShell = makeFakeShell();
    runProbe(destroyedShell.scope, 'attach-moment');
    destroyedShell.line.destroy();
    const afterDestroy = runProbe(destroyedShell.scope, 'read-moment');
    const rebuiltShell = makeFakeShell();
    runProbe(rebuiltShell.scope, 'attach-moment');
    stepLineTo(rebuiltShell.line, 1);
    rebuiltShell.moment._actors = {linePieces: [new FakeLinePiece()]};
    const afterRebuild = runProbe(rebuiltShell.scope, 'read-moment');
    const rebuiltHandlers = rebuiltShell.line.handlerCount();
    const detachShell = makeFakeShell();
    runProbe(detachShell.scope, 'attach-moment');
    const detachAnswer = runProbe(detachShell.scope, 'detach-moment');
    const secondDetach = runProbe(detachShell.scope, 'detach-moment');
    const twiceShell = makeFakeShell();
    runProbe(twiceShell.scope, 'attach-moment');
    runProbe(twiceShell.scope, 'attach-moment');
    const unknownRequest = runProbe(makeFakeShell().scope, 'count');
    assertEqual({
        readFirst: readFirst.verdict, afterDestroy: afterDestroy.verdict, afterRebuild: afterRebuild.verdict,
        rebuiltHandlers, detach: [detachAnswer.verdict, detachAnswer.wasAttached, detachShell.line.handlerCount()],
        secondDetach: [secondDetach.verdict, secondDetach.wasAttached],
        attachedTwice: twiceShell.line.handlerCount(), unknownRequest: unknownRequest.verdict,
    }, {
        readFirst: COULD_NOT_JUDGE, afterDestroy: COULD_NOT_JUDGE, afterRebuild: COULD_NOT_JUDGE, rebuiltHandlers: 0,
        detach: [OK, true, 0], secondDetach: [OK, false], attachedTwice: 3, unknownRequest: COULD_NOT_JUDGE,
    });
});
