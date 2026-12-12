// Test tooling for scripts/resource-pulse-nested.sh `perf --pointer`, never loaded by the extension. The harness sends
// this file's text to the NESTED shell's Eval, followed by one call of resourcePulseMomentProbe('<request>', {}), and
// reads the JSON of its answer. Under plain gjs the same text runs against a fake shell, with rows
// (gnome-shell/tests/momentProbe.test.js).
//
// It counts the draws the moment under the pointer on the monitor tile's plots (monitorPlotMoment.js) makes at the
// pointer over one window: each call of the moment's _draw made outside its refresh. The moment draws in two ways: at
// a pointer over a plot area whose slot or area changed (its _onPointerOver), and at each Sample's render, through
// refresh, which draws the same slot again with the Sample's words. Only the first is counted, so a pointer parked on
// one slot should cost none, and a sweep one for each slot it crosses; a moment that drew at every motion would count
// every motion. What a draw changes on screen is not looked at: a draw that stands each part where it stood is a draw.
// It also counts the moment's dismisses over the window, wherever they come from (a render that changed the tile's
// layout, a cover, the tile unmapped, a leave, a refresh that finds the moment no longer showable): a dismissed moment
// forgets its slot, so the next motion draws that same slot again, and its draws then no longer show one a slot.
// It counts by wrapping the moment instance's own _draw, refresh and dismiss, for the window alone: the wrappers are
// own properties of the instance over the class's methods, which each calls, and are deleted at the read, at a
// detach, and at an attach that replaces them, so the class's methods are the moment's again. The moment is held by
// the layer's monitor tile (_layer._partsById.get('system')._plotMoment).
//
// - attach-moment: wraps the moment's _draw, refresh and dismiss and counts from zero; could-not-judge, wrapping
//   nothing, for a moment that is not shown (isShown below), or one whose wrapped methods are own properties already.
//   An attach while one is attached ends that one first.
// - read-moment: answers the draws counted at the pointer, the dismisses, and whether the moment is shown, and ends
//   the count. could-not-judge for nothing attached, for a moment built again or destroyed during the window, for a
//   moment not shown at the read, and for one dismissed during the window, even if shown again since.
// - detach-moment: ends the count, if one is attached; `perf`'s exit sends it on every path, so no wrapper outlives a
//   window.
// The moment is shown when it has a slot pointed at and its actors' root is visible (its _pointedSlot and
// _actors.root): a moment hidden at the leave, or never built, draws nothing at the pointer, so its count of 0 would
// say nothing. Its state outlives each Eval in globalThis.__resourcePulseMomentProbe.
//
// Answers {verdict: 'ok'|'could-not-judge', detail, isShown?, pointerDraws?, dismisses?, wasAttached?}. It never
// answers a count it did not take: a moment it cannot find, or one not shown, counts nothing and says so.

/**
 * Attaches to the moment, reads its draws at the pointer, or detaches, as one request asks.
 *
 * @param {string} request - 'attach-moment', 'read-moment' or 'detach-moment'.
 * @returns {object} The answer: {verdict, detail, isShown?, pointerDraws?, dismisses?, wasAttached?}.
 */
function resourcePulseMomentProbe(request) {
    const EXTENSION_UUID = 'resource-pulse@zvibaratz.github.io';
    const PROBE_STATE_KEY = '__resourcePulseMomentProbe';
    /** lib/constants.js COCKPIT_SYSTEM_CARD_ID: the monitor tile's card. */
    const SYSTEM_CARD_ID = 'system';
    /** The moment's methods the count wraps: its draw, the Sample's render that draws through it, and its hide. */
    const DRAW_METHOD_NAME = '_draw';
    const REFRESH_METHOD_NAME = 'refresh';
    const DISMISS_METHOD_NAME = 'dismiss';
    const WRAPPED_METHOD_NAMES = [DRAW_METHOD_NAME, REFRESH_METHOD_NAME, DISMISS_METHOD_NAME];

    globalThis[PROBE_STATE_KEY] ??= {attached: null};
    const probeState = globalThis[PROBE_STATE_KEY];
    const okAnswer = (detail, data = {}) => ({verdict: 'ok', detail, ...data});
    const couldNotJudge = (detail, data = {}) => ({verdict: 'could-not-judge', detail, ...data});

    /**
     * The monitor tile's moment as the shell holds it now, or what is missing on the way to it.
     *
     * @returns {{moment: object}|{missing: string}} The moment, or the first part not there.
     */
    function findMoment() {
        const extension = Main.extensionManager.lookup(EXTENSION_UUID)?.stateObj ?? null;
        if (extension === null)
            return {missing: "the extension's object (Main.extensionManager.lookup(uuid).stateObj)"};
        const monitorTile = extension._layer?._partsById?.get?.(SYSTEM_CARD_ID) ?? null;
        if (monitorTile === null)
            return {missing: `the cockpit layer's monitor tile (_layer._partsById.get('${SYSTEM_CARD_ID}'))`};
        const moment = monitorTile._plotMoment ?? null;
        const hasMethods = WRAPPED_METHOD_NAMES.every(methodName => typeof moment?.[methodName] === 'function');
        if (!hasMethods)
            return {missing: `the monitor tile's moment (_plotMoment, with ${WRAPPED_METHOD_NAMES.join(', ')})`};
        return {moment};
    }

    /**
     * @param {object} moment - The moment.
     * @returns {boolean} Whether it shows: a slot pointed at, and its actors' root visible.
     */
    function isMomentShown(moment) {
        return moment._isDestroyed !== true && moment._pointedSlot !== null && moment._pointedSlot !== undefined &&
            moment._actors?.root?.visible === true;
    }

    /**
     * @param {object} moment - The moment.
     * @returns {string} Its slot pointed at, as a reader is told it.
     */
    function slotWords(moment) {
        const rootWords = moment._actors?.root?.visible ? 'visible' : 'hidden';
        return `slot ${moment._pointedSlot ?? 'none'}, its root ${rootWords}`;
    }

    /**
     * Ends the count attached, if any: deletes the wrappers it put on the moment (only its own, should another have
     * replaced one), and forgets it.
     *
     * @returns {boolean} Whether one was attached.
     */
    function endCount() {
        const attached = probeState.attached;
        if (attached === null)
            return false;
        probeState.attached = null;
        const {moment, wrappersByMethodName} = attached;
        for (const [methodName, wrapper] of Object.entries(wrappersByMethodName)) {
            if (moment[methodName] === wrapper)
                delete moment[methodName];
        }
        return true;
    }

    /**
     * The wrappers of one count, each calling the class's method: refresh's marks the draws inside it as a Sample's,
     * _draw's counts the others, and dismiss's counts every dismiss.
     *
     * @param {object} moment - The moment, its methods still its class's.
     * @param {object} attached - The count: pointerDraws, dismisses and refreshDepth, changed as the wrappers run.
     * @returns {Object<string, Function>} Each wrapper by the name of the method it wraps.
     */
    function countingWrappers(moment, attached) {
        const classDraw = moment[DRAW_METHOD_NAME];
        const classRefresh = moment[REFRESH_METHOD_NAME];
        const classDismiss = moment[DISMISS_METHOD_NAME];
        return {
            [REFRESH_METHOD_NAME](...refreshArguments) {
                attached.refreshDepth += 1;
                try {
                    return classRefresh.apply(this, refreshArguments);
                } finally {
                    attached.refreshDepth -= 1;
                }
            },
            [DRAW_METHOD_NAME](...drawArguments) {
                if (attached.refreshDepth === 0)
                    attached.pointerDraws += 1;
                return classDraw.apply(this, drawArguments);
            },
            [DISMISS_METHOD_NAME](...dismissArguments) {
                attached.dismisses += 1;
                return classDismiss.apply(this, dismissArguments);
            },
        };
    }

    /**
     * attach-moment: wraps the moment's draw, refresh and dismiss, and counts its draws at the pointer and its
     * dismisses from zero.
     *
     * @returns {object} The answer, with isShown.
     */
    function attach() {
        endCount();
        const found = findMoment();
        if (!found.moment)
            return couldNotJudge(`cannot count the moment's draws: no ${found.missing}`, {isShown: false});
        const {moment} = found;
        if (!isMomentShown(moment)) {
            return couldNotJudge(`the moment is not shown at the attach (${slotWords(moment)}), so its draws at the ` +
                'pointer would say nothing', {isShown: false});
        }
        const ownMethodNames = WRAPPED_METHOD_NAMES.filter(methodName =>
            Object.prototype.hasOwnProperty.call(moment, methodName));
        if (ownMethodNames.length > 0) {
            return couldNotJudge(`the moment's ${ownMethodNames.join(' and ')} is already its own, not its class's: ` +
                'another count is attached', {isShown: true});
        }
        const attached = {moment, pointerDraws: 0, dismisses: 0, refreshDepth: 0, wrappersByMethodName: null};
        attached.wrappersByMethodName = countingWrappers(moment, attached);
        Object.assign(moment, attached.wrappersByMethodName);
        probeState.attached = attached;
        return okAnswer(`counting the moment's draws at the pointer from ${slotWords(moment)}`, {isShown: true});
    }

    /**
     * read-moment: the draws counted at the pointer and the dismisses since the attach, which it ends.
     *
     * @returns {object} The answer, with isShown, pointerDraws and dismisses.
     */
    function read() {
        const attached = probeState.attached;
        if (attached === null)
            return couldNotJudge('nothing is attached: attach-moment comes before read-moment');
        const found = findMoment();
        const isSameMoment = found.moment === attached.moment && attached.moment._isDestroyed !== true;
        const isShown = isSameMoment && isMomentShown(attached.moment);
        const {pointerDraws, dismisses} = attached;
        const shownWords = slotWords(attached.moment);
        endCount();
        if (!isSameMoment) {
            return couldNotJudge('the moment counted from is gone (built again or destroyed during the window), so ' +
                'its draws are void', {isShown});
        }
        const countData = {isShown, pointerDraws, dismisses};
        if (!isShown) {
            return couldNotJudge(`the moment is not shown at the read (${shownWords}), so its ${pointerDraws} draws ` +
                'at the pointer do not show what it did with the pointer on the plot', countData);
        }
        if (dismisses > 0) {
            return couldNotJudge(`the moment was dismissed ${dismisses} times during the window, so its ` +
                `${pointerDraws} draws at the pointer may hold a slot drawn again as it showed again`, countData);
        }
        return okAnswer(`the moment drew ${pointerDraws} times at the pointer, outside a Sample's refresh, and was ` +
            'never dismissed', countData);
    }

    switch (request) {
    case 'attach-moment':
        return attach();
    case 'read-moment':
        return read();
    case 'detach-moment': {
        const wasAttached = endCount();
        return okAnswer(wasAttached ? "stopped counting the moment's draws" : 'nothing was attached', {wasAttached});
    }
    default:
        return couldNotJudge(`unknown request '${request}': attach-moment, read-moment or detach-moment`);
    }
}
