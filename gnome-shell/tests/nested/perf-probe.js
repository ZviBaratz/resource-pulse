// Test tooling for scripts/resource-pulse-nested.sh `perf`, never loaded by the extension. The harness sends this
// file's text to the NESTED shell's Eval (org.gnome.Shell.Eval on the run's private bus), followed by one call of
// resourcePulsePerfProbe('<request>'), and reads the JSON of its answer.
//
// Between an attach and a read it counts:
//   frames         the stage's after-paint, one per frame drawn
//   samples        with the extension enabled, the Samples its client appended to the histories
//                  (_client.addHistoryListener)
//   topbarPaints   with the extension enabled, the paints of the top bar's two graphs (the repaint signal of
//                  _indicator._cpuGraph.drawingArea and _indicator._memoryGraph.drawingArea; St emits it as the
//                  graph draws, mapped or not)
//   markFades      with the extension enabled, the fades St starts on the top bar's mark (its ring and its disc,
//                  _indicator._machineMark._ring and _disc), by St's own rule (st_widget_recompute_style): at a
//                  style-changed of the mapped widget, with the shell's animations on, whose new theme node has a
//                  transition-duration over 0 and paints otherwise than the node St styled it with before (the node
//                  St held as the probe began to follow the widget, St.Widget.peek_theme_node, where it was mapped
//                  then; none where it was not, or since it was last unmapped, which also ends a fade), with no fade
//                  of that widget running; a restyle of the mapped widget with no duration, or with the animations
//                  off, ends a fade, and one with a duration while a fade runs only changes it. St shows no running
//                  fade, so where the node it held as the probe began to follow the widget has a duration (with the
//                  animations on), the probe takes a fade as running for that duration from then: a restyle in that
//                  time counts none, where St would start one if none ran. It follows St (50.1) less closely in two
//                  more places, neither met in a `perf` window today: St forgets the node at an unmap only when the
//                  style changes while unmapped (as the mark's going dark changes its class), and otherwise compares
//                  the next restyle after the map with the kept node, where the probe compares with none (as for a
//                  widget it began to follow unmapped) and so counts fewer fades, never more; and a restyle from the
//                  theme context (a scale or theme change) starts no fade in St (STYLE_CHANGE_FLAGS_NO_TRANSITIONS),
//                  where the probe would count one
//   fade frames    for each fade, the frames drawn until its duration and one frame at 60 Hz more have passed; a
//                  read answers the most any one fade of each kind drew
//   markFadingChanges
//                  with the extension enabled, the changes of the mark's face that the extension's own rule says
//                  fade in (lib/markFace.js markLightingOf, imported from the extension's own file, given each
//                  setMark call's own mayFade): the probe wraps that mark's setMark, reading its face before and
//                  after each call. A fade with no such change is a fade the rule does not make.
//   plateFades, bayFades
//                  where the extension has a cockpit layer, the fades St starts, by the same rule, on each caption
//                  plate's cells (one part a plate) and on every row's amber edge and age cell of the layer's
//                  Sessions tile (one part, the waiting bay), rows its columns build after the attach included (the
//                  probe wraps their builder, _addRow). A fade St starts on a part's widget while none of that part's
//                  runs is a new fade of the part; one it starts while one runs joins that fade, whose frames are
//                  counted until the later end. So a bay of three rows lit at once is one fade, as a plate is
//   frozenFades    the plates' and the bay's fades that started while their part was frozen (its render gate's
//                  isFrozen)
//   plateFadingChanges, bayFadingChanges
//                  the changes the extension's own rule says fade in (lib/fadeIn.js waitingLightingOf, with
//                  lib/plateCells.js CellShape.FILLED, both imported from the extension's own files): the probe wraps
//                  each plate's draw (_drawCells), reading its cells' shapes before and after and taking the draw's
//                  mayFade and isLiveDraw, one fading change a draw; and the tile's sessions draw (_renderSessions),
//                  reading its bay before and after (_isBayDrawn), whether it had drawn a state of the source
//                  (_hasDrawnSourceState), and the draw's isLiveDraw
// and a read with the extension enabled also answers the card's offscreen redirect ('ALWAYS', or the number), the
// mark's face at the end of the window ('none', 'ring' or 'disc'), and two facts as they are at the end of the window,
// so that `perf` can tell each state was set up as it is named: whether a drawn part counts as visible (the
// extension's _isAnyPartVisible) and whether the top bar indicator is mapped. A read refuses while the mark's rule or
// the waiting fades' is not loaded, or when a change either judges came before it was, since its fading changes are
// then not known; and when the cockpit's parts are not the ones followed at the attach (a new layout built them again).
//
// It never attaches to nothing and counts zero, which would read as a clean run: every count of zero means it looked
// and saw none. attach-enabled refuses, naming each missing part (a cockpit part it cannot follow among them, where
// the extension has a layer), and connects nothing; attach-disabled refuses while the extension still has parts; a
// read refuses when nothing is attached, when the extension's parts are not the ones attached to (it was enabled or
// disabled during the window, so the counts are void), or when either fact cannot be read. After the extension is
// enabled again its parts are new objects, and attach-enabled attaches to those; a handler on an older part counts
// nothing. Its state outlives each Eval in globalThis.__resourcePulsePerfProbe; the stage's handler is connected once
// and stays for the life of the nested shell, which is test-only. Its per-frame handler is itself a cost, which
// `perf`'s percentages include and say so.
//
// The cockpit (cockpitLayer.js) is drawn in every nested run whose monitor holds it (the default size does), so
// a read-cockpit after an enabled read answers, as they are at the end of the window, what `perf` needs to tell the
// cockpit's states apart and to hold its budgets: the tiles' card ids that can be seen (the extension's
// _visiblePartIds less the caption plates' ids, since perf judges the tiles), the
// card ids the layer draws (null with no layer), each part's offscreen redirect (the layer's own, each drawn card's
// tile's, and each group's caption plate's; the cockpit wants ALWAYS on every tile, the monitor's among them, and on
// every plate, and none on the layer), and the one-shot fallback timeouts armed now (the cover check's, the layer's
// pacing's, the dropdown's pacing's), which no state with Samples flowing may hold. Counting nothing, it attaches
// nothing; it refuses like a read, and also when a field it reads is not there.
//
// Requests: 'attach-disabled', 'attach-enabled' (each zeroes the counts), 'read', 'read-cockpit'.
// Answers: {refused: string, missing?: string[]} on a refusal; otherwise
//   attach-disabled  {attached: 'disabled', counts: 'frames only: ...'}
//   attach-enabled   {attached: 'enabled', reattached: boolean}
//   read             {mode: 'disabled', frames} or
//                    {mode: 'enabled', frames, samples, topbarPaints, cardRedirect, markFace, markFades,
//                    markFadingChanges, markMostFadeFrames, plateFades, plateFadingChanges, plateMostFadeFrames,
//                    bayFades, bayFadingChanges, bayMostFadeFrames, frozenFades, isCardVisible, isIndicatorMapped}
//   read-cockpit     {mode: 'enabled', visibleCardIds, layerCardIds, cockpitRedirects, armedCockpitTimers}: the ids
//                    sorted; layerCardIds and cockpitRedirects ({layer, <card id>..., plate-<group index>...}:
//                    'ALWAYS', 'NONE' or the number) null with no layer; armedCockpitTimers the names of the armed
//                    ones, in a fixed order

/**
 * Attaches the counters, zeroes them, or reads them, as one request asks.
 *
 * @param {string} request - 'attach-disabled', 'attach-enabled' or 'read'.
 * @returns {object} The answer (see the header), or {refused} naming why the request was refused.
 */
function resourcePulsePerfProbe(request) {
    const EXTENSION_UUID = 'resource-pulse@zvibaratz.github.io';
    const PROBE_STATE_KEY = '__resourcePulsePerfProbe';
    const ALWAYS_REDIRECT_NAME = 'ALWAYS';
    const DISABLED_MODE = 'disabled';
    const ENABLED_MODE = 'enabled';
    /** Every part attach-enabled needs, in the order a refusal names them, and how it names each. */
    const PART_DESCRIPTIONS = {
        extension: "the extension's object, with _isAnyPartVisible (Main.extensionManager.lookup(uuid).stateObj)",
        indicator: 'the top bar indicator, with mapped (_indicator)',
        cpuGraphArea: "the top bar CPU graph's drawing area (_indicator._cpuGraph.drawingArea)",
        memoryGraphArea: "the top bar memory graph's drawing area (_indicator._memoryGraph.drawingArea)",
        card: 'the card, with get_offscreen_redirect (_card)',
        client: 'the client, with addHistoryListener (_client)',
        mark: "the top bar's mark, with setMark and its face (_indicator._machineMark, _shownFace.kind)",
        markRing: "the mark's ring, with its theme node (_indicator._machineMark._ring)",
        markDisc: "the mark's disc, with its theme node (_indicator._machineMark._disc)",
    };
    /** The parts that exist only while the extension is enabled. */
    const ENABLED_ONLY_PART_NAMES = ['indicator', 'card', 'client'];
    /** The parts a window's counts belong to: any of them replaced means the extension was enabled again. */
    const ATTACHED_PART_NAMES = [
        'indicator', 'cpuGraphArea', 'memoryGraphArea', 'card', 'client', 'mark', 'markRing', 'markDisc',
    ];
    /** The parts a read takes its facts from: the card's visibility, the mapping, and the mark's face. */
    const FACT_PART_NAMES = ['extension', 'indicator', 'mark'];
    /** What read-cockpit names a redirect of none (Clutter's 0), which the layer wants. */
    const NO_REDIRECT_NAME = 'NONE';
    /** The key read-cockpit answers the layer's own redirect under, beside each drawn card's id. */
    const LAYER_REDIRECT_KEY = 'layer';
    /**
     * What a plate's key starts with, before its group's index: one plain word, where the layer's own id for a plate
     * (lib/cockpitWiring.js cockpitPlateId, "plate:<group index>") holds the colon `perf` splits a part from its
     * redirect at.
     */
    const PLATE_REDIRECT_KEY_PREFIX = 'plate-';
    /**
     * The fields read-cockpit reads, by the object that holds them, and how a refusal names each. A field that is not
     * there at all (undefined) is a refusal: the extension changed shape, and reading on would answer nothing.
     */
    const COCKPIT_FIELD_DESCRIPTIONS = {
        extensionLayer: "the extension's cockpit layer field (_layer: the layer, or null with none)",
        extensionVisiblePartIds: "the extension's visible part ids (_visiblePartIds, an array)",
        extensionCoverFallback: "the extension's cover fallback timeout (_coverFallbackSourceId)",
        layerParts: "the layer's drawn card ids, its plates and its parts (drawnCardIds, _plates, _partsById)",
        layerRedirect: "the layer's offscreen redirect (get_offscreen_redirect)",
        layerPacing: "the layer's pacing and its fallback timeout (_pacing._fallbackSourceId)",
        dropdownPacing: "the dropdown's pacing (_indicator._dropdownSessions._sessionsPacing: the pacing, or null " +
            'with no sessions item)',
    };
    /** The one-shot fallback timeouts read-cockpit names when armed, in the order it names them. */
    const COVER_FALLBACK_TIMER_NAME = 'cover-fallback';
    const LAYER_PACING_TIMER_NAME = 'layer-pacing-fallback';
    const DROPDOWN_PACING_TIMER_NAME = 'dropdown-pacing-fallback';
    /** The mark's rule, relative to the extension's directory: the module the extension loaded. */
    const MARK_RULE_RELATIVE_PATH = 'lib/markFace.js';
    /** The waiting fades' rule, and the plate's cell shapes it is given, relative to the extension's directory. */
    const WAITING_RULE_RELATIVE_PATH = 'lib/fadeIn.js';
    const PLATE_CELLS_RELATIVE_PATH = 'lib/plateCells.js';
    /** The card id the layer draws the Sessions tile under. */
    const SESSIONS_CARD_ID = 'sessions';
    /** What fades, and the counter each kind's fades go to. */
    const MARK_FADE_KIND = 'mark';
    const PLATE_FADE_KIND = 'plate';
    const BAY_FADE_KIND = 'bay';
    const FADES_COUNTER_BY_KIND = {
        [MARK_FADE_KIND]: 'markFades', [PLATE_FADE_KIND]: 'plateFades', [BAY_FADE_KIND]: 'bayFades',
    };
    /** The cockpit's parts attach-enabled follows the fades of, where the extension has a layer. */
    const COCKPIT_FADE_PART_DESCRIPTIONS = {
        cockpitPlates: "the layer's caption plates, each with its cells, _drawCells and its render gate " +
            '(_layer._plates, _partsById: _cells[].cell, _drawCells, _renderGate.isFrozen)',
        sessionsTile: "the layer's Sessions tile, with _renderSessions, its bay's state, its render gate and its " +
            "rows (_partsById.get('sessions'): _isBayDrawn, _hasDrawnSourceState, _renderGate.isFrozen, " +
            "_columns._rows with each row's _waitEdge and _age, _columns._addRow)",
    };
    /** The nested monitor's refresh rate: a fade's frames are counted until one frame at it after its end. */
    const NESTED_MONITOR_REFRESH_HZ = 60;
    const MICROSECONDS_PER_SECOND = 1000000;
    const MICROSECONDS_PER_MILLISECOND = 1000;
    const FADE_FRAME_MARGIN_US = Math.ceil(MICROSECONDS_PER_SECOND / NESTED_MONITOR_REFRESH_HZ);

    globalThis[PROBE_STATE_KEY] ??= {
        counters: {
            frames: 0, samples: 0, topbarPaints: 0, markFades: 0, markFadingChanges: 0, unclassifiedMarkChanges: 0,
            plateFades: 0, plateFadingChanges: 0, bayFades: 0, bayFadingChanges: 0, frozenFades: 0,
            unclassifiedCockpitChanges: 0,
        },
        // Each fade still having its frames counted ({kind, framesCountedUntilUs, frames}), and the most frames any
        // fade done with drew, by kind.
        countedFades: [],
        mostFadeFramesByKind: {[MARK_FADE_KIND]: 0, [PLATE_FADE_KIND]: 0, [BAY_FADE_KIND]: 0},
        // The extension's own markLightingOf and MarkLighting.FADE_IN once imported; the import, once started (it
        // settles once for the life of the shell); why it failed, if it did.
        markRule: null,
        markRuleImport: null,
        markRuleFailure: null,
        // The extension's own waitingLightingOf, FadeLighting.FADE_IN and CellShape.FILLED, the same way.
        waitingRule: null,
        waitingRuleImport: null,
        waitingRuleFailure: null,
        isStageHooked: false,
        mode: null,
        attachedParts: null,
        // The layer, its plates and its Sessions tile followed at the attach; the layer null with none.
        attachedCockpit: null,
    };
    const probe = globalThis[PROBE_STATE_KEY];

    /**
     * The extension's parts as the shell holds them now; null for each one that is not there.
     *
     * @returns {Object<string, object|null>} The parts by name.
     */
    function findParts() {
        const extension = Main.extensionManager.lookup(EXTENSION_UUID)?.stateObj ?? null;
        const indicator = extension?._indicator ?? null;
        const mark = indicator?._machineMark ?? null;
        return {
            extension,
            indicator,
            cpuGraphArea: indicator?._cpuGraph?.drawingArea ?? null,
            memoryGraphArea: indicator?._memoryGraph?.drawingArea ?? null,
            card: extension?._card ?? null,
            client: extension?._client ?? null,
            mark,
            markRing: mark?._ring ?? null,
            markDisc: mark?._disc ?? null,
        };
    }

    /**
     * Whether a part is there and can be counted from.
     *
     * @param {string} partName - A key of PART_DESCRIPTIONS.
     * @param {object|null} part - The part.
     * @returns {boolean} True when it is usable.
     */
    function isUsablePart(partName, part) {
        if (part === null || part === undefined)
            return false;
        if (partName === 'extension')
            return typeof part._isAnyPartVisible === 'boolean';
        if (partName === 'indicator')
            return typeof part.mapped === 'boolean';
        if (partName === 'cpuGraphArea' || partName === 'memoryGraphArea')
            return typeof part.connect === 'function';
        if (partName === 'card')
            return typeof part.get_offscreen_redirect === 'function';
        if (partName === 'client')
            return typeof part.addHistoryListener === 'function';
        if (partName === 'mark')
            return typeof part.setMark === 'function' && typeof part._shownFace?.kind === 'string';
        if (partName === 'markRing' || partName === 'markDisc')
            return typeof part.get_theme_node === 'function' && typeof part.connect === 'function';
        return true;
    }

    /**
     * Whether the shell's parts now are the ones the counters were attached to.
     *
     * @param {Object<string, object|null>} parts - From findParts.
     * @returns {boolean} True when every attached part is still the shell's.
     */
    function areAttachedParts(parts) {
        return probe.attachedParts !== null &&
            ATTACHED_PART_NAMES.every(partName => probe.attachedParts[partName] === parts[partName]);
    }

    /**
     * Connects the frame counter to the stage, once for the life of the shell.
     *
     * @returns {void}
     */
    function hookStage() {
        if (probe.isStageHooked)
            return;
        global.stage.connect('after-paint', () => {
            probe.counters.frames++;
            countFadeFrames();
        });
        probe.isStageHooked = true;
    }

    /**
     * At a frame: one more frame for each fade still being counted, and each fade done with folded into the most.
     *
     * @returns {void}
     */
    function countFadeFrames() {
        if (probe.countedFades.length === 0)
            return;
        const nowUs = imports.gi.GLib.get_monotonic_time();
        for (const fade of probe.countedFades) {
            if (nowUs <= fade.framesCountedUntilUs)
                fade.frames++;
        }
        for (const fade of probe.countedFades.filter(countedFade => nowUs > countedFade.framesCountedUntilUs)) {
            const mostFrames = probe.mostFadeFramesByKind[fade.kind];
            probe.mostFadeFramesByKind[fade.kind] = Math.max(mostFrames, fade.frames);
        }
        probe.countedFades = probe.countedFades.filter(countedFade => nowUs <= countedFade.framesCountedUntilUs);
    }

    /**
     * The most frames any one fade of a kind since the last attach drew, those still being counted included.
     *
     * @param {string} kind - MARK_FADE_KIND, PLATE_FADE_KIND or BAY_FADE_KIND.
     * @returns {number} The count; 0 with no fade of it.
     */
    function mostFadeFramesOf(kind) {
        const runningFrames = probe.countedFades.filter(fade => fade.kind === kind).map(fade => fade.frames);
        return Math.max(probe.mostFadeFramesByKind[kind], ...runningFrames);
    }

    /**
     * Imports the extension's own rule for the mark, once for the life of the shell: the module the extension loaded
     * (the same file URI). Asynchronous: until it resolves, a read refuses; a failure is kept, and every read refuses
     * with it.
     *
     * @param {object} extension - Main.extensionManager's entry for the extension, with its directory.
     * @returns {void}
     */
    function loadMarkRule(extension) {
        if (probe.markRuleImport !== null)
            return;
        const ruleUri = extension.dir.resolve_relative_path(MARK_RULE_RELATIVE_PATH).get_uri();
        probe.markRuleImport = import(ruleUri).then(ruleModule => {
            if (typeof ruleModule.markLightingOf !== 'function' || typeof ruleModule.MarkLighting?.FADE_IN !== 'string')
                probe.markRuleFailure = `${ruleUri} has no markLightingOf or MarkLighting.FADE_IN`;
            else
                probe.markRule = {markLightingOf: ruleModule.markLightingOf, fadeIn: ruleModule.MarkLighting.FADE_IN};
        }).catch(error => {
            probe.markRuleFailure = `could not import ${ruleUri}: ${error.message}`;
        });
    }

    /**
     * A part whose widgets' fades count as one (see the header): a fade St starts on one of them while none of the
     * others' runs is a new fade of the part; one it starts while another runs joins that fade, whose frames are then
     * counted until the later end.
     *
     * @param {string} kind - MARK_FADE_KIND, PLATE_FADE_KIND or BAY_FADE_KIND.
     * @param {function(): boolean} isFrozen - Whether the part is frozen now (its render gate's state).
     * @returns {{kind: string, isFrozen: function(): boolean, widgetStates: Array<{fadeRunsUntilUs: number}>,
     *     countedFade: object|null}} The part, its widgets to be added by followFades.
     */
    function newFadePart(kind, isFrozen) {
        return {kind, isFrozen, widgetStates: [], countedFade: null};
    }

    /**
     * Counts the fades St starts on one widget of a part, by St's own rule (see the header). A widget mapped as the
     * probe begins to follow it starts from the node St already holds, so its first restyle after that is judged as
     * St judges it; one unmapped then starts from none. St shows no running fade, so where that node has a duration
     * (the animations on) a fade is taken as running for that duration from then: at worst one fade fewer than St
     * starts, never one more. St styles a widget mapped again from no earlier node, and drops a running fade at its
     * unmap, so both are forgotten then; it drops a running fade too at a restyle with no duration or with the
     * animations off.
     *
     * @param {St.Widget} widget - The widget: the mark's ring or disc, a plate's cell, a row's edge or age cell.
     * @param {object} fadePart - Its part, from newFadePart.
     * @param {function(): boolean} isStillAttached - Whether its parts are still the attached ones.
     * @returns {void}
     */
    function followFades(widget, fadePart, isStillAttached) {
        // peek_theme_node answers the node St holds, or null, and changes nothing: get_theme_node logs a critical and
        // answers a throwaway node for a widget off the stage, and caches a new node for one on the stage but unmapped.
        let styledNode = widget.mapped ? widget.peek_theme_node() : null;
        const widgetState = {fadeRunsUntilUs: 0};
        // A fade of the held node may be running, which St shows no one: it is taken as running for its whole
        // duration, so a restyle in that time only changes it, as St's would.
        const heldNodeDurationMs = styledNode?.get_transition_duration() ?? 0;
        if (heldNodeDurationMs > 0 && imports.gi.St.Settings.get().enable_animations) {
            widgetState.fadeRunsUntilUs = imports.gi.GLib.get_monotonic_time() +
                heldNodeDurationMs * MICROSECONDS_PER_MILLISECOND;
        }
        fadePart.widgetStates.push(widgetState);
        widget.connect('notify::mapped', () => {
            if (widget.mapped)
                return;
            styledNode = null;
            widgetState.fadeRunsUntilUs = 0;
        });
        widget.connect('style-changed', () => {
            const node = widget.get_theme_node();
            const nowUs = imports.gi.GLib.get_monotonic_time();
            const durationMs = node.get_transition_duration();
            const isRepainted = styledNode !== null && !node.paint_equal(styledNode);
            const isTransitionStyle = imports.gi.St.Settings.get().enable_animations && durationMs > 0;
            if (widget.mapped && !isTransitionStyle)
                widgetState.fadeRunsUntilUs = 0;
            const isFadeStarted = widget.mapped && isTransitionStyle && isRepainted &&
                nowUs > widgetState.fadeRunsUntilUs;
            styledNode = node;
            if (!isFadeStarted || !isStillAttached())
                return;
            const isPartFading = fadePart.widgetStates.some(otherState =>
                otherState !== widgetState && nowUs <= otherState.fadeRunsUntilUs);
            widgetState.fadeRunsUntilUs = nowUs + durationMs * MICROSECONDS_PER_MILLISECOND;
            const framesCountedUntilUs = widgetState.fadeRunsUntilUs + FADE_FRAME_MARGIN_US;
            if (isPartFading && fadePart.countedFade !== null) {
                const joinedFade = fadePart.countedFade;
                joinedFade.framesCountedUntilUs = Math.max(joinedFade.framesCountedUntilUs, framesCountedUntilUs);
                return;
            }
            countPartFade(fadePart, framesCountedUntilUs);
        });
    }

    /**
     * Counts a new fade of a part: one of its kind, one more frozen fade where the part is frozen as it starts, and
     * its frames from now.
     *
     * @param {object} fadePart - The part, from newFadePart.
     * @param {number} framesCountedUntilUs - Until when its frames are counted.
     * @returns {void}
     */
    function countPartFade(fadePart, framesCountedUntilUs) {
        probe.counters[FADES_COUNTER_BY_KIND[fadePart.kind]]++;
        if (fadePart.isFrozen())
            probe.counters.frozenFades++;
        const countedFade = {kind: fadePart.kind, framesCountedUntilUs, frames: 0};
        probe.countedFades.push(countedFade);
        fadePart.countedFade = countedFade;
    }

    /**
     * Imports the extension's own rule for the waiting fades and the plate's cell shapes it reads, once for the life of
     * the shell, as loadMarkRule does: until both resolve a read refuses, and a failure is kept.
     *
     * @param {object} extension - Main.extensionManager's entry for the extension, with its directory.
     * @returns {void}
     */
    function loadWaitingRule(extension) {
        if (probe.waitingRuleImport !== null)
            return;
        const ruleUri = extension.dir.resolve_relative_path(WAITING_RULE_RELATIVE_PATH).get_uri();
        const cellsUri = extension.dir.resolve_relative_path(PLATE_CELLS_RELATIVE_PATH).get_uri();
        const importOrNull = moduleUri => import(moduleUri).catch(error => {
            probe.waitingRuleFailure = `could not import ${moduleUri}: ${error.message}`;
            return null;
        });
        probe.waitingRuleImport = importOrNull(ruleUri).then(async ruleModule => {
            const cellsModule = ruleModule === null ? null : await importOrNull(cellsUri);
            if (ruleModule === null || cellsModule === null)
                return;
            const hasRule = typeof ruleModule.waitingLightingOf === 'function' &&
                typeof ruleModule.FadeLighting?.FADE_IN === 'string';
            if (!hasRule || typeof cellsModule.CellShape?.FILLED !== 'string') {
                probe.waitingRuleFailure = `${ruleUri} has no waitingLightingOf or FadeLighting.FADE_IN, or ` +
                    `${cellsUri} no CellShape.FILLED`;
                return;
            }
            probe.waitingRule = {
                waitingLightingOf: ruleModule.waitingLightingOf, fadeIn: ruleModule.FadeLighting.FADE_IN,
                filledShape: cellsModule.CellShape.FILLED,
            };
        });
    }

    /**
     * Wraps the attached mark's setMark (an own property over its class's method) so that each change of its face
     * is judged by the extension's own rule: one that fades in the ring or the disc is a fading change.
     *
     * @param {object} mark - The top bar's mark.
     * @param {function(): boolean} isStillAttached - Whether its parts are still the attached ones.
     * @returns {void}
     */
    function followMarkFaceChanges(mark, isStillAttached) {
        const setMarkOfItsClass = mark.setMark;
        mark.setMark = function (reading) {
            const shownFace = this._shownFace;
            const answer = setMarkOfItsClass.call(this, reading);
            if (isStillAttached() && this._shownFace !== shownFace)
                countMarkFaceChange(shownFace, this._shownFace, reading?.mayFade);
            return answer;
        };
    }

    /**
     * Counts one change of the mark's face as a fading change when the extension's rule says it fades a mark in;
     * before the rule is loaded, as a change that could not be judged.
     *
     * @param {object} shownFace - The face before the call.
     * @param {object} nextFace - The face after it.
     * @param {boolean} mayFade - The call's own mayFade.
     * @returns {void}
     */
    function countMarkFaceChange(shownFace, nextFace, mayFade) {
        const rule = probe.markRule;
        if (rule === null) {
            probe.counters.unclassifiedMarkChanges++;
            return;
        }
        const {ring, disc} = rule.markLightingOf(shownFace, nextFace, {mayFade});
        if (ring === rule.fadeIn || disc === rule.fadeIn)
            probe.counters.markFadingChanges++;
    }

    /**
     * The cockpit's parts whose fades the probe follows, as the shell holds them now: the layer (null with none), its
     * caption plates in its order (null when it lists none), whether it draws the Sessions tile, and that tile.
     *
     * @param {object|null} extension - The extension's object.
     * @returns {{layer: object|null, plates: Array<object|null>|null, isSessionsDrawn: boolean,
     *     sessionsTile: object|null}} The parts.
     */
    function findCockpitParts(extension) {
        const layer = extension?._layer ?? null;
        if (layer === null)
            return {layer: null, plates: [], isSessionsDrawn: false, sessionsTile: null};
        const partsById = layer._partsById;
        const partOf = partId => (typeof partsById?.get === 'function' ? partsById.get(partId) ?? null : null);
        const plates = Array.isArray(layer._plates) ? layer._plates.map(({plateId}) => partOf(plateId)) : null;
        const isSessionsDrawn = Array.isArray(layer.drawnCardIds) && layer.drawnCardIds.includes(SESSIONS_CARD_ID);
        return {layer, plates, isSessionsDrawn, sessionsTile: isSessionsDrawn ? partOf(SESSIONS_CARD_ID) : null};
    }

    /**
     * Whether St can be followed on a widget: it tells style-changed and its mapping, and has a theme node.
     *
     * @param {*} widget - The widget.
     * @returns {boolean} True when it can.
     */
    function isFollowableWidget(widget) {
        return typeof widget?.connect === 'function' && typeof widget.get_theme_node === 'function';
    }

    /**
     * Whether a caption plate can be followed: its cells, its one draw and its render gate.
     *
     * @param {*} plate - The plate.
     * @returns {boolean} True when it can.
     */
    function isFollowablePlate(plate) {
        return Array.isArray(plate?._cells) && plate._cells.every(cellActors => isFollowableWidget(cellActors?.cell)) &&
            typeof plate._drawCells === 'function' && typeof plate._renderGate?.isFrozen === 'boolean';
    }

    /**
     * Whether the Sessions tile can be followed: its sessions draw, its bay's state, its render gate, and its rows,
     * each row's amber edge and age cell, and the builder of new ones.
     *
     * @param {*} tile - The tile.
     * @returns {boolean} True when it can.
     */
    function isFollowableSessionsTile(tile) {
        const columns = tile?._columns;
        const hasFollowableRows = Array.isArray(columns?._rows) &&
            columns._rows.every(row => isFollowableWidget(row?._waitEdge) && isFollowableWidget(row._age));
        return hasFollowableRows && typeof columns._addRow === 'function' &&
            typeof tile._renderSessions === 'function' && typeof tile._isBayDrawn === 'boolean' &&
            typeof tile._hasDrawnSourceState === 'boolean' && typeof tile._renderGate?.isFrozen === 'boolean';
    }

    /**
     * The cockpit's parts attach-enabled cannot follow, by their COCKPIT_FADE_PART_DESCRIPTIONS keys: none with no
     * layer, since nothing of it can fade.
     *
     * @param {object} cockpit - From findCockpitParts.
     * @returns {string[]} The keys; empty when every part can be followed.
     */
    function unfollowableCockpitParts(cockpit) {
        if (cockpit.layer === null)
            return [];
        const unfollowable = [];
        if (cockpit.plates === null || !cockpit.plates.every(isFollowablePlate))
            unfollowable.push('cockpitPlates');
        if (cockpit.isSessionsDrawn && !isFollowableSessionsTile(cockpit.sessionsTile))
            unfollowable.push('sessionsTile');
        return unfollowable;
    }

    /**
     * Whether the cockpit's parts now are the ones followed at the attach.
     *
     * @param {object} cockpit - From findCockpitParts.
     * @returns {boolean} True when the layer, every plate and the Sessions tile are the attached ones.
     */
    function isAttachedCockpit(cockpit) {
        const attachedCockpit = probe.attachedCockpit;
        const plates = cockpit.plates ?? [];
        return attachedCockpit !== null && attachedCockpit.layer === cockpit.layer &&
            attachedCockpit.sessionsTile === cockpit.sessionsTile && attachedCockpit.plates.length === plates.length &&
            attachedCockpit.plates.every((plate, plateIndex) => plate === plates[plateIndex]);
    }

    /**
     * Follows a caption plate: every cell's fades as one part, and its one draw (_drawCells, wrapped as an own
     * property over its class's method), whose change of the cells' shapes is judged by the extension's rule.
     *
     * @param {object} plate - The plate, followable.
     * @param {function(): boolean} isStillAttached - Whether its parts are still the attached ones.
     * @returns {void}
     */
    function followPlate(plate, isStillAttached) {
        const fadePart = newFadePart(PLATE_FADE_KIND, () => plate._renderGate.isFrozen);
        for (const cellActors of plate._cells)
            followFades(cellActors.cell, fadePart, isStillAttached);
        const drawCellsOfItsClass = plate._drawCells;
        plate._drawCells = function (draw) {
            const shapesBefore = this._cells.map(cellActors => cellActors.shape);
            const answer = drawCellsOfItsClass.call(this, draw);
            if (isStillAttached())
                countPlateDraw(shapesBefore, this._cells.map(cellActors => cellActors.shape), draw);
            return answer;
        };
    }

    /**
     * Counts one draw of a plate whose cells changed shape as a fading change when the extension's rule fades any of
     * them in, given the draw's own mayFade and isLiveDraw; before the rule is loaded, as a change not judged.
     *
     * @param {string[]} shapesBefore - Each cell's shape before the draw.
     * @param {string[]} shapesAfter - After it.
     * @param {{mayFade: boolean, isLiveDraw: boolean}} draw - How the plate drew.
     * @returns {void}
     */
    function countPlateDraw(shapesBefore, shapesAfter, draw) {
        if (shapesAfter.every((shape, cellIndex) => shape === shapesBefore[cellIndex]))
            return;
        const rule = probe.waitingRule;
        if (rule === null) {
            probe.counters.unclassifiedCockpitChanges++;
            return;
        }
        const isFading = shapesAfter.some((shape, cellIndex) => rule.waitingLightingOf({
            wasWaitingShown: shapesBefore[cellIndex] === rule.filledShape, isWaitingShown: shape === rule.filledShape,
            mayFade: draw?.mayFade, isLiveDraw: draw?.isLiveDraw,
        }) === rule.fadeIn);
        if (isFading)
            probe.counters.plateFadingChanges++;
    }

    /**
     * Follows the Sessions tile: every row's amber edge and age cell as one part, the waiting bay, rows its columns
     * build after the attach included (their builder, _addRow, wrapped as an own property); and its sessions draw
     * (_renderSessions, wrapped the same way), whose change of the bay is judged by the extension's rule.
     *
     * @param {object} tile - The tile, followable.
     * @param {function(): boolean} isStillAttached - Whether its parts are still the attached ones.
     * @returns {void}
     */
    function followSessionsTile(tile, isStillAttached) {
        const fadePart = newFadePart(BAY_FADE_KIND, () => tile._renderGate.isFrozen);
        const columns = tile._columns;
        const followedRows = new Set();
        const followNewRows = () => {
            for (const row of columns._rows.filter(listedRow => !followedRows.has(listedRow))) {
                followedRows.add(row);
                followFades(row._waitEdge, fadePart, isStillAttached);
                followFades(row._age, fadePart, isStillAttached);
            }
        };
        followNewRows();
        const addRowOfItsClass = columns._addRow;
        columns._addRow = function (...rowArguments) {
            const answer = addRowOfItsClass.apply(this, rowArguments);
            followNewRows();
            return answer;
        };
        const renderSessionsOfItsClass = tile._renderSessions;
        tile._renderSessions = function (sessions, draw) {
            const wasBayDrawn = this._isBayDrawn;
            const mayFade = this._hasDrawnSourceState;
            const answer = renderSessionsOfItsClass.call(this, sessions, draw);
            if (isStillAttached() && this._isBayDrawn !== wasBayDrawn)
                countBayChange({wasBayDrawn, isBayDrawn: this._isBayDrawn, mayFade, isLiveDraw: draw?.isLiveDraw});
            return answer;
        };
    }

    /**
     * Counts one change of the waiting bay as a fading change when the extension's rule fades it in; before the rule
     * is loaded, as a change not judged.
     *
     * @param {{wasBayDrawn: boolean, isBayDrawn: boolean, mayFade: boolean, isLiveDraw: boolean}} change - The bay
     *     before and after the draw, whether the tile had drawn a state of the source, and whether the draw is live.
     * @returns {void}
     */
    function countBayChange({wasBayDrawn, isBayDrawn, mayFade, isLiveDraw}) {
        const rule = probe.waitingRule;
        if (rule === null) {
            probe.counters.unclassifiedCockpitChanges++;
            return;
        }
        const lighting = rule.waitingLightingOf({
            wasWaitingShown: wasBayDrawn, isWaitingShown: isBayDrawn, mayFade, isLiveDraw,
        });
        if (lighting === rule.fadeIn)
            probe.counters.bayFadingChanges++;
    }

    /**
     * Zeroes every counter, in place (the handlers hold the probe, not the counters).
     *
     * @returns {void}
     */
    function zeroCounters() {
        for (const counterName of Object.keys(probe.counters))
            probe.counters[counterName] = 0;
        probe.countedFades = [];
        probe.mostFadeFramesByKind = {[MARK_FADE_KIND]: 0, [PLATE_FADE_KIND]: 0, [BAY_FADE_KIND]: 0};
    }

    /**
     * Connects the Sample, paint and fade counters to a fresh set of parts, the cockpit's among them. Each handler
     * counts only while its part is still one of the attached ones, so a part from an earlier enable or layout counts
     * nothing.
     *
     * @param {Object<string, object|null>} parts - From findParts, every one usable.
     * @param {object} cockpit - From findCockpitParts, every part followable.
     * @returns {void}
     */
    function attachToParts(parts, cockpit) {
        const attachedParts = Object.fromEntries(ATTACHED_PART_NAMES.map(partName => [partName, parts[partName]]));
        probe.attachedParts = attachedParts;
        const isStillAttached = () => probe.attachedParts === attachedParts;
        for (const graphArea of [parts.cpuGraphArea, parts.memoryGraphArea]) {
            graphArea.connect('repaint', () => {
                if (isStillAttached())
                    probe.counters.topbarPaints++;
            });
        }
        parts.client.addHistoryListener(() => {
            if (isStillAttached())
                probe.counters.samples++;
        });
        for (const markWidget of [parts.markRing, parts.markDisc])
            followFades(markWidget, newFadePart(MARK_FADE_KIND, () => false), isStillAttached);
        followMarkFaceChanges(parts.mark, isStillAttached);
        const plates = cockpit.plates ?? [];
        probe.attachedCockpit = {layer: cockpit.layer, plates: [...plates], sessionsTile: cockpit.sessionsTile};
        for (const plate of plates)
            followPlate(plate, isStillAttached);
        if (cockpit.sessionsTile !== null)
            followSessionsTile(cockpit.sessionsTile, isStillAttached);
    }

    /**
     * attach-disabled: counts frames alone, once the extension has no parts left.
     *
     * @returns {object} The answer.
     */
    function attachDisabled() {
        const parts = findParts();
        const presentPartNames = ENABLED_ONLY_PART_NAMES.filter(partName => parts[partName] !== null);
        if (presentPartNames.length > 0) {
            const presentDescriptions = presentPartNames.map(partName => PART_DESCRIPTIONS[partName]).join('; ');
            return {refused: `the extension is not disabled: it still has ${presentDescriptions}`};
        }
        hookStage();
        probe.mode = DISABLED_MODE;
        probe.attachedParts = null;
        zeroCounters();
        return {
            attached: DISABLED_MODE,
            counts: 'frames only: with the extension disabled there is no client, top bar or card to count',
        };
    }

    /**
     * attach-enabled: refuses unless every part is there; attaches to them when they are new; zeroes the counts.
     *
     * @returns {object} The answer.
     */
    function attachEnabled() {
        const parts = findParts();
        const cockpit = findCockpitParts(parts.extension);
        const missing = [
            ...Object.keys(PART_DESCRIPTIONS).filter(partName => !isUsablePart(partName, parts[partName])),
            ...unfollowableCockpitParts(cockpit),
        ];
        if (missing.length > 0) {
            const descriptions = {...PART_DESCRIPTIONS, ...COCKPIT_FADE_PART_DESCRIPTIONS};
            const missingDescriptions = missing.map(partName => descriptions[partName]).join('; ');
            return {refused: `missing ${missingDescriptions}`, missing};
        }
        hookStage();
        const extensionEntry = Main.extensionManager.lookup(EXTENSION_UUID);
        loadMarkRule(extensionEntry);
        loadWaitingRule(extensionEntry);
        const isReattaching = !areAttachedParts(parts) || !isAttachedCockpit(cockpit);
        if (isReattaching)
            attachToParts(parts, cockpit);
        probe.mode = ENABLED_MODE;
        zeroCounters();
        return {attached: ENABLED_MODE, reattached: isReattaching};
    }

    /**
     * read: the counts since the last attach, refused when they no longer belong to the shell's parts, and the two
     * facts as they are now, refused when either cannot be read.
     *
     * @returns {object} The answer.
     */
    function read() {
        const parts = findParts();
        if (probe.mode === DISABLED_MODE) {
            if (ENABLED_ONLY_PART_NAMES.some(partName => parts[partName] !== null))
                return {refused: 'the extension was enabled during the window: its counts are void'};
            return {mode: DISABLED_MODE, frames: probe.counters.frames};
        }
        if (probe.mode !== ENABLED_MODE)
            return {refused: 'nothing is attached: attach-disabled or attach-enabled comes before a read'};
        if (!areAttachedParts(parts)) {
            return {
                refused: "the extension's parts changed during the window (disabled or enabled again): " +
                    'its counts are void',
            };
        }
        const unreadable = FACT_PART_NAMES.filter(partName => !isUsablePart(partName, parts[partName]));
        if (unreadable.length > 0) {
            const unreadableDescriptions = unreadable.map(partName => PART_DESCRIPTIONS[partName]).join('; ');
            return {refused: `cannot read the state's facts from ${unreadableDescriptions}`, missing: unreadable};
        }
        if (!isAttachedCockpit(findCockpitParts(parts.extension))) {
            return {
                refused: "the cockpit's parts changed during the window (a new layout built them again): " +
                    'its fades are void',
            };
        }
        const ruleRefusal = markRuleRefusalOf() ?? waitingRuleRefusalOf();
        if (ruleRefusal !== null)
            return {refused: ruleRefusal};
        const cardRedirect = parts.card.get_offscreen_redirect();
        const alwaysRedirect = imports.gi.Clutter.OffscreenRedirect.ALWAYS;
        return {
            mode: ENABLED_MODE,
            frames: probe.counters.frames,
            samples: probe.counters.samples,
            topbarPaints: probe.counters.topbarPaints,
            cardRedirect: cardRedirect === alwaysRedirect ? ALWAYS_REDIRECT_NAME : String(cardRedirect),
            markFace: parts.mark._shownFace.kind,
            markFades: probe.counters.markFades,
            markFadingChanges: probe.counters.markFadingChanges,
            markMostFadeFrames: mostFadeFramesOf(MARK_FADE_KIND),
            plateFades: probe.counters.plateFades,
            plateFadingChanges: probe.counters.plateFadingChanges,
            plateMostFadeFrames: mostFadeFramesOf(PLATE_FADE_KIND),
            bayFades: probe.counters.bayFades,
            bayFadingChanges: probe.counters.bayFadingChanges,
            bayMostFadeFrames: mostFadeFramesOf(BAY_FADE_KIND),
            frozenFades: probe.counters.frozenFades,
            isCardVisible: parts.extension._isAnyPartVisible,
            isIndicatorMapped: parts.indicator.mapped,
        };
    }

    /**
     * Why a read cannot answer the mark's fading changes, if it cannot: its rule failed to load, is not loaded yet,
     * or loaded after a change of the face that it could then not judge.
     *
     * @returns {string|null} The refusal; null when the fading changes are known.
     */
    function markRuleRefusalOf() {
        if (probe.markRuleFailure !== null)
            return `the mark's rule could not be loaded: ${probe.markRuleFailure}`;
        if (probe.markRule === null)
            return `the mark's rule (${MARK_RULE_RELATIVE_PATH}) is not loaded yet: its fading changes are not known`;
        const unclassifiedCount = probe.counters.unclassifiedMarkChanges;
        if (unclassifiedCount > 0)
            return `${unclassifiedCount} changes of the mark's face came before its rule loaded: not judged`;
        return null;
    }

    /**
     * Why a read cannot answer the plates' and the bay's fading changes, if it cannot, as markRuleRefusalOf says for
     * the mark's.
     *
     * @returns {string|null} The refusal; null when the fading changes are known.
     */
    function waitingRuleRefusalOf() {
        if (probe.waitingRuleFailure !== null)
            return `the waiting fades' rule could not be loaded: ${probe.waitingRuleFailure}`;
        if (probe.waitingRule === null) {
            return `the waiting fades' rule (${WAITING_RULE_RELATIVE_PATH}) is not loaded yet: their fading changes ` +
                'are not known';
        }
        const unclassifiedCount = probe.counters.unclassifiedCockpitChanges;
        if (unclassifiedCount > 0) {
            return `${unclassifiedCount} changes of a plate's cells or of the waiting bay came before the waiting ` +
                "fades' rule loaded: not judged";
        }
        return null;
    }

    /**
     * The name read-cockpit gives an offscreen redirect.
     *
     * @param {number} redirect - What get_offscreen_redirect() answered.
     * @returns {string} 'ALWAYS', NO_REDIRECT_NAME for 0, or the number as text.
     */
    function redirectName(redirect) {
        if (redirect === imports.gi.Clutter.OffscreenRedirect.ALWAYS)
            return ALWAYS_REDIRECT_NAME;
        return redirect === 0 ? NO_REDIRECT_NAME : String(redirect);
    }

    /**
     * The cockpit fields read-cockpit cannot read, each by its COCKPIT_FIELD_DESCRIPTIONS key: the extension's, then,
     * with a layer, the layer's, then the dropdown's pacing field.
     *
     * @param {object} extension - The extension's object.
     * @param {object} indicator - The top bar indicator.
     * @returns {string[]} The keys of the fields that are not there; empty when every one can be read.
     */
    function missingCockpitFields(extension, indicator) {
        const layer = extension._layer;
        const missing = [];
        if (layer === undefined)
            missing.push('extensionLayer');
        if (!Array.isArray(extension._visiblePartIds))
            missing.push('extensionVisiblePartIds');
        if (extension._coverFallbackSourceId === undefined)
            missing.push('extensionCoverFallback');
        if (layer !== undefined && layer !== null) {
            const isEveryPartNamed = Array.isArray(layer.drawnCardIds) && Array.isArray(layer._plates);
            if (!isEveryPartNamed || typeof layer._partsById?.get !== 'function')
                missing.push('layerParts');
            if (typeof layer.get_offscreen_redirect !== 'function')
                missing.push('layerRedirect');
            if (layer._pacing?._fallbackSourceId === undefined)
                missing.push('layerPacing');
        }
        const dropdownPacing = indicator._dropdownSessions?._sessionsPacing;
        if (dropdownPacing === undefined || (dropdownPacing !== null && dropdownPacing._fallbackSourceId === undefined))
            missing.push('dropdownPacing');
        return missing;
    }

    /**
     * Each part of the cockpit's offscreen redirect: the layer's own under LAYER_REDIRECT_KEY, then each drawn card's
     * tile's under its id, then each caption plate's under PLATE_REDIRECT_KEY_PREFIX and its group's index, each in the
     * layer's order.
     *
     * @param {object} layer - The cockpit layer, every field it needs readable.
     * @returns {Object<string, string>} The redirects' names, by part.
     */
    function cockpitRedirects(layer) {
        const redirectOfPart = partId => redirectName(layer._partsById.get(partId).get_offscreen_redirect());
        const redirectsByPart = {[LAYER_REDIRECT_KEY]: redirectName(layer.get_offscreen_redirect())};
        for (const cardId of layer.drawnCardIds)
            redirectsByPart[cardId] = redirectOfPart(cardId);
        for (const {plateId, groupIndex} of layer._plates)
            redirectsByPart[`${PLATE_REDIRECT_KEY_PREFIX}${groupIndex}`] = redirectOfPart(plateId);
        return redirectsByPart;
    }

    /**
     * The tiles among the parts the extension found visible, sorted: its visible part ids less the layer's caption
     * plates' (none with no layer).
     *
     * @param {string[]} visiblePartIds - The extension's _visiblePartIds.
     * @param {object|null} layer - The cockpit layer, or null.
     * @returns {string[]} The visible tiles' card ids.
     */
    function visibleTileIds(visiblePartIds, layer) {
        const plateIds = new Set(layer === null ? [] : layer._plates.map(({plateId}) => plateId));
        return visiblePartIds.filter(partId => !plateIds.has(partId)).sort();
    }

    /**
     * The fallback timeouts armed now, by name, in a fixed order.
     *
     * @param {object} extension - The extension's object.
     * @param {object|null} layer - The cockpit layer, or null.
     * @param {object|null} dropdownPacing - The dropdown's pacing, or null.
     * @returns {string[]} The names of the armed ones.
     */
    function armedCockpitTimers(extension, layer, dropdownPacing) {
        const armedTimerNames = [];
        if (extension._coverFallbackSourceId !== null)
            armedTimerNames.push(COVER_FALLBACK_TIMER_NAME);
        if (layer !== null && layer._pacing._fallbackSourceId !== null)
            armedTimerNames.push(LAYER_PACING_TIMER_NAME);
        if (dropdownPacing !== null && dropdownPacing._fallbackSourceId !== null)
            armedTimerNames.push(DROPDOWN_PACING_TIMER_NAME);
        return armedTimerNames;
    }

    /**
     * read-cockpit: the cockpit's facts as they are now, refused like a read (nothing attached in the enabled mode, or
     * the parts changed since the attach) and when a field it reads is not there.
     *
     * @returns {object} The answer.
     */
    function readCockpit() {
        if (probe.mode !== ENABLED_MODE)
            return {refused: 'read-cockpit needs the enabled mode: attach-enabled comes before it'};
        const parts = findParts();
        if (!areAttachedParts(parts)) {
            return {
                refused: "the extension's parts changed during the window (disabled or enabled again): " +
                    'its facts are void',
            };
        }
        const missing = missingCockpitFields(parts.extension, parts.indicator);
        if (missing.length > 0) {
            const missingDescriptions = missing.map(fieldKey => COCKPIT_FIELD_DESCRIPTIONS[fieldKey]).join('; ');
            return {refused: `cannot read the cockpit's facts from ${missingDescriptions}`, missing};
        }
        const layer = parts.extension._layer;
        const dropdownPacing = parts.indicator._dropdownSessions._sessionsPacing;
        return {
            mode: ENABLED_MODE,
            visibleCardIds: visibleTileIds(parts.extension._visiblePartIds, layer),
            layerCardIds: layer === null ? null : [...layer.drawnCardIds].sort(),
            cockpitRedirects: layer === null ? null : cockpitRedirects(layer),
            armedCockpitTimers: armedCockpitTimers(parts.extension, layer, dropdownPacing),
        };
    }

    switch (request) {
    case 'attach-disabled':
        return attachDisabled();
    case 'attach-enabled':
        return attachEnabled();
    case 'read':
        return read();
    case 'read-cockpit':
        return readCockpit();
    default:
        return {refused: `unknown request '${request}': attach-disabled, attach-enabled, read or read-cockpit`};
    }
}
