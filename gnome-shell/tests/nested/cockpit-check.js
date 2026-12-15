// Test tooling for scripts/resource-pulse-nested.sh `check cockpit` and `window`, never loaded by the extension: the
// requests on the cover, the windows, the pointer's targets and what the tiles draw. The harness sends it after
// cockpit-check-tools.js, which declares what both files of requests use (the verdicts, the errors, the state kept
// across Evals, the readers of the extension's parts) and says how an answer is read, then one call of
// resourcePulseCockpitCheck('<request>', <options as JSON>); cockpit-layout-check.js holds the requests on the
// cockpit's layer and composition, the dropdown's Sessions tile, text scaling and the lock path. A request this file
// does not hold is could-not-judge.
//
// Requests (options in braces):
//   extension-active                    the extension is ACTIVE
//   layer-interactive                   the layer takes the pointer, no DESKTOP window, the session rows reactive,
//                                       and so are the plates' caption cells, the monitor tile's lanes and each
//                                       "+N more" line shown
//   session-row-point {surface}         the middle of the first session row of the layer's Sessions tile (the first
//                                       of its first column) or the dropdown's, in stage pixels, with its session
//                                       id, name and tooltip text
//   tooltip-shown {surface,             that surface's tooltip shown with that text, on screen, drawn above the tile
//     tooltipText}                      (the layer) or the open menu (the dropdown)
//   tooltip-hidden {surface}            that surface's tooltip not shown
//   pointer-part {surface, part, pid?}  the middle of a part a pointer step hovers or clicks, recorded with its look
//                                       before the hover: on the layer a plate's 'waiting' or 'cpu-wait' cell, the
//                                       monitor tile's 'cpu-lane' (the CPU lane's present in its now column, where
//                                       the lane's tooltip shows) or 'cpu-plot' (the area over the CPU trace, where
//                                       the moment shows), the Sessions tile's first shown 'more' line, Heaviest's
//                                       'app-row' of the app of the window of options.pid (the first of its rows, by
//                                       CPU then by memory, as the window's Wayland app id names the app); on the open
//                                       dropdown its 'waiting' cell. Answers x, y, rect (the part's rectangle on the
//                                       stage: for cpu-plot, perf --pointer's plot), isShown and sessionId, the
//                                       session a click on "Waiting on you" goes to (the waiting bay's first). No
//                                       "+N more" line shown is isShown false: ok while the tile lists every session
//   part-tooltip {surface, part}        the tooltip of the part pointed at last shows the extension's own words for
//                                       it now (lib/cockpitTooltipLines.js), on screen, above the part or the open
//                                       menu, and the hover changed none of the part's look; 'session-row', with no
//                                       point first, judges the first session row's tooltip by its words alone;
//                                       'cpu-plot', which shows the moment and no tooltip, and 'app-row', whose
//                                       tooltip is Heaviest's own, are could-not-judge
//   part-hover {surface, part,          that part of the layer (a part pointer-part names there, with its pid for
//     isHovered, pid?}                  'app-row') is hovered, or not, as isHovered asks, by its actor's hover,
//                                       which St keeps on a hover-tracked actor: perf --pointer's check that its
//                                       pointer is on the CPU plot or off it.
//                                       Answers isHovered
//   app-row-clickable {pid}             Heaviest's 'app-row' of the app of the window of pid takes a click: its id is
//                                       set, as heaviestTile.js sets it once the hover's look for the app's window
//                                       finds one (or at once where a system monitor is installed); bad while not
//   window-count                        how many normal windows the nested session has
//   window-shown {pid}                  a normal window of that pid exists
//   place-window-clear {pid, cardId}    moves that window to the first corner of the work area where it does not
//                                       overlap the card; window-clear {pid, cardId} judges that it does not, pending
//                                       while it does (the move may not have landed yet)
//   activate-window {pid}               activates that window (Main.activateWindow), as the harness's own step
//   focused-window {pid}                that window has the focus, is not minimized, is the topmost normal window and
//                                       does not only demand attention
//   minimize-all, maximize-window {pid}, minimize-window {pid}   (maximize as Mutter 50.1 declares it: no argument)
//   remember-windows, windows-unchanged the focus and the minimized windows now, then judged unchanged since
//   focus-calls-arm, focus-calls-read   counts the extension's FocusSession calls between the two (the client's
//     {expectedCount,                   method wrapped on its object, then put back), each for expectedSessionId
//     expectedSessionId?}               where one is given
//   cover-state {expect, visible,       'covered': no part visible, every drawn tile and caption plate frozen, the
//     visiblePlates, followedPids}      cockpit unseen, its watch dropped and its subscription held; 'visible':
//                                       every drawn tile and plate visible, none frozen, the watch and the
//                                       subscription held; 'cards': exactly the tiles named in visible and the plates
//                                       named in visiblePlates (none if not given) are visible and unfrozen, every
//                                       other tile and plate frozen, the cockpit seen. Frozen is each part's own
//                                       render gate's word; a plate is judged by its own cover, as a tile is. With
//                                       followedPids, the windows the extension follows are exactly those processes'
//   tile-at-card {leftPid, rightPid,    unminimizes and unmaximizes both windows and tiles them over the work area
//     sliverPx}                         side by side, the seam at the middle of the layer's first card at least
//                                       SEAM_CARD_MIN_WIDTH_PX wide, the right window sliverPx right of it; answers
//                                       the card, the seam, the two placements, openCardIds, the cards the open
//                                       column crosses (it runs the work area's full height, so a card stacked
//                                       above or below the seam card is open too), and openPlateIds, the caption
//                                       plates it crosses. No card to cross: could not judge
//   windows-placed {placements}         each window's frame is its placement's rect, pending while one is not (the
//                                       move may not have landed yet)
//   plates-peek {leftPid, rightPid,     tiles both windows side by side, the seam in a gap between two groups that no
//     isLeftPlateCovered,               tile or plate spans, each from halfway up the gap between the plates and the
//     isRightPlateCovered}              tiles down, so every tile is covered and the caption plates above them open; a
//                                       window whose plates are covered reaches the work area's top. A placement a
//                                       few pixels off, as at a return, leaves the same parts open. Answers the seam,
//                                       the placements, the plate ids and openPlateIds, the plates no window holds
//                                       whole
//   reads-arm, reads-read {readCount,   counts the text measurer's reads from the arm (its _read wrapped, then put
//     isLayerReading, isStale,          back at isLastRead), and judges what is given: the reads counted, the layer's
//     decisionCount, lastMomentName,    decision among the measurer's readers, its read stale, the count of the
//     isPlateStamped, isLastRead}       Sessions tile's columns decided that many times since the arm and last at
//                                       that moment, a plate's freeze stamped
//   reads-disarm                        stops counting: the measurer's own _read back, where it was wrapped
//   theme-changed {count}               emits the stage's theme context's changed that many times
//   row-name {surface, name}            the first session row of that surface shows that name
//   top-bar-mark {countText,            the top bar's mark is the disc showing that count, the ring hidden, and the
//     isLitAtOnce?}                     dropdown's caption line starts with "<countText> WAITING ON YOU"; with
//                                       isLitAtOnce, the mark was lit at once (neither the disc nor the ring has the
//                                       fading class), as it is first drawn after an enable
//   waiting-lights {expect}             "Waiting on you" on the caption plates and in the layer's Sessions tile, the
//                                       filled plate cell (only that caption is drawn filled) and each shown waiting
//                                       row's wait edge and age: 'dark', none lit (pending while one is); 'at-once',
//                                       each lit with no fading class, as the cockpit is first drawn after an enable;
//                                       'faded', each with its fading class, the mark's disc with its own, and the
//                                       dropdown's waiting cell, its menu closed, lit at once. Lit, each part must be
//                                       past its before-fade class; pending while no cell or no waiting row is lit
//   draw-watch-arm {surface, name},     watches for that name drawn on that surface (the dropdown's only while its
//     draw-watch-read                   menu is open): drawn on the first Sample after the sessions' change came is ok,
//                                       at the change itself or later is bad, with no Sample at all (the pacing's
//                                       fallback drew it) could-not-judge, unless sooner than that fallback can fire
//                                       (bad); a final answer is given again on every read until the watch is armed
//                                       again
//   stale-card {cardId, expect}         'stale': the tile shows "no data since ..." in place of its data; 'fresh':
//                                       its data, no such line
//   monotonic-time                      the shell's monotonic clock in µs (GLib.get_monotonic_time, the clock the
//                                       extension's log limiter keeps time by), as monotonicUsec

/**
 * Runs one request of `check cockpit` in the shell and judges what it reads.
 *
 * @param {string} request - One of the requests in the header.
 * @param {object} [options] - The request's options (see the header).
 * @returns {object|Promise<object>} The answer: {verdict, detail, ...data}.
 */
function resourcePulseCockpitCheck(request, options = {}) {
    const COVERED_EXPECTATION = 'covered';
    const VISIBLE_EXPECTATION = 'visible';
    const CARDS_EXPECTATION = 'cards';
    /** The narrowest card tile-at-card lays its seam across: a sliver at its middle leaves card on either side. */
    const SEAM_CARD_MIN_WIDTH_PX = 8;
    /** extension.js COCKPIT_LAYER_READER_NAME: the name the layer's decision reads the text measurer under. */
    const LAYER_READER_NAME = 'the cockpit layer';
    /** What reads-read judges, by the field of its expectation, in the words of its fault. */
    const LAYER_READS_WORDS = Object.freeze({
        readCount: "the text measurer's reads", isLayerReading: "the layer's decision reading the text measurer",
        isStale: "the measurer's read stale", decisionCount: "the column count's decisions",
        lastMomentName: "the column count's last moment", isPlateStamped: "a plate's freeze stamped",
    });
    const STALE_EXPECTATION = 'stale';
    const FRESH_EXPECTATION = 'fresh';
    const SOURCES_EVENT_TYPE = 'sources';
    const NO_DATA_SINCE_PREFIX = 'no data since ';
    /** lib/cockpitCaptions.js WAITING_WORDS_AFTER_COUNT: the waiting caption's words after its count. */
    const WAITING_CAPTION_WORDS = 'waiting on you';
    /** The class a mark of the top bar's is given when it fades in (machineMark.js), and keeps while it is lit. */
    const MARK_FADE_IN_STYLE_CLASS = 'rp-machine-mark-fade-in';
    /** top-bar-mark's fault for a part of the mark that carries that class where it must have been lit at once. */
    const FADED_IN_AFTER_AN_ENABLE_WORDS = 'was faded in, not lit at once, as the mark was first drawn after an enable';
    /** What waiting-lights expects of "Waiting on you": none lit, lit at once, or lit by its fades. */
    const WaitingLightsExpectation = Object.freeze({DARK: 'dark', AT_ONCE: 'at-once', FADED: 'faded'});
    /** lib/fadeIn.js: the class a waiting part fades in with (and keeps while lit), and the one it waits in before. */
    const WAITING_FADE_IN_STYLE_CLASS = 'rp-waiting-fade-in';
    const WAITING_BEFORE_FADE_STYLE_CLASS = 'rp-waiting-before-fade';
    /** lib/plateCells.js CELL_SHAPE_STYLE_CLASSES: a filled cell's class, the waiting caption's alone. */
    const FILLED_PLATE_CELL_STYLE_CLASS = 'rp-plate-cell-filled';
    /** sessionsTileRow.js: the class of a row whose session waits on you. */
    const WAITING_ROW_STYLE_CLASS = 'rp-sessions-row-waiting';
    /** machineCaptionsRow.js: the class of the dropdown line's filled cell, the waiting caption's. */
    const FILLED_CAPTION_CELL_STYLE_CLASS = 'rp-annunciator-filled';
    /** waiting-lights' faults: a part left before its fade, one faded after an enable, one lit at once though seen. */
    const STILL_BEFORE_ITS_FADE_WORDS = 'still carries its before-fade class, so it paints nothing';
    const PART_FADED_IN_AFTER_AN_ENABLE_WORDS = 'was faded in, not lit at once, as it was first drawn after an enable';
    const LIT_AT_ONCE_WITH_THE_COCKPIT_SEEN_WORDS =
        'was lit at once, not faded in, as it started needing you with the cockpit seen';
    const FADED_IN_IN_A_CLOSED_MENU_WORDS = 'took a fade with its menu closed, where it is lit at once';
    const TOOLTIP_LINE_SEPARATOR = '\n';
    /** The parts pointer-part points at; part-tooltip judges theirs, and a session row's (SESSION_ROW_PART). */
    const WAITING_PART = 'waiting';
    const CPU_WAIT_PART = 'cpu-wait';
    const CPU_LANE_PART = 'cpu-lane';
    const CPU_PLOT_PART = 'cpu-plot';
    const MORE_LINE_PART = 'more';
    const APP_ROW_PART = 'app-row';
    const SESSION_ROW_PART = 'session-row';
    const LAYER_POINTER_PARTS =
        Object.freeze([WAITING_PART, CPU_WAIT_PART, CPU_LANE_PART, CPU_PLOT_PART, MORE_LINE_PART, APP_ROW_PART]);
    /** lib/constants.js COCKPIT_APPS_CARD_ID: Heaviest's card. */
    const APPS_CARD_ID = 'apps';
    /** Heaviest's two rankings, in the order app-row looks for a row in them: the fields heaviestTile.js keeps. */
    const HEAVIEST_COLUMN_FIELDS = Object.freeze(['_cpuColumn', '_memoryColumn']);
    /** lib/appGroups.js: how the sampler's group key names an app, before the app's id. */
    const APP_GROUP_KEY_PREFIX = 'app:';
    /** lib/cockpitCaptions.js CockpitCaption.WAITING: the caption a click takes to the session waiting longest. */
    const WAITING_CAPTION = 'Waiting on you';
    /** lib/machineCaptions.js MachineCaption.CPU_WAIT. */
    const CPU_WAIT_CAPTION = 'CPU wait';
    /** The caption a plate's cell shows, by the part pointed at. */
    const CAPTION_OF_PART = Object.freeze({[WAITING_PART]: WAITING_CAPTION, [CPU_WAIT_PART]: CPU_WAIT_CAPTION});
    /** lib/constants.js COCKPIT_SYSTEM_CARD_ID: the monitor tile's card. */
    const SYSTEM_CARD_ID = 'system';
    /**
     * monitorTile.js _laneHoverRows: each lane's present in the now column, where its tooltip shows, the tracks' first,
     * the CPU trace's the first of them.
     */
    const CPU_LANE_INDEX = 0;
    /**
     * monitorTile.js _plotAreaRows: the plot's areas, where the moment under the pointer shows (monitorPlotMoment.js),
     * the CPU trace's first, then memory's and "Waiting on"'s.
     */
    const CPU_PLOT_INDEX = 0;
    const TOOLTIP_LINES_MODULE_PATH_PARTS = ['lib', 'cockpitTooltipLines.js'];
    const CAPTION_READINGS_MODULE_PATH_PARTS = ['lib', 'captionTooltipReadings.js'];
    const SOURCE_DRAWING_MODULE_PATH_PARTS = ['cockpitSourceDrawing.js'];
    const SESSION_ORDER_MODULE_PATH_PARTS = ['lib', 'sessionOrder.js'];
    const SESSIONS_CONTENT_MODULE_PATH_PARTS = ['lib', 'sessionsTileContent.js'];
    const MONITOR_LANES_MODULE_PATH_PARTS = ['lib', 'monitorLanes.js'];
    const MORE_MENU_ENTRIES_MODULE_PATH_PARTS = ['lib', 'moreMenuEntries.js'];
    /**
     * lib/constants.js COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS: a surface's pacing arms its one-shot fallback at a
     * cockpit event that finds none armed, and the fallback draws what is pending when no Sample came within it.
     */
    const COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS = 3;
    /**
     * How much sooner than its interval the fallback can fire: GLib.timeout_add_seconds lands on a whole second of its
     * own phase, up to a quarter second before the interval is up (gmain.c g_timeout_set_expiration; a 3 s one, armed
     * at forty phases under plain gjs, fired 2754 ms after it was armed at the earliest), and as much again is left for
     * the dispatch.
     */
    const FALLBACK_EARLIEST_MARGIN_MS = 500;
    /**
     * The most a name can be drawn before the draw watch counts the Sample that followed for the draw to be that
     * Sample's own: the extension draws inside the Sample's dispatch and the watch's history listener runs later in the
     * same dispatch, so the gap is the rest of one dispatch. What it trades: a stall that long inside one dispatch
     * would read as a stray draw, and a stray draw less than that before a Sample still reads ok.
     */
    const SAMPLE_OWN_DRAW_MAX_GAP_MS = 250;
    /** The field each surface's pacing holds its fallback's id in, as read from the extension's object. */
    const PACING_FALLBACK_FIELD_PATHS = Object.freeze({
        [LAYER_SURFACE]: '_layer._pacing._fallbackSourceId',
        [DROPDOWN_SURFACE]: '_indicator._dropdownSessions._sessionsPacing._fallbackSourceId',
    });
    const MS_PER_SECOND = 1000;
    const USEC_PER_MS = 1000;
    const couldNotJudgeAnswer = detail => ({verdict: COULD_NOT_JUDGE_VERDICT, detail});
    /**
     * @param {object} part - A tile or a plate of the layer.
     * @param {string} partId - Its id, for the could-not-judge.
     * @returns {boolean} Whether it is frozen, as its own render gate says.
     */
    function isPartFrozen(part, partId) {
        return readField(readField(part, '_renderGate', `the ${partId} part's render gate`), 'isFrozen',
            `the ${partId} part's frozen mark`) === true;
    }

    /**
     * @param {Array<object>} rows - A surface's session rows, in the order they stand (sessionRowsOf).
     * @returns {object|null} The first shown with a session, or null.
     */
    function firstShownSessionRow(rows) {
        return rows.find(row => row.actor.visible && row.sessionId !== null) ?? null;
    }

    /**
     * Whether one actor is painted above another: at the first ancestor they share, the child holding the first comes
     * later in the paint order (Clutter paints its children first to last).
     *
     * @param {object} upperActor - The actor that should be on top.
     * @param {object} lowerActor - The one it should cover.
     * @returns {boolean|null} The answer; null when they share no ancestor or one holds the other.
     */
    function isPaintedAbove(upperActor, lowerActor) {
        const ancestryOf = actor => {
            const ancestry = [];
            for (let ancestor = actor; ancestor; ancestor = ancestor.get_parent())
                ancestry.unshift(ancestor);
            return ancestry;
        };
        const upperAncestry = ancestryOf(upperActor);
        const lowerAncestry = ancestryOf(lowerActor);
        if (upperAncestry[0] !== lowerAncestry[0])
            return null;
        let depth = 0;
        while (depth < upperAncestry.length && depth < lowerAncestry.length &&
            upperAncestry[depth] === lowerAncestry[depth])
            depth++;
        if (depth === upperAncestry.length || depth === lowerAncestry.length)
            return null;
        const siblings = upperAncestry[depth - 1].get_children();
        return siblings.indexOf(upperAncestry[depth]) > siblings.indexOf(lowerAncestry[depth]);
    }

    /** @returns {object[]} The nested session's normal windows. */
    function normalWindows() {
        return global.display.list_all_windows().filter(window => window.get_window_type() === Meta.WindowType.NORMAL);
    }

    /**
     * @param {number} pid - A process id.
     * @returns {object} The normal window of that process.
     * @throws {CouldNotJudgeError} When there is none: the step's own window is gone.
     */
    function windowOfPid(pid) {
        const window = normalWindows().find(candidate => candidate.get_pid() === pid);
        if (!window)
            throw new CouldNotJudgeError(`the nested session has no window of pid ${pid}`);
        return window;
    }

    /**
     * @param {string} cardId - A card id the layer draws.
     * @returns {{x: number, y: number, width: number, height: number}} Its tile's rectangle, in stage pixels.
     */
    function layerCardRect(cardId) {
        const tileRect = cockpitLayer(extensionObject()).tileRects().find(placed => placed.cardId === cardId);
        if (!tileRect)
            throw new MissingPartError(`the layer has placed no ${cardId} tile`);
        return tileRect.rect;
    }

    /** @returns {object} extension-active's answer. */
    function judgeExtensionActive() {
        const extension = Main.extensionManager.lookup(EXTENSION_UUID);
        if (!extension)
            throw new CouldNotJudgeError(`the shell does not know ${EXTENSION_UUID}`);
        const extensionStates = ExtensionUtils.ExtensionState;
        if (extension.state === extensionStates.ACTIVE)
            return okAnswer('ACTIVE');
        const stateName = Object.keys(extensionStates).find(name => extensionStates[name] === extension.state);
        const errorText = extension.error ? `: ${extension.error}` : '';
        return badAnswer([`the extension is ${stateName ?? extension.state}, not ACTIVE${errorText}`]);
    }

    /**
     * What else of the layer takes the pointer while it is interactive: each plate's caption cells, the monitor
     * tile's lanes (where the layer draws that tile), and each "+N more" line the Sessions tile shows.
     *
     * @param {object} layer - The cockpit layer.
     * @returns {string[]} A fault for each kind of part that does not take the pointer.
     * @throws {CouldNotJudgeError} When a plate's cells, the lanes or the "+N more" lines cannot be read.
     */
    function pointerPartFaults(layer) {
        const faults = [];
        const partsById = layerParts(layer);
        for (const {plateId} of listField(layer, '_plates', "the layer's plates")) {
            const cells = listField(partsById.get(plateId), '_cells', `the cells of ${plateId}`);
            if (!cells.every(({cell}) => cell.reactive))
                faults.push(`a caption cell of ${plateId} does not take the pointer`);
        }
        const monitorTile = partsById.get(SYSTEM_CARD_ID);
        const lanes = monitorTile ? listField(monitorTile, '_laneHoverRows', "the monitor tile's lanes") : [];
        if (!lanes.every(lane => lane.actor.reactive))
            faults.push('a lane of the monitor tile does not take the pointer');
        const columns = readField(layerTile(layer, SESSIONS_CARD_ID), '_columns', "the Sessions tile's columns");
        const moreLines = readField(columns, '_moreSlotByState', 'the Sessions tile\'s "+N more" lines');
        const shownMoreLines = Object.values(moreLines).filter(moreLine => moreLine.actor.visible);
        if (!shownMoreLines.every(moreLine => moreLine.hoverRow?.actor?.reactive === true))
            faults.push('a shown "+N more" line does not take the pointer');
        return faults;
    }

    /**
     * The layer takes the pointer, no DESKTOP window shows, and the Sessions tile's shown rows are reactive, each row
     * it built given a session. A tile builds a row only as it records a render that lists more sessions than it has
     * rows, and the draw that follows gives the row its session; a hidden row keeps its session's id. So a layer seen
     * from its first render has a session in every row it built, where one built ahead of its sessions has some
     * with none. The plates' caption cells, the monitor tile's lanes and each "+N more" line shown take the pointer
     * too (pointerPartFaults).
     *
     * @returns {object} layer-interactive's answer.
     */
    function judgeLayerInteractive() {
        const stateObj = extensionObject();
        const layer = cockpitLayer(stateObj);
        const faults = [];
        if (readField(layer, '_isInteractive', "the layer's interactive mark") !== true)
            faults.push('the layer does not take the pointer');
        const desktopWindows = global.display.list_all_windows()
            .filter(window => window.get_window_type() === Meta.WindowType.DESKTOP);
        if (desktopWindows.length > 0)
            faults.push(`a DESKTOP window shows (${desktopWindows.length}): the tiles cannot take the pointer`);
        const rows = sessionRowsOf(stateObj, LAYER_SURFACE);
        const shownRows = rows.filter(row => row.actor.visible);
        if (shownRows.length === 0)
            faults.push('the Sessions tile shows no row');
        else if (!shownRows.every(row => row.actor.reactive))
            faults.push('a shown session row does not take the pointer');
        const unusedRowCount = rows.filter(row => row.sessionId === null).length;
        if (unusedRowCount > 0)
            faults.push(`${unusedRowCount} row(s) built that no draw gave a session`);
        faults.push(...pointerPartFaults(layer));
        return judged(faults, 'the layer takes the pointer; no DESKTOP window; the session rows are reactive, each ' +
            'built for a session; so are the caption cells, the lanes and the "+N more" lines shown');
    }

    /**
     * @param {{surface: string}} target - Which sessions card or tile.
     * @returns {object} session-row-point's answer, with x, y, sessionId, name and tooltipText.
     */
    function sessionRowPoint({surface}) {
        const row = firstShownSessionRow(sessionRowsOf(extensionObject(), surface));
        if (row === null)
            return badAnswer([`the ${surface} shows no session row`]);
        const rowRect = stageRect(row.actor);
        if (!row.actor.mapped || rowRect.width <= 0 || rowRect.height <= 0)
            return badAnswer([`the ${surface}'s first session row is not on screen`]);
        const tooltipText = row.tooltipLines.join(TOOLTIP_LINE_SEPARATOR);
        return okAnswer(`the first session row, ${row.nameLabel.text}, at ${describeRect(rowRect)}`, {
            x: rowRect.x + rowRect.width / 2, y: rowRect.y + rowRect.height / 2, sessionId: row.sessionId,
            name: row.nameLabel.text, tooltipText,
        });
    }

    /**
     * @param {{surface: string, tooltipText: string}} expectation - Which tooltip, and its text.
     * @returns {object} tooltip-shown's answer.
     */
    function judgeTooltipShown({surface, tooltipText}) {
        const stateObj = extensionObject();
        const tooltip = surfaceTooltip(stateObj, surface);
        const label = readField(tooltip, '_label', "the tooltip's label");
        if (readField(tooltip, '_isShown', "the tooltip's shown mark") !== true || label === null)
            return badAnswer([`the ${surface}'s tooltip is not shown`]);
        const faults = [];
        if (!label.visible || !label.mapped)
            faults.push(`the ${surface}'s tooltip is marked shown but not on screen`);
        if (label.text !== tooltipText)
            faults.push(`the ${surface}'s tooltip reads '${label.text}', not '${tooltipText}'`);
        const coveredActor = surface === LAYER_SURFACE
            ? sessionsActorOf(stateObj, LAYER_SURFACE)
            : readField(topBarIndicator(stateObj).menu, 'actor', "the dropdown's menu actor");
        const isAbove = isPaintedAbove(label, coveredActor);
        if (isAbove === null)
            throw new CouldNotJudgeError(`cannot tell the ${surface}'s tooltip's stacking: no shared ancestor`);
        if (!isAbove)
            faults.push(`the ${surface}'s tooltip is drawn under the ${surface === LAYER_SURFACE ? 'tile' : 'menu'}`);
        return judged(faults, `the ${surface}'s tooltip shows the row's text, above the ${surface}`);
    }

    /**
     * @param {{surface: string}} target - Which tooltip.
     * @returns {object} tooltip-hidden's answer.
     */
    function judgeTooltipHidden({surface}) {
        const isShown = readField(surfaceTooltip(extensionObject(), surface), '_isShown', "the tooltip's shown mark");
        return judged(isShown ? [`the ${surface}'s tooltip is still shown`] : [], `the ${surface}'s tooltip is hidden`);
    }

    /**
     * Loads what the pointer requests judge by from the extension's own modules: the tooltips' words
     * (lib/cockpitTooltipLines.js), what a caption's tooltip reads (lib/captionTooltipReadings.js) and the clock label
     * it writes a stamp with (cockpitSourceDrawing.js), the waiting bay's order (lib/sessionOrder.js) and the Sessions
     * tile's groups (lib/sessionsTileContent.js), and the monitor's lanes (lib/monitorLanes.js).
     *
     * @returns {Promise<object>} The exports the pointer requests use, by name.
     */
    async function importPointerModules() {
        const modulePathParts = [
            TOOLTIP_LINES_MODULE_PATH_PARTS, CAPTION_READINGS_MODULE_PATH_PARTS, SOURCE_DRAWING_MODULE_PATH_PARTS,
            SESSION_ORDER_MODULE_PATH_PARTS, SESSIONS_CONTENT_MODULE_PATH_PARTS, MONITOR_LANES_MODULE_PATH_PARTS,
            MORE_MENU_ENTRIES_MODULE_PATH_PARTS,
        ];
        const [tooltipLines, captionReadings, sourceDrawing, sessionOrder, sessionsContent, monitorLanes,
            moreMenuEntries] = await Promise.all(modulePathParts.map(pathParts => import(extensionModuleUrl(pathParts))));
        return {
            captionTooltipLines: tooltipLines.captionTooltipLines, laneTooltipLines: tooltipLines.laneTooltipLines,
            cpuLane: monitorLanes.MonitorLane.CPU, moreLineTooltipLines: tooltipLines.moreLineTooltipLines,
            moreLineDestinationLine: moreMenuEntries.MORE_LINE_DESTINATION_LINE,
            sessionTooltipLines: tooltipLines.sessionTooltipLines,
            captionTooltipReadingsOf: captionReadings.captionTooltipReadingsOf,
            formatClockLabel: sourceDrawing.formatClockLabel,
            longestWaitingSessionOf: sessionOrder.longestWaitingSessionOf,
            isWaitingOnYou: sessionOrder.isWaitingOnYou, sessionsInGroups: sessionsContent.sessionsInGroups,
        };
    }

    /**
     * @param {object} stateObj - The extension's object.
     * @returns {Array<object>} The rows of the sessions source the cockpit client holds now.
     * @throws {CouldNotJudgeError} When the client holds no list of sessions.
     */
    function clientSessionRows(stateObj) {
        const cockpitClient = readField(stateObj, '_cockpitClient', "the extension's cockpit client");
        const sessionRows = cockpitClient?.sourcesByName?.sessions?.rows;
        if (!Array.isArray(sessionRows))
            throw new CouldNotJudgeError('the cockpit client holds no list of sessions');
        return sessionRows;
    }

    /**
     * @param {object} stateObj - The extension's object.
     * @returns {Set<string>} The ids of the sessions the layer's Sessions tile lists: its shown rows'.
     */
    function listedSessionIds(stateObj) {
        const shownRows = sessionRowsOf(stateObj, LAYER_SURFACE).filter(row => row.actor.visible);
        return new Set(shownRows.map(row => row.sessionId));
    }

    /**
     * The cell of the first caption plate whose captions hold a caption.
     *
     * @param {object} layer - The cockpit layer.
     * @param {string} caption - The caption (lib/plateCaptions.js PlateCaption).
     * @returns {object} The cell.
     * @throws {MissingPartError|CouldNotJudgeError} When no plate shows it, or a plate's captions or cells cannot be
     *     read.
     */
    function plateCellOf(layer, caption) {
        const partsById = layerParts(layer);
        for (const {plateId} of listField(layer, '_plates', "the layer's plates")) {
            const plate = partsById.get(plateId);
            const plateCaptions = readField(plate, '_plateCaptions', `the captions of ${plateId}`);
            const captionIndex = listField(plateCaptions, 'captions', `the captions of ${plateId}`).indexOf(caption);
            if (captionIndex >= 0) {
                const cellParts = listField(plate, '_cells', `the cells of ${plateId}`)[captionIndex];
                return readField(cellParts, 'cell', `the "${caption}" cell of ${plateId}`);
            }
        }
        throw new MissingPartError(`no caption plate shows "${caption}"`);
    }

    /**
     * Requires "Waiting on you" lit: the step points at it, and only a lit one takes a click to a session.
     *
     * @param {object} stateObj - The extension's object.
     * @param {Array<object>} sessionRows - The sessions the client holds.
     * @param {function(object): boolean} isWaitingOnYou - Whether a session row waits on you (lib/sessionOrder.js).
     * @returns {string[]} The captions lit, in their order.
     * @throws {CouldNotJudgeError|MissingPartError} With no session waiting, or the caption not lit.
     */
    function requireWaitingLit(stateObj, sessionRows, isWaitingOnYou) {
        const waitingCount = sessionRows.filter(isWaitingOnYou).length;
        if (waitingCount === 0)
            throw new CouldNotJudgeError(`no session waits, so "${WAITING_CAPTION}" has nothing to show`);
        const litCaptions = readField(topBarIndicator(stateObj), 'litCaptions', 'what the top bar lights');
        const litCaptionIds = litCaptions?.captions ?? [];
        if (!litCaptionIds.includes(WAITING_CAPTION))
            throw new MissingPartError(`"${WAITING_CAPTION}" is not lit, with ${waitingCount} sessions waiting`);
        return litCaptionIds;
    }

    /**
     * The dropdown's "Waiting on you" cell: the open menu's caption line holds a cell per lit caption, in their order.
     *
     * @param {object} stateObj - The extension's object.
     * @param {object} modules - From importPointerModules.
     * @returns {{actor: object, partWords: string, sessionId: string}} The cell, and the session a click on it goes to.
     * @throws {CouldNotJudgeError|MissingPartError} With the menu closed, or no such cell.
     */
    function dropdownWaitingTarget(stateObj, modules) {
        const indicator = topBarIndicator(stateObj);
        if (!readField(indicator, 'menu', "the dropdown's menu").isOpen)
            throw new CouldNotJudgeError("the dropdown's menu is not open");
        const sessionRows = clientSessionRows(stateObj);
        const litCaptionIds = requireWaitingLit(stateObj, sessionRows, modules.isWaitingOnYou);
        const captionsRow = readField(indicator, '_captionsRow', "the dropdown's caption line");
        const cell = captionsRow.get_children()[litCaptionIds.indexOf(WAITING_CAPTION)] ?? null;
        if (cell === null)
            throw new MissingPartError(`the dropdown's caption line has no "${WAITING_CAPTION}" cell`);
        const sessionId = modules.longestWaitingSessionOf(sessionRows).id;
        return {actor: cell, partWords: `the dropdown's "${WAITING_CAPTION}" cell`, sessionId};
    }

    /**
     * The layer's part pointer-part points at: a plate's caption cell, the monitor tile's CPU lane (its present in
     * the now column) or its CPU plot (the area over the CPU trace), the first "+N more" line the Sessions tile
     * shows (null with none, and how many sessions the tile does not list), or Heaviest's row of a window's app.
     *
     * @param {object} stateObj - The extension's object.
     * @param {string} part - WAITING_PART, CPU_WAIT_PART, CPU_LANE_PART, CPU_PLOT_PART, MORE_LINE_PART or
     *     APP_ROW_PART.
     * @param {object} modules - From importPointerModules.
     * @param {number|undefined} pid - For APP_ROW_PART, the process whose window's app the row is of.
     * @returns {{actor: object|null, partWords?: string, sessionId?: string|null, moreLineState?: string,
     *     unlistedCount?: number}} The part.
     * @throws {CouldNotJudgeError|MissingPartError} For an unknown part, or one that is not there.
     */
    function layerPartTarget(stateObj, part, modules, pid) {
        const layer = cockpitLayer(stateObj);
        switch (part) {
        case WAITING_PART: {
            const sessionRows = clientSessionRows(stateObj);
            requireWaitingLit(stateObj, sessionRows, modules.isWaitingOnYou);
            const sessionId = modules.longestWaitingSessionOf(sessionRows).id;
            const partWords = `the plate's "${WAITING_CAPTION}" cell`;
            return {actor: plateCellOf(layer, WAITING_CAPTION), partWords, sessionId};
        }
        case CPU_WAIT_PART:
            return {actor: plateCellOf(layer, CPU_WAIT_CAPTION), partWords: `the plate's "${CPU_WAIT_CAPTION}" cell`,
                sessionId: null};
        case CPU_LANE_PART: {
            const lanes = listField(layerTile(layer, SYSTEM_CARD_ID), '_laneHoverRows', "the monitor tile's lanes");
            const laneActor = lanes[CPU_LANE_INDEX]?.actor;
            if (!laneActor)
                throw new MissingPartError('the monitor tile has no CPU lane');
            return {actor: laneActor, partWords: "the monitor tile's CPU lane", sessionId: null};
        }
        case CPU_PLOT_PART: {
            const plotAreas = listField(layerTile(layer, SYSTEM_CARD_ID), '_plotAreaRows', "the monitor tile's plot");
            const plotActor = plotAreas[CPU_PLOT_INDEX]?.actor;
            if (!plotActor)
                throw new MissingPartError('the monitor tile has no CPU plot area');
            return {actor: plotActor, partWords: "the monitor tile's CPU plot", sessionId: null};
        }
        case MORE_LINE_PART: {
            const columns = readField(layerTile(layer, SESSIONS_CARD_ID), '_columns', "the Sessions tile's columns");
            const moreLines = readField(columns, '_moreSlotByState', 'the Sessions tile\'s "+N more" lines');
            const [moreLineState, moreLine] =
                Object.entries(moreLines).find(([, slot]) => slot.actor.visible) ?? [null, null];
            if (moreLine === null) {
                const listedIds = listedSessionIds(stateObj);
                const unlistedCount = clientSessionRows(stateObj).filter(row => !listedIds.has(row.id)).length;
                return {actor: null, unlistedCount};
            }
            const hoverRow = readField(moreLine, 'hoverRow', 'a "+N more" line\'s hover row');
            return {actor: hoverRow.actor, partWords: 'the "+N more" line', sessionId: null, moreLineState};
        }
        case APP_ROW_PART:
            return appRowTarget(layer, pid);
        default:
            throw new CouldNotJudgeError(`unknown part '${part}' of the layer: ${LAYER_POINTER_PARTS.join(', ')}`);
        }
    }

    /**
     * Heaviest's row of the app of a process's window: the first that shows, by CPU then by memory. The app is the
     * one the window's Wayland app id names, as the sampler keys an app's group ('app:<id>').
     *
     * @param {object} layer - The cockpit's layer.
     * @param {number} pid - The window's process.
     * @returns {{actor: object, partWords: string, sessionId: null, groupKey: string, hoverRow: object}} The row.
     * @throws {CouldNotJudgeError} With no pid, when the process has no window, or the window no app id.
     * @throws {MissingPartError} When Heaviest shows no row of that app.
     */
    function appRowTarget(layer, pid) {
        if (!Number.isInteger(pid))
            throw new CouldNotJudgeError(`${APP_ROW_PART} needs the pid of a window, got ${pid}`);
        const appId = windowOfPid(pid).get_wm_class();
        if (!appId)
            throw new CouldNotJudgeError(`the window of pid ${pid} has no app id`);
        const groupKey = `${APP_GROUP_KEY_PREFIX}${appId}`;
        const tile = layerTile(layer, APPS_CARD_ID);
        const shownSlots = HEAVIEST_COLUMN_FIELDS.flatMap(fieldName => {
            const column = readField(tile, fieldName, `Heaviest's ${fieldName}`);
            return listField(column, 'rowSlots', `the rows of Heaviest's ${fieldName}`);
        }).filter(rowSlot => rowSlot.hoverRow.actor.visible);
        const rowSlot = shownSlots.find(shownSlot => shownSlot.row?.groupKey === groupKey);
        if (!rowSlot)
            throw new MissingPartError(`Heaviest shows no row of ${groupKey}, the app of pid ${pid}'s window`);
        return {
            actor: rowSlot.hoverRow.actor, partWords: `Heaviest's row of ${rowSlot.row.name}`, sessionId: null,
            groupKey, hoverRow: rowSlot.hoverRow,
        };
    }

    /**
     * Gives the middle of a part a pointer step hovers or clicks, and records it, with its theme node as it is before
     * the hover, for part-tooltip. With no "+N more" line shown, says so (isShown false): ok while the Sessions tile
     * lists every session the client holds, bad while it does not.
     *
     * @param {{surface: string, part: string, pid?: number}} target - The surface, and its part (with, for
     *     APP_ROW_PART, the process whose window's app the row is of).
     * @returns {Promise<object>} pointer-part's answer, with x, y, rect (the part's rectangle on the stage),
     *     isShown and sessionId (the session a click on "Waiting on you" goes to, else null).
     */
    async function pointAtPart({surface, part, pid}) {
        checkState.pointedPart = null;
        const modules = await importPointerModules();
        const stateObj = extensionObject();
        if (surface !== LAYER_SURFACE && surface !== DROPDOWN_SURFACE)
            throw new CouldNotJudgeError(`unknown surface '${surface}': ${LAYER_SURFACE} or ${DROPDOWN_SURFACE}`);
        if (surface === DROPDOWN_SURFACE && part !== WAITING_PART)
            throw new CouldNotJudgeError(`unknown part '${part}' of the dropdown: ${WAITING_PART}`);
        const target = surface === LAYER_SURFACE
            ? layerPartTarget(stateObj, part, modules, pid) : dropdownWaitingTarget(stateObj, modules);
        if (target.actor === null) {
            const unlistedFault =
                `${target.unlistedCount} session(s) the Sessions tile does not list, and no "+N more" line shows`;
            return judged(target.unlistedCount > 0 ? [unlistedFault] : [],
                'no "+N more" line: the Sessions tile lists every session', {isShown: false});
        }
        const rect = stageRect(target.actor);
        if (!target.actor.mapped || rect.width <= 0 || rect.height <= 0)
            return badAnswer([`${target.partWords} is not on screen`]);
        checkState.pointedPart = {
            surface, part, actor: target.actor, partWords: target.partWords,
            themeNode: target.actor.get_theme_node(), moreLineState: target.moreLineState ?? null,
        };
        return okAnswer(`${target.partWords} at ${describeRect(rect)}`, {
            x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, rect, isShown: true, sessionId: target.sessionId,
        });
    }

    /**
     * The extension's own words for the part pointed at, for what the clients hold now: a caption's as the plate and
     * the dropdown read them (a plate's caption other than its Stale says what the dropdown's does), the CPU lane's
     * from the pulse client's latest snapshot and history, and a "+N more" line's for the sessions of its group the
     * tile does not list.
     *
     * @param {object} stateObj - The extension's object.
     * @param {object} pointedPart - checkState.pointedPart.
     * @param {object} modules - From importPointerModules.
     * @returns {string[]} The lines.
     */
    function expectedPartLines(stateObj, pointedPart, modules) {
        if (pointedPart.part === CPU_LANE_PART) {
            const pulseClient = readField(stateObj, '_client', "the extension's pulse client");
            const {isLive, lastGoodClockLabel, latestSnapshot} = pulseClient;
            const values = pulseClient.cpuHistory.values();
            return modules.laneTooltipLines(modules.cpuLane, {
                values, isLive, lastGoodClockLabel, isActivatable: true, snapshot: latestSnapshot,
            }) ?? [];
        }
        if (pointedPart.part === MORE_LINE_PART) {
            const listedIds = listedSessionIds(stateObj);
            const {rowsByState} = modules.sessionsInGroups(clientSessionRows(stateObj));
            const hiddenRows = rowsByState[pointedPart.moreLineState].filter(row => !listedIds.has(row.id));
            // The desktop's line opens a menu of them, and says so last.
            return [...modules.moreLineTooltipLines(hiddenRows), modules.moreLineDestinationLine];
        }
        const readings = modules.captionTooltipReadingsOf({
            litCaptions: topBarIndicator(stateObj).litCaptions ?? null, pulseClient: stateObj._client ?? null,
            cockpitClient: stateObj._cockpitClient ?? null, formatClockLabel: modules.formatClockLabel,
        });
        return modules.captionTooltipLines(CAPTION_OF_PART[pointedPart.part], readings) ?? [];
    }

    /**
     * Judges a session row's tooltip by its words alone (a row lights on hover, so its look is not judged): the
     * surface's tooltip shows the extension's words for the session of its first shown row, as the client holds it.
     *
     * @param {object} stateObj - The extension's object.
     * @param {string} surface - LAYER_SURFACE or DROPDOWN_SURFACE.
     * @param {object} modules - From importPointerModules.
     * @returns {object} part-tooltip's answer for a session row.
     */
    function judgeSessionRowTooltip(stateObj, surface, modules) {
        const row = firstShownSessionRow(sessionRowsOf(stateObj, surface));
        if (row === null)
            return badAnswer([`the ${surface} shows no session row`]);
        const sessionRow = clientSessionRows(stateObj).find(candidate => candidate.id === row.sessionId) ?? null;
        if (sessionRow === null)
            return badAnswer([`the ${surface}'s first row is for ${row.sessionId}, which the client does not hold`]);
        const tooltip = surfaceTooltip(stateObj, surface);
        const label = readField(tooltip, '_label', "the tooltip's label");
        if (readField(tooltip, '_isShown', "the tooltip's shown mark") !== true || label === null)
            return badAnswer([`the ${surface}'s tooltip is not shown`]);
        const expectedText = modules.sessionTooltipLines(sessionRow).join(TOOLTIP_LINE_SEPARATOR);
        const wordsFault = `the ${surface}'s tooltip reads '${label.text}', not the words for ${row.sessionId}, ` +
            `'${expectedText}'`;
        return judged(label.text === expectedText ? [] : [wordsFault],
            `the ${surface}'s tooltip shows the extension's words for its first session row`);
    }

    /**
     * Judges the tooltip of the part pointer-part last pointed at, after the pointer's move onto it: shown with the
     * extension's own words for the part now (expectedPartLines), on screen, drawn above the part (the layer's) or the
     * open menu (the dropdown's), and the part's look unchanged by the hover: its theme node paints as the one
     * recorded before it (St.ThemeNode.paint_equal), so the enter changed no pixel. A session row is judged by its
     * words alone (judgeSessionRowTooltip), with no point first.
     *
     * @param {{surface: string, part: string}} target - The surface, and its part.
     * @returns {Promise<object>} part-tooltip's answer.
     */
    async function judgePartTooltip({surface, part}) {
        const modules = await importPointerModules();
        const stateObj = extensionObject();
        if (part === SESSION_ROW_PART)
            return judgeSessionRowTooltip(stateObj, surface, modules);
        if (part === CPU_PLOT_PART) {
            throw new CouldNotJudgeError(
                "the monitor tile's CPU plot has no tooltip: a pointer over it shows the moment");
        }
        if (part === APP_ROW_PART)
            throw new CouldNotJudgeError("Heaviest's rows show a tooltip of their own, which part-tooltip does not " +
                'judge');
        const pointedPart = checkState.pointedPart ?? null;
        if (pointedPart?.surface !== surface || pointedPart?.part !== part)
            throw new CouldNotJudgeError(`the ${surface}'s ${part} was not pointed at last: pointer-part comes first`);
        const {actor, partWords} = pointedPart;
        const expectedText = expectedPartLines(stateObj, pointedPart, modules).join(TOOLTIP_LINE_SEPARATOR);
        const indicator = surface === DROPDOWN_SURFACE ? topBarIndicator(stateObj) : null;
        const tooltip = surface === LAYER_SURFACE
            ? surfaceTooltip(stateObj, LAYER_SURFACE)
            : readField(indicator, '_captionsTooltip', "the dropdown's captions' tooltip");
        const label = readField(tooltip, '_label', "the tooltip's label");
        if (readField(tooltip, '_isShown', "the tooltip's shown mark") !== true || label === null)
            return badAnswer([`${partWords}'s tooltip is not shown`]);
        const faults = [];
        if (!label.visible || !label.mapped)
            faults.push(`${partWords}'s tooltip is marked shown but not on screen`);
        if (label.text !== expectedText)
            faults.push(`${partWords}'s tooltip reads '${label.text}', not '${expectedText}'`);
        const coveredActor = surface === LAYER_SURFACE
            ? actor : readField(indicator.menu, 'actor', "the dropdown's menu actor");
        const isAbove = isPaintedAbove(label, coveredActor);
        if (isAbove === null)
            throw new CouldNotJudgeError(`cannot tell the stacking of ${partWords}'s tooltip: no shared ancestor`);
        if (!isAbove)
            faults.push(`${partWords}'s tooltip is drawn under it`);
        // A "+N more" line opens a menu, so it lights under the pointer as a row that takes a click does; every other
        // part pointed at keeps its look.
        const isRestyled = !actor.get_theme_node().paint_equal(pointedPart.themeNode);
        const isLitByHover = part === MORE_LINE_PART;
        if (isRestyled !== isLitByHover)
            faults.push(isLitByHover ? `the hover did not light ${partWords}` : `the hover restyled ${partWords}`);
        const lookWords = isLitByHover ? 'the hover lit it' : 'the hover restyled nothing';
        return judged(faults, `${partWords}'s tooltip shows the extension's words for it, above it; ${lookWords}`);
    }

    /**
     * Judges whether a part of the layer is hovered as asked, by its actor's hover, which St keeps on a hover-tracked
     * actor (the monitor tile's lanes and plot areas are): perf --pointer's check that its pointer is on the CPU plot,
     * or off it. The hover is the actor's own, whatever the tooltip or the moment shows.
     *
     * @param {{surface: string, part: string, isHovered: boolean}} target - The surface, its part, and whether the
     *     pointer is to be on the part.
     * @returns {Promise<object>} part-hover's answer, with isHovered, the part's hover now, when ok.
     * @throws {CouldNotJudgeError} For a surface other than the layer, isHovered not a boolean, an unknown part, one
     *     not shown, or one that is not there: a part that is not there has no hover to judge.
     */
    async function judgePartHover({surface, part, isHovered, pid}) {
        if (surface !== LAYER_SURFACE)
            throw new CouldNotJudgeError(`part-hover reads the ${LAYER_SURFACE}'s parts, not the ${surface}'s`);
        if (typeof isHovered !== 'boolean')
            throw new CouldNotJudgeError(`isHovered is true or false, got ${isHovered}`);
        const modules = await importPointerModules();
        let target;
        try {
            target = layerPartTarget(extensionObject(), part, modules, pid);
        } catch (error) {
            if (error instanceof MissingPartError)
                throw new CouldNotJudgeError(error.message);
            throw error;
        }
        if (target.actor === null)
            throw new CouldNotJudgeError('no "+N more" line shows, so none can be hovered');
        const isHoveredNow = target.actor.hover === true;
        const hoverWords = isHoveredNow ? 'is hovered' : 'is not hovered';
        const wantedWords = isHovered ? 'where the pointer is to be on it' : 'where the pointer is to be off it';
        const faults = isHoveredNow === isHovered ? [] : [`${target.partWords} ${hoverWords}, ${wantedWords}`];
        return judged(faults, `${target.partWords} ${hoverWords}, as asked`, {isHovered: isHoveredNow});
    }

    /**
     * Whether Heaviest's row of the app of a process's window takes a click: a pointer step hovers it first, and the
     * row takes one only once the look for the app's window that the hover starts has found it (or at once where a
     * system monitor is installed). Bad, so a poll waits, while it takes none.
     *
     * @param {{pid: number}} target - The window's process.
     * @returns {object} app-row-clickable's answer.
     * @throws {CouldNotJudgeError} With no pid, or no window or app id for it.
     */
    function judgeAppRowClickable({pid}) {
        let target;
        try {
            target = appRowTarget(cockpitLayer(extensionObject()), pid);
        } catch (error) {
            if (error instanceof MissingPartError)
                return badAnswer([error.message]);
            throw error;
        }
        const takesClick = target.hoverRow.rowId === target.groupKey;
        const faults = takesClick ? [] : [`${target.partWords} takes no click yet`];
        return judged(faults, `${target.partWords} takes a click`);
    }

    /**
     * @param {{pid: number}} target - The window's process.
     * @returns {object} window-shown's answer, with the window's title.
     */
    function judgeWindowShown({pid}) {
        const window = normalWindows().find(candidate => candidate.get_pid() === pid);
        if (!window)
            return badAnswer([`no window of pid ${pid} yet`]);
        return okAnswer(`a window of pid ${pid}`, {title: window.get_title()});
    }

    /**
     * Moves a window to the first corner of the work area where its frame does not overlap a card's tile.
     *
     * @param {{pid: number, cardId: string}} target - The window's process, and the card to keep clear of.
     * @returns {object} place-window-clear's answer, with the corner's x and y.
     */
    function placeWindowClear({pid, cardId}) {
        const window = windowOfPid(pid);
        const cardRect = layerCardRect(cardId);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX);
        const {width, height} = window.get_frame_rect();
        const rightX = workArea.x + workArea.width - width;
        const bottomY = workArea.y + workArea.height - height;
        const corners = [[workArea.x, workArea.y], [rightX, workArea.y], [workArea.x, bottomY], [rightX, bottomY]];
        const clearCorner = corners.find(([x, y]) => !doRectsOverlap({x, y, width, height}, cardRect));
        if (!clearCorner) {
            throw new CouldNotJudgeError(
                `no corner of the work area keeps a ${width}x${height} window clear of the ${cardId} card`);
        }
        const [x, y] = clearCorner;
        window.move_frame(true, x, y);
        return okAnswer(`moved to ${x},${y}`, {x, y});
    }

    /**
     * Whether the harness's window is clear of a card: pending while it overlaps, since place-window-clear's move may
     * not have landed yet (the harness asks again; still overlapping at the end is could-not-judge, its own setup).
     *
     * @param {{pid: number, cardId: string}} target - The window's process, and the card.
     * @returns {object} window-clear's answer: ok or pending.
     */
    function judgeWindowClear({pid, cardId}) {
        const frameRect = windowOfPid(pid).get_frame_rect();
        if (doRectsOverlap(frameRect, layerCardRect(cardId)))
            return pendingAnswer(`the window of pid ${pid} at ${describeRect(frameRect)} overlaps the ${cardId} card`);
        return okAnswer(`the window of pid ${pid} is clear of the ${cardId} card`);
    }

    /**
     * @param {{pid: number}} target - The window's process.
     * @returns {object} focused-window's answer.
     */
    function judgeFocusedWindow({pid}) {
        const window = windowOfPid(pid);
        const focusWindow = global.display.focus_window;
        const faults = [];
        if (focusWindow === null)
            faults.push('no window has the focus');
        else if (focusWindow !== window)
            faults.push(`the focus is on pid ${focusWindow.get_pid()}'s window, not ${pid}'s`);
        if (window.minimized)
            faults.push(`pid ${pid}'s window is still minimized`);
        const stackedWindows = global.display.sort_windows_by_stacking(normalWindows());
        if (stackedWindows[stackedWindows.length - 1] !== window)
            faults.push(`pid ${pid}'s window is not the topmost: it did not rise`);
        if (window.demands_attention)
            faults.push(`pid ${pid}'s window demands attention: it flashed rather than rose`);
        return judged(faults, `pid ${pid}'s window has the focus, unminimized and on top`);
    }

    /**
     * Minimizes every normal window: the harness's own setup, so a window that did not minimize could not be judged.
     *
     * @returns {object} minimize-all's answer, with the count of windows.
     * @throws {CouldNotJudgeError} When a window did not minimize.
     */
    function minimizeAll() {
        const windows = normalWindows();
        windows.forEach(window => window.minimize());
        const stillShown = windows.filter(window => !window.minimized).length;
        if (stillShown > 0)
            throw new CouldNotJudgeError(`${stillShown} windows did not minimize`);
        return okAnswer(`${windows.length} windows minimized`, {count: windows.length});
    }

    /**
     * @returns {{focusPid: number|null, minimizedPids: number[]}} The focus and the minimized windows now.
     */
    function windowsSnapshot() {
        const focusWindow = global.display.focus_window;
        const minimizedPids = normalWindows().filter(window => window.minimized)
            .map(window => window.get_pid()).sort((first, second) => first - second);
        return {focusPid: focusWindow === null ? null : focusWindow.get_pid(), minimizedPids};
    }

    /** @returns {object} windows-unchanged's answer. */
    function judgeWindowsUnchanged() {
        if (checkState.rememberedWindows === null)
            throw new CouldNotJudgeError('nothing remembered: remember-windows comes first');
        const remembered = checkState.rememberedWindows;
        const now = windowsSnapshot();
        checkState.rememberedWindows = null;
        const faults = [];
        if (now.focusPid !== remembered.focusPid)
            faults.push(`the focus moved from pid ${remembered.focusPid} to pid ${now.focusPid}`);
        if (JSON.stringify(now.minimizedPids) !== JSON.stringify(remembered.minimizedPids))
            faults.push(`minimized were ${remembered.minimizedPids.join(',')}, now ${now.minimizedPids.join(',')}`);
        return judged(faults, 'no window was activated');
    }

    /**
     * @returns {object} focus-calls-arm's answer: the cockpit client's focusSession wrapped to count its calls and
     *     keep the session each was for.
     */
    function armFocusCount() {
        const cockpitClient = readField(extensionObject(), '_cockpitClient', "the extension's cockpit client");
        if (typeof cockpitClient?.focusSession !== 'function')
            throw new CouldNotJudgeError('the cockpit client has no focusSession');
        disarmFocusCount();
        const focusCount = {cockpitClient, callCount: 0, sessionIds: []};
        const originalFocusSession = cockpitClient.focusSession;
        cockpitClient.focusSession = function (...focusArguments) {
            focusCount.callCount++;
            focusCount.sessionIds.push(focusArguments[0]);
            return originalFocusSession.apply(this, focusArguments);
        };
        checkState.focusCount = focusCount;
        return okAnswer('counting FocusSession calls');
    }

    /** Puts the cockpit client's own focusSession back (the prototype's), if it was wrapped. */
    function disarmFocusCount() {
        if (checkState.focusCount === null)
            return;
        delete checkState.focusCount.cockpitClient.focusSession;
        checkState.focusCount = null;
    }

    /**
     * @param {{expectedCount: number, expectedSessionId?: string}} expectation - How many calls there must have been,
     *     and, where given, the session each must have been for.
     * @returns {object} focus-calls-read's answer.
     */
    function readFocusCount({expectedCount, expectedSessionId}) {
        const focusCount = checkState.focusCount;
        if (focusCount === null)
            throw new CouldNotJudgeError('nothing is counted: focus-calls-arm comes first');
        const isSameClient = extensionObject()._cockpitClient === focusCount.cockpitClient;
        disarmFocusCount();
        if (!isSameClient)
            throw new CouldNotJudgeError('the cockpit client changed while counting: disabled or enabled meanwhile');
        const faults = focusCount.callCount === expectedCount
            ? [] : [`${focusCount.callCount} FocusSession calls, not ${expectedCount}`];
        if (expectedSessionId !== undefined) {
            for (const sessionId of focusCount.sessionIds.filter(calledId => calledId !== expectedSessionId))
                faults.push(`FocusSession for ${sessionId}, not ${expectedSessionId}`);
        }
        const forClause = expectedSessionId === undefined ? '' : `, for ${expectedSessionId}`;
        return judged(faults, `${expectedCount} FocusSession call(s)${forClause}`);
    }

    /**
     * Judges the cover's state against one of three expectations: every tile and caption plate covered, every one
     * visible, or exactly the named tiles and plates visible (the rest frozen); with followedPids, also that the
     * windows followed are exactly those processes' windows. Each plate is judged by its own cover, as a tile is.
     *
     * @param {{expect: string, visible?: string[], visiblePlates?: string[], followedPids?: number[]|null}}
     *     expectation - COVERED_EXPECTATION, VISIBLE_EXPECTATION or CARDS_EXPECTATION; for CARDS_EXPECTATION, the
     *     card ids of the tiles and the plate ids of the plates that must be visible; and, when given, the processes
     *     whose windows must be the ones followed.
     * @returns {object} cover-state's answer.
     */
    function judgeCoverState({expect, visible = [], visiblePlates = [], followedPids = null}) {
        const expectations = [COVERED_EXPECTATION, VISIBLE_EXPECTATION, CARDS_EXPECTATION];
        if (!expectations.includes(expect))
            throw new CouldNotJudgeError(`cover-state expects one of '${expectations.join("', '")}'`);
        const stateObj = extensionObject();
        const layer = cockpitLayer(stateObj);
        const isAnyPartVisible = readField(stateObj, '_isAnyPartVisible', "the extension's visible mark");
        const visiblePartIds = [...readField(stateObj, '_visiblePartIds', "the extension's visible part ids")].sort();
        const partsById = layerParts(layer);
        const drawnCardIds = [...layer.drawnCardIds].sort();
        const plateIds = listField(layer, '_plates', "the layer's plates").map(({plateId}) => plateId);
        const partsToJudge = [
            ...drawnCardIds.map(cardId => ({partId: cardId, part: layerTile(layer, cardId)})),
            ...plateIds.map(plateId => ({partId: plateId, part: partsById.get(plateId)})),
        ];
        const frozenPartIds = new Set(partsToJudge.filter(({partId, part}) => isPartFrozen(part, partId))
            .map(({partId}) => partId));
        const cockpitClient = readField(stateObj, '_cockpitClient', "the extension's cockpit client");
        const seenMarks = [
            readField(stateObj, '_isCockpitSeen', "the extension's seen mark"),
            readField(cockpitClient, '_isWatchWanted', "the cockpit client's watch mark"),
        ];
        const isSubscriptionWanted = readField(cockpitClient, '_isSubscriptionWanted',
            "the cockpit client's subscription mark");
        const wantedVisibleIdsByExpectation = {
            [COVERED_EXPECTATION]: [],
            [VISIBLE_EXPECTATION]: [...drawnCardIds, ...plateIds],
            [CARDS_EXPECTATION]: [...visible, ...visiblePlates],
        };
        const wantedVisibleIds = [...wantedVisibleIdsByExpectation[expect]].sort();
        const wantedVisibleIdSet = new Set(wantedVisibleIds);
        const isAnyPartWantedVisible = wantedVisibleIds.length > 0;
        const judgedPartIds = partsToJudge.map(({partId}) => partId);
        const faults = [];
        if (isAnyPartVisible !== isAnyPartWantedVisible)
            faults.push(`_isAnyPartVisible is ${isAnyPartVisible}`);
        if (JSON.stringify(visiblePartIds) !== JSON.stringify(wantedVisibleIds)) {
            const visibleText = visiblePartIds.join(', ');
            faults.push(`the visible parts are [${visibleText}], not [${wantedVisibleIds.join(', ')}]`);
        }
        const notFrozenIds = judgedPartIds.filter(partId =>
            !wantedVisibleIdSet.has(partId) && !frozenPartIds.has(partId));
        if (notFrozenIds.length > 0)
            faults.push(`${notFrozenIds.join(', ')} not frozen`);
        const stillFrozenIds = judgedPartIds.filter(partId =>
            wantedVisibleIdSet.has(partId) && frozenPartIds.has(partId));
        if (stillFrozenIds.length > 0)
            faults.push(`${stillFrozenIds.join(', ')} still frozen`);
        if (seenMarks.some(isSeen => isSeen !== isAnyPartWantedVisible)) {
            faults.push(isAnyPartWantedVisible ? 'the cockpit is not seen, its watch dropped'
                : 'the cockpit is still seen, its watch wanted');
        }
        if (isSubscriptionWanted !== true)
            faults.push('the cockpit subscription is not held');
        if (followedPids !== null) {
            const followedWindows = readField(stateObj, '_coveringWindows', "the extension's followed windows");
            const byPid = (first, second) => first - second;
            const shownPids = [...followedWindows].map(window => window.get_pid()).sort(byPid);
            const wantedPids = [...followedPids].sort(byPid);
            if (JSON.stringify(shownPids) !== JSON.stringify(wantedPids))
                faults.push(`the windows followed are pids [${shownPids.join(', ')}], not [${wantedPids.join(', ')}]`);
        }
        const okDetailsByExpectation = {
            [COVERED_EXPECTATION]: 'every tile and plate frozen, the watch dropped, the subscription held',
            [VISIBLE_EXPECTATION]: 'every tile and plate visible and drawn, the watch and the subscription held',
            [CARDS_EXPECTATION]: `${wantedVisibleIds.join(', ')} visible and drawn, every other tile and plate ` +
                'frozen, the watch and the subscription held',
        };
        return judged(faults, okDetailsByExpectation[expect]);
    }

    /**
     * The card tile-at-card lays its seam across: the layer's first tile at least SEAM_CARD_MIN_WIDTH_PX wide.
     *
     * @param {object} layer - The cockpit's layer.
     * @returns {{cardId: string, rect: {x: number, y: number, width: number, height: number}}} The card and its
     *     tile's rectangle.
     * @throws {CouldNotJudgeError} When the layer draws no card, or none so wide.
     */
    function seamCard(layer) {
        const tileRects = layer.tileRects();
        if (tileRects.length === 0)
            throw new CouldNotJudgeError('the layer draws no card to tile the windows across');
        const wideCard = tileRects.find(({rect}) => rect.width >= SEAM_CARD_MIN_WIDTH_PX);
        if (!wideCard)
            throw new CouldNotJudgeError(`no card of the layer is ${SEAM_CARD_MIN_WIDTH_PX} px wide`);
        return wideCard;
    }

    /**
     * The parts a column of the work area's full height crosses, in the order given: those whose rectangle overlaps
     * it horizontally. Empty for a column with no width.
     *
     * @param {Array<{rect: object}>} partRects - The layer's tiles or plates, each with its rectangle.
     * @param {{x: number, width: number}} column - The column's left edge and width, in stage pixels.
     * @returns {Array<{rect: object}>} The entries of the parts it crosses.
     */
    function partsCrossingColumn(partRects, {x, width}) {
        const columnRight = x + width;
        return partRects.filter(({rect}) => width > 0 && rect.x < columnRight && rect.x + rect.width > x);
    }

    /**
     * Tiles two windows side by side over the work area, as Super+Left and Super+Right would, with their seam across a
     * card: the left one from the work area's left edge to the seam, the right one from sliverPx right of the seam to
     * the work area's right edge, both its full height. Each is unminimized and unmaximized first, since Mutter does
     * not move a maximized window's frame.
     *
     * @param {{leftPid: number, rightPid: number, sliverPx: number}} tiling - The two windows' processes, and how
     *     wide a column to leave open at the seam.
     * @returns {object} tile-at-card's answer, with the card, the seam's x, each window's placement and the cards the
     *     open column crosses.
     */
    function tileAtCard({leftPid, rightPid, sliverPx}) {
        const layer = cockpitLayer(extensionObject());
        const {cardId, rect: cardRect} = seamCard(layer);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX);
        const seamX = Math.round(cardRect.x + cardRect.width / 2);
        const rightWindowX = seamX + sliverPx;
        const workAreaRight = workArea.x + workArea.width;
        const placements = [
            {pid: leftPid, rect: {x: workArea.x, y: workArea.y, width: seamX - workArea.x, height: workArea.height}},
            {pid: rightPid, rect: {x: rightWindowX, y: workArea.y, width: workAreaRight - rightWindowX,
                height: workArea.height}},
        ];
        placeWindowFrames(placements);
        const openColumn = {x: seamX, width: sliverPx};
        const openCardIds = partsCrossingColumn(layer.tileRects(), openColumn).map(tile => tile.cardId);
        const openPlateIds = partsCrossingColumn(layer.plateRects(), openColumn).map(plate => plate.plateId);
        return okAnswer(`tiled with the seam at x ${seamX}, across the ${cardId} card, ${sliverPx} px open`,
            {cardId, seamX, placements, openCardIds, openPlateIds});
    }

    /**
     * Moves each window's frame to its placement, unminimized and unmaximized first, since Mutter does not move a
     * maximized window's frame.
     *
     * @param {Array<{pid: number, rect: object}>} placements - Each window's process and rectangle.
     * @returns {void}
     */
    function placeWindowFrames(placements) {
        for (const {pid, rect} of placements) {
            const window = windowOfPid(pid);
            window.unminimize();
            // Mutter 50.1's meta_window_unmaximize takes no flags, as its maximize takes none (Meta-18.typelib).
            if (window.is_maximized())
                window.unmaximize();
            window.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        }
    }

    /**
     * The x of a seam between two groups of the layer: halfway across the first gap that no tile or plate spans, with
     * a part on either side of it.
     *
     * @param {Array<{rect: object}>} partRects - The layer's tiles and plates, each with its rectangle.
     * @returns {number} The seam's x, in stage pixels.
     * @throws {CouldNotJudgeError} When every gap has a part across it.
     */
    function seamBetweenGroups(partRects) {
        const rects = partRects.map(({rect}) => rect);
        const rightEdges = [...new Set(rects.map(rect => rect.x + rect.width))].sort((first, second) => first - second);
        for (const rightEdge of rightEdges) {
            const isSpanned = rects.some(rect => rect.x < rightEdge && rect.x + rect.width > rightEdge);
            const leftEdgesBeyond = rects.map(rect => rect.x).filter(leftEdge => leftEdge >= rightEdge);
            if (!isSpanned && leftEdgesBeyond.length > 0)
                return Math.round((rightEdge + Math.min(...leftEdgesBeyond)) / 2);
        }
        throw new CouldNotJudgeError('no gap between two groups of the layer that no tile or plate spans');
    }

    /**
     * Whether one rectangle holds another whole.
     *
     * @param {object} outer - The rectangle that may hold the other.
     * @param {object} inner - The other.
     * @returns {boolean} True when every edge of inner is within outer.
     */
    function isHeldWhole(outer, inner) {
        return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width &&
            inner.y + inner.height <= outer.y + outer.height;
    }

    /**
     * Tiles two windows side by side over the work area, the seam between two groups (seamBetweenGroups), each from
     * halfway up the gap between the plates' bottom line and the tiles' top line to the work area's bottom, so every
     * tile is covered and the band of caption plates above them is open; a window whose plates are to be covered
     * reaches up to the work area's top instead. Either holds where the cockpit is placed again a few pixels off
     * (smaller text at a return moves the tiles up by the plates' lost height): the same parts stay open.
     *
     * @param {{leftPid: number, rightPid: number, isLeftPlateCovered?: boolean, isRightPlateCovered?: boolean}}
     *     peek - The two windows' processes, and which of them also covers the plates above it.
     * @returns {object} plates-peek's answer, with the seam's x, each window's placement, the layer's plate ids and
     *     the plates left open (those no window holds whole).
     */
    function platesPeek({leftPid, rightPid, isLeftPlateCovered = false, isRightPlateCovered = false}) {
        const layer = cockpitLayer(extensionObject());
        const tileRects = layer.tileRects();
        const plateRects = layer.plateRects();
        if (tileRects.length === 0 || plateRects.length === 0)
            throw new CouldNotJudgeError('the layer draws no tile or no caption plate to peek at');
        const seamX = seamBetweenGroups([...tileRects, ...plateRects]);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX);
        const workAreaBottom = workArea.y + workArea.height;
        const tilesTopY = Math.min(...tileRects.map(({rect}) => rect.y));
        const platesBottomY = Math.max(...plateRects.map(({rect}) => rect.y + rect.height));
        const openWindowTopY = tilesTopY - Math.floor((tilesTopY - platesBottomY) / 2);
        const placementOf = (pid, x, rightX, isPlateCovered) => {
            const y = isPlateCovered ? workArea.y : openWindowTopY;
            return {pid, rect: {x, y, width: rightX - x, height: workAreaBottom - y}};
        };
        const placements = [
            placementOf(leftPid, workArea.x, seamX, isLeftPlateCovered),
            placementOf(rightPid, seamX, workArea.x + workArea.width, isRightPlateCovered),
        ];
        placeWindowFrames(placements);
        const isPlateOpen = ({rect}) => !placements.some(placement => isHeldWhole(placement.rect, rect));
        const openPlateIds = plateRects.filter(isPlateOpen).map(({plateId}) => plateId);
        const plateIds = plateRects.map(({plateId}) => plateId);
        return okAnswer(`two windows with the seam at x ${seamX}, ${openPlateIds.length} of ${plateIds.length} ` +
            'plates open', {seamX, placements, plateIds, openPlateIds});
    }

    /**
     * @returns {object} reads-arm's answer: the text measurer's reads counted from here, and the count of the
     *     Sessions tile's columns' decisions noted.
     */
    function armLayerReads() {
        const stateObj = extensionObject();
        const measurer = readField(stateObj, '_lengthsMeasurer', "the extension's text measurer");
        if (typeof measurer?._read !== 'function')
            throw new CouldNotJudgeError('the text measurer has no _read to count');
        disarmLayerReads();
        const decisions = readField(stateObj, '_sessionsColumnCountDecisions', "the column count's decisions");
        const layerReads = {measurer, readCount: 0, decisionCountBefore: decisions.count};
        const originalRead = measurer._read;
        measurer._read = function (...readArguments) {
            layerReads.readCount++;
            return originalRead.apply(this, readArguments);
        };
        checkState.layerReads = layerReads;
        return okAnswer("counting the text measurer's reads");
    }

    /** @returns {object} reads-disarm's answer: the text measurer's own _read back, if it was wrapped. */
    function stopCountingLayerReads() {
        disarmLayerReads();
        return okAnswer("the text measurer's reads no longer counted");
    }

    /** Puts the text measurer's own _read back (its class's), if it was wrapped. */
    function disarmLayerReads() {
        const layerReads = checkState.layerReads ?? null;
        if (layerReads === null)
            return;
        delete layerReads.measurer._read;
        checkState.layerReads = null;
    }

    /**
     * @param {{count: number}} burst - How many times to emit it.
     * @returns {object} theme-changed's answer: the stage's theme context's changed emitted that many times.
     */
    function emitThemeChanged({count}) {
        const themeContext = imports.gi.St.ThemeContext.get_for_stage(global.stage);
        for (let emitIndex = 0; emitIndex < count; emitIndex++)
            themeContext.emit('changed');
        return okAnswer(`the theme's changed emitted ${count} times`);
    }

    /**
     * The faults of what reads-read sees against what a step expects; a field the step leaves out is not judged.
     *
     * @param {object} seen - What is shown, by the fields of LAYER_READS_WORDS.
     * @param {object} expected - What the step expects, by the same fields.
     * @returns {string[]} The faults; none where all is as expected.
     */
    function layerReadsFaults(seen, expected) {
        return Object.entries(expected)
            .filter(([fieldName, expectedValue]) => fieldName in LAYER_READS_WORDS && seen[fieldName] !== expectedValue)
            .map(([fieldName, expectedValue]) =>
                `${LAYER_READS_WORDS[fieldName]}: ${seen[fieldName]}, not ${expectedValue}`);
    }

    /**
     * @param {object} expectation - What the step expects (layerReadsFaults), and isLastRead to stop counting.
     * @returns {object} reads-read's answer.
     */
    function readLayerReads({isLastRead = false, ...expected}) {
        const layerReads = checkState.layerReads ?? null;
        if (layerReads === null)
            throw new CouldNotJudgeError('nothing is counted: reads-arm comes first');
        const stateObj = extensionObject();
        const measurer = readField(stateObj, '_lengthsMeasurer', "the extension's text measurer");
        if (isLastRead)
            disarmLayerReads();
        if (measurer !== layerReads.measurer)
            throw new CouldNotJudgeError('the text measurer changed while counting: disabled or enabled meanwhile');
        const decisions = readField(stateObj, '_sessionsColumnCountDecisions', "the column count's decisions");
        const plateIds = listField(cockpitLayer(stateObj), '_plates', "the layer's plates").map(({plateId}) => plateId);
        const stampedPartIds = Object.keys(readField(stateObj, '_frozenPaintedAtUsecByPartId',
            "the frozen repaints' stamps"));
        const seen = {
            readCount: layerReads.readCount,
            isLayerReading: readField(measurer, '_showingReaderNames', "the measurer's readers").has(LAYER_READER_NAME),
            isStale: readField(measurer, '_isStale', "the measurer's stale mark"),
            decisionCount: decisions.count - layerReads.decisionCountBefore,
            lastMomentName: decisions.lastMomentName,
            isPlateStamped: stampedPartIds.some(partId => plateIds.includes(partId)),
        };
        return judged(layerReadsFaults(seen, expected), `as expected: ${JSON.stringify(seen)}`);
    }

    /**
     * Whether each window's frame is where tile-at-card placed it: pending while one is not, since the move may not
     * have landed yet (the harness asks again; still elsewhere at the end is could-not-judge, its own setup).
     *
     * @param {{placements: Array<{pid: number, rect: object}>}} placed - tile-at-card's placements.
     * @returns {object} windows-placed's answer: ok or pending.
     */
    function judgeWindowsPlaced({placements}) {
        const misplacedTexts = placements.flatMap(({pid, rect}) => {
            const frameText = describeRect(windowOfPid(pid).get_frame_rect());
            const placementText = describeRect(rect);
            return frameText === placementText ? [] : [`pid ${pid}'s window is at ${frameText}, not ${placementText}`];
        });
        if (misplacedTexts.length > 0)
            return pendingAnswer(misplacedTexts.join('; '));
        return okAnswer('every window where it was placed');
    }

    /**
     * @param {{surface: string, name: string}} expectation - Which card or tile, and the name its first row must show.
     * @returns {object} row-name's answer.
     */
    function judgeRowName({surface, name}) {
        const row = firstShownSessionRow(sessionRowsOf(extensionObject(), surface));
        const shownName = row?.nameLabel.text ?? null;
        return judged(shownName === name ? [] : [`the ${surface}'s first session row shows ${shownName}, not ${name}`],
            `the ${surface}'s first session row shows ${name}`);
    }

    /**
     * The words the dropdown's line gives the waiting caption, upper-cased as machineCaptionsRow.js draws them.
     *
     * @param {string} countText - The count.
     * @returns {string} For example '5 WAITING ON YOU'.
     */
    function waitingCellWords(countText) {
        return `${countText} ${WAITING_CAPTION_WORDS}`.toUpperCase();
    }

    /**
     * @param {{countText: string, isLitAtOnce?: boolean}} expectation - The count the disc must show, and whether the
     *     mark must have been lit at once (neither the disc nor the ring has the fading class), as it is first drawn
     *     after an enable.
     * @returns {object} top-bar-mark's answer.
     */
    function judgeTopBarMark({countText, isLitAtOnce = false}) {
        if (typeof countText !== 'string' || countText === '')
            throw new CouldNotJudgeError('top-bar-mark expects the count the disc shows (countText)');
        const indicator = topBarIndicator(extensionObject());
        const mark = readField(indicator, '_machineMark', "the top bar's mark");
        const disc = readField(mark, '_disc', "the mark's disc");
        const ring = readField(mark, '_ring', "the mark's ring");
        const shownCountText = readField(readField(mark, '_countLabel', "the disc's count"), 'text',
            "the disc's count text");
        const captionsRow = readField(indicator, '_captionsRow', "the dropdown's caption line");
        const firstCellWords = captionsRow.get_children()[0]?.child?.text ?? null;
        const expectedCellWords = waitingCellWords(countText);
        const faults = [];
        if (disc.visible !== true)
            faults.push('the disc is not shown');
        if (ring.visible !== false)
            faults.push('the ring is shown');
        if (shownCountText !== countText)
            faults.push(`the disc shows ${shownCountText}, not ${countText}`);
        if (firstCellWords !== expectedCellWords)
            faults.push(`the dropdown's line starts with ${firstCellWords}, not ${expectedCellWords}`);
        if (isLitAtOnce) {
            const markParts = {disc, ring};
            for (const [partName, part] of Object.entries(markParts)) {
                if (part.has_style_class_name(MARK_FADE_IN_STYLE_CLASS))
                    faults.push(`the ${partName} ${FADED_IN_AFTER_AN_ENABLE_WORDS}`);
            }
        }
        const litClause = isLitAtOnce ? ', lit at once' : '';
        return judged(faults,
            `the disc shows ${countText}${litClause}; the dropdown's line starts with ${expectedCellWords}`);
    }

    /**
     * The parts that draw "Waiting on you" in the cockpit, as they stand: every caption plate's filled cell, and the
     * wait edge and the age of each waiting row the layer's Sessions tile shows, each with the name a fault gives it.
     *
     * @param {object} layer - The cockpit layer.
     * @returns {{filledCellCount: number, waitingRowCount: number, parts: Array<[string, object]>}} How many cells
     *     are filled and waiting rows shown, and each of their parts, named.
     */
    function cockpitWaitingParts(layer) {
        const partsById = layerParts(layer);
        const filledCells = listField(layer, '_plates', "the layer's plates")
            .flatMap(({plateId}) => listField(partsById.get(plateId), '_cells', "a caption plate's cells"))
            .map(cellActors => readField(cellActors, 'cell', "a caption plate's cell"))
            .filter(cell => cell.has_style_class_name(FILLED_PLATE_CELL_STYLE_CLASS));
        const columns = readField(layerTile(layer, SESSIONS_CARD_ID), '_columns', "the Sessions tile's columns");
        const waitingRows = listField(columns, '_rows', "the Sessions tile's rows")
            .filter(row => row.actor.visible && row.actor.has_style_class_name(WAITING_ROW_STYLE_CLASS));
        const rowParts = waitingRows.flatMap(row => {
            const rowName = readField(row, '_name', "a tile row's name").text;
            return [
                [`the wait edge of ${rowName}'s row`, readField(row, '_waitEdge', "a tile row's wait edge")],
                [`the age of ${rowName}'s row`, readField(row, '_age', "a tile row's age")],
            ];
        });
        const cellParts = filledCells.map(cell => ['a caption plate\'s "Waiting on you" cell', cell]);
        const parts = [...cellParts, ...rowParts];
        return {filledCellCount: filledCells.length, waitingRowCount: waitingRows.length, parts};
    }

    /**
     * A lit waiting part's faults: left before its fade (it paints nothing), or lit otherwise than expected.
     *
     * @param {string} partName - Its name, as a fault gives it.
     * @param {object} part - The cell, edge or age.
     * @param {boolean} isFadeExpected - It must carry its fading class (else it must not).
     * @returns {string[]} The faults, none where it is lit as expected.
     */
    function waitingPartFaults(partName, part, isFadeExpected) {
        if (part.has_style_class_name(WAITING_BEFORE_FADE_STYLE_CLASS))
            return [`${partName} ${STILL_BEFORE_ITS_FADE_WORDS}`];
        const isFadedIn = part.has_style_class_name(WAITING_FADE_IN_STYLE_CLASS);
        if (isFadeExpected && !isFadedIn)
            return [`${partName} ${LIT_AT_ONCE_WITH_THE_COCKPIT_SEEN_WORDS}`];
        if (!isFadeExpected && isFadedIn)
            return [`${partName} ${PART_FADED_IN_AFTER_AN_ENABLE_WORDS}`];
        return [];
    }

    /**
     * The top bar's faults where "Waiting on you" faded in with the cockpit seen: the mark's disc must carry its own
     * fading class, and the dropdown's waiting cell, its menu closed, must be lit at once (machineCaptionsRow.js fades
     * it only in an open menu). Could not judge with the menu open.
     *
     * @param {object} indicator - The top bar indicator.
     * @returns {string[]} The faults.
     */
    function topBarWaitingFaults(indicator) {
        const faults = [];
        const mark = readField(indicator, '_machineMark', "the top bar's mark");
        const disc = readField(mark, '_disc', "the mark's disc");
        if (!disc.has_style_class_name(MARK_FADE_IN_STYLE_CLASS))
            faults.push(`the mark's disc ${LIT_AT_ONCE_WITH_THE_COCKPIT_SEEN_WORDS}`);
        if (readField(indicator, 'menu', "the dropdown's menu").isOpen)
            throw new CouldNotJudgeError("the dropdown's menu is open, where its waiting cell may fade");
        const lineCells = readField(indicator, '_captionsRow', "the dropdown's caption line").get_children();
        const waitingCell = lineCells.find(cell => cell.has_style_class_name(FILLED_CAPTION_CELL_STYLE_CLASS));
        const isWaitingCellFaded = [WAITING_FADE_IN_STYLE_CLASS, WAITING_BEFORE_FADE_STYLE_CLASS]
            .some(styleClass => waitingCell?.has_style_class_name(styleClass));
        if (waitingCell === undefined)
            faults.push('the dropdown\'s line shows no "Waiting on you" cell');
        else if (isWaitingCellFaded)
            faults.push(`the dropdown's "Waiting on you" cell ${FADED_IN_IN_A_CLOSED_MENU_WORDS}`);
        return faults;
    }

    /**
     * @param {{expect: string}} expectation - What "Waiting on you" must show (WaitingLightsExpectation).
     * @returns {object} waiting-lights' answer.
     */
    function judgeWaitingLights({expect}) {
        if (!Object.values(WaitingLightsExpectation).includes(expect))
            throw new CouldNotJudgeError(`waiting-lights expects dark, at-once or faded (expect), not ${expect}`);
        const stateObj = extensionObject();
        const {filledCellCount, waitingRowCount, parts} = cockpitWaitingParts(cockpitLayer(stateObj));
        const litCounts = `${filledCellCount} plate cells filled and ${waitingRowCount} waiting rows shown`;
        if (expect === WaitingLightsExpectation.DARK) {
            if (filledCellCount + waitingRowCount > 0)
                return pendingAnswer(`still ${litCounts}`);
            return okAnswer('no plate cell filled and no waiting row shown');
        }
        if (filledCellCount === 0 || waitingRowCount === 0)
            return pendingAnswer(`not lit yet: ${litCounts}`);
        const isFadeExpected = expect === WaitingLightsExpectation.FADED;
        const faults = parts.flatMap(([partName, part]) => waitingPartFaults(partName, part, isFadeExpected));
        if (!isFadeExpected)
            return judged(faults, `${litCounts}, each lit at once`);
        faults.push(...topBarWaitingFaults(topBarIndicator(stateObj)));
        return judged(faults, `${litCounts}, each faded in, the mark's disc too; the closed dropdown's cell at once`);
    }

    /** Removes the draw watch's handlers, if one is armed. */
    function disarmDrawWatch() {
        const watch = checkState.drawWatch;
        if (watch === null)
            return;
        watch.pulseClient.removeHistoryListener(watch.historyListenerId);
        watch.cockpitClient.removeListener(watch.cockpitListenerId);
        watch.labelHandlers.forEach(([nameLabel, handlerId]) => nameLabel.disconnect(handlerId));
        checkState.drawWatch = null;
    }

    /**
     * Whether a surface's pacing has its one-shot fallback armed now: the layer's (_pacing) or the dropdown's
     * (_sessionsPacing on the top bar indicator's cockpit part).
     *
     * @param {object} stateObj - The extension's object.
     * @param {string} surface - LAYER_SURFACE or DROPDOWN_SURFACE.
     * @returns {boolean|null} Armed or not; null when the pacing or its fallback's id cannot be read.
     */
    function isSurfaceFallbackArmed(stateObj, surface) {
        const pacing = surface === DROPDOWN_SURFACE ? topBarIndicator(stateObj)._dropdownSessions?._sessionsPacing
            : cockpitLayer(stateObj)._pacing;
        const fallbackSourceId = pacing?._fallbackSourceId;
        return fallbackSourceId === undefined ? null : fallbackSourceId !== null;
    }

    /**
     * Watches for a name drawn on a surface's sessions card or tile: counts the Samples (a history listener added after
     * the extension's and the indicator's, so for one Sample theirs run first), notes the Sample count when the
     * sessions' change comes (a cockpit listener added after theirs), and notes, when a row's name becomes the name,
     * the Sample count and whether the change had come. It notes the shell's monotonic time of the first cockpit event
     * it sees, of the change, of the draw and of the first Sample it counts after the draw, and whether the surface's
     * pacing had its fallback armed when it was armed.
     *
     * Arming forgets the previous watch's final answer. The dropdown's tile draws only while its menu is open, so a
     * closed menu could not be judged: the next Sample would draw nothing, and that would read as the pacing's fault.
     *
     * @param {{surface: string, name: string}} target - Which card or tile, and the name to watch for.
     * @returns {object} draw-watch-arm's answer.
     * @throws {CouldNotJudgeError} When the name is shown already, or the dropdown's menu is not open.
     */
    function armDrawWatch({surface, name}) {
        disarmDrawWatch();
        checkState.drawWatchAnswer = null;
        const stateObj = extensionObject();
        if (surface === DROPDOWN_SURFACE && !topBarIndicator(stateObj).menu.isOpen)
            throw new CouldNotJudgeError('the dropdown is not open: its tile is frozen and draws nothing');
        const rows = sessionRowsOf(stateObj, surface);
        if (rows.some(row => row.actor.visible && row.nameLabel.text === name))
            throw new CouldNotJudgeError(`the ${surface} already shows ${name}: nothing to watch`);
        const pulseClient = readField(stateObj, '_client', "the extension's pulse client");
        const cockpitClient = readField(stateObj, '_cockpitClient', "the extension's cockpit client");
        const watch = {
            name, surface, pulseClient, cockpitClient, sampleCount: 0, changeSampleCount: null, drawn: null,
            labelHandlers: [], isFallbackArmedAtArm: isSurfaceFallbackArmed(stateObj, surface), firstEventUsec: null,
            changeUsec: null,
        };
        watch.historyListenerId = pulseClient.addHistoryListener(() => {
            if (watch.drawn !== null)
                watch.drawn.nextSampleUsec ??= GLib.get_monotonic_time();
            watch.sampleCount++;
        });
        watch.cockpitListenerId = cockpitClient.addListener(event => {
            const eventUsec = GLib.get_monotonic_time();
            watch.firstEventUsec ??= eventUsec;
            const isSessionsChange = event?.type === SOURCES_EVENT_TYPE && event.names?.includes(SESSIONS_SOURCE_NAME);
            if (isSessionsChange && watch.changeSampleCount === null) {
                watch.changeSampleCount = watch.sampleCount;
                watch.changeUsec = eventUsec;
            }
        });
        for (const row of rows) {
            const handlerId = row.nameLabel.connect('notify::text', nameLabel => {
                if (nameLabel.text === name && watch.drawn === null) {
                    watch.drawn = {sampleCount: watch.sampleCount, hadChangeCome: watch.changeSampleCount !== null,
                        drawnUsec: GLib.get_monotonic_time(), nextSampleUsec: null};
                }
            });
            watch.labelHandlers.push([row.nameLabel, handlerId]);
        }
        checkState.drawWatch = watch;
        return okAnswer(`watching the ${surface} for ${name}`);
    }

    /**
     * Whether a draw was the Sample's own that the watch counted after it: that Sample was counted no later than
     * SAMPLE_OWN_DRAW_MAX_GAP_MS after the draw. With no Sample counted since the draw (no time noted), it was not.
     *
     * @param {object} drawn - The watch's draw.
     * @returns {boolean} Whether the Sample counted after the draw drew it.
     */
    function isDrawnByTheSampleAfterIt(drawn) {
        const nextSampleUsec = drawn.nextSampleUsec ?? null;
        if (nextSampleUsec === null)
            return false;
        return nextSampleUsec - drawn.drawnUsec <= SAMPLE_OWN_DRAW_MAX_GAP_MS * USEC_PER_MS;
    }

    /**
     * The bad for a name drawn too soon for the fallback: the milliseconds after the sessions' change, and, when a
     * Sample was counted after the draw, the milliseconds before it.
     *
     * @param {object} watch - The armed watch, drawn after the change.
     * @param {number} earliestFallbackMs - The soonest the fallback can fire after the first cockpit event.
     * @returns {object} bad.
     */
    function drawnTooSoonAnswer(watch, earliestFallbackMs) {
        const {drawnUsec} = watch.drawn;
        const nextSampleUsec = watch.drawn.nextSampleUsec ?? null;
        const sinceChangeMs = Math.round((drawnUsec - watch.changeUsec) / USEC_PER_MS);
        let beforeNextSample = '';
        if (nextSampleUsec !== null) {
            // Rounded up: a gap a fraction over SAMPLE_OWN_DRAW_MAX_GAP_MS never prints as the bound it exceeds.
            const beforeNextSampleMs = Math.ceil((nextSampleUsec - drawnUsec) / USEC_PER_MS);
            beforeNextSample = `, ${beforeNextSampleMs} ms before the next Sample (more than ` +
                `${SAMPLE_OWN_DRAW_MAX_GAP_MS} ms, so not that Sample's draw)`;
        }
        return badAnswer([`${watch.name} was drawn ${sinceChangeMs} ms after the change with no Sample ` +
            `since${beforeNextSample}: sooner than the pacing's fallback can fire (${earliestFallbackMs} ms at the ` +
            'earliest), so the pacing did not draw it']);
    }

    /**
     * A name drawn after the change with no Sample counted since, or with the Sample counted after it too late to be
     * that Sample's draw (the extension draws in its own history listener, before the watch counts that Sample): no
     * Sample's draw. With the surface's pacing unreadable at the arm, or its fallback armed then, the fallback may have
     * drawn it: it could not be judged, each saying which. Sooner than the pacing's fallback can fire, counted from the
     * first cockpit event the watch saw (an event arms the fallback in the extension's listener, which runs before the
     * watch's), nothing the pacing has drew it: bad, naming the milliseconds. Otherwise the fallback drew it, with the
     * sampler silent: it could not be judged.
     *
     * @param {object} watch - The armed watch, drawn after the change.
     * @returns {object} bad or could-not-judge.
     */
    function judgeDrawnWithNoSample(watch) {
        const drawnWithNoSample = `${watch.name} was drawn with no Sample since the change`;
        const isFallbackArmedAtArm = watch.isFallbackArmedAtArm ?? null;
        if (isFallbackArmedAtArm === null) {
            const fieldPath = PACING_FALLBACK_FIELD_PATHS[watch.surface];
            return couldNotJudgeAnswer(`${drawnWithNoSample}: cannot read the ${watch.surface}'s pacing ` +
                `(${fieldPath}), so cannot tell whether its fallback drew it`);
        }
        if (isFallbackArmedAtArm) {
            return couldNotJudgeAnswer(`${drawnWithNoSample}: a fallback the ${watch.surface}'s pacing armed before ` +
                'the watch was armed may have drawn it, so the sampler is not known to be silent');
        }
        const earliestFallbackMs = COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS * MS_PER_SECOND - FALLBACK_EARLIEST_MARGIN_MS;
        const sinceFirstEventMs = (watch.drawn.drawnUsec - watch.firstEventUsec) / USEC_PER_MS;
        if (sinceFirstEventMs < earliestFallbackMs)
            return drawnTooSoonAnswer(watch, earliestFallbackMs);
        return couldNotJudgeAnswer(`${drawnWithNoSample}: the pacing's fallback timeout drew it, so the sampler was ` +
            'silent');
    }

    /**
     * A watch's final answer, once what it watches for has settled; null while it waits. Drawn with the change, or
     * after the Sample that followed it, is bad; drawn on the next Sample (counted no later than
     * SAMPLE_OWN_DRAW_MAX_GAP_MS after the draw) is ok; drawn with no Sample counted since, or with that Sample counted
     * later, is judgeDrawnWithNoSample's.
     *
     * @param {object} watch - The armed watch.
     * @returns {object|null} ok, bad or could-not-judge; null while it waits.
     */
    function finalDrawWatchAnswer(watch) {
        if (watch.drawn !== null) {
            if (!watch.drawn.hadChangeCome)
                return badAnswer([`${watch.name} was drawn before the next Sample: with the change itself`]);
            const samplesLate = watch.drawn.sampleCount - watch.changeSampleCount;
            if (samplesLate > 0)
                return badAnswer([`${watch.name} was drawn ${samplesLate} Sample(s) after the next one`]);
            if (!isDrawnByTheSampleAfterIt(watch.drawn))
                return judgeDrawnWithNoSample(watch);
            return okAnswer(`${watch.name} was drawn on the next Sample after the change`);
        }
        if (watch.changeSampleCount !== null && watch.sampleCount > watch.changeSampleCount)
            return badAnswer([`the change came and the next Sample did not draw ${watch.name}`]);
        return null;
    }

    /**
     * Reads the draw watch. Its final answer disarms it and is kept, and given again on every read until the watch is
     * armed again: the harness asks again after a bad.
     *
     * @returns {object} draw-watch-read's answer: ok, bad, could-not-judge, or pending until the change and a Sample
     *     came.
     */
    function readDrawWatch() {
        const watch = checkState.drawWatch;
        if (watch === null) {
            const keptAnswer = checkState.drawWatchAnswer ?? null;
            if (keptAnswer === null)
                throw new CouldNotJudgeError('nothing is watched: draw-watch-arm comes first');
            return keptAnswer;
        }
        const finalAnswer = finalDrawWatchAnswer(watch);
        if (finalAnswer === null) {
            return pendingAnswer(watch.changeSampleCount === null ? 'no change to the sessions has come yet'
                : 'the change came; no Sample since');
        }
        disarmDrawWatch();
        checkState.drawWatchAnswer = finalAnswer;
        return finalAnswer;
    }

    /**
     * @param {{cardId: string, expect: string}} expectation - The card, and STALE_EXPECTATION or FRESH_EXPECTATION.
     * @returns {object} stale-card's answer.
     */
    function judgeStaleCard({cardId, expect}) {
        if (expect !== STALE_EXPECTATION && expect !== FRESH_EXPECTATION)
            throw new CouldNotJudgeError(`stale-card expects '${STALE_EXPECTATION}' or '${FRESH_EXPECTATION}'`);
        const tile = layerTile(cockpitLayer(extensionObject()), cardId);
        const noDataLabel = readField(tile, '_noDataLabel', "the tile's no-data line");
        const dataBox = readField(tile, '_dataBox', "the tile's data");
        const isStaleShown = noDataLabel.visible && noDataLabel.text.startsWith(NO_DATA_SINCE_PREFIX);
        if (expect === STALE_EXPECTATION) {
            const faults = isStaleShown ? [] : [`the ${cardId} tile shows no '${NO_DATA_SINCE_PREFIX}…' line`];
            // The line stands in place of the data (cockpitTileBase.js), never beside it.
            if (dataBox.visible)
                faults.push(`the ${cardId} tile still shows its data`);
            return judged(faults, `the ${cardId} tile reads '${noDataLabel.text}' in place of its data`);
        }
        const isFresh = !noDataLabel.visible && dataBox.visible;
        return judged(isFresh ? [] : [`the ${cardId} tile does not show its data (it reads '${noDataLabel.text}')`],
            `the ${cardId} tile shows its data again`);
    }

    /** @type {Object<string, function(object): (object|Promise<object>)>} Each request's handler, by name. */
    const HANDLERS_BY_REQUEST = {
        'extension-active': judgeExtensionActive,
        'layer-interactive': judgeLayerInteractive,
        'session-row-point': sessionRowPoint,
        'tooltip-shown': judgeTooltipShown,
        'tooltip-hidden': judgeTooltipHidden,
        'pointer-part': pointAtPart,
        'part-tooltip': judgePartTooltip,
        'part-hover': judgePartHover,
        'app-row-clickable': judgeAppRowClickable,
        'window-count': () => okAnswer(`${normalWindows().length} normal windows`, {count: normalWindows().length}),
        'window-shown': judgeWindowShown,
        'place-window-clear': placeWindowClear,
        'window-clear': judgeWindowClear,
        'activate-window': ({pid}) => {
            Main.activateWindow(windowOfPid(pid));
            return okAnswer(`activated pid ${pid}'s window`);
        },
        'focused-window': judgeFocusedWindow,
        'minimize-all': minimizeAll,
        'maximize-window': ({pid}) => {
            const window = windowOfPid(pid);
            window.unminimize();
            // Mutter 50.1's meta_window_maximize takes no flags (Meta-18.typelib): an argument would only make GJS log
            // "Too many arguments" into the log the check judges.
            window.maximize();
            return okAnswer(`maximized pid ${pid}'s window`);
        },
        'minimize-window': ({pid}) => {
            windowOfPid(pid).minimize();
            return okAnswer(`minimized pid ${pid}'s window`);
        },
        'remember-windows': () => {
            checkState.rememberedWindows = windowsSnapshot();
            return okAnswer('remembered the focus and the minimized windows');
        },
        'windows-unchanged': judgeWindowsUnchanged,
        'focus-calls-arm': armFocusCount,
        'focus-calls-read': readFocusCount,
        'cover-state': judgeCoverState,
        'tile-at-card': tileAtCard,
        'windows-placed': judgeWindowsPlaced,
        'plates-peek': platesPeek,
        'reads-arm': armLayerReads,
        'reads-read': readLayerReads,
        'reads-disarm': stopCountingLayerReads,
        'theme-changed': emitThemeChanged,
        'row-name': judgeRowName,
        'top-bar-mark': judgeTopBarMark,
        'waiting-lights': judgeWaitingLights,
        'draw-watch-arm': armDrawWatch,
        'draw-watch-read': readDrawWatch,
        'stale-card': judgeStaleCard,
        'monotonic-time': () => okAnswer("the shell's monotonic clock", {monotonicUsec: GLib.get_monotonic_time()}),
    };

    return answerRequest(HANDLERS_BY_REQUEST, request, options);
}
