// Test tooling for scripts/resource-pulse-more-menu-check.sh, never loaded by the extension: its requests on the menu
// of a "+N more" line. The check sends cockpit-check-tools.js's text (the verdicts, the errors, the readers of the
// extension's parts), then this file's, then one call of resourcePulseMoreMenuCheck('<request>', <options as JSON>),
// all in one Eval of the NESTED shell, and reads the JSON of its answer. Under plain gjs the same texts run over a
// stand-in shell, with rows (scripts/test-resource-pulse-more-menu-check.sh).
//
// Verdicts are the tools file's: 'ok'; 'bad', the extension did something else; 'pending', not there yet, so the check
// asks again; 'could-not-judge', what the step needs is not there to act on or to read.
//
// A place is one "+N more" line: {kind: 'sessions', group: <group key>}, a group of the Sessions tile, or
// {kind: 'connections'}, the Connections tile's, in the form it shows now (a list or one line).
//
// Requests (options in braces):
//   start-state                  the windows, the overview, the stage, whether a menu is open and what is grabbed
//   leave-overview               hides the overview
//   places                       every "+N more" line on screen, with its count, and Connections' form
//   line-point {place,           the middle of the line; with avoidsMenu, a point of the line the open menu leaves
//     avoidsMenu?}               clear
//   line-rect {place}            the line's rectangle and count, on screen or not
//   away-point                   a point of the work area off every part of the cockpit and off the open menu
//   menu-open {place,            the place's menu is open, lists what its line stands for, is on screen and holds the
//     mountLabels?}              shell's grab; pending while none is open, or while it has no place or is not shown
//   menu-closed                  no menu is open and the grab was given back; pending while one is open
//   menu-reading {place}         the open menu's place and scroll and its line's, for the record: judges nothing
//   menu-side {place}            the open menu stands on the side of its line with room for it, inside the work area
//   sequence {steps, place?}     starts a timed sequence of pointer, key and read steps (startSequence)
//   sequence-read                its steps, with the times they ran; pending while it runs
//   hover-at {x, y}              the part of the layer under the point shows the hover; pending while it does not
//   shown-mounts {mountLabels}   the mounts Connections names, in its order
//   session-row-point            the middle of the first session row shown
//
// Every answer but a refusal also says whether a menu is open and, where none is, whether the line of the last one is
// gone (isOpen, isItsLineGone): the check holds each against the answer before it. sequence-read says it once every
// step ran, of the moment before the first press or Esc; for a sequence with neither it does not.
//
// The pointer and the keyboard are virtual devices of the nested seat. A press or a release over an open menu is
// refused, so no row of a menu is ever activated.

/**
 * Answers one request of the "+N more" menu's check.
 *
 * @param {string} request - The request.
 * @param {object} [options] - Its options.
 * @returns {object} The answer: {verdict, detail, ...data}.
 */
function resourcePulseMoreMenuCheck(request, options = {}) {
    const Clutter = imports.gi.Clutter;
    const St = imports.gi.St;
    const Shell = imports.gi.Shell;

    const MENU_CHECK_STATE_KEY = '__resourcePulseMoreMenuCheck';
    // pointer.js's own key and shape: one virtual pointer for the whole nested shell, whichever file made it.
    const NESTED_POINTER_STATE_KEY = '__resourcePulseNestedPointer';
    const CONNECTIONS_CARD_ID = 'connections';
    const CONNECTIONS_LINE_FORM = 'line';
    const MENU_NAME_STYLE_CLASS = 'rp-more-menu-name';
    const MORE_LINE_PATTERN = /^\+(\d+) more$/;
    const USEC_PER_MS = 1000;
    /** A rectangle may stand out of another by this much, for rounding, and still be inside it. */
    const INSIDE_TOLERANCE_PX = 1;
    /** How far in from the work area's edges a click away from the cockpit and the menu is tried. */
    const AWAY_POINT_INSET_PX = 8;
    /** How far in from a line's ends a press is tried where the open menu covers its middle. */
    const LINE_END_INSET_PX = 2;
    const SHOT_PADDING_PX = 24;
    /** The longest a sequence may be planned to run. */
    const MOST_SEQUENCE_MS = 10000;

    globalThis[MENU_CHECK_STATE_KEY] ??= {virtualKeyboard: null, sequence: null, menuLine: null};
    globalThis[NESTED_POINTER_STATE_KEY] ??= {virtualPointer: null, sweep: null};
    const menuCheckState = globalThis[MENU_CHECK_STATE_KEY];
    const pointerState = globalThis[NESTED_POINTER_STATE_KEY];

    /**
     * @param {string} detail - Why the step cannot be judged.
     * @throws {CouldNotJudgeError} Always.
     */
    function refuseToJudge(detail) {
        throw new CouldNotJudgeError(detail);
    }

    /** @returns {{x: number, y: number}} The middle of a rectangle, in whole pixels. */
    const middleOf = rect => ({x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2)});

    /** @returns {object} The cockpit layer drawn now. */
    const layerNow = () => cockpitLayer(extensionObject());

    /** @returns {boolean} Whether one rectangle is inside another, to INSIDE_TOLERANCE_PX. */
    const isInside = (inner, outer) => inner.x >= outer.x - INSIDE_TOLERANCE_PX &&
        inner.y >= outer.y - INSIDE_TOLERANCE_PX &&
        inner.x + inner.width <= outer.x + outer.width + INSIDE_TOLERANCE_PX &&
        inner.y + inner.height <= outer.y + outer.height + INSIDE_TOLERANCE_PX;

    /** @returns {boolean} Whether a point is on a rectangle. */
    const containsPoint = (rect, {x, y}) => x >= rect.x && x < rect.x + rect.width && y >= rect.y &&
        y < rect.y + rect.height;

    /** @returns {object} The seat of the stage's Clutter backend, whose virtual devices the sequences drive. */
    function clutterSeat() {
        return global.stage?.context?.get_backend?.()?.get_default_seat?.() ??
            refuseToJudge('the stage has no Clutter seat');
    }

    /** @returns {object} The nested shell's virtual pointer, made on first use. */
    function virtualPointer() {
        pointerState.virtualPointer ??= clutterSeat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        return pointerState.virtualPointer ?? refuseToJudge('the seat makes no virtual pointer');
    }

    /** @returns {object} The nested shell's virtual keyboard, made on first use. */
    function virtualKeyboard() {
        menuCheckState.virtualKeyboard ??= clutterSeat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        return menuCheckState.virtualKeyboard ?? refuseToJudge('the seat makes no virtual keyboard');
    }

    /** @returns {object|null} The shell's menu the layer has open now, or null. */
    function openMenuNow() {
        const moreMenu = readField(layerNow(), '_moreMenu', "the layer's \"+N more\" menu");
        if (moreMenu === null)
            throw new MissingPartError('the layer holds no "+N more" menu');
        return readField(moreMenu, '_menu', 'the menu open');
    }

    /** @returns {object} The Connections tile. */
    const connectionsTile = () => layerTile(layerNow(), CONNECTIONS_CARD_ID);

    /** @returns {string} The form the Connections tile shows now. */
    const connectionsFormNow = () => readField(connectionsTile(), '_form', "Connections' form");

    /** @returns {object} The Sessions tile's columns. */
    const sessionsColumns = () => readField(layerTile(layerNow(), SESSIONS_CARD_ID), '_columns',
        "the Sessions tile's columns");

    /**
     * The line of a place.
     *
     * @param {object} place - The place.
     * @returns {{actor: object, hoverRow: object, text: string, hiddenCount: number}} Its actor, its hover row, its
     *     text and the count the text says (0 for no such text).
     */
    function lineOf(place) {
        let hoverRow, textLabel;
        if (place.kind === 'sessions') {
            // A group's line is a box (its hover row's actor) holding its label.
            const slotsByGroup = readField(sessionsColumns(), '_moreSlotByState', 'the groups\' "+N more" lines');
            const slot = slotsByGroup[place.group] ?? refuseToJudge(`no "+N more" line for ${place.group}`);
            hoverRow = readField(slot, 'hoverRow', `the ${place.group} line's hover row`);
            textLabel = readField(slot, 'label', `the ${place.group} line's label`);
        } else if (place.kind === 'connections') {
            // A form's "+N more" is its label, which is its hover row's actor.
            const form = connectionsFormNow();
            const rowField = form === CONNECTIONS_LINE_FORM ? '_lineMoreRow' : '_listMoreRow';
            hoverRow = readField(connectionsTile(), rowField, `the ${form}'s "+N more"`);
            textLabel = hoverRow.actor;
        } else {
            refuseToJudge(`unknown place ${JSON.stringify(place)}`);
        }
        const text = textLabel.text ?? '';
        const countMatch = MORE_LINE_PATTERN.exec(text);
        return {actor: hoverRow.actor, hoverRow, text, hiddenCount: countMatch === null ? 0 : Number(countMatch[1])};
    }

    /** @returns {string} A place, in words. */
    function placeWords(place) {
        return place.kind === 'sessions' ? `Sessions' ${place.group} "+N more"`
            : `Connections' ${connectionsFormNow()} "+N more"`;
    }

    /** @returns {boolean} Whether an actor is on screen and drawn: mapped, not wholly transparent, and of some size. */
    function isActorShown(actor) {
        const rect = stageRect(actor);
        return actor.mapped && actor.opacity > 0 && rect.width > 0 && rect.height > 0;
    }

    /** @returns {string} What isActorShown reads of an actor, in words. */
    const shownWords = actor =>
        `mapped ${actor.mapped}, opacity ${actor.opacity}, at ${describeRect(stageRect(actor))}`;

    /**
     * A line the pointer can reach.
     *
     * @param {object} place - Its place.
     * @returns {object} What lineOf gives, with its rectangle on the stage.
     * @throws {MissingPartError} When it is not on screen, stands for nothing or takes no click.
     */
    function reachableLine(place) {
        const line = lineOf(place);
        if (!isActorShown(line.actor))
            throw new MissingPartError(`${placeWords(place)} is not on screen`);
        if (line.hiddenCount === 0)
            throw new MissingPartError(`${placeWords(place)} stands for nothing: '${line.text}'`);
        if (line.hoverRow.rowAction === null)
            throw new MissingPartError(`${placeWords(place)} takes no click`);
        return {...line, rect: stageRect(line.actor)};
    }

    /** @returns {{names: Array<string|null>, activatableCount: number}} Its rows' names; how many take a click. */
    function menuRows(shellMenu) {
        const rows = shellMenu._getMenuItems();
        const names = rows.map(row => row.get_children()
            .find(child => child.has_style_class_name?.(MENU_NAME_STYLE_CLASS))?.text ?? null);
        return {names, activatableCount: rows.filter(row => row.reactive).length};
    }

    /** @returns {string[]} The mounts the Connections tile names on screen, in its order. */
    function mountNamesShown() {
        const form = connectionsFormNow();
        const slotsField = form === CONNECTIONS_LINE_FORM ? '_lineMountSlots' : '_listMountSlots';
        return listField(connectionsTile(), slotsField, `the ${form}'s mounts`)
            .filter(({hoverRow: {actor}}) => actor.visible && actor.mapped && actor.opacity > 0)
            .map(slot => slot.nameLabel.text);
    }

    /**
     * What a line stands for, read off its tile and the data served, never off the menu: a group's sessions past those
     * its tile lists, in order; the mounts served (options.mountLabels) less those the tile names, in any order.
     *
     * @param {object} place - The line's place.
     * @returns {{names: string[], isOrdered: boolean}} The names its menu must list, and whether in that order.
     */
    function expectedHiddenNames(place) {
        if (place.kind === 'sessions') {
            const rowsByGroup = readField(sessionsColumns(), '_rowsByState', "the Sessions tile's groups");
            const shownIds = new Set(sessionRowsOf(extensionObject(), LAYER_SURFACE)
                .filter(row => row.actor.visible && row.actor.mapped).map(row => row.sessionId));
            const hiddenRows = (rowsByGroup?.[place.group] ?? []).filter(row => !shownIds.has(row.id));
            return {names: hiddenRows.map(row => row.name), isOrdered: true};
        }
        const remainingNames = [...(options.mountLabels ?? refuseToJudge('no mount labels given'))];
        for (const shownName of mountNamesShown()) {
            const shownIndex = remainingNames.indexOf(shownName);
            if (shownIndex >= 0)
                remainingNames.splice(shownIndex, 1);
        }
        return {names: remainingNames, isOrdered: false};
    }

    /** @returns {{modalCount: number, grabActor: string|null, isNormalMode: boolean}} What the shell has grabbed. */
    function grabState() {
        if (typeof Main.modalCount !== 'number' || typeof global.stage.get_grab_actor !== 'function')
            refuseToJudge('this shell shows neither its modal count nor its stage grab');
        const grabActor = global.stage.get_grab_actor();
        return {
            modalCount: Main.modalCount, grabActor: grabActor === null ? null : String(grabActor),
            isNormalMode: Main.actionMode === Shell.ActionMode.NORMAL,
        };
    }

    /** @returns {string[]} What is still grabbed with no menu open; empty when the grab was given back. */
    function grabFaults() {
        const {modalCount, grabActor, isNormalMode} = grabState();
        const faults = [];
        if (modalCount !== 0)
            faults.push(`the shell is still modal (${modalCount})`);
        if (grabActor !== null)
            faults.push(`the stage is still grabbed by ${grabActor}`);
        if (!isNormalMode)
            faults.push(`the action mode is ${Main.actionMode}, not normal`);
        return faults;
    }

    /** @returns {{value: number, upper: number, pageSize: number}|null} The menu's scrolled view's; null with none. */
    function scrollStateOf(shellMenu) {
        const scrollView = shellMenu.actor.bin?.get_child?.();
        const adjustment = scrollView?.vadjustment ?? scrollView?.get_vadjustment?.() ?? null;
        if (!(scrollView instanceof St.ScrollView) || adjustment === null)
            return null;
        return {value: adjustment.value, upper: adjustment.upper, pageSize: adjustment.page_size};
    }

    /** @returns {{x: number, y: number, width: number, height: number}} The work area. */
    function workAreaRect() {
        const {x, y, width, height} = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX);
        return {x, y, width, height};
    }

    /** @returns {{x: number, y: number, width: number, height: number}} The monitor. */
    function monitorRect() {
        const {x, y, width, height} = Main.layoutManager.monitors[ONLY_MONITOR_INDEX];
        return {x, y, width, height};
    }

    /** @returns {string} The area of a screenshot of the rectangles, with a margin, as "x y width height". */
    function shotBoxAround(rects) {
        const left = Math.max(0, Math.floor(Math.min(...rects.map(rect => rect.x)) - SHOT_PADDING_PX));
        const top = Math.max(0, Math.floor(Math.min(...rects.map(rect => rect.y)) - SHOT_PADDING_PX));
        const rightmost = Math.max(...rects.map(rect => rect.x + rect.width));
        const lowest = Math.max(...rects.map(rect => rect.y + rect.height));
        const right = Math.min(global.stage.width, Math.ceil(rightmost + SHOT_PADDING_PX));
        const bottom = Math.min(global.stage.height, Math.ceil(lowest + SHOT_PADDING_PX));
        return `${left} ${top} ${right - left} ${bottom - top}`;
    }

    /**
     * A point of the work area off every part of the cockpit and off the open menu: for a click away, and for a release
     * that must not land on the menu.
     *
     * @returns {{x: number, y: number}|null} The point; null when each of the work area's corners is taken.
     */
    function awayPoint() {
        const area = workAreaRect();
        const avoidedRects = [...layerParts(layerNow()).values()].map(actor => stageRect(actor));
        const shellMenu = openMenuNow();
        if (shellMenu !== null)
            avoidedRects.push(stageRect(shellMenu.actor));
        const left = area.x + AWAY_POINT_INSET_PX;
        const right = area.x + area.width - AWAY_POINT_INSET_PX;
        const top = area.y + AWAY_POINT_INSET_PX;
        const bottom = area.y + area.height - AWAY_POINT_INSET_PX;
        const corners = [{x: left, y: bottom}, {x: right, y: bottom}, {x: left, y: top}, {x: right, y: top}];
        return corners.find(corner => !avoidedRects.some(rect => containsPoint(rect, corner))) ?? null;
    }

    /**
     * The points a press or a release made now could land on: the pointer the shell has, and the point the sequence
     * last moved it to, as a move and a press can run in one pass of the main loop.
     *
     * @param {object} sequence - The sequence.
     * @returns {Array<{x: number, y: number}>} One or two points.
     */
    function landingPoints(sequence) {
        const [x, y] = global.get_pointer();
        return sequence.pointerAt === null ? [{x, y}] : [{x, y}, sequence.pointerAt];
    }

    /**
     * Where a press or a release would land over the open menu. There it would activate one of its rows (a row
     * activates on its release), which focuses a session or opens Files.
     *
     * @param {object} sequence - The sequence.
     * @returns {{x: number, y: number, menuRect: object}|null} The point and the menu's rectangle; null when neither
     *     point is over a menu.
     */
    function pointOverOpenMenu(sequence) {
        const shellMenu = openMenuNow();
        if (shellMenu === null)
            return null;
        const menuRect = stageRect(shellMenu.actor);
        const pointOverMenu = landingPoints(sequence).find(point => containsPoint(menuRect, point));
        return pointOverMenu === undefined ? null : {...pointOverMenu, menuRect};
    }

    /** @returns {string} Why an act over the open menu is refused. */
    const overMenuWords = ({x, y, menuRect}) =>
        `at (${x}, ${y}): it is over the open menu ${describeRect(menuRect)}, where it could activate a row`;

    /**
     * Releases the button a sequence holds down at a point off the menu and the cockpit, so it is not left down when
     * its own release is refused.
     *
     * @param {number} nowUsec - The shell's monotonic time.
     * @param {object} sequence - The sequence.
     * @returns {string} What it did, in words.
     */
    function releaseOffMenu(nowUsec, sequence) {
        const point = awayPoint();
        if (point === null)
            return 'no point off the menu and the cockpit, so the button stays down';
        virtualPointer().notify_absolute_motion(nowUsec, point.x, point.y);
        virtualPointer().notify_button(nowUsec, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        sequence.pointerAt = point;
        sequence.isButtonDown = false;
        return `released at (${point.x}, ${point.y}) instead`;
    }

    /**
     * Where a press is about to land, as the shell picks it: the reactive actor under each of the sequence's landing
     * points. It lands on the place's line when each is the line or inside it. A press beside the line closes an open
     * menu just the same, as a click elsewhere, and the extension keeps nothing of a press that closes its menu, so
     * only this tells the two apart.
     *
     * @param {object} place - The sequence's place.
     * @param {object} sequence - The sequence.
     * @returns {{isOnLine: boolean, pickedActor: string, x: number, y: number}} Whether it lands on the line, and what
     *     the shell picks at its pointer.
     */
    function pressLanding(place, sequence) {
        const line = lineOf(place);
        const points = landingPoints(sequence);
        const pickedActors = points.map(({x, y}) => global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y));
        const isOnLine = pickedActors.every(actor => actor !== null &&
            (actor === line.actor || line.actor.contains(actor)));
        return {isOnLine, pickedActor: String(pickedActors[0]), ...points[0]};
    }

    /** Presses the primary button, refused over the open menu; with the sequence's place, notes where it lands. */
    function press(nowUsec, sequence, doneStep) {
        const pointOverMenu = pointOverOpenMenu(sequence);
        if (pointOverMenu !== null)
            refuseToJudge(`refused a press ${overMenuWords(pointOverMenu)}`);
        if (sequence.place !== null)
            doneStep.landing = pressLanding(sequence.place, sequence);
        virtualPointer().notify_button(nowUsec, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        sequence.isButtonDown = true;
    }

    /** Releases the primary button; over the open menu, or where that cannot be read, off the menu instead. */
    function release(nowUsec, sequence) {
        let refusal = null;
        try {
            const pointOverMenu = pointOverOpenMenu(sequence);
            if (pointOverMenu !== null)
                refusal = `refused a release ${overMenuWords(pointOverMenu)}`;
        } catch (error) {
            refusal = `the menu could not be read before a release (${error.message})`;
        }
        if (refusal !== null)
            refuseToJudge(`${refusal}; ${releaseOffMenu(nowUsec, sequence)}`);
        virtualPointer().notify_button(nowUsec, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        sequence.isButtonDown = false;
    }

    /** The steps that can change a menu: a release ends the press before it. */
    const MENU_INPUT_ACTS = ['press', 'escape'];

    /** What each kind of step does, given the time, the step, its sequence and the record kept of it. */
    const SEQUENCE_ACTS = {
        'move': (nowUsec, {x, y}, sequence) => {
            virtualPointer().notify_absolute_motion(nowUsec, x, y);
            sequence.pointerAt = {x, y};
        },
        'press': (nowUsec, _step, sequence, doneStep) => press(nowUsec, sequence, doneStep),
        'release': (nowUsec, _step, sequence) => release(nowUsec, sequence),
        'escape': nowUsec => {
            virtualKeyboard().notify_keyval(nowUsec, Clutter.KEY_Escape, Clutter.KeyState.PRESSED);
            virtualKeyboard().notify_keyval(nowUsec, Clutter.KEY_Escape, Clutter.KeyState.RELEASED);
        },
        'scroll-down': nowUsec => {
            virtualPointer().notify_discrete_scroll(nowUsec, Clutter.ScrollDirection.DOWN, Clutter.ScrollSource.WHEEL);
        },
        'read': (_nowUsec, _step, _sequence, doneStep) => {
            doneStep.isOpen = openMenuNow() !== null;
            doneStep.grab = grabState();
        },
    };

    /**
     * Whether a menu is open and, where none is, whether the line of the last one found open here is unmapped now: the
     * shell closes its menu with it.
     *
     * @returns {{isOpen: boolean, isItsLineGone: boolean}} Both.
     */
    function openStateNow() {
        const shellMenu = openMenuNow();
        if (shellMenu !== null)
            menuCheckState.menuLine = shellMenu.sourceActor;
        return {isOpen: shellMenu !== null,
            isItsLineGone: shellMenu === null && menuCheckState.menuLine?.mapped === false};
    }

    /**
     * Runs one step of a sequence and keeps when it ran (ranAfterMs, since the start), how late that was (lateByMs) and
     * its label, for the check to measure by.
     *
     * @param {object} step - The step.
     * @param {object} sequence - Its sequence.
     * @param {number} dueUsec - When it was due, by the shell's monotonic clock.
     * @returns {void}
     */
    function runSequenceStep(step, sequence, dueUsec) {
        const nowUsec = GLib.get_monotonic_time();
        const doneStep = {
            act: step.act, atMs: step.atMs, label: step.label ?? null,
            ranAfterMs: Math.round((nowUsec - sequence.startUsec) / USEC_PER_MS),
            lateByMs: Math.round((nowUsec - dueUsec) / USEC_PER_MS),
        };
        const act = SEQUENCE_ACTS[step.act] ?? refuseToJudge(`unknown sequence step ${step.act}`);
        if (MENU_INPUT_ACTS.includes(step.act))
            sequence.openStateBeforeInput ??= openStateNow();
        act(nowUsec, step, sequence, doneStep);
        sequence.doneSteps.push(doneStep);
    }

    /**
     * Sets the timer of a sequence's next step: as long after the step before it ran as their planned times are apart.
     * So a main loop that is late never brings two steps closer together, and a read always comes after the shell had
     * the planned time for the act before it; a late step only makes the whole longer.
     *
     * @param {object} sequence - The sequence.
     * @returns {void}
     */
    function scheduleNextStep(sequence) {
        const step = sequence.steps[sequence.nextStepIndex];
        if (step === undefined) {
            sequence.isRunning = false;
            return;
        }
        const previousAtMs = sequence.steps[sequence.nextStepIndex - 1]?.atMs ?? 0;
        const delayMs = Math.max(step.atMs - previousAtMs, 1);
        const dueUsec = GLib.get_monotonic_time() + delayMs * USEC_PER_MS;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            // After a failure, only the release of a press that ran still runs, so the button is not left down.
            const isStillRun = sequence.failure === null || (step.act === 'release' && sequence.isButtonDown);
            try {
                if (isStillRun)
                    runSequenceStep(step, sequence, dueUsec);
            } catch (error) {
                sequence.failure ??= `${step.act} at ${step.atMs} ms: ${error.message}`;
            }
            sequence.nextStepIndex += 1;
            scheduleNextStep(sequence);
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Starts a timed sequence on the shell's main loop, where its spacing does not depend on the requests;
     * sequence-read answers once its last step ran.
     *
     * @param {Array<{atMs: number, act: string, label?: string, x?: number, y?: number}>} steps - The steps, each an
     *     act of SEQUENCE_ACTS and when it is planned, in order.
     * @param {object|null} [place] - The place whose line its presses are meant for: each then records where it lands.
     * @returns {object} The answer.
     */
    function startSequence(steps, place) {
        if (menuCheckState.sequence?.isRunning)
            refuseToJudge('a sequence is still running');
        const isPlanned = Array.isArray(steps) && steps.length > 0 && steps.every(({atMs}, index) =>
            Number.isInteger(atMs) && atMs >= (steps[index - 1]?.atMs ?? 0) && atMs <= MOST_SEQUENCE_MS);
        if (!isPlanned)
            refuseToJudge(`not a sequence: ${JSON.stringify(steps)}`);
        const sequence = {
            steps, place: place ?? null, startUsec: GLib.get_monotonic_time(), nextStepIndex: 0, doneSteps: [],
            failure: null, pointerAt: null, isButtonDown: false, isRunning: true, openStateBeforeInput: null,
        };
        menuCheckState.sequence = sequence;
        scheduleNextStep(sequence);
        return okAnswer(`started ${steps.length} steps`);
    }

    /**
     * The last sequence's steps, once its last one ran, and the menu as it was before its first press or Esc.
     *
     * @returns {object} The answer to sequence-read.
     */
    function readSequence() {
        const {sequence} = menuCheckState;
        if (sequence === null)
            refuseToJudge('no sequence was started');
        if (sequence.isRunning)
            return pendingAnswer(`${sequence.nextStepIndex} of ${sequence.steps.length} steps ran`);
        if (sequence.failure !== null)
            return {verdict: COULD_NOT_JUDGE_VERDICT, detail: sequence.failure, steps: sequence.doneSteps};
        return okAnswer('every step ran', {steps: sequence.doneSteps, ...sequence.openStateBeforeInput});
    }

    /** @returns {object} What the steps start from: the answer to start-state. */
    function readStartState() {
        const normalWindows = global.display.list_all_windows()
            .filter(window => window.get_window_type() === imports.gi.Meta.WindowType.NORMAL);
        return okAnswer('read', {
            windowCount: normalWindows.length, isOverviewVisible: Main.overview.visible,
            stage: `${global.stage.width}x${global.stage.height}`, workArea: describeRect(workAreaRect()),
            grabFaults: grabFaults(),
        });
    }

    /** @returns {object} Every "+N more" line the pointer can reach: the answer to places. */
    function readPlaces() {
        const groups = Object.keys(readField(sessionsColumns(), '_moreSlotByState', 'the groups\' "+N more" lines'));
        const candidates = [...groups.map(group => ({kind: 'sessions', group})), {kind: 'connections'}];
        const places = candidates.flatMap(place => {
            try {
                const {hiddenCount, rect} = reachableLine(place);
                return [{place, words: placeWords(place), hiddenCount, rect: describeRect(rect)}];
            } catch (error) {
                if (error instanceof MissingPartError)
                    return [];
                throw error;
            }
        });
        const words = places.map(shownPlace => `${shownPlace.words} (${shownPlace.hiddenCount})`).join(', ');
        return okAnswer(words, {places, connectionsForm: connectionsFormNow()});
    }

    /** @returns {object} A point of a place's line for a press: the answer to line-point. */
    function pointOnLine({place, avoidsMenu = false}) {
        const {rect} = reachableLine(place);
        const shellMenu = openMenuNow();
        const middle = middleOf(rect);
        if (!avoidsMenu || shellMenu === null)
            return okAnswer(`${placeWords(place)} at ${describeRect(rect)}`, {...middle, rect});
        const menuRect = stageRect(shellMenu.actor);
        const nearStart = {x: Math.ceil(rect.x + LINE_END_INSET_PX), y: middle.y};
        const nearEnd = {x: Math.floor(rect.x + rect.width - 1 - LINE_END_INSET_PX), y: middle.y};
        const point = [middle, nearStart, nearEnd].find(candidate => !containsPoint(menuRect, candidate));
        if (point === undefined)
            refuseToJudge(`the open menu ${describeRect(menuRect)} covers its line ${describeRect(rect)}`);
        return okAnswer(`${placeWords(place)} at ${describeRect(rect)}, off the menu`, {...point, rect});
    }

    /** @returns {object} Where a place's line is, on screen or not: the answer to line-rect. */
    function readLineRect({place}) {
        const line = lineOf(place);
        const rect = stageRect(line.actor);
        return okAnswer(`${placeWords(place)}: ${describeRect(rect)}, mapped ${line.actor.mapped}`,
            {rect, isMapped: line.actor.mapped, hiddenCount: line.hiddenCount});
    }

    /** @returns {string[]} What is wrong with what an open menu lists, against its line and what that stands for. */
    function listFaults(names, line, place) {
        const faults = [];
        const expected = expectedHiddenNames(place);
        const comparable = list => JSON.stringify(expected.isOrdered ? list : [...list].sort());
        if (comparable(names) !== comparable(expected.names))
            faults.push(`it lists ${JSON.stringify(names)}, not the hidden ${JSON.stringify(expected.names)}`);
        if (names.length !== line.hiddenCount)
            faults.push(`it lists ${names.length} for "+${line.hiddenCount} more"`);
        return faults;
    }

    /** @returns {string[]} What is wrong with an open menu's rectangle. */
    function placementFaults(menuRect, area, monitor) {
        const faults = [];
        if (!isInside(menuRect, monitor))
            faults.push(`it stands out of the monitor: ${describeRect(menuRect)} on ${describeRect(monitor)}`);
        if (menuRect.height > area.height + INSIDE_TOLERANCE_PX)
            faults.push(`it is taller than the work area: ${Math.round(menuRect.height)} > ${area.height}`);
        return faults;
    }

    /** @returns {string[]} What an open menu does not hold of the shell's grab: without it a close gives none back. */
    function missingGrabFaults({modalCount, grabActor}) {
        const faults = [];
        if (modalCount < 1)
            faults.push(`the shell is not modal (${modalCount}) while the menu is open`);
        if (grabActor === null)
            faults.push('the stage has no grab while the menu is open');
        return faults;
    }

    /** @returns {object} The judgement of a place's open menu: the answer to menu-open. */
    function judgeMenuOpen({place}) {
        const shellMenu = openMenuNow();
        if (shellMenu === null)
            return pendingAnswer('no menu is open');
        // Until the shell's next frame lays it out, a menu just opened stands nowhere yet.
        if (shellMenu.actor.has_allocation?.() === false)
            return pendingAnswer('the menu is open and not laid out yet');
        // An animation may still be bringing it in: one that is never shown is bad once the check's reads run out.
        if (!isActorShown(shellMenu.actor))
            return pendingAnswer(`the menu is open and not shown: ${shownWords(shellMenu.actor)}`);
        const line = lineOf(place);
        const {names, activatableCount} = menuRows(shellMenu);
        const menuRect = stageRect(shellMenu.actor);
        const lineRect = stageRect(line.actor);
        const area = workAreaRect();
        const monitor = monitorRect();
        const grab = grabState();
        const isInsideWorkArea = isInside(menuRect, area);
        const faults = [
            ...(shellMenu.sourceActor === line.actor ? [] : ['the menu open is not this line\'s']),
            ...listFaults(names, line, place), ...placementFaults(menuRect, area, monitor), ...missingGrabFaults(grab),
        ];
        const rowWords = `${names.length} rows (${activatableCount} take a click)`;
        const placeInWords = `${describeRect(menuRect)}, inside ${describeRect(isInsideWorkArea ? area : monitor)}`;
        return judged(faults, `open with ${rowWords} at ${placeInWords}; rows: ${names.join(', ')}`, {
            menuRect, lineRect, names, scroll: scrollStateOf(shellMenu), isInsideWorkArea,
            box: shotBoxAround([menuRect, lineRect]), grab,
        });
    }

    /** @returns {object} The judgement of a close: the answer to menu-closed. */
    function judgeMenuClosed() {
        if (openMenuNow() !== null)
            return pendingAnswer('a menu is still open');
        return judged(grabFaults(), 'closed; nothing grabbed, not modal, normal mode', {grab: grabState()});
    }

    /** @returns {object} Where the open menu and a place's line are, judged by nothing: the answer to menu-reading. */
    function readMenu({place}) {
        const shellMenu = openMenuNow();
        const line = lineOf(place);
        const lineRect = stageRect(line.actor);
        const lineFacts = {
            lineRect, isLineMapped: line.actor.mapped, isLineShown: isActorShown(line.actor),
            hiddenCount: line.hiddenCount,
            // A Connections place follows the form the tile shows now: the form is kept, so a change of it is seen.
            lineForm: place.kind === 'connections' ? connectionsFormNow() : null,
        };
        if (shellMenu === null)
            return okAnswer(`no menu open, line ${describeRect(lineRect)}`, lineFacts);
        const menuRect = stageRect(shellMenu.actor);
        return okAnswer(`menu ${describeRect(menuRect)}, line ${describeRect(lineRect)}`, {
            menuRect, ...lineFacts, scroll: scrollStateOf(shellMenu),
            isMenuOfLine: shellMenu.sourceActor === line.actor, box: shotBoxAround([menuRect, lineRect]),
        });
    }

    /**
     * Which side of its line a menu stands on.
     *
     * @param {object} menuRect - The menu's rectangle.
     * @param {object} lineRect - The line's.
     * @returns {string} 'above' where its bottom is at or over the line's top, 'below' where its top is at or under the
     *     line's bottom, else 'over': it covers the line.
     */
    function sideOfLine(menuRect, lineRect) {
        if (menuRect.y + menuRect.height <= lineRect.y + INSIDE_TOLERANCE_PX)
            return 'above';
        if (menuRect.y >= lineRect.y + lineRect.height - INSIDE_TOLERANCE_PX)
            return 'below';
        return 'over';
    }

    /**
     * Judges where a place's open menu stands: above its line where its rows are taller than the room below the line
     * and the room above is the larger, below it otherwise, and inside the work area (so never over the top bar). The
     * rows' height is the scrolled view's whole length; the room on each side runs from the line's edge to the work
     * area's.
     *
     * @param {{place: object}} options - The place.
     * @returns {object} The answer to menu-side; a bad one carries the rectangles too, for the record.
     */
    function judgeMenuSide({place}) {
        const shellMenu = openMenuNow();
        if (shellMenu === null)
            refuseToJudge('no menu is open');
        const line = lineOf(place);
        if (shellMenu.sourceActor !== line.actor)
            refuseToJudge('the menu open is not this line\'s');
        const scroll = scrollStateOf(shellMenu) ?? refuseToJudge('the menu shows no scrolled view');
        const menuRect = stageRect(shellMenu.actor);
        const lineRect = stageRect(line.actor);
        const area = workAreaRect();
        const monitor = monitorRect();
        const roomAbovePx = Math.round(lineRect.y - area.y);
        const roomBelowPx = Math.round(area.y + area.height - (lineRect.y + lineRect.height));
        const rowsHeightPx = Math.round(scroll.upper);
        const expectedSide = rowsHeightPx > roomBelowPx && roomAbovePx > roomBelowPx ? 'above' : 'below';
        const side = sideOfLine(menuRect, lineRect);
        const faults = [];
        if (side !== expectedSide)
            faults.push(`it stands ${side} its line, not ${expectedSide}`);
        if (!isInside(menuRect, area))
            faults.push(`it stands out of the work area ${describeRect(area)}`);
        if (!isInside(menuRect, monitor))
            faults.push(`it stands out of the monitor ${describeRect(monitor)}`);
        const roomWords = `rows ${rowsHeightPx} px, room above the line ${roomAbovePx} px, below ${roomBelowPx} px`;
        const rectWords = `menu ${describeRect(menuRect)}, line ${describeRect(lineRect)}, work area ` +
            `${describeRect(area)}, monitor ${describeRect(monitor)}`;
        return faults.length === 0 ? okAnswer(`${side} its line (${roomWords}): ${rectWords}`)
            : badAnswer([...faults, `${roomWords}: ${rectWords}`]);
    }

    /** @returns {object} Whether the part of the layer under a point shows the hover: the answer to hover-at. */
    function judgeHoverAt({x, y}) {
        const actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
        const layer = layerNow();
        if (actor === null || !layer.contains(actor))
            refuseToJudge(`the point (${x}, ${y}) is not on the layer: ${actor}`);
        let hovered = actor;
        while (hovered !== null && hovered !== layer && !hovered.track_hover)
            hovered = hovered.get_parent();
        if (hovered === null || hovered === layer)
            refuseToJudge(`nothing that tracks the hover is under (${x}, ${y})`);
        return hovered.hover ? okAnswer(`the layer's ${hovered} shows the hover`)
            : pendingAnswer(`the layer's ${hovered} does not show the hover`);
    }

    /**
     * A request's handler whose answer also says whether a menu is open now (openStateNow).
     *
     * @param {function(object): object} handler - The request's own handler.
     * @returns {function(object): object} The handler.
     */
    const withOpenState = handler => options => {
        const openState = openStateNow();
        return {...handler(options), ...openState};
    };

    /** @type {Object<string, function(object): object>} The handler of each request about the shell as it is now. */
    const HANDLERS_BY_REQUEST = {
        'start-state': readStartState,
        'leave-overview': () => {
            Main.overview.hide();
            return okAnswer('asked the overview to hide');
        },
        'places': readPlaces,
        'line-point': pointOnLine,
        'line-rect': readLineRect,
        'away-point': () => {
            const point = awayPoint() ?? refuseToJudge('no corner of the work area is off the cockpit and the menu');
            return okAnswer(`(${point.x}, ${point.y})`, point);
        },
        'menu-open': judgeMenuOpen,
        'menu-closed': judgeMenuClosed,
        'menu-reading': readMenu,
        'menu-side': judgeMenuSide,
        'sequence': ({steps, place}) => startSequence(steps, place),
        'hover-at': judgeHoverAt,
        'shown-mounts': () => {
            const names = mountNamesShown();
            return okAnswer(`named: ${names.join(', ')}`, {names});
        },
        'session-row-point': () => {
            const row = sessionRowsOf(extensionObject(), LAYER_SURFACE).find(sessionRow => sessionRow.actor.mapped);
            if (!row)
                throw new MissingPartError('the Sessions tile shows no row');
            return okAnswer(`the row of ${row.nameLabel.text}`, middleOf(stageRect(row.actor)));
        },
    };

    for (const [name, handler] of Object.entries(HANDLERS_BY_REQUEST))
        HANDLERS_BY_REQUEST[name] = withOpenState(handler);
    HANDLERS_BY_REQUEST['sequence-read'] = readSequence;
    return answerRequest(HANDLERS_BY_REQUEST, request, options);
}
