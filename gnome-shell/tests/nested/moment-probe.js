// Test tooling for scripts/resource-pulse-nested.sh `perf --pointer`, never loaded by the extension. The harness sends
// this file's text to the NESTED shell's Eval, followed by one call of resourcePulseMomentProbe('<request>', {}), and
// reads the JSON of its answer. Under plain gjs the same text runs against a fake shell, with rows
// (gnome-shell/tests/momentProbe.test.js).
//
// It counts the steps of the moment under the pointer on the monitor tile's plots (monitorPlotMoment.js) over one
// window: each time the moment's line comes to stand somewhere else. The line is read at its first piece, the one
// through CPU's trace (the moment's _actors.linePieces[0]), by its fixed position, which the moment sets at each draw
// (set_position): a draw at a Sample leaves it where it stood, so only a step moves it. The moment is held by the
// layer's monitor tile (_layer._partsById.get('system')._plotMoment) and builds its actors at the first pointer over a
// plot area, so an attach finds the line only once the pointer has been over the plot.
//
// - attach-moment: connects to the line's notify::x and notify::y (a step may move either; a change is counted once,
//   by comparing the position with the one counted last) and to its destroy, and counts from zero. An attach while one
//   is attached ends that one first.
// - read-moment: answers the steps counted, and ends the count: every handler is disconnected. A line destroyed or
//   replaced during the window (the moment built again) voids the count.
// - detach-moment: ends the count, if one is attached; `perf`'s exit sends it on every path, so no handler outlives
//   a window.
// Its state outlives each Eval in globalThis.__resourcePulseMomentProbe.
//
// Answers {verdict: 'ok'|'could-not-judge', detail, momentSteps?, wasAttached?}: could-not-judge when the moment's
// line cannot be found (no layer, no monitor tile, no moment, or no line yet), for a read with nothing attached or a
// line gone during the window, and for an unknown request. It never answers a count it did not take: a probe that
// finds no line counts nothing and says so.

/**
 * Attaches to the moment's line, reads its steps, or detaches, as one request asks.
 *
 * @param {string} request - 'attach-moment', 'read-moment' or 'detach-moment'.
 * @returns {object} The answer: {verdict, detail, momentSteps?, wasAttached?}.
 */
function resourcePulseMomentProbe(request) {
    const EXTENSION_UUID = 'resource-pulse@zvibaratz.github.io';
    const PROBE_STATE_KEY = '__resourcePulseMomentProbe';
    /** lib/constants.js COCKPIT_SYSTEM_CARD_ID: the monitor tile's card. */
    const SYSTEM_CARD_ID = 'system';
    /** The signals a move of the line is told by: either coordinate may change at a step. */
    const LINE_MOVE_SIGNALS = ['notify::x', 'notify::y'];
    /** How a position not yet set reads, as the line's place before its first draw. */
    const UNSET_POSITION_KEY = 'unset';

    globalThis[PROBE_STATE_KEY] ??= {attached: null};
    const probeState = globalThis[PROBE_STATE_KEY];
    const okAnswer = (detail, data = {}) => ({verdict: 'ok', detail, ...data});
    const couldNotJudge = detail => ({verdict: 'could-not-judge', detail});

    /**
     * The moment's line as the shell holds it now, or what is missing on the way to it.
     *
     * @returns {{line: object}|{missing: string}} The line's first piece, or the first part not there.
     */
    function findMomentLine() {
        const extension = Main.extensionManager.lookup(EXTENSION_UUID)?.stateObj ?? null;
        if (extension === null)
            return {missing: "the extension's object (Main.extensionManager.lookup(uuid).stateObj)"};
        const monitorTile = extension._layer?._partsById?.get?.(SYSTEM_CARD_ID) ?? null;
        if (monitorTile === null)
            return {missing: `the cockpit layer's monitor tile (_layer._partsById.get('${SYSTEM_CARD_ID}'))`};
        const moment = monitorTile._plotMoment ?? null;
        if (moment === null)
            return {missing: "the monitor tile's moment (_plotMoment)"};
        const line = moment._actors?.linePieces?.[0] ?? null;
        if (line === null || typeof line.get_fixed_position !== 'function' || typeof line.connect !== 'function') {
            return {
                missing: "the moment's line (_actors.linePieces[0]), which the moment builds at the first pointer " +
                    'over a plot area',
            };
        }
        return {line};
    }

    /**
     * Where the line stands, as a key two positions compare by.
     *
     * @param {object} line - The line's piece.
     * @returns {string} "<x>,<y>", or UNSET_POSITION_KEY before its first placing.
     */
    function linePositionKey(line) {
        const [isPositionSet, x, y] = line.get_fixed_position();
        return isPositionSet ? `${x},${y}` : UNSET_POSITION_KEY;
    }

    /**
     * Ends the count attached, if any: disconnects its handlers from a line still there, and forgets it.
     *
     * @returns {boolean} Whether one was attached.
     */
    function endCount() {
        const attached = probeState.attached;
        if (attached === null)
            return false;
        probeState.attached = null;
        if (!attached.isLineDestroyed) {
            for (const handlerId of attached.handlerIds)
                attached.line.disconnect(handlerId);
        }
        return true;
    }

    /**
     * attach-moment: counts the line's steps from zero.
     *
     * @returns {object} The answer.
     */
    function attach() {
        endCount();
        const found = findMomentLine();
        if (!found.line)
            return couldNotJudge(`cannot count the moment's steps: no ${found.missing}`);
        const {line} = found;
        const attached = {
            line, handlerIds: [], momentSteps: 0, positionKey: linePositionKey(line), isLineDestroyed: false,
        };
        const onLineMoved = () => {
            const positionKey = linePositionKey(line);
            if (positionKey === attached.positionKey)
                return;
            attached.positionKey = positionKey;
            attached.momentSteps += 1;
        };
        for (const signalName of LINE_MOVE_SIGNALS)
            attached.handlerIds.push(line.connect(signalName, onLineMoved));
        attached.handlerIds.push(line.connect('destroy', () => {
            attached.isLineDestroyed = true;
        }));
        probeState.attached = attached;
        return okAnswer(`counting the moment's steps from its line at ${attached.positionKey}`);
    }

    /**
     * read-moment: the steps counted since the attach, which it ends.
     *
     * @returns {object} The answer, with momentSteps.
     */
    function read() {
        const attached = probeState.attached;
        if (attached === null)
            return couldNotJudge('nothing is attached: attach-moment comes before read-moment');
        const found = findMomentLine();
        const isSameLine = !attached.isLineDestroyed && found.line === attached.line;
        endCount();
        if (!isSameLine) {
            return couldNotJudge("the moment's line counted from is gone (the moment was built again during the " +
                'window), so its steps are void');
        }
        return okAnswer(`the moment's line moved ${attached.momentSteps} times`,
            {momentSteps: attached.momentSteps});
    }

    switch (request) {
    case 'attach-moment':
        return attach();
    case 'read-moment':
        return read();
    case 'detach-moment': {
        const wasAttached = endCount();
        return okAnswer(wasAttached ? "stopped counting the moment's steps" : 'nothing was attached', {wasAttached});
    }
    default:
        return couldNotJudge(`unknown request '${request}': attach-moment, read-moment or detach-moment`);
    }
}
