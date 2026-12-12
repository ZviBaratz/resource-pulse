// Test tooling for scripts/resource-pulse-nested.sh `pointer` (and `check cockpit`, which moves and clicks through it),
// never loaded by the extension. The harness sends this file's text to the NESTED shell's Eval, followed by one call of
// resourcePulseNestedPointer('<request>', <options as JSON>), and reads the JSON of its answer. Under plain gjs the
// same text runs against a fake shell, with rows (gnome-shell/tests/cockpitCheck.test.js).
//
// It drives a Clutter virtual pointer device of the nested shell's own seat
// (global.stage.context.get_backend().get_default_seat().create_virtual_device(POINTER_DEVICE)), made once and kept
// for the life of the nested shell in globalThis.__resourcePulseNestedPointer, at logical (stage) coordinates. The seat
// is the Clutter backend's: GNOME Shell 50's global.backend (a Meta.Backend) has no get_default_seat, measured in a
// nested run, where that route made no pointer at all. The events it sends are
// queued; the shell handles them after this Eval returns, so a move is confirmed by a later `at`, never by itself.
//
// Requests: 'move' {x, y}; 'click' {x, y, clickCount} (a move, then clickCount presses and releases of the primary
// button, sent together, so the shell sees them before it answers anything they start); 'at' {x, y} (the pointer is
// there, to a pixel); 'sweep' {x, y, stepPx, stepCount, stepIntervalMs, direction} (from (x, y), where the pointer
// already is, stepPx to the right or down, as direction says ('right' or 'down'), every stepIntervalMs, stepCount
// times, on a timer of the shell's main loop, so the steps go on after this Eval returns: perf --pointer's sweeps, of
// the CPU plot and of its control's column off the cockpit, which no Eval may interrupt); 'sweep-read' (how many
// steps the last sweep made, whether it made them all, and how long after the sweep began its last step came, by the
// shell's monotonic clock). A move, a click or a new sweep ends a sweep still running. Answers {verdict:
// 'ok'|'bad'|'could-not-judge', detail, x?, y?, stepCount?, endX?, endY?, stepsMade?, isDone?,
// lastStepAfterStartMs?}: could-not-judge for a point off the stage (a sweep's start or its last point), a click count
// that is not 1 or 2, a sweep's step that is not a positive number, its count or interval not a positive whole number
// or its direction neither right nor down, sweep-read before any sweep, or a seat that makes no virtual pointer.

/**
 * Moves the nested shell's virtual pointer, clicks with it, sweeps it to the right or down, or says where the pointer
 * is or how far its sweep went.
 *
 * @param {string} request - 'move', 'click', 'at', 'sweep' or 'sweep-read'.
 * @param {{x: number, y: number, clickCount?: number, stepPx?: number, stepCount?: number,
 *     stepIntervalMs?: number, direction?: string}} [options] - The point, in stage pixels, the clicks, and a sweep's
 *     steps.
 * @returns {object} The answer: {verdict, detail, x?, y?, stepCount?, endX?, endY?, stepsMade?, isDone?,
 *     lastStepAfterStartMs?}.
 */
function resourcePulseNestedPointer(request, options = {}) {
    const POINTER_STATE_KEY = '__resourcePulseNestedPointer';
    const POSITION_TOLERANCE_PX = 1;
    const MAX_CLICK_COUNT = 2;
    const USEC_PER_MS = 1000;
    /** The ways a sweep may go: how far a step moves the pointer along x and along y, per pixel of the step. */
    const SWEEP_DIRECTIONS = Object.freeze({
        right: Object.freeze({xPerStepPx: 1, yPerStepPx: 0}),
        down: Object.freeze({xPerStepPx: 0, yPerStepPx: 1}),
    });
    const Clutter = imports.gi.Clutter;

    globalThis[POINTER_STATE_KEY] ??= {virtualPointer: null, sweep: null};
    const pointerState = globalThis[POINTER_STATE_KEY];
    const okAnswer = (detail, data = {}) => ({verdict: 'ok', detail, ...data});
    const couldNotJudge = detail => ({verdict: 'could-not-judge', detail});

    /**
     * @returns {object|null} The seat of the stage's Clutter backend, or null when there is none to read.
     */
    function clutterBackendSeat() {
        return global.stage?.context?.get_backend?.()?.get_default_seat?.() ?? null;
    }

    /**
     * @returns {object|null} The virtual pointer device, made on first use; null when the seat makes none.
     */
    function virtualPointer() {
        if (pointerState.virtualPointer === null) {
            const seat = clutterBackendSeat();
            pointerState.virtualPointer =
                seat?.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE) ?? null;
        }
        return pointerState.virtualPointer;
    }

    /**
     * @param {{x: number, y: number}} point - A point.
     * @returns {string|null} Why it is not a point on the stage, or null when it is.
     */
    function offStageReason({x, y}) {
        const isOnStage = Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 &&
            x < global.stage.width && y < global.stage.height;
        return isOnStage ? null : `(${x}, ${y}) is not a point of the ${global.stage.width}x${global.stage.height} stage`;
    }

    /**
     * Ends the sweep still running, if any: removes its timer, so it makes no further step.
     *
     * @returns {void}
     */
    function endRunningSweep() {
        const sweepSourceId = pointerState.sweep?.sourceId ?? null;
        if (sweepSourceId === null)
            return;
        GLib.source_remove(sweepSourceId);
        pointerState.sweep.sourceId = null;
    }

    /**
     * @param {{stepPx: number, stepCount: number, stepIntervalMs: number, direction: string}} steps - A sweep's steps.
     * @returns {string|null} Why they are not a sweep's, or null when they are.
     */
    function badStepsReason({stepPx, stepCount, stepIntervalMs, direction}) {
        if (typeof direction !== 'string' || !Object.hasOwn(SWEEP_DIRECTIONS, direction))
            return `a sweep goes ${Object.keys(SWEEP_DIRECTIONS).join(' or ')}, got ${direction}`;
        if (!Number.isFinite(stepPx) || stepPx <= 0)
            return `a sweep's step is a positive number of pixels, got ${stepPx}`;
        if (!Number.isInteger(stepCount) || stepCount < 1)
            return `a sweep's step count is a positive whole number, got ${stepCount}`;
        if (!Number.isInteger(stepIntervalMs) || stepIntervalMs < 1)
            return `a sweep's step interval is a positive whole number of ms, got ${stepIntervalMs}`;
        return null;
    }

    /**
     * Starts a sweep: from the start point, where the pointer already is, one step of stepPx to the right or down
     * every stepIntervalMs, on a timer of the shell's main loop that ends itself after stepCount steps (or at a step
     * that throws, which it keeps as the sweep's failure). The sweep is kept for sweep-read, with the monotonic time
     * it began at and that of its last step.
     *
     * @param {{x: number, y: number}} start - Where the pointer is as the sweep starts.
     * @param {{stepPx: number, stepCount: number, stepIntervalMs: number, direction: string}} steps - Its steps.
     * @returns {object} The answer, with the step count and the last step's point.
     */
    function startSweep({x, y}, steps) {
        const {stepPx, stepCount, stepIntervalMs, direction} = steps;
        const badSteps = badStepsReason(steps);
        if (badSteps !== null)
            return couldNotJudge(badSteps);
        const {xPerStepPx, yPerStepPx} = SWEEP_DIRECTIONS[direction];
        const pointAfterSteps = stepsTaken => ({
            x: x + xPerStepPx * stepPx * stepsTaken, y: y + yPerStepPx * stepPx * stepsTaken,
        });
        const endPoint = pointAfterSteps(stepCount);
        const offStage = offStageReason({x, y}) ?? offStageReason(endPoint);
        if (offStage !== null)
            return couldNotJudge(offStage);
        const device = virtualPointer();
        if (device === null)
            return couldNotJudge("the nested shell's seat made no virtual pointer");
        const sweep = {
            sourceId: null, stepsMade: 0, stepCount, isDone: false, failure: null,
            startUsec: GLib.get_monotonic_time(), lastStepUsec: null,
        };
        sweep.sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, stepIntervalMs, () => {
            const stepPoint = pointAfterSteps(sweep.stepsMade + 1);
            const stepUsec = GLib.get_monotonic_time();
            try {
                device.notify_absolute_motion(stepUsec, stepPoint.x, stepPoint.y);
            } catch (error) {
                sweep.failure = `step ${sweep.stepsMade + 1} of the sweep threw: ${error.message}`;
                sweep.sourceId = null;
                return GLib.SOURCE_REMOVE;
            }
            sweep.stepsMade += 1;
            sweep.lastStepUsec = stepUsec;
            if (sweep.stepsMade < stepCount)
                return GLib.SOURCE_CONTINUE;
            sweep.isDone = true;
            sweep.sourceId = null;
            return GLib.SOURCE_REMOVE;
        });
        pointerState.sweep = sweep;
        const stepsText = `${stepCount} steps of ${stepPx} px ${direction}, one every ${stepIntervalMs} ms`;
        const pathText = `from (${x}, ${y}) to (${endPoint.x}, ${endPoint.y})`;
        return okAnswer(`started a sweep ${pathText}: ${stepsText}`,
            {stepCount, endX: endPoint.x, endY: endPoint.y});
    }

    /**
     * @returns {object} sweep-read's answer: how many steps the last sweep made, of how many, whether it is done, and
     *     how many ms after it began its last step came (rounded up; null before its first).
     */
    function readSweep() {
        // A shell whose pointer state an earlier version of this file made holds no sweep key at all.
        const sweep = pointerState.sweep ?? null;
        if (sweep === null)
            return couldNotJudge('no sweep has started');
        if (sweep.failure !== null)
            return couldNotJudge(sweep.failure);
        const {stepsMade, stepCount, isDone} = sweep;
        const lastStepAfterStartMs = sweep.lastStepUsec === null
            ? null : Math.ceil((sweep.lastStepUsec - sweep.startUsec) / USEC_PER_MS);
        const doneText = isDone ? '' : ', and is not done';
        const lastStepText =
            lastStepAfterStartMs === null ? '' : `, the last ${lastStepAfterStartMs} ms after it began`;
        return okAnswer(`the sweep made ${stepsMade} of its ${stepCount} steps${lastStepText}${doneText}`,
            {stepsMade, stepCount, isDone, lastStepAfterStartMs});
    }

    /**
     * Sends a move, then the clicks, to the virtual pointer.
     *
     * @param {{x: number, y: number}} point - Where to.
     * @param {number} clickCount - How many primary clicks after the move (0 for none).
     * @returns {object} The answer.
     */
    function moveAndClick({x, y}, clickCount) {
        const offStage = offStageReason({x, y});
        if (offStage !== null)
            return couldNotJudge(offStage);
        const device = virtualPointer();
        if (device === null)
            return couldNotJudge("the nested shell's seat made no virtual pointer");
        device.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
        for (let clickIndex = 0; clickIndex < clickCount; clickIndex++) {
            device.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
            device.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        }
        const clickText = clickCount === 0 ? '' : `, then ${clickCount} click(s)`;
        return okAnswer(`sent a move to (${x}, ${y})${clickText}`, {x, y});
    }

    /**
     * @param {{x: number, y: number}} point - Where the pointer should be.
     * @returns {object} at's answer, with where it is.
     */
    function judgePointerAt({x, y}) {
        const [pointerX, pointerY] = global.get_pointer();
        const isThere = Math.abs(pointerX - x) <= POSITION_TOLERANCE_PX && Math.abs(pointerY - y) <= POSITION_TOLERANCE_PX;
        if (!isThere)
            return {verdict: 'bad', detail: `the pointer is at (${pointerX}, ${pointerY}), not (${x}, ${y})`};
        return okAnswer(`the pointer is at (${pointerX}, ${pointerY})`, {x: pointerX, y: pointerY});
    }

    const point = {x: options?.x, y: options?.y};
    switch (request) {
    case 'move':
        endRunningSweep();
        return moveAndClick(point, 0);
    case 'click': {
        endRunningSweep();
        const clickCount = options?.clickCount ?? 1;
        if (!Number.isInteger(clickCount) || clickCount < 1 || clickCount > MAX_CLICK_COUNT)
            return couldNotJudge(`a click count is 1 to ${MAX_CLICK_COUNT}, got ${clickCount}`);
        return moveAndClick(point, clickCount);
    }
    case 'at':
        return judgePointerAt(point);
    case 'sweep':
        endRunningSweep();
        return startSweep(point, {
            stepPx: options?.stepPx, stepCount: options?.stepCount, stepIntervalMs: options?.stepIntervalMs,
            direction: options?.direction,
        });
    case 'sweep-read':
        return readSweep();
    default:
        return couldNotJudge(`unknown request '${request}': move, click, at, sweep or sweep-read`);
    }
}
