// Rows for the in-shell probe that counts the draws the moment on the monitor tile's plots makes at the pointer, for
// the nested harness's `perf --pointer` (nested/moment-probe.js). The harness sends that file's text through the nested
// shell's Eval; here the same text is evaluated under plain gjs against a fake of the shell's objects
// (Main.extensionManager, the extension's cockpit layer and its monitor tile's moment), with the same free names in
// scope and in strict mode, as the shell's Eval runs it. What they pin is what keeps the count honest: a draw outside
// a Sample's refresh is counted, whatever it changes on screen, and one inside it is not; a moment that drew at every
// motion would count every motion; a moment it cannot find, one not shown at the attach or the read, or one
// dismissed during the window (shown again or not), is could-not-judge, never a count of zero; and the moment's own
// methods are its class's again after a read or a detach.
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
/** The slot the fake moment first points at: the plot's middle one. */
const FIRST_SLOT = 75;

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
 * A fake of monitorPlotMoment.js's MonitorPlotMoment, as the probe reads it: a slot pointed at, a root shown or not,
 * a draw at a pointer whose slot changed, which shows the root, a refresh at each Sample that draws the same slot
 * again, and a dismiss that forgets the slot and hides the root. Its class's draw counts every draw, so a row can see
 * the probe pass each one through.
 */
class FakeMoment {
    constructor() {
        this._pointedSlot = FIRST_SLOT;
        this._actors = {root: {visible: true}};
        this._isDestroyed = false;
        /** Every draw made, at the pointer or at a Sample, counted by the class's own draw. */
        this.allDrawCount = 0;
    }

    /**
     * A pointer over the plot at a slot: a draw only where the slot changed, as the moment's _onPointerOver does.
     *
     * @param {number} slot - The slot under the pointer.
     * @returns {void}
     */
    pointAt(slot) {
        if (slot === this._pointedSlot)
            return;
        this._pointedSlot = slot;
        this._draw();
    }

    /**
     * A pointer over the plot at a slot, drawn whatever the slot: a moment that draws at every motion.
     *
     * @param {number} slot - The slot under the pointer.
     * @returns {void}
     */
    pointAtDrawingEveryMotion(slot) {
        this._pointedSlot = slot;
        this._draw();
    }

    /**
     * A Sample's render: the same slot drawn again, while shown.
     *
     * @returns {void}
     */
    refresh() {
        if (this._pointedSlot !== null)
            this._draw();
    }

    /**
     * Hides the moment at the leave.
     *
     * @returns {void}
     */
    dismiss() {
        this._pointedSlot = null;
        this._actors.root.visible = false;
    }

    /**
     * @returns {void}
     */
    _draw() {
        this.allDrawCount += 1;
        if (this._actors !== null)
            this._actors.root.visible = true;
    }
}

/**
 * A fake nested shell whose extension draws a cockpit layer with a monitor tile whose moment is shown.
 *
 * @returns {{moment: FakeMoment, monitorTile: object, extension: object, scope: object}} The shell: the moment, the
 *     objects a row may change, and the names the probe uses.
 */
function makeFakeShell() {
    const moment = new FakeMoment();
    const monitorTile = {_plotMoment: moment};
    const extension = {_layer: {_partsById: new Map([['system', monitorTile]])}};
    const extensionManager = {
        lookup: uuid => (uuid === EXTENSION_UUID && extension.isFound !== false ? {stateObj: extension} : undefined),
    };
    return {
        moment, monitorTile, extension,
        scope: {Main: {extensionManager}, global: {}, imports: {gi: {}}, globalThis: {}},
    };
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
 * @param {FakeMoment} moment - The moment.
 * @returns {string} Which of its draw, refresh and dismiss are its own properties, not its class's: the probe's
 *     wrappers.
 */
function ownMethodsOf(moment) {
    return ['_draw', 'refresh', 'dismiss']
        .filter(methodName => Object.prototype.hasOwnProperty.call(moment, methodName)).join(',');
}

test('moment probe: counts the moment\'s draws made outside a Sample\'s refresh, one a slot changed under the ' +
    'pointer, none for a pointer on the same slot or a refresh, and passes every draw through; the read answers the ' +
    'count, no dismiss and that the moment is shown, and leaves its draw, refresh and dismiss its class\'s', () => {
    const shell = makeFakeShell();
    const attachAnswer = runProbe(shell.scope, 'attach-moment');
    const wrappedWhileAttached = ownMethodsOf(shell.moment);
    shell.moment.pointAt(FIRST_SLOT);
    shell.moment.pointAt(FIRST_SLOT + 1);
    shell.moment.refresh();
    shell.moment.refresh();
    shell.moment.pointAt(FIRST_SLOT + 1);
    shell.moment.pointAt(FIRST_SLOT + 2);
    shell.moment.refresh();
    const readAnswer = runProbe(shell.scope, 'read-moment');
    shell.moment.pointAt(FIRST_SLOT + 3);
    const secondAttach = runProbe(shell.scope, 'attach-moment');
    const freshRead = runProbe(shell.scope, 'read-moment');
    assertEqual({
        attach: [attachAnswer.verdict, attachAnswer.isShown], wrappedWhileAttached,
        read: [readAnswer.verdict, readAnswer.pointerDraws, readAnswer.dismisses, readAnswer.isShown],
        ownAfterRead: ownMethodsOf(shell.moment), allDraws: shell.moment.allDrawCount,
        fromZero: [secondAttach.verdict, freshRead.verdict, freshRead.pointerDraws],
    }, {
        attach: [OK, true], wrappedWhileAttached: '_draw,refresh,dismiss', read: [OK, 2, 0, true], ownAfterRead: '',
        allDraws: 6, fromZero: [OK, OK, 0],
    });
});

test('moment probe: a moment that draws at every motion, even on the same slot, is counted at every motion, ' +
    'though no draw changes its place: the count is of draws, not of moves', () => {
    const shell = makeFakeShell();
    runProbe(shell.scope, 'attach-moment');
    for (let motionIndex = 0; motionIndex < 5; motionIndex++)
        shell.moment.pointAtDrawingEveryMotion(FIRST_SLOT);
    shell.moment.refresh();
    const readAnswer = runProbe(shell.scope, 'read-moment');
    assertEqual([readAnswer.verdict, readAnswer.pointerDraws], [OK, 5]);
});

test('moment probe: attach is could-not-judge, wrapping nothing, where it cannot find the moment (no extension, no ' +
    'layer, no monitor tile, no moment), for a moment not shown (no slot pointed at, its root hidden, never built, ' +
    'destroyed), and for one whose draw or dismiss is already its own', () => {
    /** @type {Object<string, function(object): void>} How each case breaks the shell. */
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
            delete shell.monitorTile._plotMoment;
        },
        'no-slot': shell => {
            shell.moment._pointedSlot = null;
        },
        'root-hidden': shell => {
            shell.moment._actors.root.visible = false;
        },
        'never-built': shell => {
            shell.moment._actors = null;
        },
        destroyed: shell => {
            shell.moment._isDestroyed = true;
        },
        'already-wrapped': shell => {
            shell.moment._draw = () => {};
        },
        'dismiss-already-wrapped': shell => {
            shell.moment.dismiss = () => {};
        },
    };
    const outcomes = Object.fromEntries(Object.entries(breakings).map(([caseName, breakShell]) => {
        const shell = makeFakeShell();
        breakShell(shell);
        const answer = runProbe(shell.scope, 'attach-moment');
        return [caseName, `${answer.verdict}/${ownMethodsOf(shell.moment) || 'none'}`];
    }));
    const couldNotJudgeWrappingNothing = `${COULD_NOT_JUDGE}/none`;
    assertEqual(outcomes, {
        ...Object.fromEntries(Object.keys(breakings).map(caseName => [caseName, couldNotJudgeWrappingNothing])),
        'already-wrapped': `${COULD_NOT_JUDGE}/_draw`, 'dismiss-already-wrapped': `${COULD_NOT_JUDGE}/dismiss`,
    });
});

test('moment probe: a read is could-not-judge with nothing attached, for a moment hidden at the read (its draws ' +
    'answered all the same), for one dismissed and shown again during the window (its draw of the same slot again ' +
    'counted, and the dismiss), and for one built again or destroyed during the window, each leaving the moment\'s ' +
    'methods its class\'s; detach ends a count and says so, a second finds none; an attach while one is attached ' +
    'ends that one first, so draws are counted once; an unknown request is could-not-judge', () => {
    const readFirst = runProbe(makeFakeShell().scope, 'read-moment');
    const hiddenShell = makeFakeShell();
    runProbe(hiddenShell.scope, 'attach-moment');
    hiddenShell.moment.pointAt(FIRST_SLOT + 1);
    hiddenShell.moment.dismiss();
    const afterHide = runProbe(hiddenShell.scope, 'read-moment');
    const shownAgainShell = makeFakeShell();
    runProbe(shownAgainShell.scope, 'attach-moment');
    shownAgainShell.moment.pointAt(FIRST_SLOT + 1);
    shownAgainShell.moment.dismiss();
    shownAgainShell.moment.pointAt(FIRST_SLOT + 1);
    const afterShownAgain = runProbe(shownAgainShell.scope, 'read-moment');
    const rebuiltShell = makeFakeShell();
    const momentAttached = rebuiltShell.moment;
    runProbe(rebuiltShell.scope, 'attach-moment');
    rebuiltShell.monitorTile._plotMoment = new FakeMoment();
    const afterRebuild = runProbe(rebuiltShell.scope, 'read-moment');
    const destroyedShell = makeFakeShell();
    runProbe(destroyedShell.scope, 'attach-moment');
    destroyedShell.moment._isDestroyed = true;
    const afterDestroy = runProbe(destroyedShell.scope, 'read-moment');
    const detachShell = makeFakeShell();
    runProbe(detachShell.scope, 'attach-moment');
    const detachAnswer = runProbe(detachShell.scope, 'detach-moment');
    const secondDetach = runProbe(detachShell.scope, 'detach-moment');
    const twiceShell = makeFakeShell();
    runProbe(twiceShell.scope, 'attach-moment');
    runProbe(twiceShell.scope, 'attach-moment');
    twiceShell.moment.pointAt(FIRST_SLOT + 1);
    const twiceRead = runProbe(twiceShell.scope, 'read-moment');
    const unknownRequest = runProbe(makeFakeShell().scope, 'count');
    assertEqual({
        readFirst: readFirst.verdict,
        afterHide: [afterHide.verdict, afterHide.isShown, afterHide.pointerDraws, ownMethodsOf(hiddenShell.moment)],
        afterShownAgain: [afterShownAgain.verdict, afterShownAgain.isShown, afterShownAgain.pointerDraws,
            afterShownAgain.dismisses, ownMethodsOf(shownAgainShell.moment)],
        afterRebuild: [afterRebuild.verdict, ownMethodsOf(momentAttached)],
        afterDestroy: [afterDestroy.verdict, ownMethodsOf(destroyedShell.moment)],
        detach: [detachAnswer.verdict, detachAnswer.wasAttached, ownMethodsOf(detachShell.moment)],
        secondDetach: [secondDetach.verdict, secondDetach.wasAttached],
        attachedTwice: [twiceRead.verdict, twiceRead.pointerDraws, twiceShell.moment.allDrawCount],
        unknownRequest: unknownRequest.verdict,
    }, {
        readFirst: COULD_NOT_JUDGE, afterHide: [COULD_NOT_JUDGE, false, 1, ''],
        afterShownAgain: [COULD_NOT_JUDGE, true, 2, 1, ''], afterRebuild: [COULD_NOT_JUDGE, ''],
        afterDestroy: [COULD_NOT_JUDGE, ''], detach: [OK, true, ''], secondDetach: [OK, false],
        attachedTwice: [OK, 1, 1], unknownRequest: COULD_NOT_JUDGE,
    });
});
