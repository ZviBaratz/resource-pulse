// Test tooling for scripts/resource-pulse-nested.sh `check cockpit` and `window`, never loaded by the extension: the
// requests on the cockpit's layer and composition, the dropdown's Sessions tile, text scaling and the lock path. The
// harness sends it after cockpit-check-tools.js, which declares what both files of requests use (the verdicts, the
// errors, the state kept across Evals, the readers of the extension's parts) and says how an answer is read, then one
// call of resourcePulseCockpitCheck('<request>', <options as JSON>); cockpit-check.js holds every other request. A
// request this file does not hold is could-not-judge.
//
// Requests (options in braces):
//   layer-placement                     one cockpit layer, the extension's, in the background group, on monitor 0
//                                       (the only one); DisplayConfig answered and names that monitor; the v2 card
//                                       drawn nowhere (no parent, frozen) and none top right
//   composition-geometry                the layer holds the layout's groups, its layout the cockpit client's own
//     {expectedCaptions,                (where the client holds one), and draws a tile for exactly the known card
//     expectedCardIds, unknownCardIds,  ids, nothing for the unknown ones; the composition the extension keeps is for
//     mayBeHeldBack?, isLayerNoted?}    the work area, which the check reads from the shell, and for what the
//                                       extension holds beside it (that layout's groups, the sizes and legends of
//                                       its measurer's last read, which is not stale, the count of the Sessions
//                                       tile's columns held), and is the one the extension's own module gives for
//                                       them; each tile and each plate on screen at its rectangle of it, which the
//                                       layer's tileRects() and plateRects() give too; every rectangle inside the
//                                       work area and none over another; each tile holding the form the composition
//                                       gives it (the monitor's form, Heaviest's rows a ranking, the Connections
//                                       form, the Sessions tile's columns); with the sessions known (the cockpit
//                                       client live, its sessions source not stale, herdr not running or its rows a
//                                       list) a count of the Sessions tile's columns held, the tile's own; one plate
//                                       for each group that draws a card, its caption shown, with a size, reading
//                                       its group's. With mayBeHeldBack, no layer is ok where the composition kept
//                                       for the same inputs draws nothing and the v2 card is back as layer-removed
//                                       asks. With isLayerNoted, the layer is the object layer-note noted: rebuilt
//                                       from an edited layout, not replaced
//   layer-note                          notes the layer, by its object, for isLayerNoted (forgotten at lock-path)
//   composition-kept-arm,               notes what the extension keeps of its composition and what the layer was
//     composition-kept-read             placed by, each by its object, and the decisions of the Sessions tile's
//     {samples, events?}                column count so far; the read is pending until that many Samples and that
//                                       many events of the cockpit client came (none unless asked), then judges
//                                       that nothing was composed again (the same objects), the layer placed by no
//                                       other composition and no count decided, with no input of a placement
//                                       changed; its final answer is given again on every read until the watch is
//                                       armed again
//   apps-rows {cpuNames, memoryNames}   Heaviest shows the replay's rankings (the names its snapshot holds): of
//                                       each, as many rows as the kept composition gives a ranking (the entries
//                                       sent, at most that many), each named, the first the replay's first entry; a
//                                       ranking showing no row is bad; one not given, or empty, could-not-judge
//   layer-removed                       the layout taken away inside one enable: no layer, none in the background
//                                       group, the v2 card top right in it and not frozen, the dropdown's sessions
//                                       item shown while the cockpit is live; judged again by layer-placement and
//                                       composition-geometry once the layout is back
//   dropdown-order                      the sessions item is the menu's second item, under the card's and above
//                                       "Open Resources", shown, with the cockpit LIVE
//   dropdown-open {groups?,             opens or closes the top bar dropdown, with no animation; given the fixture's
//     isJudgedAtFirstFrame?},           groups, the open also judges that the Sessions tile shows at once, in this
//     dropdown-close                    request, from the top: each group's heading with its count, its first sessions
//                                       in urgency order, and "+N more" where it is cut short, group after group; with
//                                       isJudgedAtFirstFrame, it waits for the stage's first frame after the open and
//                                       judges the tile there as dropdown-tile does, before anything after the open can
//                                       lay the menu out again; both start watching the tile for dropdown-closed
//   dropdown-tile {isHeaderOverfull?,   open: the Sessions tile unfrozen, as wide as the system card, as high as
//     isListShort?, litCaptions?,       lib/dropdownSessionsLayout.js gives for the sessions its headings count and the
//     unlitCaptions?, followsFrom?}     menu's max-height less the rest of the menu (as tall as its list, never more
//                                       than that room), the menu's content given its natural height at its width and
//                                       the menu inside the work area, no strip shown, drawn
//                                       through its own texture in its item, no label cut but a session's name, and
//                                       each label its header shows (never cut, so too wide it would only spill) given
//                                       its natural width inside the header, the title's word and the memory shown
//                                       where the extension's own header rule shows them and not where it leaves them
//                                       out; with isHeaderOverfull, pending until the
//                                       extension's own header rule, at the parts' widths now, leaves a part out; with
//                                       isListShort, pending until the list the headings count is taller than the
//                                       floor and shorter than the room, so the tile stands at its list's height; with
//                                       litCaptions or unlitCaptions (caption ids, lib/cockpitCaptions.js), pending
//                                       until the captions' line shows each lit one and none of the unlit, then
//                                       judged at the next Sample's frame, as the tile follows the line at a Sample;
//                                       with followsFrom {captionsRowCount, tileHeightPx} (an earlier answer's), a
//                                       right tile is could-not-judge unless the line's rows and the tile's height
//                                       both changed from those; an ok answer gives the tile's height and the line's
//                                       rows as tileHeightPx and captionsRowCount
//   captions-room {isNarrowed}          open: narrows the room of the dropdown's captions' line (a right padding of
//                                       the check's own) to the one row its cells take now, so a caption more takes a
//                                       second row; or gives the line its room back; answers the room as roomPx
//   dropdown-closed                     closed: the menu closed, the Sessions tile frozen, its tooltip not shown, and
//                                       no placement or update handed to the tile while the menu was closed, since a
//                                       dropdown-open or dropdown-close first watched it (could-not-judge before)
//   text-scaling {factor}               sets the text size in the nested shell's own interface settings (the run's own
//                                       dconf) and answers once St's theme has followed it, with the factor it
//                                       replaced as previousFactor
//   dropdown-spacer {isAdded}           adds to the dropdown's menu a spacer of the check's own, as tall as the work
//                                       area is over SHORT_WORK_AREA_HEIGHT_PX, so the Sessions tile is left the room
//                                       a short screen would leave it (under its cap), or removes it; answers the
//                                       spacer's height as spacerHeightPx
//   lock-path {timeoutMs}               disables the extension: nothing of it left in the shell, the lengths
//                                       measurer it held destroyed and its anchor out of the shell's uiGroup;
//                                       enables it: new parts, and the cockpit back at once, from the kept layout,
//                                       every tile and plate where it stood and the same count of the Sessions
//                                       tile's columns held, which is a count where the sessions were known before
//                                       the disable (an enable() that throws: bad at once, naming the
//                                       extension's error)

/**
 * Runs one request of `check cockpit` in the shell and judges what it reads.
 *
 * @param {string} request - One of the requests in the header.
 * @param {object} [options] - The request's options (see the header).
 * @returns {object|Promise<object>} The answer: {verdict, detail, ...data}.
 */
function resourcePulseCockpitCheck(request, options = {}) {
    const LAYER_STYLE_CLASS = 'rp-cockpit-layer';
    /** The desktop card's own class (card.js); the cockpit's tiles carry their own (cockpitTileBase.js). */
    const V2_CARD_STYLE_CLASS = 'rp-compact-card';
    /**
     * The style classes of everything the extension adds to the shell: none may be left after disable(). The top bar's
     * hover label is in the top chrome, as the tooltips are; every tile carries the tiles' surface and text classes
     * (cockpitTileBase.js), every caption plate its own and the text class (cockpitCaptionPlate.js), and the lengths
     * measurer's hidden parent, under the extension's anchor while it reads, the text class
     * (cockpitLengthsMeasurer.js). The anchor carries none: lock-path looks for it by its object.
     */
    const LEFT_BEHIND_STYLE_CLASSES = [LAYER_STYLE_CLASS, 'rp-cockpit-tooltip', 'rp-caption-plate',
        V2_CARD_STYLE_CLASS, 'resource-pulse-hover-label', 'rp-tile-surface', 'rp-tile-text'];
    const APPS_CARD_ID = 'apps';
    /** What a caption plate's id begins with among the layer's parts (lib/cockpitWiring.js cockpitPlateId). */
    const PLATE_ID_PREFIX = 'plate:';
    /** The extension's modules composition-geometry asks, under its directory: the composition, and its defaults. */
    const COMPOSITION_MODULE_PATH_PARTS = ['lib', 'cockpitComposition.js'];
    const LAYER_PARTS_MODULE_PATH_PARTS = ['lib', 'cockpitLayerParts.js'];
    const COCKPIT_LIVE_STATE = 'live';
    /** The cockpit client's state before the service's first answer (lib/constants.js): the tile is built at it. */
    const COCKPIT_STARTING_STATE = 'starting';
    const POSITION_TOLERANCE_PX = 1;
    /** The dropdown's Sessions placement, under the extension's directory: the height dropdown-tile expects. */
    const DROPDOWN_LAYOUT_MODULE_PATH_PARTS = ['lib', 'dropdownSessionsLayout.js'];
    /**
     * The Sessions tile's header rule and the gaps it counts, under the extension's directory: dropdown-tile's
     * isHeaderOverfull asks the rule whether the header must leave a part out.
     */
    const SESSIONS_GEOMETRY_MODULE_PATH_PARTS = ['lib', 'sessionsTileGeometry.js'];
    /** The Sessions tile's flow, under the extension's directory: dropdown-tile asks it its list's height. */
    const SESSIONS_FLOW_MODULE_PATH_PARTS = ['lib', 'sessionsFlow.js'];
    const DRAWING_CONSTANTS_MODULE_PATH_PARTS = ['lib', 'drawingConstants.js'];
    /** What the open Sessions tile shows from the top, as dropdown-open reads it. */
    const HEADING_ITEM_KIND = 'heading';
    const ROW_ITEM_KIND = 'row';
    const MORE_ITEM_KIND = 'more';
    /** A group's heading again atop the next column, which a tile of one column never shows. */
    const CONTINUED_ITEM_KIND = 'continued heading';
    /** Clutter's for_height of -1: an actor's width for its own height. */
    const UNCONSTRAINED_HEIGHT = -1;
    /** The sessions item's place in the dropdown, under the card's item (0) and above "Open Resources" (2). */
    const CARD_ITEM_INDEX = 0;
    const SESSIONS_ITEM_INDEX = 1;
    const OPEN_RESOURCES_ITEM_INDEX = 2;
    /** How often lock-path looks at the extension's state while it waits, and how long it waits by default. */
    const STATE_POLL_INTERVAL_MS = 50;
    const DEFAULT_LOCK_PATH_TIMEOUT_MS = 10000;
    /** How long text-scaling waits for St's theme to follow a new text size, and dropdown-open for its first frame. */
    const THEME_CHANGE_TIMEOUT_MS = 5000;
    const FIRST_FRAME_TIMEOUT_MS = 2000;
    /** How long dropdown-tile waits for the next Sample, which the top bar's client takes every 2 s. */
    const NEXT_SAMPLE_TIMEOUT_MS = 10000;
    /** The nested shell's own interface settings (the run's own dconf) and the text size they hold. */
    const INTERFACE_SETTINGS_SCHEMA_ID = 'org.gnome.desktop.interface';
    const TEXT_SCALING_FACTOR_KEY = 'text-scaling-factor';
    /** Two text sizes closer than this are one. */
    const TEXT_SCALING_TOLERANCE = 1e-6;
    /**
     * The work area's height under the top bar on a 1280 x 800 monitor: the dropdown's Sessions tile stands under its
     * cap there at text scaling 1 and 1.25, so a text-size change changes its height. dropdown-spacer leaves the tile
     * that room on a taller monitor (at the default one the tile stands at its cap at either size).
     */
    const SHORT_WORK_AREA_HEIGHT_PX = 768;
    /** The header's count with no session (sessionsTileContent.js sessionsTileHeader): then it has no memory. */
    const NO_SESSION_COUNT_TEXT = '0';
    /** The name of dropdown-spacer's spacer, so it is known for the check's own in the menu. */
    const DROPDOWN_SPACER_NAME = 'resource-pulse-check-dropdown-spacer';
    /**
     * What captions-room leaves the captions' line past its cells' row: under the line's 6 px gap
     * (stylesheet.css .rp-lit-captions), so no cell more fits beside them, and over the fraction of a pixel a cell's
     * natural width may differ by between the menu's read of the line and its allocation.
     */
    const CAPTIONS_ROOM_SLACK_PX = 2;
    /**
     * What dropdown-closed counts of the calls that reach the Sessions tile while the menu is closed, by the method
     * that takes each (sessionsTile.js): its placement, and the two updates a drawing hands it (cockpitSourceDrawing.js
     * drawCockpitDataCard).
     */
    const PLACEMENT_CALL_KIND = 'placement';
    const UPDATE_CALL_KIND = 'update';
    const TILE_CALL_KIND_BY_METHOD_NAME = Object.freeze({
        setLayout: PLACEMENT_CALL_KIND, update: UPDATE_CALL_KIND, showNoData: UPDATE_CALL_KIND,
    });
    const Clutter = imports.gi.Clutter;
    const Gio = imports.gi.Gio;
    const Pango = imports.gi.Pango;
    const St = imports.gi.St;

    /**
     * @param {{x: number, y: number, width: number, height: number}} inner - A rectangle.
     * @param {{x: number, y: number, width: number, height: number}} outer - Another.
     * @returns {boolean} True when inner lies inside outer, to POSITION_TOLERANCE_PX.
     */
    function isRectInside(inner, outer) {
        return inner.x >= outer.x - POSITION_TOLERANCE_PX && inner.y >= outer.y - POSITION_TOLERANCE_PX &&
            inner.x + inner.width <= outer.x + outer.width + POSITION_TOLERANCE_PX &&
            inner.y + inner.height <= outer.y + outer.height + POSITION_TOLERANCE_PX;
    }

    /**
     * @param {{x: number, y: number, width: number, height: number}} actual - Where something is.
     * @param {{x: number, y: number, width: number, height: number}} expected - Where it should be.
     * @returns {boolean} True when every edge is within POSITION_TOLERANCE_PX.
     */
    function isSameRect(actual, expected) {
        return ['x', 'y', 'width', 'height'].every(key => Math.abs(actual[key] - expected[key]) <= POSITION_TOLERANCE_PX);
    }

    /**
     * Every actor under a root, the root included, that carries one of the style classes.
     *
     * @param {object} rootActor - Where to look.
     * @param {string[]} styleClasses - The classes.
     * @returns {object[]} The actors found.
     */
    function actorsWithStyleClasses(rootActor, styleClasses) {
        const found = [];
        const pending = [rootActor];
        while (pending.length > 0) {
            const actor = pending.pop();
            if (styleClasses.some(styleClass => actor.has_style_class_name?.(styleClass)))
                found.push(actor);
            pending.push(...actor.get_children());
        }
        return found;
    }

    /**
     * Whether DisplayConfig's GetCurrentState answer names a monitor at a shell monitor's position: a logical monitor
     * at its x and y showing a monitor the answer lists.
     *
     * @param {Array} displayConfigState - The unpacked reply: (serial, monitors, logical monitors, properties).
     * @param {{x: number, y: number}} monitor - The shell's monitor.
     * @returns {boolean} True when it does.
     */
    function doesDisplayConfigNameMonitor(displayConfigState, monitor) {
        const [, physicalMonitors, logicalMonitors] = displayConfigState;
        if (!Array.isArray(physicalMonitors) || !Array.isArray(logicalMonitors))
            return false;
        const connectors = new Set(physicalMonitors.map(physicalMonitor => physicalMonitor?.[0]?.[0]));
        return logicalMonitors.some(([x, y, , , , monitorSpecs]) => x === monitor.x && y === monitor.y &&
            Array.isArray(monitorSpecs) && monitorSpecs.some(monitorSpec => connectors.has(monitorSpec?.[0])));
    }

    /**
     * @param {object} v2Card - The extension's v2 card.
     * @returns {boolean} Whether it is frozen, as its own repaint planner says (lib/cardRepaint.js).
     * @throws {CouldNotJudgeError} When the mark cannot be read.
     */
    function isV2CardFrozen(v2Card) {
        return readField(readField(v2Card, '_repaintPlanner', "the v2 card's repaint planner"), 'isFrozen',
            "the v2 card's frozen mark") === true;
    }

    /** @returns {object} layer-placement's answer. */
    function judgeLayerPlacement() {
        const stateObj = extensionObject();
        const layer = cockpitLayer(stateObj);
        const backgroundGroup = readField(Main.layoutManager, '_backgroundGroup', "the shell's background group");
        const monitors = Main.layoutManager.monitors;
        if (monitors.length !== 1)
            throw new CouldNotJudgeError(`the run has ${monitors.length} monitors, not the one the only-monitor rule needs`);
        const faults = [];
        const layerActors = backgroundGroup.get_children()
            .filter(actor => actor.has_style_class_name?.(LAYER_STYLE_CLASS));
        if (layerActors.length !== 1)
            faults.push(`the background group holds ${layerActors.length} cockpit layers, not one`);
        else if (layerActors[0] !== layer)
            faults.push("the background group's cockpit layer is not the extension's");
        if (layer.monitorIndex !== ONLY_MONITOR_INDEX)
            faults.push(`the layer is on monitor ${layer.monitorIndex}, not ${ONLY_MONITOR_INDEX}, the only one`);
        const displayConfigState = readField(stateObj, '_displayConfigState', "DisplayConfig's answer");
        if (displayConfigState === null)
            faults.push('DisplayConfig has not answered, or its read failed');
        else if (!doesDisplayConfigNameMonitor(displayConfigState, monitors[ONLY_MONITOR_INDEX]))
            faults.push("DisplayConfig's answer names no monitor at the shell's monitor 0");
        const v2Card = readField(stateObj, '_card', "the extension's v2 card");
        if (v2Card === null)
            faults.push('the extension holds no v2 card');
        else if (v2Card.get_parent() !== null)
            faults.push('the v2 card has a parent: it is drawn somewhere while the layer is shown');
        else if (!isV2CardFrozen(v2Card))
            faults.push('the v2 card is not frozen while it is drawn nowhere');
        if (backgroundGroup.get_children().some(actor => actor.has_style_class_name?.(V2_CARD_STYLE_CLASS)))
            faults.push('a v2 card is also top right, in the background group');
        return judged(faults, 'one layer, on monitor 0, which DisplayConfig names; the v2 card drawn nowhere, frozen');
    }

    /**
     * The lengths the extension last measured, read without asking St: the measurer's last read, since its getters
     * read St again where that read is stale, and a check must not change what it checks. The defaults with no
     * measurer.
     *
     * @param {object} stateObj - The extension's object.
     * @param {object} defaultLengths - The lengths with nothing measured (lib/cockpitLayerParts.js).
     * @returns {object} The lengths: their sheet and their plates' legends among them.
     * @throws {CouldNotJudgeError} When the measurer has read nothing yet, or its read cannot be read.
     */
    function lengthsLastRead(stateObj, defaultLengths) {
        const lengthsMeasurer = readField(stateObj, '_lengthsMeasurer', "the extension's lengths measurer");
        if (lengthsMeasurer === null)
            return defaultLengths;
        const lengths = readField(lengthsMeasurer, '_lengths', "the lengths measurer's last read");
        if (lengths === null)
            throw new CouldNotJudgeError('the lengths measurer has read nothing yet');
        return lengths;
    }

    /**
     * What the extension composes the cockpit from. The check reads the only monitor's work area from the shell; the
     * rest is what the extension holds beside it: a layout's groups, the sizes and legends of its measurer's last
     * read (the defaults with no measurer) and the count of the Sessions tile's columns held, which is null while
     * none is.
     *
     * @param {object} stateObj - The extension's object.
     * @param {Array<object>} groups - The layout's groups.
     * @param {object} defaultLengths - The lengths with nothing measured (lib/cockpitLayerParts.js).
     * @returns {object} The inputs, as lib/cockpitComposition.js cockpitComposition takes them.
     */
    function compositionInputsNow(stateObj, groups, defaultLengths) {
        const lengths = lengthsLastRead(stateObj, defaultLengths);
        const {x, y, width, height} = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX);
        return {
            workArea: {x, y, width, height},
            groups,
            sizes: readField(lengths, 'sheet', 'the measured sizes'),
            plateLegendWidthsPx: readField(lengths, 'plateLegendWidthsPx', "the plates' measured legends"),
            sessionsColumnCount: readField(stateObj, '_heldSessionsColumnCount', "the count of Sessions' columns held"),
        };
    }

    /**
     * @param {object} stateObj - The extension's object.
     * @returns {object|null} What it keeps of its composition (lib/keptCockpitComposition.js): the composition and
     *     what it was composed from, or null with none kept.
     * @throws {CouldNotJudgeError} When it cannot be read.
     */
    function keptRecordOf(stateObj) {
        return readField(readField(stateObj, '_keptCockpitComposition', "the extension's kept composition"),
            '_kept', 'what the extension keeps of its composition');
    }

    /**
     * Reads the kept composition against what it should be composed from now: where its kept inputs differ from
     * those (keptInputFaults), and whether it is the one the extension's own module gives for them.
     *
     * @param {object} stateObj - The extension's object.
     * @param {Array<object>} groups - The groups of the layout that is drawn, or would be.
     * @returns {Promise<{faults: string[], composition: object|null, inputs: object|null}>} The faults found, the
     *     kept composition and the inputs read; a fault and two nulls with none kept.
     */
    async function readKeptComposition(stateObj, groups) {
        const kept = keptRecordOf(stateObj);
        if (kept === null)
            return {faults: ['the extension keeps no composition'], composition: null, inputs: null};
        const [{cockpitComposition}, {DEFAULT_COCKPIT_LENGTHS: defaultLengths}] = await Promise.all(
            [COMPOSITION_MODULE_PATH_PARTS, LAYER_PARTS_MODULE_PATH_PARTS]
                .map(pathParts => import(extensionModuleUrl(pathParts))));
        const inputs = compositionInputsNow(stateObj, groups, defaultLengths);
        const composition = readField(kept, 'composition', 'the kept composition');
        const faults = keptInputFaults(kept, inputs);
        // A reader shows while a layout is to be drawn, so a change of text is read by the next frame: a read
        // still stale at an ask (asked again while bad) was not read for the cockpit.
        if (stateObj._lengthsMeasurer?._isStale === true)
            faults.push('the lengths last measured are stale: a change of text was not read for the cockpit');
        if (JSON.stringify(cockpitComposition(inputs)) !== JSON.stringify(composition)) {
            faults.push("the kept composition is not the one the extension's own module gives for what the check " +
                'reads');
        }
        return {faults, composition, inputs};
    }

    /**
     * Where what the extension keeps of its composition differs from what it should be composed from now.
     *
     * @param {object} kept - What lib/keptCockpitComposition.js keeps: the composition's inputs, as it compares them.
     * @param {object} inputs - From compositionInputsNow.
     * @returns {string[]} The faults found; none when each input is the one kept.
     */
    function keptInputFaults(kept, inputs) {
        const faults = [];
        const jsonOf = value => JSON.stringify(value) ?? null;
        if (jsonOf(kept.workArea) !== jsonOf(inputs.workArea)) {
            const keptText = kept.workArea ? describeRect(kept.workArea) : 'no work area';
            faults.push(`the kept composition is for ${keptText}, not the work area ${describeRect(inputs.workArea)}`);
        }
        if (kept.groupsJson !== jsonOf(inputs.groups))
            faults.push("the kept composition is for another layout than the layer's");
        if (jsonOf(kept.sizes) !== jsonOf(inputs.sizes))
            faults.push('the kept composition is for other sizes than the measured ones');
        if (kept.legendsJson !== jsonOf(inputs.plateLegendWidthsPx))
            faults.push("the kept composition is for other plate legends than the measured ones");
        if (kept.sessionsColumnCount !== inputs.sessionsColumnCount) {
            faults.push(`the kept composition holds ${kept.sessionsColumnCount} columns of Sessions, not the ` +
                `${inputs.sessionsColumnCount} the extension holds`);
        }
        return faults;
    }

    /**
     * One placed part against its rectangle of the composition: on screen there, given the same rectangle by the
     * layer, inside the work area.
     *
     * @param {object} placed - The part.
     * @param {string} placed.partName - What a fault calls it.
     * @param {object|undefined} placed.actor - The layer's actor for it.
     * @param {object} placed.composed - Its rectangle of the composition.
     * @param {object|undefined} placed.layerRect - The rectangle the layer gives for it.
     * @param {object} workArea - The work area.
     * @returns {string[]} The faults found.
     */
    function placedPartFaults({partName, actor, composed, layerRect}, workArea) {
        if (!actor)
            return [`the layer holds no ${partName}`];
        const faults = [];
        const actorRect = stageRect(actor);
        if (!actor.mapped)
            faults.push(`the ${partName} is not on screen`);
        else if (!isSameRect(actorRect, composed))
            faults.push(`the ${partName} is at ${describeRect(actorRect)}, not at ${describeRect(composed)}`);
        if (!layerRect || !isSameRect(layerRect, composed)) {
            const layerText = layerRect ? describeRect(layerRect) : 'no rectangle';
            faults.push(`the layer gives ${layerText} for the ${partName}, not ${describeRect(composed)}`);
        }
        if (!isRectInside(composed, workArea)) {
            faults.push(`the ${partName}'s ${describeRect(composed)} is outside the work area ` +
                describeRect(workArea));
        }
        return faults;
    }

    /**
     * The places in a layout of the groups that draw a card: each known card is drawn once, at the first place the
     * layout names it, and a group that draws none has no plate.
     *
     * @param {Array<{cards: string[]}>} groups - The layout's groups.
     * @param {string[]} knownCardIds - The card ids this release draws.
     * @returns {number[]} The groups' places, in order.
     */
    function groupIndexesDrawingACard(groups, knownCardIds) {
        const placedCardIds = new Set();
        return groups.flatMap((group, groupIndex) => {
            const newCardIds = (group.cards ?? []).filter(cardId =>
                knownCardIds.includes(cardId) && !placedCardIds.has(cardId));
            newCardIds.forEach(cardId => placedCardIds.add(cardId));
            return newCardIds.length > 0 ? [groupIndex] : [];
        });
    }

    /**
     * The parts a composition places, each with the layer's own rectangle for it: its tiles, then its plates.
     *
     * @param {object} layer - The cockpit layer.
     * @param {object} composition - A composition that draws the cockpit.
     * @returns {Array<{partId: string, partName: string, composed: object, layerRect: object|undefined,
     *     actor: object|undefined}>} The parts.
     */
    function placedPartsOf(layer, composition) {
        const partsById = layerParts(layer);
        const tileRectsById = new Map(layer.tileRects().map(({cardId, rect}) => [cardId, rect]));
        const plateRectsById = new Map(layer.plateRects().map(({plateId, rect}) => [plateId, rect]));
        const tiles = composition.tiles.map(tile => {
            const partId = tile.cardId;
            return {partId, partName: `${partId} tile`, composed: tile, layerRect: tileRectsById.get(partId)};
        });
        const plates = composition.plates.map(plate => {
            const partId = `${PLATE_ID_PREFIX}${plate.groupIndex}`;
            const partName = `plate of group ${plate.groupIndex}`;
            return {partId, partName, composed: plate, layerRect: plateRectsById.get(partId)};
        });
        return [...tiles, ...plates].map(part => ({...part, actor: partsById.get(part.partId)}));
    }

    /**
     * Whether the sessions are known, as the check reads it from the cockpit client for itself: the client live, its
     * sessions source not stale, and herdr not running or the source's rows a list. A count of the Sessions tile's
     * columns is then held wherever the tile is drawn: decided as the cockpit was laid out, or at their first answer.
     *
     * @param {object} stateObj - The extension's object.
     * @returns {boolean} True when they are.
     * @throws {CouldNotJudgeError} When the client cannot be read.
     */
    function areSessionsKnown(stateObj) {
        const client = readField(stateObj, '_cockpitClient', "the extension's cockpit client");
        const source = readField(client, 'sourcesByName', "the cockpit client's sources")[SESSIONS_SOURCE_NAME];
        return client.state === COCKPIT_LIVE_STATE && !client.sourceFreshness(SESSIONS_SOURCE_NAME).isStale &&
            (source?.herdrRunning === false || Array.isArray(source?.rows));
    }

    /**
     * How each tile holds the form it was placed with, by its card id: the composition's field for it, and the
     * tile's own reading of it (monitorTile.js, heaviestTile.js, connectionsTile.js, sessionsTile.js).
     */
    const TILE_FORMS_BY_CARD_ID = {
        system: ['monitorForm', tile => readField(tile, '_layout', "the monitor tile's layout")?.form],
        apps: ['rankingRowCount', tile => readField(tile, '_rankingRowCount', "Heaviest's rows a ranking")],
        connections: ['connectionsForm', tile => readField(tile, '_form', "the Connections tile's form")],
        sessions: ['columnCount',
            tile => readField(tile, '_placement', "the Sessions tile's placement")?.flowTile?.columnCount],
    };

    /**
     * Where a tile does not hold the form the composition gives it: Heaviest handed six rows in a rectangle
     * composed for ten, say. A card with no form of its own has none to differ.
     *
     * @param {object} composedTile - The composition's tile.
     * @param {object|undefined} tile - The layer's tile of that card, if it holds one.
     * @returns {string[]} The fault, if any.
     */
    function tileFormFaults(composedTile, tile) {
        const [formField, heldFormOf] = TILE_FORMS_BY_CARD_ID[composedTile.cardId] ?? [];
        if (!tile || !formField)
            return [];
        const heldForm = heldFormOf(tile);
        if (heldForm === composedTile[formField])
            return [];
        return [`the ${composedTile.cardId} tile holds ${formField} ${heldForm}, not the composition's ` +
            composedTile[formField]];
    }

    /**
     * composition-geometry with no layer, where the cockpit may be held back (a text size its work area cannot hold):
     * the extension keeps a composition for what it would be composed from now, the one its own module gives, and
     * that composition draws nothing.
     *
     * @param {object} stateObj - The extension's object.
     * @param {object|null} clientLayout - The layout the cockpit client holds.
     * @returns {Promise<object>} composition-geometry's answer.
     * @throws {CouldNotJudgeError} When the client holds no layout to compose.
     */
    async function judgeHeldBackComposition(stateObj, clientLayout) {
        if (clientLayout === null)
            throw new CouldNotJudgeError('no layer, and the cockpit client holds no layout to compose');
        const {faults, composition, inputs} = await readKeptComposition(stateObj, clientLayout.groups);
        if (composition?.isDrawn === true)
            faults.push('the kept composition draws the cockpit, and the extension holds no layer');
        // Held back, the desktop card stands for the cockpit, as when the layout is taken away.
        const cardBack = judgeLayerRemoved();
        if (cardBack.verdict !== OK_VERDICT)
            faults.push(cardBack.detail);
        if (faults.length > 0)
            return badAnswer(faults);
        return okAnswer(`held back: the kept composition draws nothing (${composition.reason}) on the work area ` +
            `${describeRect(inputs.workArea)}, as the extension's own module gives; no layer`);
    }

    /** @returns {object} layer-note's answer: the layer noted, by its object, for composition-geometry. */
    function noteLayer() {
        checkState.notedLayer = cockpitLayer(extensionObject());
        return okAnswer('the layer noted, to tell one rebuilt from one replaced');
    }

    /**
     * @param {{expectedCaptions: string[], expectedCardIds: string[], unknownCardIds: string[],
     *     mayBeHeldBack?: boolean, isLayerNoted?: boolean}} expectation - What the fixture's layout names, whether
     *     no layer is ok where the kept composition draws nothing, and whether the layer is to be the one layer-note
     *     noted.
     * @returns {Promise<object>} composition-geometry's answer.
     */
    async function judgeCompositionGeometry(expectation) {
        const {expectedCaptions, expectedCardIds, unknownCardIds, mayBeHeldBack = false, isLayerNoted} = expectation;
        if (!Array.isArray(expectedCaptions) || !Array.isArray(expectedCardIds) || !Array.isArray(unknownCardIds)) {
            throw new CouldNotJudgeError(
                'composition-geometry needs expectedCaptions, expectedCardIds and unknownCardIds');
        }
        const stateObj = extensionObject();
        const clientLayout = readField(readField(stateObj, '_cockpitClient', "the extension's cockpit client"),
            'layout', "the cockpit client's layout");
        if (mayBeHeldBack && readField(stateObj, '_layer', "the extension's cockpit layer") === null)
            return judgeHeldBackComposition(stateObj, clientLayout);
        const layer = cockpitLayer(stateObj);
        const partsById = layerParts(layer);
        const layout = readField(layer, 'layout', "the layer's layout");
        const groups = layout.groups;
        const faults = [];
        // An edited layout rebuilds the layer it finds (CockpitLayerChange.REBUILD); a new layer is an add.
        if (isLayerNoted && layer !== (checkState.notedLayer ?? null))
            faults.push('the layer is not the one noted before its layout was edited: replaced, not rebuilt');
        // The client holds none before its first answer after an enable, when the layer draws the layout kept.
        if (clientLayout !== null && JSON.stringify(clientLayout) !== JSON.stringify(layout))
            faults.push("the layer's layout is not the one the cockpit client holds");
        const layoutCaptions = groups.map(group => group.caption);
        if (JSON.stringify(layoutCaptions) !== JSON.stringify(expectedCaptions)) {
            faults.push(`the layer's layout has the groups ${layoutCaptions.join(', ')}, not ` +
                expectedCaptions.join(', '));
        }
        const sortedExpectedCardIds = [...expectedCardIds].sort();
        const drawnCardIds = [...layer.drawnCardIds].sort();
        if (JSON.stringify(drawnCardIds) !== JSON.stringify(sortedExpectedCardIds))
            faults.push(`the layer draws ${drawnCardIds.join(', ')}, not ${sortedExpectedCardIds.join(', ')}`);
        const drawnUnknownIds = unknownCardIds.filter(cardId => partsById.has(cardId));
        if (drawnUnknownIds.length > 0)
            faults.push(`the layer holds a part for the unknown ${drawnUnknownIds.join(', ')}`);
        const keptRead = await readKeptComposition(stateObj, groups);
        faults.push(...keptRead.faults);
        const {composition, inputs} = keptRead;
        if (composition === null)
            return badAnswer(faults);
        if (composition.isDrawn !== true)
            return badAnswer([...faults, `the kept composition draws nothing (${composition.reason})`]);
        const placedParts = placedPartsOf(layer, composition);
        const composedCardIds = composition.tiles.map(tile => tile.cardId).sort();
        if (JSON.stringify(composedCardIds) !== JSON.stringify(sortedExpectedCardIds)) {
            faults.push(`the composition places ${composedCardIds.join(', ')}, not ` +
                sortedExpectedCardIds.join(', '));
        }
        const wantedPlateGroups = groupIndexesDrawingACard(groups, expectedCardIds);
        const composedPlateGroups = composition.plates.map(plate => plate.groupIndex)
            .sort((first, second) => first - second);
        if (JSON.stringify(composedPlateGroups) !== JSON.stringify(wantedPlateGroups)) {
            faults.push(`the composition has a plate for the groups [${composedPlateGroups.join(', ')}], not for ` +
                `each that draws a card, [${wantedPlateGroups.join(', ')}]`);
        }
        placedParts.forEach((part, partIndex) => {
            faults.push(...placedPartFaults(part, inputs.workArea));
            for (const laterPart of placedParts.slice(partIndex + 1)) {
                if (doRectsOverlap(part.composed, laterPart.composed))
                    faults.push(`the ${part.partName} and the ${laterPart.partName} overlap`);
            }
        });
        for (const composedTile of composition.tiles)
            faults.push(...tileFormFaults(composedTile, partsById.get(composedTile.cardId)));
        const sessionsColumnCount = composition.tiles.find(({cardId}) => cardId === SESSIONS_CARD_ID)?.columnCount;
        // No count held composes one column, so the tile and the kept composition agree with none held too.
        if (sessionsColumnCount !== undefined && inputs.sessionsColumnCount !== sessionsColumnCount &&
            areSessionsKnown(stateObj)) {
            faults.push(`with the sessions known the extension holds ${inputs.sessionsColumnCount} columns of ` +
                `Sessions, not the tile's ${sessionsColumnCount}`);
        }
        for (const plate of composition.plates) {
            const plateActor = partsById.get(`${PLATE_ID_PREFIX}${plate.groupIndex}`);
            if (!plateActor)
                continue;
            const wantedText = String(groups[plate.groupIndex]?.caption ?? '').toUpperCase();
            const captionLabel = readField(plateActor, '_groupCaptionLabel', "a plate's group caption");
            const captionRect = stageRect(captionLabel);
            if (captionLabel.text !== wantedText) {
                faults.push(`the plate of group ${plate.groupIndex} reads '${captionLabel.text}', not ` +
                    `'${wantedText}'`);
            } else if (!captionLabel.mapped || captionRect.width <= 0 || captionRect.height <= 0) {
                faults.push(`the plate of group ${plate.groupIndex}'s caption ${wantedText} is not drawn`);
            }
        }
        const placedPartIds = placedParts.map(part => part.partId);
        const unplacedPartIds = [...partsById.keys()].filter(partId => !placedPartIds.includes(partId));
        if (unplacedPartIds.length > 0)
            faults.push(`the layer holds parts the composition does not place: ${unplacedPartIds.join(', ')}`);
        return judged(faults, `${drawnCardIds.join(', ')} and ${composition.plates.length} plate(s) at their ` +
            `rectangles of the kept composition (${composition.arrangement}); captions ${expectedCaptions.join(', ')}`);
    }

    /**
     * One ranking's row slots of Heaviest (heaviestTile.js RankingColumn), each as {actor, nameLabel}.
     *
     * @param {object} tile - The Heaviest tile.
     * @param {string} fieldName - '_cpuColumn' or '_memoryColumn'.
     * @param {string} description - What the ranking is, for the could-not-judge.
     * @returns {Array<{actor: object, nameLabel: object}>} That ranking's rows, shown or not.
     * @throws {CouldNotJudgeError} When they cannot be read as a list.
     */
    function appRowsOf(tile, fieldName, description) {
        const rowSlots = listField(readField(tile, fieldName, description), 'rowSlots', `${description}'s row slots`);
        return rowSlots.map(rowSlot => ({
            actor: readField(rowSlot, 'hoverRow', "a ranking row's hover row").actor,
            nameLabel: readField(rowSlot, 'nameLabel', "a ranking row's name"),
        }));
    }

    /**
     * One ranking of Heaviest against what the replay sent for it: as many rows shown as the composition gives a
     * ranking (the entries sent, at most that many), each named, the first the replay's first entry. No row shown is
     * a fault whatever the composition gives: entries were sent.
     *
     * @param {string} rankingName - 'CPU' or 'memory', for the faults.
     * @param {Array<object>} shownRows - The ranking's rows shown now.
     * @param {string[]} sentNames - The names of the replay's entries, in order; at least one.
     * @param {number} rowCount - The rows the kept composition gives a ranking.
     * @returns {string[]} The faults found; none when it holds.
     */
    function appsRankingFaults(rankingName, shownRows, sentNames, rowCount) {
        const faults = [];
        const shownNames = shownRows.map(row => row.nameLabel.text);
        const expectedCount = Math.min(sentNames.length, rowCount);
        if (shownNames.length === 0) {
            faults.push(`the ${rankingName} ranking shows no row, with ${sentNames.length} entries sent`);
        } else if (shownNames.length !== expectedCount) {
            const shownText = `${shownNames.length} row(s) (${shownNames.join(', ')})`;
            const sentText = `${sentNames.length} the replay sent (${sentNames.join(', ')})`;
            faults.push(`the ${rankingName} ranking shows ${shownText}, not ${expectedCount} of the ${sentText}`);
        }
        if (shownNames.some(name => name === ''))
            faults.push(`a row of the ${rankingName} ranking shows no name`);
        if (shownNames.length > 0 && shownNames[0] !== sentNames[0])
            faults.push(`the ${rankingName} ranking's first row reads '${shownNames[0]}', not the replay's '${sentNames[0]}'`);
        return faults;
    }

    /**
     * @param {{cpuNames: string[], memoryNames: string[]}} sent - The names of the replay's two rankings, as its
     *     snapshot (GetState) holds them.
     * @returns {object} apps-rows' answer.
     */
    function judgeAppsRows({cpuNames, memoryNames}) {
        if (!Array.isArray(cpuNames) || !Array.isArray(memoryNames))
            throw new CouldNotJudgeError("apps-rows needs cpuNames and memoryNames: the names of the replay's rankings");
        for (const [rankingName, sentNames] of [['CPU', cpuNames], ['memory', memoryNames]]) {
            if (sentNames.length === 0)
                throw new CouldNotJudgeError(`the replay's ${rankingName} ranking is empty: nothing to judge its rows against`);
        }
        const stateObj = extensionObject();
        const tile = layerTile(cockpitLayer(stateObj), APPS_CARD_ID);
        const cpuRows = appRowsOf(tile, '_cpuColumn', "Heaviest's CPU ranking");
        const memoryRows = appRowsOf(tile, '_memoryColumn', "Heaviest's memory ranking");
        // The rows are the composition's, never the tile's own count of them, which is what it shows by construction.
        const rowCount = keptRecordOf(stateObj)?.composition?.tiles?.find(({cardId}) => cardId === APPS_CARD_ID)
            ?.rankingRowCount;
        if (typeof rowCount !== 'number')
            return badAnswer(['the composition the extension keeps places no apps tile with its rows a ranking']);
        const dataBox = readField(tile, '_dataBox', "Heaviest's data");
        const noDataLabel = readField(tile, '_noDataLabel', "Heaviest's no-data line");
        if (!dataBox.visible) {
            const sentText = `${cpuNames.length} CPU and ${memoryNames.length} memory entries the replay sent`;
            return badAnswer([`Heaviest shows no row but '${noDataLabel.text}', against the ${sentText}`]);
        }
        const shownCpuRows = cpuRows.filter(row => row.actor.visible);
        const shownMemoryRows = memoryRows.filter(row => row.actor.visible);
        const faults = [
            ...appsRankingFaults('CPU', shownCpuRows, cpuNames, rowCount),
            ...appsRankingFaults('memory', shownMemoryRows, memoryNames, rowCount),
        ];
        const shownCountsText = `${shownCpuRows.length} CPU and ${shownMemoryRows.length} memory rows`;
        return judged(faults, `Heaviest shows ${shownCountsText}, each named, the replay's first entries first ` +
            `(${cpuNames[0]}; ${memoryNames[0]})`);
    }

    /**
     * Whether a rectangle lies inside a work area, in its top right quarter by its middle.
     *
     * @param {{x: number, y: number, width: number, height: number}} rect - A rectangle.
     * @param {{x: number, y: number, width: number, height: number}} workArea - The work area.
     * @returns {boolean} True when it does.
     */
    function isTopRightOf(rect, workArea) {
        const isRightHalf = rect.x + rect.width / 2 > workArea.x + workArea.width / 2;
        const isTopHalf = rect.y + rect.height / 2 < workArea.y + workArea.height / 2;
        return isRectInside(rect, workArea) && isRightHalf && isTopHalf;
    }

    /**
     * The layout taken away inside one enable (the service's configError, no layout): the extension removed the layer
     * and drew the v2 card top right, as with no cockpit; the dropdown keeps its sessions item while the cockpit is
     * live.
     *
     * @returns {object} layer-removed's answer.
     */
    function judgeLayerRemoved() {
        const stateObj = extensionObject();
        const layer = readField(stateObj, '_layer', "the extension's cockpit layer");
        const v2Card = readField(stateObj, '_card', "the extension's v2 card");
        const sessionsItem = readField(dropdownCockpitPart(stateObj), '_sessionsItem', "the dropdown's sessions item");
        const cockpitState = readField(stateObj, '_cockpitClient', "the extension's cockpit client").state;
        const backgroundGroup = readField(Main.layoutManager, '_backgroundGroup', "the shell's background group");
        const monitors = Main.layoutManager.monitors;
        if (monitors.length !== 1)
            throw new CouldNotJudgeError(`the run has ${monitors.length} monitors, not the one the only-monitor rule needs`);
        if (cockpitState !== COCKPIT_LIVE_STATE)
            throw new CouldNotJudgeError(`the cockpit is ${cockpitState}, not ${COCKPIT_LIVE_STATE}`);
        const faults = [];
        if (layer !== null)
            faults.push('the extension still holds a cockpit layer');
        const layerActorCount = backgroundGroup.get_children()
            .filter(actor => actor.has_style_class_name?.(LAYER_STYLE_CLASS)).length;
        if (layerActorCount > 0)
            faults.push(`the background group still holds ${layerActorCount} cockpit layer(s)`);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX);
        if (v2Card === null || v2Card.get_parent() !== backgroundGroup) {
            faults.push('the v2 card is not in the background group');
        } else if (!v2Card.mapped) {
            faults.push('the v2 card is not on screen');
        } else if (!isTopRightOf(stageRect(v2Card), workArea)) {
            const cardRectText = describeRect(stageRect(v2Card));
            faults.push(`the v2 card is at ${cardRectText}, not top right of the work area ${describeRect(workArea)}`);
        }
        // It was frozen while the layer was shown: drawn again and still frozen, it would take no Sample.
        if (v2Card !== null && isV2CardFrozen(v2Card))
            faults.push('the v2 card is frozen, though it is drawn again');
        if (sessionsItem === null || !sessionsItem.visible)
            faults.push("the dropdown's sessions item is hidden while the cockpit is live");
        return judged(faults, 'no layer; the v2 card top right in the background group, not frozen; the ' +
            "dropdown's sessions item shown, the cockpit live");
    }

    /** @returns {object} dropdown-order's answer. */
    function judgeDropdownOrder() {
        const stateObj = extensionObject();
        const indicator = topBarIndicator(stateObj);
        const sessionsItem = readField(dropdownCockpitPart(stateObj), '_sessionsItem', "the dropdown's sessions item");
        if (sessionsItem === null)
            return badAnswer(['the dropdown has no sessions item']);
        const cockpitState = readField(stateObj, '_cockpitClient', "the extension's cockpit client").state;
        if (cockpitState !== COCKPIT_LIVE_STATE)
            throw new CouldNotJudgeError(`the cockpit is ${cockpitState}, not ${COCKPIT_LIVE_STATE}`);
        const menuItems = indicator.menu._getMenuItems();
        const dropdownCard = readField(indicator, '_dropdownCard', "the dropdown's system card");
        const openResourcesItem = readField(indicator, '_openResourcesItem', 'the "Open Resources" item');
        const faults = [];
        if (dropdownCard?.get_parent() !== menuItems[CARD_ITEM_INDEX])
            faults.push("the menu's first item is not the system card's");
        if (menuItems[SESSIONS_ITEM_INDEX] !== sessionsItem)
            faults.push(`the sessions item is item ${menuItems.indexOf(sessionsItem)}, not ${SESSIONS_ITEM_INDEX}`);
        if (menuItems[OPEN_RESOURCES_ITEM_INDEX] !== openResourcesItem)
            faults.push(`"Open Resources" is not item ${OPEN_RESOURCES_ITEM_INDEX}`);
        if (!sessionsItem.visible)
            faults.push('the sessions item is hidden while the cockpit is live');
        return judged(faults, 'the sessions item second, under the card and above "Open Resources", shown');
    }

    /**
     * Opens or closes the dropdown. Opening with the fixture's groups also judges, in this same request, what the
     * Sessions tile shows at once (dropdownGroupFaults): the open lays it out and draws it synchronously, so "at once"
     * is read before anything else runs.
     *
     * @param {boolean} isOpening - True to open the dropdown, false to close it.
     * @param {{groups?: Array<{state: string, names: string[]}>}} [expectation] - The fixture's groups, in the tile's
     *     order, each with its sessions' names in urgency order.
     * @returns {object} dropdown-open's or dropdown-close's answer.
     * @throws {CouldNotJudgeError} When groups is given and is not a list.
     */
    function setDropdownOpen(isOpening, {groups} = {}) {
        if (groups !== undefined && !Array.isArray(groups))
            throw new CouldNotJudgeError('dropdown-open takes groups as a list');
        const stateObj = extensionObject();
        const menu = topBarIndicator(stateObj).menu;
        watchClosedTileCalls(stateObj);
        if (isOpening)
            menu.open(false);
        else
            menu.close(false);
        const wantedState = isOpening ? 'open' : 'closed';
        const faults = menu.isOpen === isOpening ? [] : [`the dropdown is not ${wantedState}`];
        if (isOpening && groups !== undefined)
            faults.push(...dropdownGroupFaults(stateObj, groups).map(fault => `at the open, ${fault}`));
        return judged(faults, `the dropdown is ${wantedState}`);
    }

    /**
     * What the dropdown's Sessions tile shows, from the top: each shown heading (its state and its count's text), row
     * (its name), "+N more" line (its state and its text) and run-on heading (its text), by the places the tile gave
     * them, which are known before the open menu is allocated.
     *
     * @param {object} stateObj - The extension's object.
     * @returns {Array<{kind: string, state: (string|null), text: string, topPx: number}>} The items.
     * @throws {CouldNotJudgeError|MissingPartError} When the tile or a part of it cannot be read.
     */
    function shownTileItems(stateObj) {
        const tile = sessionsActorOf(stateObj, DROPDOWN_SURFACE);
        const columns = readField(tile, '_columns', "the Sessions tile's columns");
        const headingsDescription = "the tile's group headings";
        const moreLinesDescription = 'the tile\'s "+N more" lines';
        const runOnHeadingsDescription = "the tile's run-on headings";
        const slotItems = (slotsByState, kind, textField, description) =>
            slotsByState.map(([state, slot]) => ({
                kind, state, actor: slot.actor, text: readField(slot, textField, description).text,
                topPx: slot.place.yPx,
            }));
        const headingSlotsByState = Object.entries(readField(columns, '_headingSlotByState', headingsDescription));
        const moreSlotsByState = Object.entries(readField(columns, '_moreSlotByState', moreLinesDescription));
        const runOnSlots = listField(columns, '_continuedSlots', runOnHeadingsDescription);
        const runOnSlotsByState = runOnSlots.map(slot => [null, slot]);
        const rowItems = sessionRowsOf(stateObj, DROPDOWN_SURFACE).map(row => ({
            kind: ROW_ITEM_KIND, state: null, actor: row.actor, text: row.nameLabel.text, topPx: row.topPx,
        }));
        return [
            ...slotItems(headingSlotsByState, HEADING_ITEM_KIND, 'count', headingsDescription),
            ...slotItems(moreSlotsByState, MORE_ITEM_KIND, 'label', moreLinesDescription),
            ...slotItems(runOnSlotsByState, CONTINUED_ITEM_KIND, 'label', runOnHeadingsDescription),
            ...rowItems,
        ].filter(item => item.actor.visible).sort((first, second) => first.topPx - second.topPx);
    }

    /**
     * Judges the open Sessions tile against the fixture's groups, from the top: each group with sessions has its
     * heading with its count, then its first sessions in urgency order, then, where it lists some and not all, "+N
     * more" with N its count less those listed (a group listing none shows its heading alone, as the flow draws it);
     * group after group, and nothing after the last. Which sessions are expected comes from the fixture, never from
     * the tile's own flow; how many of a group the tile lists is the tile's, and only a first part of the group's
     * names is accepted.
     *
     * @param {object} stateObj - The extension's object.
     * @param {Array<{state: string, names: string[]}>} groups - The fixture's groups, in the tile's order.
     * @returns {string[]} The faults; none when the tile shows them as it should.
     */
    function dropdownGroupFaults(stateObj, groups) {
        const items = shownTileItems(stateObj);
        let itemIndex = 0;
        for (const {state, names} of groups.filter(group => group.names.length > 0)) {
            const heading = items[itemIndex];
            const countText = String(names.length);
            if (heading?.kind !== HEADING_ITEM_KIND || heading.state !== state || heading.text !== countText) {
                return [`expected ${state}'s heading with ${countText}, found ${describeTileItem(heading)}`];
            }
            itemIndex++;
            const rowNames = [];
            while (items[itemIndex]?.kind === ROW_ITEM_KIND)
                rowNames.push(items[itemIndex++].text);
            const expectedNames = names.slice(0, rowNames.length);
            if (JSON.stringify(rowNames) !== JSON.stringify(expectedNames))
                return [`${state} lists ${rowNames.join(', ')}, not ${expectedNames.join(', ')}`];
            const hiddenCount = names.length - rowNames.length;
            if (rowNames.length > 0 && hiddenCount > 0) {
                const moreText = `+${hiddenCount} more`;
                const moreLine = items[itemIndex];
                if (moreLine?.kind !== MORE_ITEM_KIND || moreLine.state !== state || moreLine.text !== moreText)
                    return [`${state} lists ${rowNames.length} of ${names.length} with no "${moreText}" after them`];
                itemIndex++;
            }
        }
        const extraItemTexts = items.slice(itemIndex).map(describeTileItem);
        if (extraItemTexts.length === 0)
            return [];
        return [`the tile shows more than the fixture's groups: ${extraItemTexts.join(', ')}`];
    }

    /**
     * @param {{kind: string, state: (string|null), text: string}|undefined} item - An item shownTileItems gives, or
     *     none.
     * @returns {string} It in a few words: its kind, then its state, or a row's name.
     */
    function describeTileItem(item) {
        if (item === undefined)
            return 'nothing';
        return `${item.kind} ${item.state ?? item.text}`;
    }

    /**
     * The texts of the labels a tile draws cut short (their Pango layout ellipsized), but for the given ones: labels
     * are found by their ClutterText, and a hidden actor, or one of no opacity, draws nothing under it.
     *
     * @param {object} tile - The tile.
     * @param {Set<object>} allowedLabels - The labels that may be cut: the session rows' names.
     * @returns {string[]} The texts cut that may not be.
     */
    function cutLabelTexts(tile, allowedLabels) {
        const cutTexts = [];
        const visit = actor => {
            if (!actor.visible || actor.opacity === 0)
                return;
            const isCut = actor.clutter_text?.get_layout?.().is_ellipsized() === true;
            if (isCut && !allowedLabels.has(actor))
                cutTexts.push(actor.text);
            actor.get_children().forEach(visit);
        };
        visit(tile);
        return cutTexts;
    }

    /**
     * The labels shown under an actor (found by their ClutterText): a hidden actor, or one of no opacity, shows
     * nothing under it.
     *
     * @param {object} actor - The actor.
     * @returns {object[]} The labels.
     */
    function shownLabelsUnder(actor) {
        if (!actor.visible || actor.opacity === 0)
            return [];
        const ownLabels = actor.clutter_text === undefined ? [] : [actor];
        return [...ownLabels, ...actor.get_children().flatMap(shownLabelsUnder)];
    }

    /**
     * The right edge of the header's content box, in stage pixels: its allocation less its padding (and border), the
     * room its parts are laid out in.
     *
     * @param {object} header - The tile's header.
     * @returns {number} The content box's right edge.
     */
    function headerContentRightPx(header) {
        const [headerLeftPx] = header.get_transformed_position();
        const contentBox = header.get_theme_node().get_content_box(header.get_allocation_box());
        return headerLeftPx + contentBox.x2;
    }

    /**
     * Judges the Sessions tile's header by its allocation. Its labels are never cut (their text is never ellipsized),
     * so one too wide for the header would not show as cut: it would be squeezed, or spill past the header's edge. So
     * each such label it shows is to be given at least its natural width, and to end inside the header's content box.
     * A label's natural width counts its margins (its gap before it, sessionsTileCells.js cellGapStyle) and its
     * allocation does not, so they are taken off what it needs.
     *
     * @param {object} tile - The tile.
     * @returns {string[]} The faults; none when every label the header shows is whole inside it.
     */
    function headerLabelFaults(tile) {
        const header = readField(tile, '_header', "the Sessions tile's header");
        const headerRightPx = headerContentRightPx(header);
        const wholeLabels = shownLabelsUnder(header)
            .filter(label => label.clutter_text.ellipsize === Pango.EllipsizeMode.NONE);
        const faults = [];
        for (const label of wholeLabels) {
            const [, naturalWidthPx] = label.get_preferred_width(UNCONSTRAINED_HEIGHT);
            const neededWidthPx = naturalWidthPx - label.margin_left - label.margin_right;
            const [labelLeftPx] = label.get_transformed_position();
            const [labelWidthPx] = label.get_transformed_size();
            const labelRightPx = labelLeftPx + labelWidthPx;
            if (labelWidthPx + POSITION_TOLERANCE_PX < neededWidthPx) {
                faults.push(`the header's "${label.text}" is given ${Math.round(labelWidthPx)} px of the ` +
                    `${Math.round(neededWidthPx)} it needs`);
            }
            if (labelRightPx > headerRightPx + POSITION_TOLERANCE_PX) {
                faults.push(`the header's "${label.text}" ends at ${Math.round(labelRightPx)} px, past the header's ` +
                    `edge at ${Math.round(headerRightPx)}`);
            }
        }
        return faults;
    }

    /**
     * Which of the Sessions tile's header parts that may give way the extension's own rule shows
     * (lib/sessionsTileGeometry.js sessionsHeaderPartsShown), asked here, at the header's allocated width (the rule
     * takes its padding off itself) and the widths St gives its parts' texts now, as sessionsTile.js _showHeaderParts
     * asks it, so what a tile shows is judged against the rule, not against itself. The state counts' box is given
     * at its natural width, its gap (a margin) in it, as the tile gives it; the memory at none while the header counts
     * no session, as the tile has no memory then and its label keeps the last one's text.
     *
     * @param {object} tile - The tile.
     * @param {object} modules - From importDropdownTileModules.
     * @returns {{isTitleWordShown: boolean, isTotalMemoryShown: boolean}} What the rule shows.
     */
    function headerPartsTheRuleShows(tile, {sessionsHeaderPartsShown, titleCountGapPx, headerItemGapPx}) {
        const header = readField(tile, '_header', "the Sessions tile's header");
        const titleWordLabel = readField(tile, '_titleLabel', "the header's title word");
        const titleCountLabel = readField(tile, '_countLabel', "the header's count");
        const stateCountsBox = readField(tile, '_stateCountsBox', "the header's state counts");
        const totalMemoryLabel = readField(tile, '_totalMemoryLabel', "the header's memory");
        const textWidthPx = label => (label.text === ''
            ? 0 : Math.ceil(label.clutter_text.get_preferred_width(UNCONSTRAINED_HEIGHT)[1]));
        const hasTotalMemory = titleCountLabel.text !== NO_SESSION_COUNT_TEXT;
        const totalMemoryTextWidthPx = hasTotalMemory ? textWidthPx(totalMemoryLabel) : 0;
        const [, stateCountsNaturalWidthPx] = stateCountsBox.get_preferred_width(UNCONSTRAINED_HEIGHT);
        return sessionsHeaderPartsShown({
            headerWidthPx: header.width,
            titleWordWidthPx: textWidthPx(titleWordLabel),
            titleCountWidthPx: titleCountGapPx + textWidthPx(titleCountLabel),
            stateCountsWidthPx: Math.ceil(stateCountsNaturalWidthPx),
            totalMemoryWidthPx: totalMemoryTextWidthPx === 0 ? 0 : headerItemGapPx + totalMemoryTextWidthPx,
        });
    }

    /**
     * Whether the Sessions tile's header must leave a part out (headerPartsTheRuleShows), so that a tile that shows
     * every part whatever the rule says is still found to need one left out.
     *
     * @param {object} tile - The tile.
     * @param {object} modules - From importDropdownTileModules.
     * @returns {boolean} True when the rule leaves the title's word or the memory out.
     */
    function mustHeaderLeaveAPartOut(tile, modules) {
        const {isTitleWordShown, isTotalMemoryShown} = headerPartsTheRuleShows(tile, modules);
        return !isTitleWordShown || !isTotalMemoryShown;
    }

    /**
     * Judges the header's parts that may give way against the extension's own rule (headerPartsTheRuleShows): each
     * part the rule shows is to be shown, and each it leaves out not, so a header that leaves a part out though it
     * has room for it is found, as is one that shows a part it has no room for. A part is shown while it is visible
     * and not transparent (a part left out is made transparent, sessionsTileCells.js showCell). The memory is judged
     * only while the header counts a session: with none it has no memory to show.
     *
     * @param {object} tile - The tile.
     * @param {{isTitleWordShown: boolean, isTotalMemoryShown: boolean}} partsShown - What the rule shows.
     * @returns {string[]} The faults; none when the header shows what the rule shows.
     */
    function headerPartFaults(tile, partsShown) {
        const titleWordLabel = readField(tile, '_titleLabel', "the header's title word");
        const titleCountLabel = readField(tile, '_countLabel', "the header's count");
        const totalMemoryLabel = readField(tile, '_totalMemoryLabel', "the header's memory");
        const judgedParts = [
            {label: titleWordLabel, partName: 'title word', isShownByRule: partsShown.isTitleWordShown},
        ];
        if (titleCountLabel.text !== NO_SESSION_COUNT_TEXT) {
            judgedParts.push({
                label: totalMemoryLabel, partName: 'memory', isShownByRule: partsShown.isTotalMemoryShown,
            });
        }
        const faults = [];
        for (const {label, partName, isShownByRule} of judgedParts) {
            const isShownNow = label.visible && label.opacity > 0;
            if (isShownNow && !isShownByRule)
                faults.push(`the header shows its ${partName}, which the header's rule leaves out`);
            else if (!isShownNow && isShownByRule)
                faults.push(`the header leaves its ${partName} out, though the header's rule has room for it`);
        }
        return faults;
    }

    /**
     * Where one of the extension's own modules is, as a module URL: the URL the extension loaded it from, so the
     * module is the one it runs.
     *
     * @param {string[]} pathParts - The module's path under the extension's directory.
     * @returns {string} The URL.
     * @throws {CouldNotJudgeError} When the shell does not know the extension's directory.
     */
    function extensionModuleUrl(pathParts) {
        const extensionPath = Main.extensionManager.lookup(EXTENSION_UUID)?.path;
        if (typeof extensionPath !== 'string')
            throw new CouldNotJudgeError(`the shell knows no directory of ${EXTENSION_UUID}`);
        return GLib.filename_to_uri(GLib.build_filenamev([extensionPath, ...pathParts]), null);
    }

    /**
     * Loads what dropdown-tile judges by from the extension's own modules: the dropdown's placement
     * (lib/dropdownSessionsLayout.js), the flow's list height (lib/sessionsFlow.js), the header's rule
     * (lib/sessionsTileGeometry.js) and the gaps it counts (lib/drawingConstants.js).
     *
     * @returns {Promise<object>} dropdownSessionsHeightPx, dropdownSessionsLeastHeightPx,
     *     dropdownSessionsMostHeightPx, sessionsListHeightPx, sessionsHeaderPartsShown, titleCountGapPx and
     *     headerItemGapPx.
     */
    async function importDropdownTileModules() {
        const modulePathParts = [
            DROPDOWN_LAYOUT_MODULE_PATH_PARTS, SESSIONS_FLOW_MODULE_PATH_PARTS, SESSIONS_GEOMETRY_MODULE_PATH_PARTS,
            DRAWING_CONSTANTS_MODULE_PATH_PARTS,
        ];
        const [layoutModule, flowModule, geometryModule, drawingConstants] =
            await Promise.all(modulePathParts.map(pathParts => import(extensionModuleUrl(pathParts))));
        return {
            dropdownSessionsHeightPx: layoutModule.dropdownSessionsHeightPx,
            dropdownSessionsLeastHeightPx: layoutModule.dropdownSessionsLeastHeightPx,
            dropdownSessionsMostHeightPx: layoutModule.DROPDOWN_SESSIONS_MOST_HEIGHT_PX,
            sessionsListHeightPx: flowModule.sessionsListHeightPx,
            sessionsHeaderPartsShown: geometryModule.sessionsHeaderPartsShown,
            titleCountGapPx: drawingConstants.SESSIONS_TITLE_COUNT_GAP_PX,
            headerItemGapPx: drawingConstants.SESSIONS_HEADER_ITEM_GAP_PX,
        };
    }

    /**
     * Judges the open dropdown's Sessions tile once it is allocated: unfrozen; as wide as the system card; as high as
     * the extension's own lib/dropdownSessionsLayout.js gives for the sessions its headings count
     * (shownSessionCountByState) and the menu's max-height (read from its theme node, the shell's figure) less the
     * rest of the menu (the menu's allocated height less the tile's), at the measurer's lengths; the menu's content
     * given its natural height (none of it squeezed under the max-height), except where the tile stands at its floor,
     * where the menu cannot fit by design; no strip shown, the rows' nor the labels'; drawn through its own texture,
     * in its item; no label cut but a session's name; and every label its header shows whole inside it
     * (headerLabelFaults). Every figure is read after the modules are loaded, in one stretch.
     *
     * With captions named, the tile is judged only once the captions' line shows each of litCaptions and none of
     * unlitCaptions, and then at the frame after the next Sample: the line follows the cockpit at once, at a client
     * event, and the tile follows the line at the dropdown's next Sample, so it is judged after that Sample has laid
     * it out and a frame has allocated it. With followsFrom too (the figures an earlier answer gave), a right tile
     * proves it followed the line only where the line's rows and the tile's height both changed from those: a line
     * that kept its rows, or a tile left the same room (at its floor or its cap), would be right for a tile never
     * laid out again, so either is could-not-judge.
     *
     * @param {{isHeaderOverfull?: boolean, isListShort?: boolean, litCaptions?: string[], unlitCaptions?: string[],
     *     followsFrom?: {captionsRowCount: number, tileHeightPx: number}}} [expectation] - isHeaderOverfull true where
     *     the fixture makes the header too wide to show whole: pending until the header's rule leaves a part out
     *     (mustHeaderLeaveAPartOut); isListShort true where the fixture's list is short: pending until the list the
     *     headings count stands between the floor and the room (isListBetweenFloorAndRoom); litCaptions and
     *     unlitCaptions, caption ids (lib/cockpitCaptions.js) the line must and must not show; followsFrom, with them,
     *     the line's rows and the tile's height before the change.
     * @returns {Promise<object>} dropdown-tile's answer.
     * @throws {CouldNotJudgeError} When a caption list is not a list of names, followsFrom is not two numbers with
     *     captions named, no Sample or frame comes in time, or the tile had nothing to follow.
     */
    async function judgeDropdownTile(expectation = {}) {
        const {litCaptions = [], unlitCaptions = [], followsFrom = null} = expectation;
        const isCaptionList = captionIds => Array.isArray(captionIds) &&
            captionIds.every(captionId => typeof captionId === 'string');
        if (!isCaptionList(litCaptions) || !isCaptionList(unlitCaptions))
            throw new CouldNotJudgeError('litCaptions and unlitCaptions must be lists of caption names');
        const isNamingCaptions = litCaptions.length > 0 || unlitCaptions.length > 0;
        const areFollowedFigures = followsFrom === null || (Number.isFinite(followsFrom?.captionsRowCount) &&
            Number.isFinite(followsFrom?.tileHeightPx));
        if (!areFollowedFigures || (followsFrom !== null && !isNamingCaptions)) {
            throw new CouldNotJudgeError('followsFrom takes captionsRowCount and tileHeightPx as numbers, with ' +
                'litCaptions or unlitCaptions');
        }
        const modules = await importDropdownTileModules();
        if (!isNamingCaptions)
            return dropdownTileAnswer(modules, expectation);
        const indicator = topBarIndicator(extensionObject());
        const shownCaptionIds = litCaptionIdsOf(indicator);
        const captionsNotLit = litCaptions.filter(captionId => !shownCaptionIds.includes(captionId));
        const captionsStillLit = unlitCaptions.filter(captionId => shownCaptionIds.includes(captionId));
        if (captionsNotLit.length > 0 || captionsStillLit.length > 0) {
            const waitedFor = [...captionsNotLit.map(captionId => `${captionId} to light`),
                ...captionsStillLit.map(captionId => `${captionId} to go out`)].join(', ');
            return pendingAnswer(`the captions' line shows ${describeCaptionIds(shownCaptionIds)}: waiting for ` +
                waitedFor);
        }
        const pulseClient = readField(indicator, '_client', "the top bar's client");
        if (!await nextHistoryChange(pulseClient, NEXT_SAMPLE_TIMEOUT_MS))
            throw new CouldNotJudgeError(`no Sample came within ${NEXT_SAMPLE_TIMEOUT_MS} ms`);
        if (!await nextSignal(global.stage, 'after-paint', FIRST_FRAME_TIMEOUT_MS))
            throw new CouldNotJudgeError(`no frame was painted within ${FIRST_FRAME_TIMEOUT_MS} ms of the Sample`);
        const tileAnswer = dropdownTileAnswer(modules, expectation);
        const lineText = describeCaptionIds(litCaptionIdsOf(indicator));
        const lineRowCount = captionsLineRowCount(indicator);
        if (followsFrom !== null && tileAnswer.verdict === OK_VERDICT)
            throwUnlessTileFollowed({lineRowCount, tileHeightPx: tileAnswer.tileHeightPx, followsFrom});
        const rowsBeforeText = followsFrom === null ? '' : describeRowCount(followsFrom.captionsRowCount);
        const beforeText = followsFrom === null ? ''
            : ` (${rowsBeforeText} before, the tile ${followsFrom.tileHeightPx} px high)`;
        return {...tileAnswer, detail: `after the next Sample, with the captions' line showing ${lineText} in ` +
            `${describeRowCount(lineRowCount)}${beforeText}, ${tileAnswer.detail}`};
    }

    /**
     * A right tile proves it followed the captions' line only where the line's rows and the tile's height both
     * changed from the figures before: otherwise it would be right for a tile never laid out again.
     *
     * @param {object} figures - What was read.
     * @param {number} figures.lineRowCount - The line's rows now.
     * @param {number} figures.tileHeightPx - The tile's height now.
     * @param {{captionsRowCount: number, tileHeightPx: number}} figures.followsFrom - Both before the change.
     * @returns {void}
     * @throws {CouldNotJudgeError} When the line kept its rows, or the tile its height.
     */
    function throwUnlessTileFollowed({lineRowCount, tileHeightPx, followsFrom}) {
        if (lineRowCount === followsFrom.captionsRowCount) {
            throw new CouldNotJudgeError(`the captions' line kept its ${describeRowCount(lineRowCount)}, so the ` +
                'Sessions tile had nothing to follow');
        }
        if (Math.abs(tileHeightPx - followsFrom.tileHeightPx) <= POSITION_TOLERANCE_PX) {
            const rowsText = `${describeRowCount(followsFrom.captionsRowCount)} to ${describeRowCount(lineRowCount)}`;
            throw new CouldNotJudgeError(`the captions' line went from ${rowsText} and the Sessions tile is ` +
                `${tileHeightPx} px high, as before: the room it is left is the same (it stands at its floor or ` +
                'its cap), so a tile never laid out again would be as right');
        }
    }

    /**
     * Names a count of the captions' line's rows for a detail.
     *
     * @param {number} rowCount - How many rows.
     * @returns {string} "1 row" or "N rows".
     */
    function describeRowCount(rowCount) {
        return `${rowCount} ${rowCount === 1 ? 'row' : 'rows'}`;
    }

    /**
     * The rows the dropdown's captions' line lays its shown cells out in, read from where each cell is placed.
     *
     * @param {object} indicator - The top-bar indicator.
     * @returns {number} How many rows; 0 while the line is hidden or not built.
     * @throws {CouldNotJudgeError} When the indicator holds no such field.
     */
    function captionsLineRowCount(indicator) {
        const captionsRow = readField(indicator, '_captionsRow', "the dropdown's captions' line");
        if (!captionsRow?.visible)
            return 0;
        const cellTopsPx = captionsRow.get_children()
            .filter(cell => cell.visible)
            .map(cell => Math.round(cell.get_transformed_position()[1]));
        return new Set(cellTopsPx).size;
    }

    /**
     * The caption ids the top bar last handed its mark and the dropdown's captions' line (indicator.js _litCaptions):
     * what the line shows.
     *
     * @param {object} indicator - The top-bar indicator.
     * @returns {string[]} The ids, in the line's order; none before the first answer.
     * @throws {CouldNotJudgeError} When the indicator holds no such field.
     */
    function litCaptionIdsOf(indicator) {
        const litCaptions = readField(indicator, '_litCaptions', "the top bar's lit captions");
        return [...(litCaptions?.captions ?? [])];
    }

    /**
     * Names caption ids for a detail.
     *
     * @param {string[]} captionIds - The ids.
     * @returns {string} Their names joined, or "no caption".
     */
    function describeCaptionIds(captionIds) {
        return captionIds.length === 0 ? 'no caption' : captionIds.join(', ');
    }

    /**
     * Waits for the top bar's client's next change of its histories (a Sample), at most timeoutMs; its listener and
     * the timeout are removed either way. The indicator's own listener was added first, so it has run when this one
     * is told.
     *
     * @param {object} pulseClient - The top bar's client (pulseClient.js).
     * @param {number} timeoutMs - How long at most.
     * @returns {Promise<boolean>} Whether it came in time.
     */
    function nextHistoryChange(pulseClient, timeoutMs) {
        return new Promise(resolve => {
            let isSettled = false;
            let timeoutId = null;
            let listenerId = null;
            const settle = hasCome => {
                if (isSettled)
                    return;
                isSettled = true;
                if (listenerId !== null)
                    pulseClient.removeHistoryListener(listenerId);
                if (timeoutId !== null)
                    GLib.source_remove(timeoutId);
                resolve(hasCome);
            };
            listenerId = pulseClient.addHistoryListener(() => settle(true));
            timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
                timeoutId = null;
                settle(false);
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    /**
     * Judges the open dropdown's Sessions tile as dropdown-tile does, at once. Pending while the cockpit has not
     * answered since the enable and no tile is built yet (the tile is built at that first answer, and shown at once
     * in an open menu); a tile missing once the cockpit has answered is a missing part.
     *
     * @param {object} modules - From importDropdownTileModules.
     * @param {{isHeaderOverfull?: boolean, isListShort?: boolean}} expectation - As judgeDropdownTile takes it.
     * @returns {object} The answer; an ok one with the tile's height as tileHeightPx and the captions' line's rows as
     *     captionsRowCount, the figures a later dropdown-tile's followsFrom takes.
     * @throws {CouldNotJudgeError|MissingPartError} When the dropdown is not open, or a part cannot be read.
     */
    function dropdownTileAnswer(modules, {isHeaderOverfull = false, isListShort = false}) {
        const {dropdownSessionsHeightPx, dropdownSessionsLeastHeightPx} = modules;
        const stateObj = extensionObject();
        const indicator = topBarIndicator(stateObj);
        if (!indicator.menu.isOpen)
            throw new CouldNotJudgeError('the dropdown is not open');
        const cockpitState = readField(stateObj, '_cockpitClient', "the extension's cockpit client").state;
        const builtTile = readField(dropdownCockpitPart(stateObj), '_sessionsTile', "the dropdown's Sessions tile");
        const isTileBuilt = builtTile !== null;
        if (!isTileBuilt && cockpitState === COCKPIT_STARTING_STATE)
            return pendingAnswer('the cockpit has not answered yet: the Sessions tile is built at its first answer');
        const tile = sessionsActorOf(stateObj, DROPDOWN_SURFACE);
        if (isHeaderOverfull && !mustHeaderLeaveAPartOut(tile, modules))
            return pendingAnswer("the header has room for every part: the fixture's wide header is not drawn yet");
        const rows = sessionRowsOf(stateObj, DROPDOWN_SURFACE);
        const columns = readField(tile, '_columns', "the Sessions tile's columns");
        const menuActor = readField(indicator.menu, 'actor', "the dropdown's menu actor");
        const lengthsMeasurer = readField(stateObj, '_lengthsMeasurer', "the extension's lengths measurer");
        const lengths = lengthsMeasurer?.sessionsLengths ?? null;
        const menuMostHeightPx = menuActor.get_theme_node().get_max_height();
        const restOfMenuHeightPx = menuActor.height - tile.height;
        const sessionCountByState = shownSessionCountByState(stateObj);
        const listHeightPx = modules.sessionsListHeightPx({sessionCountByState, lengths});
        // The room the menu leaves, up to the cap: a menu with no max-height (a theme node's -1) leaves the cap.
        const menuRoomPx = menuMostHeightPx < 0 ? Infinity : menuMostHeightPx - restOfMenuHeightPx;
        const roomPx = Math.min(modules.dropdownSessionsMostHeightPx, menuRoomPx);
        const floorPx = dropdownSessionsLeastHeightPx(lengths);
        if (isListShort && !isListBetweenFloorAndRoom({listHeightPx, floorPx, roomPx})) {
            return pendingAnswer(`the headings count a list of ${listHeightPx} px, the floor ${floorPx} px and the ` +
                `room ${roomPx} px: the fixture's short list is not drawn yet`);
        }
        const expectedHeightPx = dropdownSessionsHeightPx({
            menuMostHeightPx, restOfMenuHeightPx, lengths, sessionCountByState,
        });
        const isAtFloor = tile.height <= floorPx + POSITION_TOLERANCE_PX;
        // At the content's own width: at no width the captions' line counts a row for each cell.
        const [, contentNaturalHeightPx] = menuActor.bin.get_preferred_height(menuActor.bin.width);
        const [, menuTopPx] = menuActor.get_transformed_position();
        const menuBottomPx = Math.round(menuTopPx + menuActor.height);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX);
        const workAreaBottomPx = workArea.y + workArea.height;
        const systemCardWidthPx = readField(indicator, '_dropdownCard', "the dropdown's system card").width;
        const faults = [];
        if (readField(tile, '_renderGate', "the tile's render gate").isFrozen)
            faults.push('the Sessions tile is frozen while the menu is open');
        if (Math.abs(tile.width - systemCardWidthPx) > POSITION_TOLERANCE_PX)
            faults.push(`the Sessions tile is ${tile.width} px wide, the system card ${systemCardWidthPx} px`);
        if (Math.abs(tile.height - expectedHeightPx) > POSITION_TOLERANCE_PX) {
            const figuresText = `the menu's max-height ${menuMostHeightPx} px, the rest of it ${restOfMenuHeightPx} ` +
                `px, its list ${listHeightPx} px`;
            faults.push(`the Sessions tile is ${tile.height} px high, not ${expectedHeightPx} (${figuresText})`);
        }
        if (!isAtFloor && contentNaturalHeightPx > menuActor.bin.height + POSITION_TOLERANCE_PX) {
            faults.push(`the menu's content needs ${contentNaturalHeightPx} px and is given ${menuActor.bin.height}: ` +
                'the menu is taller than its max-height');
        }
        if (!isAtFloor && menuBottomPx > workAreaBottomPx + POSITION_TOLERANCE_PX)
            faults.push(`the menu ends at ${menuBottomPx} px, past the work area's foot at ${workAreaBottomPx}`);
        const labelsRows = listField(columns, '_labelsRows', "the tile's column labels");
        const stripsShown = [...rows.filter(row => row.actor.visible).map(row => row.strip),
            ...labelsRows.filter(labelsRow => labelsRow.actor.visible).map(labelsRow => labelsRow.stripAxis)]
            .filter(strip => strip.opacity > 0);
        if (stripsShown.length > 0)
            faults.push(`${stripsShown.length} strip(s) shown at one column of the system card's width`);
        if (tile.get_offscreen_redirect() !== Clutter.OffscreenRedirect.ALWAYS)
            faults.push('the Sessions tile does not draw through its own texture');
        if (tile.get_parent() !== dropdownCockpitPart(stateObj)._sessionsItem)
            faults.push('the Sessions tile is not inside its menu item');
        const cutTexts = cutLabelTexts(tile, new Set(rows.map(row => row.nameLabel)));
        if (cutTexts.length > 0)
            faults.push(`cut short, and not a session's name: ${cutTexts.join(', ')}`);
        faults.push(...headerLabelFaults(tile));
        faults.push(...headerPartFaults(tile, headerPartsTheRuleShows(tile, modules)));
        const headerText = isHeaderOverfull ? 'its header leaves a part out, the rest whole inside it'
            : 'its header whole';
        const heightText = listHeightPx < roomPx ? `its list's height, under its ${roomPx} px of room`
            : 'the room the menu leaves';
        const followedFigures = {tileHeightPx: tile.height, captionsRowCount: captionsLineRowCount(indicator)};
        return judged(faults, `the open tile is ${tile.width}x${tile.height} px: the system card's width, ` +
            `${heightText}; no strip; nothing cut but a name; ${headerText}`, followedFigures);
    }

    /**
     * How many sessions each group's heading counts in what the open tile shows (shownTileItems): the list the tile
     * is to be as tall as, read from its drawing rather than the cockpit client, which may hold a change the tile
     * draws only at the next Sample. A group with no heading shown counts none, as does a tile that shows its one
     * line in place of a list.
     *
     * @param {object} stateObj - The extension's object.
     * @returns {Object<string, number>} Each shown group's count, by its state.
     * @throws {CouldNotJudgeError|MissingPartError} When the tile cannot be read, or a heading counts no whole number.
     */
    function shownSessionCountByState(stateObj) {
        const countByState = {};
        for (const item of shownTileItems(stateObj)) {
            if (item.kind !== HEADING_ITEM_KIND)
                continue;
            const count = Number(item.text);
            if (!Number.isInteger(count) || count < 0)
                throw new MissingPartError(`the tile's ${item.state} heading counts "${item.text}", not sessions`);
            countByState[item.state] = count;
        }
        return countByState;
    }

    /**
     * Whether a list's height stands between the tile's floor and its room (the room the menu leaves, up to the cap),
     * so that a tile as tall as its list differs from one at its floor and from one that fills its room.
     *
     * @param {{listHeightPx: number, floorPx: number, roomPx: number}} figures - The list's height, the floor, the
     *     room.
     * @returns {boolean} True when the floor is under the list and the list under the room.
     */
    function isListBetweenFloorAndRoom({listHeightPx, floorPx, roomPx}) {
        return floorPx < listHeightPx && listHeightPx < roomPx;
    }

    /**
     * Opens the dropdown and judges its Sessions tile at the stage's first frame after the open, as dropdown-tile
     * does: what the open handed the tile has been laid out there, and nothing after the open (a Sample, a label
     * of the system card) has laid the menu out again. The modules are loaded before the open, so only the frame is
     * waited for.
     *
     * @param {{groups?: Array<{state: string, names: string[]}>}} expectation - As setDropdownOpen takes it.
     * @returns {Promise<object>} dropdown-open's answer.
     * @throws {CouldNotJudgeError} When no frame is painted within FIRST_FRAME_TIMEOUT_MS.
     */
    async function openDropdownJudgingFirstFrame({groups}) {
        const modules = await importDropdownTileModules();
        const openAnswer = setDropdownOpen(true, {groups});
        if (openAnswer.verdict !== OK_VERDICT)
            return openAnswer;
        if (!await nextSignal(global.stage, 'after-paint', FIRST_FRAME_TIMEOUT_MS))
            throw new CouldNotJudgeError(`no frame was painted within ${FIRST_FRAME_TIMEOUT_MS} ms of the open`);
        const tileAnswer = dropdownTileAnswer(modules, {});
        return {...tileAnswer, detail: `at the open's first frame, ${tileAnswer.detail}`};
    }

    /**
     * Waits for an object's next emission of a signal, at most timeoutMs; its handler and the timeout are removed
     * either way.
     *
     * @param {object} emitter - The object.
     * @param {string} signalName - The signal.
     * @param {number} timeoutMs - How long at most.
     * @returns {Promise<boolean>} Whether it came in time.
     */
    function nextSignal(emitter, signalName, timeoutMs) {
        return new Promise(resolve => {
            let isSettled = false;
            let timeoutId = null;
            const settle = hasCome => {
                if (isSettled)
                    return;
                isSettled = true;
                emitter.disconnect(handlerId);
                if (timeoutId !== null)
                    GLib.source_remove(timeoutId);
                resolve(hasCome);
            };
            const handlerId = emitter.connect(signalName, () => settle(true));
            timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
                timeoutId = null;
                settle(false);
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    /**
     * Counts what reaches the dropdown's Sessions tile while its menu is closed, from now on: each placement
     * (setLayout) and each update (update, showNoData) made then, its methods wrapped on the tile's object (put back
     * by unwatchClosedTileCalls). Asked again for the tile it watches, it keeps the counts; for a new tile (the
     * extension enabled again), it starts afresh. Nothing while the cockpit part has built no tile.
     *
     * @param {object} stateObj - The extension's object.
     * @returns {void}
     * @throws {CouldNotJudgeError} When the tile lacks one of the methods.
     */
    function watchClosedTileCalls(stateObj) {
        const indicator = topBarIndicator(stateObj);
        const tile = indicator._dropdownSessions?._sessionsTile ?? null;
        if (tile === null || checkState.closedTileCalls?.tile === tile)
            return;
        const methodNames = Object.keys(TILE_CALL_KIND_BY_METHOD_NAME);
        const missingMethodName = methodNames.find(methodName => typeof tile[methodName] !== 'function');
        if (missingMethodName !== undefined)
            throw new CouldNotJudgeError(`the Sessions tile has no ${missingMethodName}`);
        unwatchClosedTileCalls();
        const menu = indicator.menu;
        const countByKind = {[PLACEMENT_CALL_KIND]: 0, [UPDATE_CALL_KIND]: 0};
        for (const methodName of methodNames) {
            const ownMethod = tile[methodName];
            const callKind = TILE_CALL_KIND_BY_METHOD_NAME[methodName];
            tile[methodName] = function (...callArguments) {
                if (!menu.isOpen)
                    countByKind[callKind]++;
                return ownMethod.apply(this, callArguments);
            };
        }
        checkState.closedTileCalls = {tile, countByKind};
    }

    /** Puts the watched tile's own methods back (its class's), if a tile is watched. */
    function unwatchClosedTileCalls() {
        const closedTileCalls = checkState.closedTileCalls ?? null;
        if (closedTileCalls === null)
            return;
        for (const methodName of Object.keys(TILE_CALL_KIND_BY_METHOD_NAME))
            delete closedTileCalls.tile[methodName];
        checkState.closedTileCalls = null;
    }

    /**
     * @returns {object} dropdown-closed's answer.
     * @throws {CouldNotJudgeError} When nothing has watched this tile's calls yet.
     */
    function judgeDropdownClosed() {
        const stateObj = extensionObject();
        const indicator = topBarIndicator(stateObj);
        const tile = sessionsActorOf(stateObj, DROPDOWN_SURFACE);
        const closedTileCalls = checkState.closedTileCalls ?? null;
        if (closedTileCalls?.tile !== tile) {
            throw new CouldNotJudgeError('nothing has watched what reaches the Sessions tile while the menu is ' +
                'closed: a dropdown-open or dropdown-close comes first');
        }
        const faults = [];
        if (indicator.menu.isOpen)
            faults.push('the dropdown is still open');
        if (!readField(tile, '_renderGate', "the tile's render gate").isFrozen)
            faults.push('the Sessions tile is not frozen while the menu is closed');
        if (readField(surfaceTooltip(stateObj, DROPDOWN_SURFACE), '_isShown', "the tooltip's shown mark"))
            faults.push("the dropdown's tooltip is still shown");
        const placementCount = closedTileCalls.countByKind[PLACEMENT_CALL_KIND];
        const updateCount = closedTileCalls.countByKind[UPDATE_CALL_KIND];
        if (placementCount + updateCount > 0) {
            faults.push(`while the menu was closed, the Sessions tile was handed ${placementCount} placement(s) and ` +
                `${updateCount} update(s)`);
        }
        return judged(faults, 'closed: the tile frozen and handed nothing while closed, its tooltip hidden');
    }

    /**
     * Sets the text size in the nested shell's own interface settings (the run's own dconf, which the harness checks
     * holds the run's settings), then waits for St's theme to follow it.
     *
     * @param {{factor: number}} options - The text-scaling-factor to set.
     * @returns {Promise<object>} text-scaling's answer, with the factor it replaced as previousFactor.
     * @throws {CouldNotJudgeError} When the factor is not a number, or the theme does not follow within
     *     THEME_CHANGE_TIMEOUT_MS.
     */
    async function setTextScaling({factor}) {
        if (typeof factor !== 'number' || !Number.isFinite(factor))
            throw new CouldNotJudgeError('text-scaling takes its factor as a number');
        const interfaceSettings = new Gio.Settings({schema_id: INTERFACE_SETTINGS_SCHEMA_ID});
        const previousFactor = interfaceSettings.get_double(TEXT_SCALING_FACTOR_KEY);
        const detail = `the text size is ${factor}, was ${previousFactor}`;
        if (Math.abs(previousFactor - factor) < TEXT_SCALING_TOLERANCE)
            return okAnswer(detail, {previousFactor});
        const themeChanged = nextSignal(St.ThemeContext.get_for_stage(global.stage), 'changed',
            THEME_CHANGE_TIMEOUT_MS);
        interfaceSettings.set_double(TEXT_SCALING_FACTOR_KEY, factor);
        if (!await themeChanged) {
            throw new CouldNotJudgeError(`St's theme did not follow the text size ${factor} within ` +
                `${THEME_CHANGE_TIMEOUT_MS} ms`);
        }
        return okAnswer(detail, {previousFactor});
    }

    /**
     * Adds a spacer of the check's own to the dropdown's menu, under its items, or removes it. As tall as the work area
     * is over SHORT_WORK_AREA_HEIGHT_PX (none on a work area that short already), it takes that much of the menu's
     * room from the Sessions tile, which reads the menu's other items as the rest of the menu, so the tile is left the
     * room a short screen would leave it. A spacer already added is removed first, so a second add replaces it.
     *
     * @param {{isAdded: boolean}} options - True to add the spacer, false to remove it.
     * @returns {object} dropdown-spacer's answer, with the spacer's height (0 once removed) as spacerHeightPx.
     * @throws {CouldNotJudgeError} When isAdded is not a boolean.
     */
    function setDropdownSpacer({isAdded}) {
        if (typeof isAdded !== 'boolean')
            throw new CouldNotJudgeError('dropdown-spacer takes isAdded as a boolean');
        const menuBox = readField(topBarIndicator(extensionObject()).menu, 'box', "the dropdown's menu box");
        const addedSpacer = checkState.dropdownSpacer ?? null;
        checkState.dropdownSpacer = null;
        if (addedSpacer !== null && addedSpacer.get_parent() !== null)
            addedSpacer.destroy();
        if (!isAdded)
            return okAnswer("the check's spacer is out of the dropdown's menu", {spacerHeightPx: 0});
        const workAreaHeightPx = Main.layoutManager.getWorkAreaForMonitor(ONLY_MONITOR_INDEX).height;
        const spacerHeightPx = Math.max(0, workAreaHeightPx - SHORT_WORK_AREA_HEIGHT_PX);
        const spacer = new St.Widget({name: DROPDOWN_SPACER_NAME, height: spacerHeightPx, reactive: false});
        menuBox.add_child(spacer);
        checkState.dropdownSpacer = spacer;
        return okAnswer(`a spacer of ${spacerHeightPx} px in the dropdown's menu leaves the Sessions tile the room a ` +
            `${SHORT_WORK_AREA_HEIGHT_PX} px work area would`, {spacerHeightPx});
    }

    /**
     * Narrows the room of the dropdown's captions' line, or gives it back. Narrowed, the line is given a right padding
     * of the check's own, so that its content box holds the one row its cells take now and CAPTIONS_ROOM_SLACK_PX
     * more: any caption that lights beside them takes a second row, and the rest of the menu grows by that row. The
     * line asks its widest cell's width and its padding, under the menu's width here, so the menu keeps its width.
     * Read from the line's allocation and its cells', so the menu must be open. A line narrowed already is given its
     * room back first, so a second narrowing replaces the first.
     *
     * @param {{isNarrowed: boolean}} options - True to narrow the line's room, false to give it back.
     * @returns {object} captions-room's answer, with the room left the line's cells as roomPx (0 once given back).
     * @throws {CouldNotJudgeError} When isNarrowed is not a boolean, the dropdown is not open, the line shows no one
     *     row of cells, or its cells fill it already.
     */
    function setCaptionsRoom({isNarrowed}) {
        if (typeof isNarrowed !== 'boolean')
            throw new CouldNotJudgeError('captions-room takes isNarrowed as a boolean');
        const indicator = topBarIndicator(extensionObject());
        const captionsRow = readField(indicator, '_captionsRow', "the dropdown's captions' line");
        const narrowedLine = checkState.narrowedCaptionsLine ?? null;
        checkState.narrowedCaptionsLine = null;
        if (narrowedLine !== null && narrowedLine.line === captionsRow)
            captionsRow.set_style(narrowedLine.style);
        if (!isNarrowed)
            return okAnswer("the captions' line has its own room", {roomPx: 0});
        if (!indicator.menu.isOpen) {
            throw new CouldNotJudgeError("the dropdown is not open: the captions' line's room is read from its " +
                'allocation');
        }
        const rowCount = captionsLineRowCount(indicator);
        if (rowCount !== 1) {
            throw new CouldNotJudgeError(`the captions' line shows ${describeRowCount(rowCount)}, not one to narrow ` +
                'it to');
        }
        const shownCells = captionsRow.get_children().filter(cell => cell.visible);
        const cellBoxes = shownCells.map(cell => cell.get_allocation_box());
        // In the line's own coordinates: its cells start inside its left padding.
        const rowLeftPx = Math.min(...cellBoxes.map(cellBox => cellBox.x1));
        const rowWidthPx = Math.max(...cellBoxes.map(cellBox => cellBox.x2)) - rowLeftPx;
        const lineBox = captionsRow.get_allocation_box();
        const lineWidthPx = lineBox.x2 - lineBox.x1;
        const roomPx = rowWidthPx + CAPTIONS_ROOM_SLACK_PX;
        const rightPaddingPx = lineWidthPx - rowLeftPx - roomPx;
        if (rightPaddingPx <= 0) {
            throw new CouldNotJudgeError(`the captions' line's ${cellBoxes.length} cells take ` +
                `${Math.round(rowWidthPx)} px of its ${Math.round(lineWidthPx)}: no room to narrow`);
        }
        // St scales a stylesheet's px by the stage's scale factor.
        const scaleFactor = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        checkState.narrowedCaptionsLine = {line: captionsRow, style: captionsRow.get_style()};
        captionsRow.set_style(`padding-right: ${rightPaddingPx / scaleFactor}px;`);
        return okAnswer(`the captions' line is left ${Math.round(roomPx)} px of its ${Math.round(lineWidthPx)}: its ` +
            `${cellBoxes.length} cells' row, so a caption more takes a second row`, {roomPx});
    }

    /**
     * Waits until a condition holds, looking every STATE_POLL_INTERVAL_MS, at most timeoutMs.
     *
     * @param {function(): boolean} condition - What to wait for.
     * @param {number} timeoutMs - How long at most.
     * @returns {Promise<boolean>} Whether it held in time.
     */
    function waitUntil(condition, timeoutMs) {
        return new Promise(resolve => {
            let waitedMs = 0;
            const look = () => {
                if (condition()) {
                    resolve(true);
                    return GLib.SOURCE_REMOVE;
                }
                waitedMs += STATE_POLL_INTERVAL_MS;
                if (waitedMs > timeoutMs) {
                    resolve(false);
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            };
            if (!condition())
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, STATE_POLL_INTERVAL_MS, look);
            else
                resolve(true);
        });
    }

    /**
     * What lock-path notes of the cockpit at the moment the extension becomes ACTIVE again, with no check of its
     * own, since it runs inside the shell's signal: the layer, the cards it draws, where its tiles and plates stand
     * and the count of the Sessions tile's columns held.
     *
     * @param {object} stateObj - The extension's object.
     * @returns {{layer: object|null, drawnCardIds: string[]|null, rectsJson: string|null,
     *     heldColumnCount: number|null|undefined}} What it found; nulls with no layer.
     */
    function cockpitAtActivation(stateObj) {
        const layer = stateObj._layer;
        return {
            layer, drawnCardIds: layer?.drawnCardIds ?? null,
            rectsJson: layer ? JSON.stringify([layer.tileRects(), layer.plateRects()]) : null,
            heldColumnCount: stateObj._heldSessionsColumnCount,
        };
    }

    /**
     * The lock path: disables the extension, then judges that nothing of it is left in the shell (no actor of its
     * classes on the stage, no layer and no lengths measurer held, the measurer it held destroyed: stopped
     * listening, as cockpitLengthsMeasurer.js destroy() leaves it, since between reads it has no actor on the stage
     * to be found by; and the anchor it measured under no longer held nor in the uiGroup); enables it, and
     * judges at the moment it becomes ACTIVE (inside the state-changed signal, before any D-Bus answer can be read)
     * that the cockpit is already back, from the layout kept at disable(), every tile and plate where it stood
     * before the disable and the same count of the Sessions tile's columns held, and that its parts are new objects
     * (the lengths measurer and its anchor too, when the first enable had them). An
     * enable() that throws (the extension ERROR) is bad at once, naming the extension's error.
     *
     * @param {{timeoutMs?: number}} limits - How long each wait may take.
     * @returns {Promise<object>} lock-path's answer.
     */
    async function judgeLockPath({timeoutMs = DEFAULT_LOCK_PATH_TIMEOUT_MS}) {
        const extension = Main.extensionManager.lookup(EXTENSION_UUID);
        const stateObj = extensionObject();
        const extensionStates = ExtensionUtils.ExtensionState;
        const oldParts = {
            layer: cockpitLayer(stateObj), card: readField(stateObj, '_card', "the extension's v2 card"),
            client: readField(stateObj, '_client', "the extension's pulse client"),
            indicator: topBarIndicator(stateObj),
            'lengths measurer': readField(stateObj, '_lengthsMeasurer', "the extension's lengths measurer"),
            'lengths anchor': readField(stateObj, '_lengthsAnchor', "the extension's lengths anchor"),
        };
        const oldDrawnCardIds = [...oldParts.layer.drawnCardIds].sort();
        // Where the cockpit stands: the work area is the same after the enable, so it stands there again.
        const oldRectsJson = JSON.stringify([oldParts.layer.tileRects(), oldParts.layer.plateRects()]);
        const oldHeldColumnCount = readField(stateObj, '_heldSessionsColumnCount',
            "the count of Sessions' columns held");
        const faults = [];
        // None held equals none held after the enable, so none is a fault here where a count should be held.
        if (typeof oldHeldColumnCount !== 'number' && oldDrawnCardIds.includes(SESSIONS_CARD_ID) &&
            areSessionsKnown(stateObj))
            faults.push("before the disable no count of Sessions' columns is held, with the sessions known");
        // The tile is destroyed with the rest: its own methods are put back first, a watch's listeners taken off and
        // the layer noted forgotten.
        unwatchClosedTileCalls();
        disarmKeptWatch();
        checkState.notedLayer = null;
        Main.extensionManager.disableExtension(EXTENSION_UUID);
        if (!await waitUntil(() => extension.state === extensionStates.INACTIVE, timeoutMs))
            throw new CouldNotJudgeError(`the extension did not become INACTIVE within ${timeoutMs} ms`);
        const leftBehind = actorsWithStyleClasses(global.stage, LEFT_BEHIND_STYLE_CLASSES);
        if (leftBehind.length > 0)
            faults.push(`after disable, ${leftBehind.length} actors of the extension are left in the stage`);
        if (stateObj._layer !== null)
            faults.push('after disable, the extension still holds a layer');
        if (readField(stateObj, '_lengthsMeasurer', "the extension's lengths measurer") !== null)
            faults.push('after disable, the extension still holds its lengths measurer');
        const oldLengthsMeasurer = oldParts['lengths measurer'];
        const isOldMeasurerListening = oldLengthsMeasurer !== null &&
            readField(oldLengthsMeasurer, '_isListening', "the lengths measurer's listening") !== false;
        if (isOldMeasurerListening) {
            faults.push('after disable, the lengths measurer it held still listens to the theme: it was not ' +
                'destroyed');
        }
        // The anchor carries no class to be found by, and a destroyed actor is not to be read: it is looked for by
        // its object among the uiGroup's children.
        if (readField(stateObj, '_lengthsAnchor', "the extension's lengths anchor") !== null)
            faults.push('after disable, the extension still holds its lengths anchor');
        if (oldParts['lengths anchor'] !== null && Main.uiGroup.get_children().includes(oldParts['lengths anchor']))
            faults.push("after disable, the lengths anchor it held is still in the shell's uiGroup");
        let activation = null;
        // An enable() that throws puts the extension in ERROR (logExtensionError), with its error kept.
        let enableErrorText = null;
        const stateChangedId = Main.extensionManager.connect('extension-state-changed', (_manager, changed) => {
            if (changed.uuid !== EXTENSION_UUID || activation !== null || enableErrorText !== null)
                return;
            if (changed.state === extensionStates.ACTIVE)
                activation = cockpitAtActivation(stateObj);
            else if (changed.state === extensionStates.ERROR)
                enableErrorText = String(changed.error ?? '');
        });
        try {
            Main.extensionManager.enableExtension(EXTENSION_UUID);
            if (!await waitUntil(() => activation !== null || enableErrorText !== null, timeoutMs))
                throw new CouldNotJudgeError(`the extension did not become ACTIVE within ${timeoutMs} ms`);
        } finally {
            Main.extensionManager.disconnect(stateChangedId);
        }
        if (enableErrorText !== null)
            return badAnswer([...faults, `enable() failed: the extension is ERROR: ${enableErrorText}`]);
        if (activation.layer === null)
            faults.push('the cockpit is not back at once: no layer when the extension became ACTIVE');
        else if (JSON.stringify([...activation.drawnCardIds].sort()) !== JSON.stringify(oldDrawnCardIds))
            faults.push(`back at once with ${activation.drawnCardIds.join(', ')}, not ${oldDrawnCardIds.join(', ')}`);
        else if (activation.rectsJson !== oldRectsJson)
            faults.push(`back at once with its tiles and plates at ${activation.rectsJson}, not ${oldRectsJson}`);
        if (activation.heldColumnCount !== oldHeldColumnCount) {
            faults.push(`after enable ${activation.heldColumnCount} columns of Sessions are held, not the ` +
                `${oldHeldColumnCount} held before the disable`);
        }
        const newParts = {layer: stateObj._layer, card: stateObj._card, client: stateObj._client,
            indicator: stateObj._indicator, 'lengths measurer': stateObj._lengthsMeasurer,
            'lengths anchor': stateObj._lengthsAnchor};
        // A part the first enable did not have (a measurer whose make failed is null) cannot be reused.
        const reusedPartNames = Object.keys(oldParts).filter(partName =>
            oldParts[partName] !== null && newParts[partName] === oldParts[partName]);
        if (reusedPartNames.length > 0)
            faults.push(`after enable, ${reusedPartNames.join(', ')} are the old objects`);
        const layerActors = Main.layoutManager._backgroundGroup.get_children()
            .filter(actor => actor.has_style_class_name?.(LAYER_STYLE_CLASS));
        if (layerActors.length !== 1 || layerActors[0] !== newParts.layer)
            faults.push(`after enable the background group holds ${layerActors.length} layers, not the new one alone`);
        return judged(faults, 'nothing left after disable; new parts and the cockpit back at once after enable, ' +
            "every tile and plate where it stood and the same count of Sessions' columns held");
    }

    /** Removes the kept composition's watch's listeners (the Samples', the cockpit client's), if one is armed. */
    function disarmKeptWatch() {
        const watch = checkState.keptWatch ?? null;
        if (watch === null)
            return;
        watch.pulseClient.removeHistoryListener(watch.historyListenerId);
        watch.cockpitClient.removeListener(watch.clientListenerId);
        checkState.keptWatch = null;
    }

    /**
     * @param {object} stateObj - The extension's object.
     * @returns {object|null} The composition the layer was last placed by, which its tiles stand by; null with no
     *     layer.
     * @throws {CouldNotJudgeError} When it cannot be read.
     */
    function placedCompositionOf(stateObj) {
        const layer = readField(stateObj, '_layer', "the extension's cockpit layer");
        return layer === null ? null : readField(layer, '_placedComposition', "the layer's placed composition");
    }

    /**
     * Notes what the extension keeps of its composition (the record and its composition, each by its object), what
     * the layer was placed by, and the decisions of the Sessions tile's column count so far
     * (lib/keptCockpitComposition.js: how many, and the last one's moment), and counts the Samples and the cockpit
     * client's events from here. Arming forgets the previous watch's final answer.
     *
     * @returns {object} composition-kept-arm's answer: bad with no composition kept.
     */
    function armKeptWatch() {
        disarmKeptWatch();
        checkState.keptWatchAnswer = null;
        const stateObj = extensionObject();
        const kept = keptRecordOf(stateObj);
        if (kept === null)
            return badAnswer(['the extension keeps no composition']);
        const pulseClient = readField(stateObj, '_client', "the extension's pulse client");
        const decisionCount = readField(stateObj, '_sessionsColumnCountDecisions',
            "the decisions of Sessions' column count").count;
        const cockpitClient = readField(stateObj, '_cockpitClient', "the extension's cockpit client");
        const watch = {kept, composition: kept.composition, placed: placedCompositionOf(stateObj), decisionCount,
            pulseClient, cockpitClient, sampleCount: 0, eventCount: 0};
        watch.historyListenerId = pulseClient.addHistoryListener(() => {
            watch.sampleCount++;
        });
        watch.clientListenerId = cockpitClient.addListener(() => {
            watch.eventCount++;
        });
        checkState.keptWatch = watch;
        return okAnswer(`watching the kept composition, and the ${decisionCount} decision(s) of Sessions' columns`);
    }

    /**
     * Judges the watch once enough Samples and enough events of the cockpit client came, with no input of a
     * placement changed: the extension keeps the same record and the same composition, so nothing was composed
     * again, the layer was placed by no other composition, and no count of the Sessions tile's columns was decided,
     * which it may be only at a moment (the cockpit laid out, back from wholly unseen, the sessions first known).
     * A Sample composes nothing by itself: it is a cockpit client event, such as a Changed of the sessions, that
     * asks for the cockpit's placement, so a watch that is to see the composition kept waits for one. The final
     * answer is kept and given again, so a poll that asks once more reads it.
     *
     * @param {{samples: number, events?: number}} wait - How many Samples the watch waits for, and how many events
     *     of the cockpit client (none unless given).
     * @returns {object} composition-kept-read's answer: ok, bad, or pending until they came.
     * @throws {CouldNotJudgeError} When nothing is watched, or samples or events is not a number.
     */
    function readKeptWatch({samples, events = 0}) {
        const watch = checkState.keptWatch ?? null;
        if (watch === null) {
            const keptAnswer = checkState.keptWatchAnswer ?? null;
            if (keptAnswer === null)
                throw new CouldNotJudgeError('no kept composition is watched: composition-kept-arm comes first');
            return keptAnswer;
        }
        if (typeof samples !== 'number' || typeof events !== 'number')
            throw new CouldNotJudgeError('composition-kept-read takes samples and events, each a number to wait for');
        if (watch.sampleCount < samples || watch.eventCount < events) {
            return pendingAnswer(`${watch.sampleCount} of ${samples} Samples and ${watch.eventCount} of ${events} ` +
                'cockpit client event(s) since the composition was noted');
        }
        const stateObj = extensionObject();
        const kept = keptRecordOf(stateObj);
        const decisions = readField(stateObj, '_sessionsColumnCountDecisions',
            "the decisions of Sessions' column count");
        const span = `${watch.sampleCount} Samples and ${watch.eventCount} cockpit client event(s) with no input ` +
            'of a placement changed';
        const faults = [];
        if (kept !== watch.kept || kept.composition !== watch.composition)
            faults.push(`the cockpit was composed again within ${span}`);
        if (placedCompositionOf(stateObj) !== watch.placed)
            faults.push(`the layer was placed by another composition within ${span}`);
        if (decisions.count !== watch.decisionCount) {
            faults.push(`the count of Sessions' columns was decided ${decisions.count - watch.decisionCount} time(s) ` +
                `within ${span}, last at ${decisions.lastMomentName}`);
        }
        const finalAnswer = judged(faults, `over ${span} the extension kept its composition, the same object, the ` +
            `layer placed by the same, and decided no count of Sessions' columns (${decisions.count} so far, the ` +
            `last at ${decisions.lastMomentName})`);
        disarmKeptWatch();
        checkState.keptWatchAnswer = finalAnswer;
        return finalAnswer;
    }

    /** @type {Object<string, function(object): (object|Promise<object>)>} Each request's handler, by name. */
    const HANDLERS_BY_REQUEST = {
        'layer-placement': judgeLayerPlacement,
        'composition-geometry': judgeCompositionGeometry,
        'layer-note': noteLayer,
        'composition-kept-arm': armKeptWatch,
        'composition-kept-read': readKeptWatch,
        'apps-rows': judgeAppsRows,
        'layer-removed': judgeLayerRemoved,
        'dropdown-order': judgeDropdownOrder,
        'dropdown-open': expectation => (expectation.isJudgedAtFirstFrame === true
            ? openDropdownJudgingFirstFrame(expectation) : setDropdownOpen(true, expectation)),
        'dropdown-close': () => setDropdownOpen(false),
        'dropdown-tile': judgeDropdownTile,
        'dropdown-closed': judgeDropdownClosed,
        'text-scaling': setTextScaling,
        'dropdown-spacer': setDropdownSpacer,
        'captions-room': setCaptionsRoom,
        'lock-path': judgeLockPath,
    };

    return answerRequest(HANDLERS_BY_REQUEST, request, options);
}
