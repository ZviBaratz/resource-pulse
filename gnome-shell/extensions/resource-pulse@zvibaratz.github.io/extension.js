// Resource Pulse: live CPU and memory in the top bar and on a desktop card, and, where the cockpit is configured, a
// desktop cockpit. The numbers come from the sampler service (service/, the systemd user unit resource-pulse.service,
// outside the shell) through one PulseClient, and the cockpit's from the cockpit service (service/cockpit.js,
// resource-pulse-cockpit.service) through one CockpitClient; this file only draws. Both follow their service on the session bus.
//
// Where it draws: while the cockpit's layout is known (the one cached from the last enable, or one the
// service sent) and the cockpit is not SKIPPED, the cockpit's layer (cockpitLayer.js) holds its caption plates and
// tiles on the cockpit monitor (lib/cockpitMonitor.js: the monitor the layout names, as Mutter's DisplayConfig
// identifies it, else the only one, else the largest non-primary), each at the rectangle one composition gives it
// (lib/cockpitComposition.js), and the v2 card is held out of sight, frozen; with none, the v2 card sits top right
// of the primary monitor's work area, as it always has. So it does too while the composition draws nothing on the
// cockpit monitor's work area (too small for every arrangement, or a layout that names no card this release draws),
// with one journal line as that begins. Both live in the layout manager's background group (above the wallpaper,
// below every window) and follow their work area as monitors and panels change, placed in one later before the next
// frame, which first decides the layer again, so a dock brings the cockpit back.
//
// The composition is kept with what it was composed from (lib/keptCockpitComposition.js) and composed again only
// when the work area, the layout, the text's lengths or the count of the Sessions tile's columns changes. That count
// is held, across enables beside the layout, and decided only at a moment: as the cockpit is laid out, as it comes
// back from being wholly unseen, and at the sessions' first answer after an enable that drew the layer before any.
// While the shell is starting up, before its panels are in the work area, no layer is added.
//
// Only a card can show apps, so the pulse client asks the service for its detail watch (the faster app scan) only while
// a card that draws the sampler's snapshot can be seen (lib/wiring.js isDetailWatchWanted: the v2 card, the monitor
// tile or Heaviest), and the cockpit client holds the cockpit's watch only while a part of the cockpit can be seen, a
// tile or a caption plate, whose lit captions are on screen (lib/cockpitInteraction.js isCockpitWatchWanted); the
// overview hides them all, and so does a window covering them, which is most of the day. Its Changed subscription is
// held from enable to disable, so the top bar follows the cockpit unseen, at the service's unwatched pace, while the
// layer holds what it hears until a part of it is seen. Each drawn card is checked on its own, and so is each caption
// plate, by its own rectangle and never with its group's tiles (lib/visibility.js cardsCover; below, a card is any of
// them); while the windows over it together hide all of it, whether one
// window does or several between them, it is frozen: dimmed, told nothing new and repainting nothing until the reveal,
// which draws it at once from the latest, except once every FROZEN_REPAINT_INTERVAL_SECONDS, still dimmed, so a card
// misjudged as covered never shows stale numbers as live. The cover is checked on the window-manager and display
// signals, and, while a card is covered, on the moves, resizes, closing and workspace changes of every window over it
// (so a window moved from the keyboard, or sent to another workspace, is seen); those come in bursts, so they are
// coalesced into one check before the next frame. The Samples that append to the histories check it at once, with no
// later of their own: every one while a card is visible, every COVER_BACKSTOP_TICKS-th while all are covered (a
// backstop for what no signal reports), and each one asks whether a frozen repaint is due and hands the cockpit's layer
// its Sample (a Changed is drawn on the next Sample). Nothing here runs on a timer while Samples flow. Only with every
// card covered and the service silent (the client's stall watchdog has published no data, so no Sample comes) does a
// COVER_FALLBACK_INTERVAL_SECONDS timeout check the cover and make the frozen repaint, and the next Sample removes it.
// The same check reads whether ding's DESKTOP window shows on the cockpit monitor: the cockpit's cards take the pointer
// only while none does. The shell's budgets are per state: docs/guide.md, "What it costs".
//
// The cockpit's text is measured by one CockpitLengthsMeasurer (cockpitLengthsMeasurer.js), made in enable() before
// the indicator, which draws the dropdown's Sessions tile at its lengths; the cockpit is composed and its tiles laid
// out with the same lengths, one read to a placement. Making it reads nothing: its first read is its first reader's
// asking, the layer's decision once a layout is to be drawn, or the dropdown's tile at its build. Then a theme's
// `changed` or a monitors change is read at once while a reader shows, and the cockpit is placed again and the
// indicator told when what it gives has changed; with none it only marks the read stale. The layer's decision reads
// while a layout is to be drawn and a part of the cockpit is seen outside the overview, or while the cockpit is held
// back by its work area, which a smaller text size may let it fit (lib/cockpitWiring.js isCockpitLayerReaderShowing);
// the dropdown's tile while the menu is open. While the cockpit is covered, a change of text size is read when it is
// next seen: a decision of the layer's meanwhile, at a cockpit client event, takes the last read without reading
// (lastReadLengths), and the return from wholly unseen reads again first, where the read is stale (readAgainIfStale),
// and places the cockpit again in the same check where that changed the lengths.
// Its hidden labels are built under an anchor of the extension's, a 1 px actor that is never painted and is
// kept on the cockpit monitor, so the text is measured at that monitor's scale; a change of the anchor's scale
// measures again. A measurer that cannot be made is one journal line, and everything draws at the defaults.
//
// A click on a session row (the layer's Sessions tile or the dropdown's) does one safe thing or nothing, one click at a
// time: it asks the cockpit client to focus the session's herdr pane (FocusSession, to the sampler while its sessions
// are drawn), and when it answers, activates the window that shows herdr, as a dock click does (Main.activateWindow,
// the shell's one action). No matching window, no action: one journal line, at most once per 10 minutes for each
// reason. An answer after disable() does nothing. A click on a caption plate's "Waiting on you", lit, takes the same
// path for the session that has waited longest, resolved from the sessions the client holds at the click
// (lib/sessionOrder.js longestWaitingSessionOf); with none waiting by then it does nothing. A caption's tooltip is
// built when it is hovered, from what the indicator lights and both clients hold then (_captionTooltipLinesNow).
// Every other click goes to a place (Resources, a settings panel, an app, a folder) through one opener made at enable
// (destinations.js DestinationOpener), which also says what an installed app opens, so a part whose app is not
// installed takes no click; a lit caption's place is resolved at the click (_litCaptionDestinationNow).
//
// This runs inside gnome-shell, the Wayland compositor, so a mistake here destabilises the whole desktop. Without
// the unlock-dialog session mode the shell disables the extension whenever that mode is pushed and enables it
// when it pops. In GNOME 50 that is every lock AND every idle blank: a blank goes through ScreenShield.activate(),
// which pushes unlock-dialog even with locking off. The services keep sampling meanwhile, so the histories survive:
// the next enable's clients read them back with GetState. enable() and disable() still run many times a day and
// must leave nothing behind:
// - enable() builds everything synchronously and returns. GNOME 50's extension manager awaits enable() and calls
//   disable() only on an extension it has marked ACTIVE (extensionSystem.js _callExtensionEnable and
//   _callExtensionDisable), so an await inside enable() would let a lock that lands during it go unanswered and
//   leave the indicator on the lock screen.
// - the clients' D-Bus work (StartUnit, GetState, the Samples, the Changed) and the DisplayConfig read are
//   asynchronous and run after enable() returns; a failure there shows "no data" and is retried or logged, never
//   thrown.
// - a synchronous failure tears down whatever was built and rethrows, so the shell logs it once and reports the
//   extension as ERROR (which `gnome-extensions info` shows). Except the cockpit's layer: it is optional
//   and drawn from what the cockpit service sends, so a layer that cannot be built (at enable() or on an event),
//   rebuilt, or placed (at first, or again as the monitors, a work area or DisplayConfig's answer change) is logged
//   and the v2 card drawn top right instead, as with no cockpit; that layout is not drawn again in this enable while
//   the cockpit client holds it, nor kept for the next. A layout that cannot be read (the service's configError) is
//   one journal line too, and the v2 card top right. One card's draw that throws is logged by the layer and holds up
//   no other card.
// - disable() works at any point, and twice in a row. It disconnects every signal (the covered check's and the
//   covering windows' too), removes its client listeners, its pending check and placement, the fallback timeout and
//   the DisplayConfig read before destroying anything, so no handler runs against a half-destroyed card.
// - each teardown step runs under its own guard (lib/teardown.js), the layer first, then the card: a step that throws
//   is logged and the rest still run, so one failure can neither leave a frozen card drawn as live nor mask the error
//   enable() is already rethrowing, and the fields are cleared first, so a later enable() starts clean.
// - the clients' destroy() release their watches and cancel their calls, so a disable never leaves a service scanning
//   for a card nobody can see.
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {activatableWindowsByStacking} from './activatableWindows.js';
import {PulseCard} from './card.js';
import {CockpitChecksSource} from './cockpitChecksSource.js';
import {CockpitClient} from './cockpitClient.js';
import {CockpitLayer} from './cockpitLayer.js';
import {CockpitLengthsMeasurer} from './cockpitLengthsMeasurer.js';
import {formatClockLabel} from './cockpitSourceDrawing.js';
import {DestinationOpener} from './destinations.js';
import {DisplayConfigReader} from './displayConfig.js';
import {PulseIndicator} from './indicator.js';
import {PulseClient} from './pulseClient.js';
import {
    AgentsTrackRecorder, cockpitClientSessionsReading, cockpitClientSessionsSource, presentWorkingCount,
} from './lib/agentsTrack.js';
import {captionTooltipReadingsOf, litCaptionReachableDestinationOf} from './lib/captionTooltipReadings.js';
import {isChecksWatchWanted} from './lib/checksPresence.js';
import {
    COCKPIT_SYSTEM_CARD_ID, COVER_FALLBACK_INTERVAL_SECONDS, CockpitClientEventType,
} from './lib/constants.js';
import {
    DESKTOP_WINDOW_TYPE, focusSessionOutcome, isCockpitWatchWanted, isDesktopInteractive, pickWindowToActivate,
} from './lib/cockpitInteraction.js';
import {DEFAULT_COCKPIT_SIZES} from './lib/cockpitCompositionSizes.js';
import {cockpitHeldBackLine} from './lib/cockpitHeldBackLine.js';
import {DEFAULT_COCKPIT_LENGTHS} from './lib/cockpitLayerParts.js';
import {cockpitMonitorIndexFor, isCockpitMonitorChoiceSettled} from './lib/cockpitMonitor.js';
import {plateCaptionTooltipLines} from './lib/cockpitTooltipLines.js';
import {
    CockpitLayerChange, cockpitConfigErrorLine, cockpitHeldBackLineStep, cockpitLayerChangeForComposition,
    cockpitLayoutToKeep, cockpitReturnsFromWhollyUnseen, cockpitSurfacesSeen, frozenCardsDueRepaint,
    isCockpitHeldBack, isCockpitLayerReaderShowing, isCockpitLayoutToDraw, isPulseCardHeldHidden,
    sessionsFirstAnswerStep,
} from './lib/cockpitWiring.js';
import {RateLimitedLogger, describeErrorWithStack} from './lib/errorLog.js';
import {isSameAsJson} from './lib/jsonFields.js';
import {
    KeptCockpitComposition, SessionsColumnCountMoment, sessionCountByStateOf, sessionsColumnCountAtMoment,
} from './lib/keptCockpitComposition.js';
import {longestWaitingSessionOf} from './lib/sessionOrder.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from './lib/sessionsFlow.js';
import {runEveryStep} from './lib/teardown.js';
import {
    CoverFallbackTimerChange, canWindowCoverCard, cardsCover, coverFallbackTimerChange, coveringWindowChanges,
    doRectsOverlap, frozenPaintStamps, isCoverBackstopDue,
} from './lib/visibility.js';
import {isDetailWatchWanted} from './lib/wiring.js';

/** The panel box the indicator goes in. */
const PANEL_BOX = 'right';
/** Where the indicator goes when the system menu cannot be found. */
const FALLBACK_PANEL_INDEX = 0;
/** The drawn parts count as visible until the first cover check, which runs as soon as they are placed. */
const IS_ANY_PART_VISIBLE_BEFORE_COVER_CHECK = true;
/** Which parts count as visible until then: the v2 card, which is checked under the system card's id. */
const VISIBLE_PART_IDS_BEFORE_COVER_CHECK = Object.freeze([COCKPIT_SYSTEM_CARD_ID]);
/**
 * The window types that can cover a card: ordinary windows and dialogs. Never ding's desktop window, which spans the
 * whole screen, a dock or a popup.
 */
const COVERING_WINDOW_TYPES = new Set([Meta.WindowType.NORMAL, Meta.WindowType.DIALOG]);
/** The windows read on no monitor: none, so every card counts as visible and no DESKTOP window shows. */
const NO_WINDOWS_ON_MONITOR = Object.freeze({metaWindows: [], frameRects: [], desktopWindows: []});
/** The template key of the journal line for a layer that could not be built, rebuilt or placed (lib/errorLog.js). */
const COCKPIT_LAYER_FAILURE_LOG_KEY = 'could not draw the cockpit layer';
/** The template key of the journal line for a cockpit its work area holds back (lib/errorLog.js). */
const COCKPIT_HELD_BACK_LOG_KEY = 'the cockpit is not drawn on its work area';
/** The template key of the journal line for a layout the cockpit service could not read (lib/errorLog.js). */
const COCKPIT_CONFIG_ERROR_LOG_KEY = 'could not read the cockpit layout';
/**
 * The cockpit's placement while there is none to compute: no layout to draw, no monitor at all, or a shell still
 * starting up. No composition, so nothing is held back and a layer stays as it is.
 */
const NO_COCKPIT_PLACEMENT = Object.freeze({
    monitorIndex: null, placementInputs: null, composition: null, lengths: null,
});
/** The layer's decision, as the measurer's reader (cockpitLengthsMeasurer.js setReaderShowing). */
const COCKPIT_LAYER_READER_NAME = 'the cockpit layer';
/** What the cover checks know of the cockpit before the first: no layer, so nothing of it is seen. */
const NOTHING_OF_THE_COCKPIT_SEEN = Object.freeze({
    isCockpitLayerShown: false, visiblePartIds: Object.freeze([]), isOverviewVisible: false,
});
/** No count of the Sessions tile's columns decided yet (lib/keptCockpitComposition.js SessionsColumnCountMoment). */
const NO_SESSIONS_COLUMN_COUNT_DECISION = Object.freeze({count: 0, lastMomentName: null});
/** The side, in px, of the anchor the cockpit's text is measured under: the least that lies on a monitor. */
const LENGTHS_ANCHOR_SIZE_PX = 1;
/**
 * The placements the shell's startup-complete owes before the cockpit is decided. The placement queued as the shell
 * says it has started up runs in the same batch of laters as the shell's own, which puts its panels in the work
 * area, and Mutter runs a batch newest first: so that first placement runs before the panels are in, and hands on
 * to one in the next frame, which decides.
 */
const PLACEMENTS_OWED_AFTER_STARTUP = 2;
/** The template key of the journal line for an activation that failed (lib/errorLog.js). */
const SESSION_ACTIVATION_FAILURE_LOG_KEY = 'could not activate a session';
/** The template key of the journal line for a caption's tooltip that could not be built (lib/errorLog.js). */
const CAPTION_TOOLTIP_FAILURE_LOG_KEY = 'could not build the tooltip of a caption';
/** The template key of the journal line for a cockpit text measurer that could not be made (lib/errorLog.js). */
const LENGTHS_MEASURER_FAILURE_LOG_KEY = 'could not measure the cockpit\'s text';
/** What a measurer that could not be made leaves: the journal line's consequence. */
const LENGTHS_MEASURER_FAILURE_CONSEQUENCE = 'so the cockpit and the dropdown draw at the default lengths';
/** What a read again that throws (at a monitors change) leaves: the journal line's consequence. */
const LENGTHS_REMEASURE_FAILURE_CONSEQUENCE = 'so the cockpit and the dropdown keep the lengths they last read';
/** What a read that throws as the cockpit is placed leaves: the journal line's consequence. */
const LENGTHS_READ_FAILURE_CONSEQUENCE = 'so the cockpit is placed at the default lengths';
/** What a read again at the cockpit's return leaves when it throws, in the journal line's words. */
const LENGTHS_READ_AGAIN_FAILURE_CONSEQUENCE =
    'so the cockpit is placed with one more read, and at the default lengths if that fails too';

/**
 * The index in its panel box of the system menu (quick settings), so an indicator inserted there sits just left
 * of it.
 *
 * @returns {number} That index, or FALLBACK_PANEL_INDEX when the system menu is not in a box.
 */
function systemMenuPanelIndex() {
    const systemMenuContainer = Main.panel.statusArea.quickSettings?.container;
    const systemMenuSiblings = systemMenuContainer?.get_parent()?.get_children() ?? [];
    const systemMenuIndex = systemMenuSiblings.indexOf(systemMenuContainer);
    return systemMenuIndex >= 0 ? systemMenuIndex : FALLBACK_PANEL_INDEX;
}

/**
 * A DESKTOP window (ding's) as lib/cockpitInteraction.js isDesktopInteractive reads it.
 *
 * @param {Meta.Window} metaWindow - A window of Meta.WindowType.DESKTOP.
 * @returns {{windowType: string, isShowing: boolean}} Its type name and whether it shows on its workspace.
 */
function desktopWindowOf(metaWindow) {
    return {windowType: DESKTOP_WINDOW_TYPE, isShowing: metaWindow.showing_on_its_workspace()};
}

/**
 * The shell's monitors as lib/cockpitMonitor.js takes them: plain objects, the primary one marked.
 *
 * @returns {Array<{index: number, x: number, y: number, width: number, height: number, isPrimary: boolean}>} One per
 *     monitor of Main.layoutManager.monitors, in its order.
 */
function shellMonitors() {
    const {monitors, primaryIndex} = Main.layoutManager;
    return monitors.map(monitor => ({
        index: monitor.index, x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
        isPrimary: monitor.index === primaryIndex,
    }));
}

export default class ResourcePulseExtension extends Extension {
    /**
     * @param {object} metadata - The extension's metadata, from the shell.
     */
    constructor(metadata) {
        super(metadata);
        this._client = null;
        this._cockpitClient = null;
        // The checks queue's source (cockpitChecksSource.js): made with the cockpit client, it asks the sampler for
        // the checks only while the layout names the card.
        this._checksSource = null;
        this._indicator = null;
        // Where a cockpit click goes, and what an installed app opens (destinations.js): made at enable, destroyed at
        // disable, as it follows the installed apps.
        this._destinationOpener = null;
        this._lengthsMeasurer = null;
        // The actor the measurer builds its hidden labels under, kept on the cockpit monitor (_newLengthsAnchor).
        this._lengthsAnchor = null;
        // The layout's groups the measurer was last told (its legends are measured for them), or null.
        this._measuredGroups = null;
        // A layout is to be drawn: placed since the layout last became one not to be drawn (_cockpitLengthsFor,
        // _forgetCockpitPlacement); and whether the measurer was last told the layer's decision reads it.
        this._isCockpitLayoutToDraw = false;
        this._isLayerReaderShowing = false;
        this._card = null;
        this._layer = null;
        this._displayConfigReader = null;
        // DisplayConfig's last GetCurrentState answer (unpacked), or null: none yet, or the monitors changed since.
        this._displayConfigState = null;
        // Whether DisplayConfig has been asked since the monitors last changed (_askDisplayConfigForTheseMonitors):
        // once for each set of monitors, and an answer that comes while this is false is to the old ones.
        this._isDisplayConfigAsked = false;
        // Whether the last answer kept was a read that failed (null), until DisplayConfig is asked again: the next
        // layer add asks again then (_askDisplayConfigAgainIfItFailed).
        this._hasDisplayConfigReadFailed = false;
        // The cockpit's layout the layer could not be built, rebuilt or placed with in this enable, or null: not drawn
        // again while the cockpit client holds it (lib/cockpitWiring.js cockpitLayerChangeForComposition), nor kept
        // for the next enable (cockpitLayoutToKeep).
        this._failedCockpitLayout = null;
        this._cardPlacementLaterId = null;
        this._cardCoverListenerId = null;
        this._cockpitListenerId = null;
        this._cardCoverCheckLaterId = null;
        this._coverFallbackSourceId = null;
        // The windows over a covered card at the last check, each followed (_followCoveringWindows).
        this._coveringWindows = new Set();
        // History notifications since the cover was last checked, for the backstop (lib/visibility.js
        // isCoverBackstopDue).
        this._ticksSinceCoverCheck = 0;
        // Monotonic µs of each frozen part's last paint, by its id: its freeze's own, then each frozen repaint's.
        this._frozenPaintedAtUsecByPartId = {};
        this._isOverviewVisible = false;
        // True while some drawn part can be seen right now (the backstop and the fallback timeout count a
        // cockpit with any tile or plate visible as visible, and the performance probe reads it, so false means
        // nothing drawn can be seen); then the drawn parts visible at the last check, by id: card ids and plate ids.
        this._isAnyPartVisible = IS_ANY_PART_VISIBLE_BEFORE_COVER_CHECK;
        this._visiblePartIds = VISIBLE_PART_IDS_BEFORE_COVER_CHECK;
        // Whether something of the cockpit was seen at the last check, the answer the watch was last given
        // (lib/cockpitInteraction.js isCockpitWatchWanted). The Changed subscription is held whatever it says.
        this._isCockpitSeen = false;
        // What the last cover check knew of the cockpit, with the overview as it showed since: the next check asks
        // whether the cockpit has come back from being wholly unseen (lib/cockpitWiring.js
        // cockpitReturnsFromWhollyUnseen).
        this._lastCockpitSeen = NOTHING_OF_THE_COCKPIT_SEEN;
        // The cockpit's composition, kept with what it was composed from, for this enable.
        this._keptCockpitComposition = new KeptCockpitComposition();
        // True from a decision of the Sessions tile's columns made with the sessions not known (an enable that drew
        // the layer before any answer of the service, a login's first state before herdr was read) until they are
        // first known: that first answer is a moment the count may change at.
        this._isSessionsFirstAnswerAwaited = false;
        // The placements still owed after the shell's startup-complete (PLACEMENTS_OWED_AFTER_STARTUP, counted
        // down as each runs): while any is, the cockpit is not decided, as while the shell is starting up.
        this._placementsOwedAfterStartup = 0;
        this._dropdownMenu = null;
        this._isDropdownOpen = false;
        // True from a session row's click until its activation ends (_activateSession): one at a time.
        this._isActivationInFlight = false;
        // Both limiters are kept across enable() and disable(), so a failure that repeats on every enable (every
        // unlock and blank) is still logged at most once per 10 minutes. The extension's own failures (a teardown
        // step that threw) leave it broken: errors. The clients' (StartUnit refused, a call timed out, a payload they
        // could not read) heal by themselves: warnings.
        const nowUsec = () => GLib.get_monotonic_time();
        this._errorLog = new RateLimitedLogger({nowUsec, write: line => console.error(line)});
        this._clientLog = new RateLimitedLogger({nowUsec, write: line => console.warn(line)});
        // Kept across enable() and disable() as well, the same way: 'HH:MM' of the last snapshot with data, saved from
        // each client as teardown destroys it and seeded into the next. A client lives for one enable, so without it
        // the surfaces would say a bare "no data" after an unlock with the service down, rather than "no data since".
        this._lastGoodClockLabel = null;
        // Kept the same way: the cockpit's layout the layer was drawn from (lib/cockpitWiring.js cockpitLayoutToKeep),
        // seeded into the next cockpit client, so after an unlock or a blank the cockpit is drawn at once.
        this._lastCockpitLayout = null;
        // Kept the same way: whether the last enable drew no checks queue, the sampler having said there is none, so
        // the next draws none either until the sampler answers otherwise, and an unlock does not make the tile come
        // and go.
        this._isChecksAbsentKept = false;
        // Kept the same way: whether the journal line for a cockpit held back by its work area was written since
        // that began, so it is written once, and not again at each unlock or blank while it lasts.
        this._isCockpitHeldBackLineWritten = false;
        // Kept the same way, beside the layout and dropped with it: the count of columns the Sessions tile holds,
        // null before the first decision made with the sessions known (the composition then draws one column). It is
        // the one input of the composition that follows the sessions, so it changes only at a moment
        // (lib/keptCockpitComposition.js SessionsColumnCountMoment), and an unlock draws the composition it had.
        this._heldSessionsColumnCount = null;
        // Kept the same way: how many times that count was decided, and at which moment last. The count only
        // grows, so a check reads it before and after a step. _decideHeldSessionsColumnCount alone writes it.
        this._sessionsColumnCountDecisions = NO_SESSIONS_COLUMN_COUNT_DECISION;
        // Kept the same way: the monitor's agents track, five minutes of sessions working and blocked, a slot per
        // Sample (lib/agentsTrack.js). Plain data in the shell's memory, never written anywhere: each teardown holds it
        // (holdAcrossDisable), and the next enable's first state counts the time between, from the Samples' real time
        // as the sampler counts a suspend, as empty slots, so a short lock leaves a hole in the track rather than
        // emptying it.
        this._agentsRecorder = new AgentsTrackRecorder();
        // The pulse client's history listener that tells the recorder what the histories did.
        this._agentsHistoryListenerId = null;
    }

    /**
     * Creates the clients, holding the detail watch and the cockpit's watch only while a card that needs them can be
     * seen; makes the measurer of the cockpit's text (_newLengthsMeasurer); puts the indicator just left of the system
     * menu, telling the layer's plates whenever what is lit changes; puts
     * the v2 card on the desktop, keeps it placed and freezes it while a window covers it; follows the cockpit, drawing
     * its layer at once from the layout the last enable kept; then starts the clients, which ask systemd for their
     * services and follow them on the bus, all after enable() returns.
     *
     * @returns {void}
     * @throws {Error} Whatever a synchronous step threw, after tearing down everything built so far; never what the
     *     cockpit's layer threw while being built or placed (the v2 card is drawn top right instead).
     */
    enable() {
        // GNOME never enables twice without disabling in between; if it ever did, replace rather than duplicate.
        this._tearDown();
        try {
            this._client = new PulseClient({errorLog: this._clientLog, lastGoodClockLabel: this._lastGoodClockLabel});
            this._cockpitClient = new CockpitClient({errorLog: this._clientLog, cachedLayout: this._lastCockpitLayout});
            // Held from here to disable, seen or not, so the top bar's mark and the captions follow the cockpit while
            // it is covered; the watch alone follows what is seen (_syncCockpitWatch).
            this._cockpitClient.setSubscriptionWanted(true);
            this._checksSource = new CockpitChecksSource({
                errorLog: this._clientLog, isAbsentAtStart: this._isChecksAbsentKept,
                onPresenceChanged: () => this._onChecksPresenceChanged(),
                onChecksChanged: () => this._layer?.onChecksChanged(),
            });
            this._followOverviewWithDetailWatch();
            this._followHistoriesForAgentsTrack();
            this._lengthsMeasurer = this._newLengthsMeasurer();
            this._destinationOpener = new DestinationOpener({errorLog: this._errorLog});
            this._indicator = new PulseIndicator(this._client, {
                cockpitClient: this._cockpitClient, errorLog: this._errorLog,
                onSessionActivated: sessionId => this._activateSession(sessionId),
                lengthsMeasurer: this._lengthsMeasurer,
                onLitCaptionsChanged: (litCaptions, {mayFade}) => this._layer?.setLights(litCaptions, {mayFade}),
                onWaitingActivated: () => this._activateLongestWait(),
                captionTooltipLinesNow: caption => this._captionTooltipLinesNow(caption),
                litCaptionDestinationNow: caption => this._litCaptionDestinationNow(caption),
                onDestinationActivated: destination => this._destinationOpener?.open(destination),
            });
            Main.panel.addToStatusArea(this.uuid, this._indicator, systemMenuPanelIndex(), PANEL_BOX);
            this._followDropdown();
            this._addCard();
            this._followCardCover();
            this._client.start();
            this._followCockpit();
            this._cockpitClient.start();
        } catch (error) {
            this._tearDown();
            throw error;
        }
    }

    /**
     * Disconnects every signal, then destroys the layer, the card, the indicator, the measurer and the clients, each
     * step guarded. Safe at any point, and twice.
     *
     * @returns {void}
     */
    disable() {
        this._tearDown();
    }

    /**
     * Makes the one measurer of the cockpit's text (cockpitLengthsMeasurer.js), under the extension's own anchor
     * (_newLengthsAnchor), against the composition's default sizes and the Sessions tile's default lengths, with St
     * handed in. It reads nothing now: its first read is the first reader's asking (the layer's decision once a
     * layout is to be drawn, or the dropdown's Sessions tile, built when the cockpit first answers), so an install
     * with no cockpit service never reads. A measureAgain is read at once while a reader shows (a layout to draw,
     * or the dropdown's menu open), and so is a theme `changed` while the menu is open; while the layer's decision
     * is the only reader, a theme `changed` is read once before the next frame however many came
     * (_queueLengthsRead), so the stylesheets other extensions load at an unlock cost one read. Either way
     * _onCockpitLengthsChanged is called when what it gives has changed. With no reader showing, it is read at the
     * next reader's asking. Making the anchor and the measurer is all
     * that is guarded: either that throws is one journal line and null, the cockpit and the dropdown then draw at the
     * defaults, and enable() goes on.
     *
     * @returns {CockpitLengthsMeasurer|null} The measurer, or null where it could not be made.
     */
    _newLengthsMeasurer() {
        try {
            this._lengthsAnchor = this._newLengthsAnchor();
            return new CockpitLengthsMeasurer({
                St, parentActor: this._lengthsAnchor, themeContext: St.ThemeContext.get_for_stage(global.stage),
                defaultSheet: DEFAULT_COCKPIT_SIZES, defaultSessionsLengths: DEFAULT_SESSIONS_TILE_LENGTHS,
                onLengthsChanged: () => this._onCockpitLengthsChanged(),
                frameReads: {
                    readerNames: [COCKPIT_LAYER_READER_NAME],
                    queue: readStep => this._queueLengthsRead(readStep),
                    remove: laterId => global.compositor.get_laters().remove(laterId),
                },
            });
        } catch (error) {
            this._logLengthsFailure(error, LENGTHS_MEASURER_FAILURE_CONSEQUENCE);
            return null;
        }
    }

    /**
     * Queues the measurer's read of a theme change to run once before the next frame, as the cover check and the
     * placement are queued: one later, which never repeats. The measurer queues none while one is queued, and
     * removes it when it is destroyed (teardown) or reads at once in its place. A read that throws there is one
     * journal line, as a read again that throws at a monitors change is, and the lengths stay as last read.
     *
     * @param {function(): void} readStep - The measurer's read.
     * @returns {number} The later's id, which the measurer hands back to remove it.
     */
    _queueLengthsRead(readStep) {
        return global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            try {
                readStep();
            } catch (error) {
                this._logLengthsFailure(error, LENGTHS_REMEASURE_FAILURE_CONSEQUENCE);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Makes the anchor the measurer builds its hidden labels under: an actor of LENGTHS_ANCHOR_SIZE_PX a side in the
     * Shell's uiGroup, mapped, so that Clutter gives it the scale of the monitor it lies on, and never painted
     * (wholly transparent) nor taking the pointer. The decision keeps it on the cockpit monitor
     * (_placeLengthsAnchor), so the text is measured at that monitor's scale, where under the uiGroup itself, which
     * lies on every monitor, it was measured at the highest scale of any. A change of the anchor's scale (it moved to
     * a monitor of another scale, or its monitor's scale changed) measures again. Until a layout is known it stays
     * where it is made, at the stage's origin. Destroyed by anything but teardown (the shell's own end destroys
     * the uiGroup under an enabled extension), it is forgotten, so nothing places a destroyed actor. An anchor whose
     * signals cannot be connected is destroyed before the failure reaches the caller: it is not held yet, so
     * teardown would not find it on the stage.
     *
     * @returns {St.Widget} The anchor, on the stage.
     * @throws {Error} What making it or connecting its signals threw, with no anchor left on the stage.
     */
    _newLengthsAnchor() {
        const lengthsAnchor = new St.Widget({
            width: LENGTHS_ANCHOR_SIZE_PX, height: LENGTHS_ANCHOR_SIZE_PX, opacity: 0, reactive: false,
        });
        Main.uiGroup.add_child(lengthsAnchor);
        try {
            lengthsAnchor.connectObject(
                'resource-scale-changed', () => this._measureLengthsAgain(),
                'destroy', () => this._onLengthsAnchorDestroyed(lengthsAnchor),
                this);
        } catch (error) {
            lengthsAnchor.destroy();
            throw error;
        }
        return lengthsAnchor;
    }

    /**
     * The measurer's anchor was destroyed: it is forgotten if it is still the one held (teardown has let go of it
     * before it destroys it). The measurer follows its parent's destroy itself, and stops.
     *
     * @param {St.Widget} lengthsAnchor - The anchor destroyed.
     * @returns {void}
     */
    _onLengthsAnchorDestroyed(lengthsAnchor) {
        if (this._lengthsAnchor === lengthsAnchor)
            this._lengthsAnchor = null;
    }

    /**
     * Puts the measurer's anchor on a monitor, at its origin: the cockpit monitor, as each decision chooses it.
     * Nothing without an anchor, or a monitor of that index.
     *
     * @param {number} monitorIndex - The cockpit monitor.
     * @returns {void}
     */
    _placeLengthsAnchor(monitorIndex) {
        const monitor = Main.layoutManager.monitors[monitorIndex];
        if (monitor !== undefined)
            this._lengthsAnchor?.set_position(monitor.x, monitor.y);
    }

    /**
     * The measurer's lengths changed: the indicator lays its Sessions tile out again if its menu is open, and the
     * cockpit is placed again before the next frame, which composes it with the new lengths (it never throws into the
     * theme's signal handler: it only queues). Nothing once the indicator is gone.
     *
     * @returns {void}
     */
    _onCockpitLengthsChanged() {
        this._indicator?.onLengthsChanged();
        this._queueCardPlacement();
    }

    /**
     * Writes the one journal line for a failure to measure the cockpit's text, rate-limited by its template key.
     *
     * @param {*} error - What the measurer threw.
     * @param {string} consequence - What the failure leaves, in the line's words.
     * @returns {void}
     */
    _logLengthsFailure(error, consequence) {
        const errorText = describeErrorWithStack(error);
        this._errorLog.log(`${LENGTHS_MEASURER_FAILURE_LOG_KEY}, ${consequence}: ${errorText}`,
            LENGTHS_MEASURER_FAILURE_LOG_KEY);
    }

    /**
     * One read of the cockpit's lengths, for one placement of a layout: the sizes the composition is computed with
     * and every length a tile or a plate is then handed, all from the measurer's one stored read. Records that a
     * layout is to be drawn; first tells the measurer the layout's groups where they changed (it measures their
     * plates' legends), and whether the layer's decision reads it now (_syncLayerReader). While it does not and a
     * layer is shown (every part covered, or under the overview), the same groups take the last read as it stands,
     * read or not (lastReadLengths), so a stale read stays stale for the return from wholly unseen. With no measurer,
     * or where a read throws (one journal line), the lengths are the defaults.
     *
     * @param {Array<object>} groups - The layout's groups.
     * @returns {import('./lib/cockpitLayerParts.js').CockpitLengths} The read.
     */
    _cockpitLengthsFor(groups) {
        this._isCockpitLayoutToDraw = true;
        const lengthsMeasurer = this._lengthsMeasurer;
        if (lengthsMeasurer === null)
            return DEFAULT_COCKPIT_LENGTHS;
        const areGroupsMeasured = groups === this._measuredGroups || isSameAsJson(groups, this._measuredGroups);
        // The measurer reads St when it is told new groups while a reader shows, and at a getter's asking.
        try {
            if (!areGroupsMeasured)
                lengthsMeasurer.setGroups(groups);
            this._measuredGroups = groups;
            this._syncLayerReader();
            const isLastReadTaken = areGroupsMeasured && this._layer !== null && !this._isLayerReaderShowing;
            const lastReadLengths = isLastReadTaken ? lengthsMeasurer.lastReadLengths() : null;
            if (lastReadLengths !== null)
                return lastReadLengths;
            return {
                sheet: lengthsMeasurer.sheet, plateLegendWidthsPx: lengthsMeasurer.plateLegendWidthsPx,
                sessionsLengths: lengthsMeasurer.sessionsLengths, textWidthsPx: lengthsMeasurer.textWidthsPx,
                lineBoxesPx: lengthsMeasurer.lineBoxesPx, countSlotWidthPx: lengthsMeasurer.countSlotWidthPx,
            };
        } catch (error) {
            this._logLengthsFailure(error, LENGTHS_READ_FAILURE_CONSEQUENCE);
            return DEFAULT_COCKPIT_LENGTHS;
        }
    }

    /**
     * Releases the watches while the overview is showing. The detail watch makes the service scan apps at the watched
     * cadence, which feeds only the cards' app lines, and the overview hides the cards (it hides the window group they
     * live in). 'showing' comes as the overview starts to open and 'hidden' once it has fully closed, so the watches
     * are released for the whole time the cards cannot be seen; enabled while the overview is already open (or
     * closing), the clients start without them.
     *
     * @returns {void}
     */
    _followOverviewWithDetailWatch() {
        Main.overview.connectObject(
            'showing', () => this._onOverviewVisibilityChanged(true),
            'hidden', () => this._onOverviewHidden(),
            this);
        this._onOverviewVisibilityChanged(Main.overview.visible);
    }

    /**
     * Follows the indicator's menu opening and closing: the dropdown shows the apps line like the desktop card, so
     * it wants the detail watch while open, and the cockpit's watch for its Sessions tile (the subscription is held
     * whatever is seen).
     * Disconnected in _tearDown.
     *
     * @returns {void}
     */
    _followDropdown() {
        this._dropdownMenu = this._indicator.menu;
        this._dropdownMenu.connectObject(
            'open-state-changed', (_menu, isOpen) => this._onDropdownOpenStateChanged(isOpen),
            this);
    }

    /**
     * Records whether the dropdown is open, and updates both watches.
     *
     * @param {boolean} isOpen - True once the menu is open, false once it is closed.
     * @returns {void}
     */
    _onDropdownOpenStateChanged(isOpen) {
        this._isDropdownOpen = isOpen;
        this._syncDetailWatch();
        this._syncCockpitWatch();
    }

    /**
     * Once the overview has closed, records it and checks the cover again: windows may have been closed, moved or
     * minimized from the overview.
     *
     * @returns {void}
     */
    _onOverviewHidden() {
        this._onOverviewVisibilityChanged(false);
        this._syncCardCover();
    }

    /**
     * Records whether the overview is showing, and updates both watches. As it shows, the cockpit is wholly unseen
     * from then on, which the next cover check after it closes asks about (_noteCockpitSeen); its closing is recorded
     * by that check alone.
     *
     * @param {boolean} isOverviewVisible - True while the overview is showing or opening.
     * @returns {void}
     */
    _onOverviewVisibilityChanged(isOverviewVisible) {
        this._isOverviewVisible = isOverviewVisible;
        if (isOverviewVisible)
            this._lastCockpitSeen = {...this._lastCockpitSeen, isOverviewVisible: true};
        this._syncDetailWatch();
        this._syncCockpitWatch();
    }

    /**
     * Which surfaces the last cover check left seen (lib/cockpitWiring.js cockpitSurfacesSeen): a part of the cockpit,
     * a tile or a caption plate, and a card that draws the sampler's snapshot.
     *
     * @returns {{isAnyCockpitPartSeen: boolean, isSnapshotCardVisible: boolean}} The two answers.
     */
    _surfacesSeen() {
        return cockpitSurfacesSeen({isCockpitLayerShown: this._layer !== null, visiblePartIds: this._visiblePartIds});
    }

    /**
     * Tells the pulse client whether a detail watch is wanted (lib/wiring.js isDetailWatchWanted), from whether a card
     * that draws the sampler's snapshot can be seen, whether the overview is showing and whether the dropdown is open,
     * if there is a client. The client sends only a change.
     *
     * @returns {void}
     */
    _syncDetailWatch() {
        const {isSnapshotCardVisible} = this._surfacesSeen();
        const isWanted = isDetailWatchWanted({
            isCardVisible: isSnapshotCardVisible,
            isDropdownOpen: this._isDropdownOpen,
            isOverviewVisible: this._isOverviewVisible,
        });
        this._client?.setDetailWatchWanted(isWanted);
    }

    /**
     * Records whether something of the cockpit is seen (lib/cockpitInteraction.js isCockpitWatchWanted): a part of it,
     * a tile or a caption plate, outside the overview, or the dropdown open. Tells the cockpit client whether its watch
     * is wanted, the same answer, and the layer, whose pacing holds what the service sends while nothing is seen. Kept
     * for the frozen repaint. The client sends only a change; the Changed subscription is held whatever this says
     * (enable).
     *
     * @returns {void}
     */
    _syncCockpitWatch() {
        const {isAnyCockpitPartSeen} = this._surfacesSeen();
        const isSeen = isCockpitWatchWanted({
            isAnyCockpitPartSeen,
            isDropdownOpen: this._isDropdownOpen,
            isOverviewVisible: this._isOverviewVisible,
        });
        this._isCockpitSeen = isSeen;
        this._cockpitClient?.setWatchWanted(isSeen);
        this._layer?.setSeen(isSeen);
        this._checksSource?.setWatchWanted(isChecksWatchWanted({
            visiblePartIds: this._visiblePartIds, checksPartIds: this._layer?.checksPartIds ?? [],
            isOverviewVisible: this._isOverviewVisible,
        }));
        this._syncLayerReader();
    }

    /**
     * Creates the v2 card, puts it top right (_putCardTopRight: in the background group, above the wallpaper, below
     * every window; a new wallpaper actor goes to the bottom of that group, so the card stays above it), places it, and
     * places the cards again whenever the monitors change, the shell finishes starting up (its panels are then in the
     * work area, and the layer, which is not added before, is decided), a work area changes (a panel or dock strut)
     * or the v2 card's own width changes while it is top right, each just before the next frame
     * (_queueCardPlacement).
     *
     * @returns {void}
     */
    _addCard() {
        this._card = new PulseCard(this._client);
        Main.layoutManager.connectObject(
            'monitors-changed', () => this._onMonitorsChanged(),
            'startup-complete', () => this._onShellStartupComplete(),
            this);
        global.display.connectObject('workareas-changed', () => this._queueCardPlacement(), this);
        this._putCardTopRight();
        this._placeCard();
    }

    /**
     * The shell has finished starting up: the cards are placed once its panels are in the work area, which decides
     * the layer the startup held back. The shell queued the later that puts them there just before it said so, and
     * the placement queued here runs in the same batch, before it (PLACEMENTS_OWED_AFTER_STARTUP), so that one only
     * hands on to the next frame's (_placeCardsAgain). Until the last owed has run the cockpit still counts as
     * starting up (_cockpitLayerChangeNow), so nothing is decided, and no journal line written, on the work area
     * without its panels.
     *
     * @returns {void}
     */
    _onShellStartupComplete() {
        this._placementsOwedAfterStartup = PLACEMENTS_OWED_AFTER_STARTUP;
        this._queueCardPlacement();
    }

    /**
     * Puts the v2 card back where it is drawn with no cockpit: out of any parent (it has none while a layer is
     * shown; this is for a failure that left it one), in the background group, its width followed again so a change
     * of it re-places the card. Nothing sizes the card, so it is its natural size there.
     *
     * @returns {void}
     */
    _putCardTopRight() {
        this._card.get_parent()?.remove_child(this._card);
        Main.layoutManager._backgroundGroup.add_child(this._card);
        this._followCardWidth();
    }

    /**
     * Follows the v2 card's width while it sits top right, where its left edge depends on it. It is drawn nowhere
     * while a layer is shown, so _addCockpitLayer disconnects this.
     *
     * @returns {void}
     */
    _followCardWidth() {
        this._card.connectObject('notify::width', () => this._queueCardPlacement(), this);
    }

    /**
     * The monitors changed: DisplayConfig's answer describes the old ones, so it is forgotten, with the mark that it
     * was asked for; the cockpit's text is measured again, since a monitor of another scale changes no theme yet can
     * change a length (the measurer tells the extension only when something changed; a read that throws is one
     * journal line, _measureLengthsAgain); and the cards are placed before the next frame, whatever the read did. That
     * placement decides the layer again, which asks DisplayConfig about the new monitors whenever the client holds a
     * layout, a layer shown or not (until it answers, the monitor rule falls back).
     *
     * @returns {void}
     */
    _onMonitorsChanged() {
        this._displayConfigState = null;
        this._isDisplayConfigAsked = false;
        this._measureLengthsAgain();
        this._queueCardPlacement();
    }

    /**
     * Asks the measurer to read the cockpit's text again: at once while a reader shows (a layout to draw, or the
     * dropdown's menu open), else at its next reader's asking. A read builds hidden labels, and an St call there may
     * throw: that is one journal line, and the cockpit and the dropdown keep the lengths last read, so the monitors'
     * handler goes on to place the cards. Nothing without a measurer.
     *
     * @returns {void}
     */
    _measureLengthsAgain() {
        try {
            this._lengthsMeasurer?.measureAgain();
        } catch (error) {
            this._logLengthsFailure(error, LENGTHS_REMEASURE_FAILURE_CONSEQUENCE);
        }
    }

    /**
     * Places what is drawn, and checks whether a window covers it there: the v2 card top right of the primary monitor's
     * work area while no cockpit layer is shown, else the layer on the cockpit monitor (the v2 card is drawn nowhere
     * then).
     *
     * @returns {void}
     */
    _placeCard() {
        if (this._layer === null)
            this._card?.placeOnPrimaryMonitor();
        else
            this._placeCockpitLayer();
        this._syncCardCover();
    }

    /**
     * Places the layer by its layout's composition on the cockpit monitor (_cockpitPlacement: the kept composition,
     * with the one read of the lengths it was computed with, which the layer hands its tiles and plates). With no
     * monitor at all there is no composition, and the layer stays where it is until the monitors come back; nor is it
     * placed by a composition that draws nothing, which the decision answers by removing it.
     *
     * @returns {void}
     */
    _placeCockpitLayer() {
        const {monitorIndex, composition, lengths} = this._cockpitPlacement(this._layer.layout);
        if (composition === null || !composition.isDrawn)
            return;
        this._layer.placeComposition(monitorIndex, composition, lengths);
    }

    /**
     * Keeps the cards frozen, and the watches released, while windows cover them (_syncCardCover).
     * - The window-manager and display signals come in bursts (a restack can come several times in one frame), so each
     *   queues one coalesced check before the next frame (_queueCardCoverCheck): every restack (a window raised,
     *   opened or closed), a window created or leaving a monitor (ding's DESKTOP window coming or going, which decides
     *   whether the cockpit takes the pointer), a monitor entering or leaving fullscreen, a minimize, an unminimize, a
     *   maximize, unmaximize or tile (size-changed), the end of a drag (grab-op-end), a workspace switch, and "show
     *   desktop" (Super+D) being toggled, which hides windows without minimizing them.
     * - While a card is covered, each window over it is followed too (any of them can open part of it, whether it
     *   covers the card alone or with others): a move or a resize of it (even from the keyboard, which no other
     *   signal reports) or its being sent to another workspace queues the same check, and its closing drops it and
     *   queues the check (_followCoveringWindows).
     * - Every history update (a Sample that appends to the histories, about every 2 s, a state, or no data) is a tick
     *   (_onCardCoverTick, a client history listener). While a card is visible each tick checks at once, with no
     *   later: it comes at most once a tick, and a later would schedule a frame each time. While every card is covered
     *   only every COVER_BACKSTOP_TICKS-th tick checks, as a backstop, and every tick asks whether a frozen repaint is
     *   due. With the service silent no tick comes, so the fallback timeout checks instead (_syncCoverFallbackTimer).
     * - The placement (_placeCard, which already checked once in _addCard) and the overview closing (_onOverviewHidden)
     *   check at once too.
     *
     * @returns {void}
     */
    _followCardCover() {
        const queueCardCoverCheck = () => this._queueCardCoverCheck();
        global.display.connectObject(
            'restacked', queueCardCoverCheck,
            'window-created', queueCardCoverCheck,
            'window-left-monitor', queueCardCoverCheck,
            'in-fullscreen-changed', queueCardCoverCheck,
            'grab-op-end', queueCardCoverCheck,
            this);
        global.window_manager.connectObject(
            'minimize', queueCardCoverCheck,
            'unminimize', queueCardCoverCheck,
            'size-changed', queueCardCoverCheck,
            'switch-workspace', queueCardCoverCheck,
            this);
        global.workspace_manager.connectObject('showing-desktop-changed', queueCardCoverCheck, this);
        this._cardCoverListenerId = this._client.addHistoryListener(() => this._onCardCoverTick());
    }

    /**
     * One tick of the client (a history notification: a Sample that appended to the histories, a state, or no data):
     * counts it, checks the cover at once when the backstop says so (lib/visibility.js isCoverBackstopDue: every tick
     * while a card is visible, every COVER_BACKSTOP_TICKS-th while all are covered), which also starts or removes the
     * fallback timeout, or else only starts or removes it, as the service's liveness says, so it is asked once a tick;
     * then, whether or not it checked, repaints each covered card whose frozen repaint is due, so the repaint keeps to
     * FROZEN_REPAINT_INTERVAL_SECONDS rather than to the backstop; and last hands the cockpit's layer its Sample (it
     * draws the sources a Changed left pending and pulls its suspect sources). No later, so a tick schedules no frame
     * of its own. The client logs a listener that throws.
     *
     * @returns {void}
     */
    _onCardCoverTick() {
        this._ticksSinceCoverCheck += 1;
        const isCovered = !this._isAnyPartVisible;
        if (isCoverBackstopDue({isCovered, ticksSinceCoverCheck: this._ticksSinceCoverCheck}))
            this._syncCardCover();
        else
            this._syncCoverFallbackTimer();
        this._checksSource?.onSample();
        this._repaintFrozenCardsIfDue();
        this._layer?.onSampleTick();
    }

    /**
     * Checks the cover before the next frame, once however many window-manager, display and covering-window signals
     * come before then (a restack can come several times in one frame, a dragged window moves on every one), in a
     * BEFORE_REDRAW later as _queueCardPlacement does. The later forgets its id first, so a failure cannot leave the
     * check marked pending for good; it never throws out of its callback, which runs inside the compositor's frame (a
     * failure is logged, rate-limited); and it returns GLib.SOURCE_REMOVE on every path.
     *
     * @returns {void}
     */
    _queueCardCoverCheck() {
        if (this._cardCoverCheckLaterId !== null)
            return;
        this._cardCoverCheckLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._cardCoverCheckLaterId = null;
            try {
                this._syncCardCover();
            } catch (error) {
                const errorText = describeErrorWithStack(error);
                this._errorLog.log(`could not check the cover: ${errorText}`);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Removes a pending cover check, if any.
     *
     * @returns {void}
     */
    _cancelCardCoverCheck() {
        if (this._cardCoverCheckLaterId === null)
            return;
        const laterId = this._cardCoverCheckLaterId;
        this._cardCoverCheckLaterId = null;
        global.compositor.get_laters().remove(laterId);
    }

    /**
     * Freezes each drawn part a window covers, a tile or a caption plate alike, and unfreezes each one none does (a
     * revealed part draws the latest at once), and stamps each new freeze's paint, which the frozen repaint counts from
     * (lib/visibility.js frozenPaintStamps); records whether any card can be seen, and which; restarts the backstop's
     * count; lets the cockpit's cards take the pointer only while no DESKTOP window shows on their monitor; starts or
     * removes the fallback timeout; updates both watches, wanted only while a card that needs them can be seen; and
     * only then follows the windows that cover a card, so a failure connecting or disconnecting one can never skip a
     * freeze, a reveal, or a watch a revealed card needs. The cockpit's watch is updated, and the layer told whether it
     * is seen, after the freezes and before the reveals: what the layer held while nothing was seen is then drawn into
     * cards still frozen, which only record it, and each revealed card renders once, from the latest. Does nothing
     * without a card.
     *
     * Before any of that, a check that finds the cockpit back from being wholly unseen (_noteCockpitSeen) first has
     * the measurer read a change of text size made while nothing was seen (_readLengthsAgainAtReturn); the return is
     * then a moment the count of the Sessions tile's columns may change at: it is decided once. Where the lengths
     * moved or the count changed, the layer is placed by the new composition and the cover read again for the new
     * rectangles (_placeAgainAtReturnAndReadCover), in this same check, so the parts are revealed where they now
     * stand and at the sizes they are drawn at. That second read decides nothing, and where it finds every part
     * covered (the new placement moved them under the windows) it records nothing either: the return stands, so a
     * part seen at the next check is not a second return, and only an ordinary check that finds the cockpit wholly
     * unseen starts a new one.
     *
     * @returns {void}
     */
    _syncCardCover() {
        if (this._card === null)
            return;
        let cardCover = this._readCardCover();
        const isReturnFromWhollyUnseen = this._noteCockpitSeen(cardCover.visibleCardIds);
        if (isReturnFromWhollyUnseen) {
            const isLengthsChangeTold = this._readLengthsAgainAtReturn(cardCover.visibleCardIds);
            const isColumnCountChanged =
                this._decideColumnCountOfShownLayer(SessionsColumnCountMoment.RETURN_FROM_WHOLLY_UNSEEN);
            if (isLengthsChangeTold || isColumnCountChanged)
                cardCover = this._placeAgainAtReturnAndReadCover();
        }
        const {isCovered, coveredCardIds, visibleCardIds, coveringWindows, isCockpitInteractive} = cardCover;
        this._ticksSinceCoverCheck = 0;
        this._frozenPaintedAtUsecByPartId = frozenPaintStamps({
            stampsByCardId: this._frozenPaintedAtUsecByPartId, coveredCardIds, nowUsec: GLib.get_monotonic_time(),
        });
        for (const partId of coveredCardIds)
            this._setPartFrozen(partId, true);
        this._isAnyPartVisible = !isCovered;
        this._visiblePartIds = visibleCardIds;
        this._syncCockpitWatch();
        for (const partId of visibleCardIds)
            this._setPartFrozen(partId, false);
        this._layer?.setInteractive(isCockpitInteractive);
        this._syncCoverFallbackTimer();
        this._syncDetailWatch();
        this._followCoveringWindows(coveringWindows);
    }

    /**
     * Records what a cover check knows of the cockpit (whether a layer is shown, which of its parts are visible, and
     * the overview), and says whether the cockpit has come back from being wholly unseen since the last record
     * (lib/cockpitWiring.js cockpitReturnsFromWhollyUnseen): a part found visible where none was, or the overview
     * closed over a visible one. The ids are every part's, the caption plates' with the tiles', so a plate seen
     * alone where nothing was is a return.
     *
     * @param {string[]} visiblePartIds - The layer's parts the check found visible.
     * @returns {boolean} True at a return from wholly unseen.
     */
    _noteCockpitSeen(visiblePartIds) {
        const cockpitSeen = {
            isCockpitLayerShown: this._layer !== null, visiblePartIds, isOverviewVisible: this._isOverviewVisible,
        };
        const isReturn = cockpitReturnsFromWhollyUnseen({before: this._lastCockpitSeen, now: cockpitSeen});
        this._lastCockpitSeen = cockpitSeen;
        return isReturn;
    }

    /**
     * After the lengths moved or the count of the Sessions tile's columns changed at a return from wholly unseen:
     * places the layer by the new composition, inside the placement's own guard (a placement that throws falls back
     * to the v2 card top right, as at any other time), then reads the cover again, for the rectangles as they now
     * are, and records it unless it finds every part covered. Then the new placement alone moved the parts under the
     * windows, in the check that found the return, and recording it would make the next part seen a second return
     * the user never made: the return's own record stands instead, and the check still freezes what is covered.
     * This second read never decides the count.
     *
     * @returns {object} The cover (_readCardCover) of what is drawn now.
     */
    _placeAgainAtReturnAndReadCover() {
        try {
            this._placeCockpitLayer();
        } catch (error) {
            this._fallBackToTopRightCard(error);
            this._card.placeOnPrimaryMonitor();
        }
        const cardCover = this._readCardCover();
        const isFoundWhollyUnseen = cardCover.visibleCardIds.length === 0;
        if (!isFoundWhollyUnseen)
            this._noteCockpitSeen(cardCover.visibleCardIds);
        return cardCover;
    }

    /**
     * Freezes or unfreezes one drawn part: the v2 card top right with no layer (checked under the system card's id),
     * else the layer's tile or caption plate, by its own id alone (cockpitLayer.js setPartFrozen).
     *
     * @param {string} partId - The part's id: a card id, or a plate id.
     * @param {boolean} isFrozen - True while covered.
     * @returns {void}
     */
    _setPartFrozen(partId, isFrozen) {
        if (this._layer === null)
            this._card.setFrozen(isFrozen);
        else
            this._layer.setPartFrozen(partId, isFrozen);
    }

    /**
     * Starts the fallback timeout, which checks the cards every COVER_FALLBACK_INTERVAL_SECONDS while all are covered
     * and the service is silent, or removes it once a card is revealed or the service is live again (lib/visibility.js
     * coverFallbackTimerChange). Asked on each cover check (the cover may have changed) and on each tick (the
     * liveness may have: the stall watchdog's no data starts it, the next Sample removes it).
     *
     * @returns {void}
     */
    _syncCoverFallbackTimer() {
        const timerChange = coverFallbackTimerChange({
            isCovered: !this._isAnyPartVisible,
            isServiceLive: this._client?.isLive === true,
            isTimerRunning: this._coverFallbackSourceId !== null,
        });
        if (timerChange === CoverFallbackTimerChange.START) {
            const onFallbackTimeout = () => this._onCoverFallbackTimeout();
            this._coverFallbackSourceId =
                GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, COVER_FALLBACK_INTERVAL_SECONDS, onFallbackTimeout);
        } else if (timerChange === CoverFallbackTimerChange.STOP) {
            this._removeCoverFallbackTimer();
        }
    }

    /**
     * The fallback timeout: checks the cover at once, with no later, then repaints each card still covered whose frozen
     * repaint is due (_repaintFrozenCardsIfDue). A reveal removes this very source from inside it
     * (_syncCoverFallbackTimer), which GLib allows; the value returned after that is ignored, and the id is already
     * forgotten, so nothing removes the source again. It never throws out of the callback, which would end the source
     * behind the id the extension keeps; a failure is logged, rate-limited.
     *
     * @returns {boolean} GLib.SOURCE_CONTINUE, always.
     */
    _onCoverFallbackTimeout() {
        try {
            this._syncCardCover();
            this._repaintFrozenCardsIfDue();
        } catch (error) {
            const errorText = describeErrorWithStack(error);
            this._errorLog.log(`could not check the cover: ${errorText}`);
        }
        return GLib.SOURCE_CONTINUE;
    }

    /**
     * Repaints, dimmed, each covered part whose frozen repaint is due (lib/cockpitWiring.js frozenCardsDueRepaint:
     * FROZEN_REPAINT_INTERVAL_SECONDS since its last paint; a card that draws cockpit sources only while something of
     * the cockpit is seen), so a card misjudged as covered updates, dimmed, rather than showing stale
     * numbers. Asked on every tick and by the fallback timeout. Only covered cards hold a stamp: a revealed card is
     * left alone, the reveal repainted it at once. Does nothing without a card.
     *
     * @returns {void}
     */
    _repaintFrozenCardsIfDue() {
        if (this._card === null)
            return;
        const nowUsec = GLib.get_monotonic_time();
        const duePartIds = frozenCardsDueRepaint({
            frozenPaintedAtUsecByCardId: this._frozenPaintedAtUsecByPartId,
            nowUsec,
            isCockpitSeen: this._isCockpitSeen,
        });
        for (const partId of duePartIds) {
            this._frozenPaintedAtUsecByPartId[partId] = nowUsec;
            this._repaintFrozenPart(partId);
        }
    }

    /**
     * Repaints one frozen part, dimmed: with no layer the v2 card top right, given the client's latest snapshot here
     * because the client tells a covered card none while the detail watch is released (unless the dropdown is open);
     * else the layer's tile or caption plate, which the layer draws from what the clients hold, a plate from what is
     * lit.
     *
     * @param {string} partId - The part's id: a card id, or a plate id.
     * @returns {void}
     */
    _repaintFrozenPart(partId) {
        if (this._layer !== null) {
            this._layer.repaintFrozenPart(partId);
            return;
        }
        const client = this._client;
        this._card.update(client.latestSnapshot, client.lastGoodClockLabel);
        this._card.repaintFrozen();
    }

    /**
     * Removes the fallback timeout, if it runs. The id is forgotten first, so a removal from inside its own callback
     * leaves nothing to remove again.
     *
     * @returns {void}
     */
    _removeCoverFallbackTimer() {
        if (this._coverFallbackSourceId === null)
            return;
        const sourceId = this._coverFallbackSourceId;
        this._coverFallbackSourceId = null;
        GLib.source_remove(sourceId);
    }

    /**
     * Reads the cover of every drawn part on its monitor, each tile and caption plate of the layer, or the v2 card
     * (lib/visibility.js cardsCover: a part is covered when its monitor is fullscreen or the windows that can cover it
     * together hide its whole rectangle), the windows over a covered part, which _followCoveringWindows follows, and
     * whether the cockpit's cards may take the pointer (lib/cockpitInteraction.js isDesktopInteractive: no DESKTOP
     * window shows on that monitor). With no monitor at all every card counts as visible, with no covering window.
     *
     * @returns {{isCovered: boolean, coveredCardIds: string[], visibleCardIds: string[],
     *     coveringWindows: Meta.Window[], isCockpitInteractive: boolean}} The cover: isCovered when every drawn card
     *     is.
     */
    _readCardCover() {
        const monitor = this._coverMonitor();
        const cards = this._drawnPartRects();
        const {metaWindows, frameRects: windowRects, desktopWindows} =
            monitor ? this._readWindowsOnMonitor(monitor) : NO_WINDOWS_ON_MONITOR;
        const {isEveryCardCovered, coveredCardIds, visibleCardIds, coveringWindowIndexes} = cardsCover({
            cards, isMonitorInFullscreen: monitor?.inFullscreen === true, windowRects,
        });
        return {
            isCovered: isEveryCardCovered,
            coveredCardIds,
            visibleCardIds,
            coveringWindows: coveringWindowIndexes.map(windowIndex => metaWindows[windowIndex]),
            isCockpitInteractive: isDesktopInteractive({windowsOnMonitor: desktopWindows}),
        };
    }

    /**
     * The monitor the drawn cards are on: the primary one for the v2 card top right, else the layer's monitor.
     *
     * @returns {object|null} The monitor (layout.js Monitor: its geometry and inFullscreen), or null for none.
     */
    _coverMonitor() {
        if (this._layer === null)
            return Main.layoutManager.primaryMonitor ?? null;
        return Main.layoutManager.monitors[this._layer.monitorIndex] ?? null;
    }

    /**
     * Each drawn part's rectangle on the stage: the layer's tiles' and caption plates', a plate under its plate id
     * (cardsCover judges any rectangle by the id it is handed), or with no layer the v2 card, under the system card's
     * id.
     *
     * @returns {Array<{cardId: string, rect: {x: number, y: number, width: number, height: number}}>} One per part.
     */
    _drawnPartRects() {
        if (this._layer === null)
            return [{cardId: COCKPIT_SYSTEM_CARD_ID, rect: this._cardRectOnStage()}];
        const plateRects = this._layer.plateRects().map(({plateId, rect}) => ({cardId: plateId, rect}));
        return [...this._layer.tileRects(), ...plateRects];
    }

    /**
     * Follows exactly the windows over a covered card now: connects to those it does not follow yet and disconnects
     * from those no longer over one (lib/visibility.js coveringWindowChanges), so a check that finds the same windows
     * connects and disconnects nothing.
     *
     * @param {Meta.Window[]} coveringWindows - The windows over a covered card now.
     * @returns {void}
     */
    _followCoveringWindows(coveringWindows) {
        const {windowsToFollow, windowsToRelease} = coveringWindowChanges({
            heldWindows: [...this._coveringWindows],
            coveringWindows,
        });
        for (const metaWindow of windowsToRelease)
            this._stopFollowingCoveringWindow(metaWindow);
        for (const metaWindow of windowsToFollow)
            this._startFollowingCoveringWindow(metaWindow);
    }

    /**
     * Follows a window over a covered card: its move and its resize (from a drag, the keyboard or the application),
     * and its being sent to another workspace (which no global signal reports when the user does not follow it), queue
     * the coalesced cover check, and its closing drops it at once (_onCoveringWindowUnmanaged).
     *
     * @param {Meta.Window} metaWindow - A window over a covered card.
     * @returns {void}
     */
    _startFollowingCoveringWindow(metaWindow) {
        const queueCardCoverCheck = () => this._queueCardCoverCheck();
        metaWindow.connectObject(
            'position-changed', queueCardCoverCheck,
            'size-changed', queueCardCoverCheck,
            'workspace-changed', queueCardCoverCheck,
            'unmanaged', () => this._onCoveringWindowUnmanaged(metaWindow),
            this);
        this._coveringWindows.add(metaWindow);
    }

    /**
     * Stops following a window: forgets it, then disconnects every handler connected to it.
     *
     * @param {Meta.Window} metaWindow - A window followed until now.
     * @returns {void}
     */
    _stopFollowingCoveringWindow(metaWindow) {
        this._coveringWindows.delete(metaWindow);
        metaWindow.disconnectObject(this);
    }

    /**
     * A covering window was closed: it is dropped at once, so no handler runs against it afterwards, and the cover is
     * checked again before the next frame (a card may now be visible).
     *
     * @param {Meta.Window} metaWindow - The window that was unmanaged.
     * @returns {void}
     */
    _onCoveringWindowUnmanaged(metaWindow) {
        this._stopFollowingCoveringWindow(metaWindow);
        this._queueCardCoverCheck();
    }

    /**
     * Stops following every covering window, for teardown. The set is emptied first, so a later enable() starts with
     * none whatever a disconnection throws, and each window is disconnected under its own guard, so one that throws is
     * logged, rate-limited, and every other window is still disconnected.
     *
     * @returns {void}
     */
    _disconnectCoveringWindows() {
        const coveringWindows = [...this._coveringWindows];
        this._coveringWindows.clear();
        for (const metaWindow of coveringWindows) {
            try {
                metaWindow.disconnectObject(this);
            } catch (error) {
                this._logTearDownFailure('disconnect from a covering window', error);
            }
        }
    }

    /**
     * The v2 card's rectangle in stage coordinates, read now: the card moves on monitor and work-area changes. It is
     * where the card is placed, from get_position() and get_size(), which give the placed position and the preferred
     * size until the next allocation, rather than get_transformed_position(), which gives the last allocation's and
     * so the old place right after a placement (and nothing useful before the first, at every enable). The card's
     * parent, the background group, sits at the stage's origin: placeOnPrimaryMonitor already places the card at
     * work-area coordinates, which are the stage's.
     *
     * @returns {{x: number, y: number, width: number, height: number}} The rectangle, in logical pixels.
     */
    _cardRectOnStage() {
        const [x, y] = this._card.get_position();
        const [width, height] = this._card.get_size();
        return {x, y, width, height};
    }

    /**
     * The windows on a monitor that the cover check reads, in one pass over the display's windows: those that can
     * cover a card, with their frame rectangles (lib/visibility.js canWindowCoverCard: normal and dialog windows, not
     * minimized, showing on their workspace, on the active workspace or on all of them, whose frame overlaps the
     * monitor; the state is checked first, so only those windows' frames are read), and the DESKTOP windows (ding's)
     * that overlap it, with whether each shows. Frame rects are in stage (logical) coordinates, as the cards' are.
     *
     * @param {{x: number, y: number, width: number, height: number}} monitor - The monitor's geometry.
     * @returns {{metaWindows: Meta.Window[], frameRects: Array<{x: number, y: number, width: number, height: number}>,
     *     desktopWindows: Array<{windowType: string, isShowing: boolean}>}} The windows that can cover a card, each
     *     one's frame rectangle at the same index, and the DESKTOP windows as lib/cockpitInteraction.js reads them.
     */
    _readWindowsOnMonitor(monitor) {
        const activeWorkspace = global.workspace_manager.get_active_workspace();
        const metaWindows = [];
        const frameRects = [];
        const desktopWindows = [];
        for (const metaWindow of global.display.list_all_windows()) {
            const windowType = metaWindow.get_window_type();
            if (windowType === Meta.WindowType.DESKTOP) {
                if (doRectsOverlap(metaWindow.get_frame_rect(), monitor))
                    desktopWindows.push(desktopWindowOf(metaWindow));
                continue;
            }
            const canCover = canWindowCoverCard({
                isNormalOrDialog: COVERING_WINDOW_TYPES.has(windowType),
                isMinimized: metaWindow.minimized,
                isShowing: metaWindow.showing_on_its_workspace(),
                isOnActiveWorkspace: metaWindow.is_on_all_workspaces() ||
                    metaWindow.get_workspace() === activeWorkspace,
            });
            const frameRect = canCover ? metaWindow.get_frame_rect() : null;
            if (frameRect !== null && doRectsOverlap(frameRect, monitor)) {
                metaWindows.push(metaWindow);
                frameRects.push(frameRect);
            }
        }
        return {metaWindows, frameRects, desktopWindows};
    }

    /**
     * Places the cards before the next frame (_placeCardsAgain): the v2 card's notify::width comes during allocation,
     * and moving an actor then leaves it needing an allocation, which Clutter warns about; a monitors or work-area
     * change comes in a burst. A BEFORE_REDRAW later places them before the next frame instead, as the shell's own
     * layout.js does, once however many calls come before then. It forgets its id first and never throws out of its
     * callback, which runs inside the compositor's frame (a failure is logged, rate-limited).
     *
     * @returns {void}
     */
    _queueCardPlacement() {
        if (this._cardPlacementLaterId !== null)
            return;
        this._cardPlacementLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._cardPlacementLaterId = null;
            try {
                this._placeCardsAgain();
            } catch (error) {
                const errorText = describeErrorWithStack(error);
                this._errorLog.log(`could not place the cards: ${errorText}`);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Places what is drawn again, as the monitors, a work area, DisplayConfig's answer or the v2 card's width changed:
     * first decides the layer again (_syncCockpitLayer), since the cockpit monitor's work area may now hold the
     * cockpit or no longer does (a dock brings it back, an undock puts the card top right), which places whatever it
     * changed. With nothing changed, a shown layer is placed again inside the build's guard
     * (_drawCockpitLayer), so a placement that throws falls back to the v2 card top right whenever it happens,
     * the cover then checked over it; with no layer the v2 card is placed top right, as it always was.
     *
     * A placement owed after the shell's startup (_onShellStartupComplete) that is not the last only queues the
     * next, for the frame after the shell has put its panels in the work area; the last decides the layer the
     * startup held back.
     *
     * @returns {void}
     */
    _placeCardsAgain() {
        if (this._placementsOwedAfterStartup > 0) {
            this._placementsOwedAfterStartup -= 1;
            if (this._placementsOwedAfterStartup > 0) {
                this._queueCardPlacement();
                return;
            }
        }
        const layerChange = this._syncCockpitLayer(false);
        if (layerChange !== CockpitLayerChange.NONE)
            return;
        if (this._layer === null)
            this._placeCard();
        else
            this._drawCockpitLayer(CockpitLayerChange.NONE);
    }

    /**
     * Removes a pending card placement, if any.
     *
     * @returns {void}
     */
    _cancelCardPlacement() {
        if (this._cardPlacementLaterId === null)
            return;
        const laterId = this._cardPlacementLaterId;
        this._cardPlacementLaterId = null;
        global.compositor.get_laters().remove(laterId);
    }

    /**
     * Follows the cockpit: makes the DisplayConfig reader the cockpit monitor's rule needs (asked once for each set of
     * monitors as the layer is decided with a layout, whether or not a layer is then drawn:
     * _askDisplayConfigForTheseMonitors), follows the cockpit client's events, and draws the layer at once when the
     * cached layout says so (a login's first enable has none, so the v2 card sits top right until the service's
     * layout comes; a layer that cannot be built from it or placed leaves the v2 card top right too, and
     * so does a cockpit monitor whose work area the cockpit's composition draws nothing on). A layer drawn here is
     * laid out before any answer of the service, with the count of the Sessions tile's columns it had; laid out
     * without the sessions, it awaits their first answer as a moment that count may change at, as any laying out
     * without them does (_decideHeldSessionsColumnCount, _decideColumnCountAtFirstSessionsAnswer).
     *
     * @returns {void}
     */
    _followCockpit() {
        this._displayConfigReader = new DisplayConfigReader({
            errorLog: this._clientLog, onStateRead: displayConfigState => this._onDisplayConfigRead(displayConfigState),
        });
        this._cockpitListenerId = this._cockpitClient.addListener(event => this._onCockpitClientEvent(event));
        this._syncCockpitLayer(false);
    }

    /**
     * A cockpit client event: a layout that could not be read (the service's configError, lib/cockpitWiring.js
     * cockpitConfigErrorLine) is one warning on the client log under its own template key, since the layer then goes
     * with no other word; then the layer follows the client's state and its layout (_syncCockpitLayer), and the
     * sessions' first answer after an enable, if one is awaited, decides the count of the Sessions tile's columns
     * (_decideColumnCountAtFirstSessionsAnswer); last the agents track's recorder takes the sessions reading
     * (_recordAgentsSessions), so nothing the recorder meets can cost the layer its event, and the layer's monitor is
     * told the sessions working now (_showAgentsWorkingCount), after the recorder its track is drawn from. The layer
     * follows the sources itself. The client logs a listener that throws.
     *
     * @param {object} event - The client's event (CockpitClientEventType).
     * @returns {void}
     */
    _onCockpitClientEvent(event) {
        const configErrorLine = cockpitConfigErrorLine(event);
        if (configErrorLine !== null)
            this._clientLog.log(configErrorLine, COCKPIT_CONFIG_ERROR_LOG_KEY);
        this._syncCockpitLayer(event.type === CockpitClientEventType.LAYOUT);
        this._decideColumnCountAtFirstSessionsAnswer();
        this._recordAgentsSessions();
        this._showAgentsWorkingCount();
    }

    /**
     * Tells the layer's monitor tile the sessions working now, for its agents track's present
     * (lib/agentsTrack.js presentWorkingCount of the sessions source the cockpit client holds while it can be read):
     * after the recorder was told the same reading, since the track is drawn from it. Nothing without a layer.
     *
     * @returns {void}
     */
    _showAgentsWorkingCount() {
        this._layer?.showAgentsWorkingCount(presentWorkingCount(cockpitClientSessionsSource(this._cockpitClient)));
    }

    /**
     * The sessions' first answer after the count was decided without them (lib/cockpitWiring.js
     * sessionsFirstAnswerStep): after an enable that drew the layer before any answer, a login whose first state
     * came before herdr was read, a layer added later while they were still not known. The count of the Sessions
     * tile's columns is decided once, as at an unlock, and where it changed the cockpit is placed again before the
     * next frame. Asked at every cockpit client event, and nothing once the answer is no longer awaited.
     *
     * @returns {void}
     */
    _decideColumnCountAtFirstSessionsAnswer() {
        if (!this._isSessionsFirstAnswerAwaited)
            return;
        const sessionCountByState = sessionCountByStateOf(cockpitClientSessionsSource(this._cockpitClient));
        const {isMoment, isFirstAnswerAwaited} = sessionsFirstAnswerStep({
            isFirstAnswerAwaited: this._isSessionsFirstAnswerAwaited, isCockpitLayerShown: this._layer !== null,
            areSessionsKnown: sessionCountByState !== null,
        });
        this._isSessionsFirstAnswerAwaited = isFirstAnswerAwaited;
        if (isMoment && this._decideColumnCountOfShownLayer(SessionsColumnCountMoment.UNLOCK))
            this._queueCardPlacement();
    }

    /**
     * Tells the agents track's recorder the sessions reading the cockpit client holds now
     * (lib/agentsTrack.js cockpitClientSessionsReading): the sessions source while the client is live and the source
     * is not stale, else no reading. Told at every client event, covered or not, since the client keeps the sessions
     * current from enable to disable. Told again unchanged, it changes nothing.
     *
     * @returns {void}
     */
    _recordAgentsSessions() {
        this._agentsRecorder.recordSessions(cockpitClientSessionsReading(this._cockpitClient));
    }

    /**
     * Tells the agents track's recorder of each history notification of the pulse client (a Sample that appended to
     * the histories, a state, no data), which is when the histories gain a slot or are replaced.
     *
     * @returns {void}
     */
    _followHistoriesForAgentsTrack() {
        this._agentsHistoryListenerId = this._client.addHistoryListener(() => this._recordAgentsHistoryChange());
    }

    /**
     * Tells the agents track's recorder what the pulse client's histories just did (pulseClient.js
     * newestHistoryChange), so its slots count as the histories' do, a suspend's gaps included.
     *
     * @returns {void}
     */
    _recordAgentsHistoryChange() {
        this._agentsRecorder.recordHistoryChange(this._client.newestHistoryChange);
    }

    /**
     * Adds, removes or rebuilds the layer as lib/cockpitWiring.js cockpitLayerChangeForComposition says
     * (_cockpitLayerChangeNow: never from the layout that failed to draw in this enable, and away from a layer when
     * that layout comes back; never where its composition draws nothing). After a removal the v2 card is
     * put back top right and the cards are placed again, unguarded, as with no cockpit; an add or a
     * rebuild does the same inside its own guard (_drawCockpitLayer). Nothing else changes nothing.
     *
     * @param {boolean} isLayoutEvent - The event is a layout event (a shown layer is rebuilt from it).
     * @returns {string} The CockpitLayerChange made: anything but NONE placed what is drawn.
     */
    _syncCockpitLayer(isLayoutEvent) {
        this._checksSource?.followLayout(this._cockpitClient.layout);
        const layerChange = this._cockpitLayerChangeNow(isLayoutEvent);
        if (layerChange === CockpitLayerChange.REMOVE) {
            this._removeCockpitLayer();
            this._placeAfterLayerChange();
        } else if (layerChange !== CockpitLayerChange.NONE) {
            this._drawCockpitLayer(layerChange);
        }
        return layerChange;
    }

    /**
     * The layout the cockpit is drawn from: the cockpit client's, without the checks queue's card where the sampler
     * says there is no queue (cockpitChecksSource.js layoutToDraw), so the cockpit is then composed and drawn exactly
     * as from a layout that never named it.
     *
     * @returns {object|null} The layout; null while the client holds none.
     */
    _cockpitLayoutToDraw() {
        const layout = this._cockpitClient.layout;
        return this._checksSource?.layoutToDraw(layout) ?? layout;
    }

    /**
     * Whether the checks queue's card is drawn changed (the sampler answered): kept for the next enable, and the
     * layer follows the new layout to draw as at a layout event, so the cockpit is composed once more.
     *
     * @returns {void}
     */
    _onChecksPresenceChanged() {
        this._isChecksAbsentKept = this._checksSource.isAbsent;
        this._syncCockpitLayer(true);
    }

    /**
     * What the layer is to do now (lib/cockpitWiring.js cockpitLayerChangeForComposition), from the cockpit client,
     * the layout that failed in this enable and the one composition of the cockpit on its monitor
     * (_cockpitPlacement), which also places the layer. With a layout it first asks DisplayConfig which monitor is
     * which, if it has not been asked for these monitors (_askDisplayConfigForTheseMonitors), so the answer comes
     * whether or not this adds a layer. A layout that is not to be drawn is composed for nothing, and what was kept
     * for it is forgotten (_forgetCockpitPlacement); nor is one composed while the shell is starting up, when the
     * work area is not yet the one the cockpit will stand on and no layer is added. It writes the journal line if the
     * cockpit has just become held back by its work area (_noteCockpitHeldBack).
     *
     * @param {boolean} isLayoutEvent - The event is a layout event.
     * @returns {string} One of CockpitLayerChange's values.
     */
    _cockpitLayerChangeNow(isLayoutEvent) {
        const clientState = this._cockpitClient.state;
        const layout = this._cockpitLayoutToDraw();
        const failedLayout = this._failedCockpitLayout;
        if (layout !== null)
            this._askDisplayConfigForTheseMonitors();
        // The shell's own field: one without it reads as started up, and decides as at any other time.
        const isShellStartingUp = Main.layoutManager._startingUp === true || this._placementsOwedAfterStartup > 0;
        let placement = NO_COCKPIT_PLACEMENT;
        if (!isCockpitLayoutToDraw({clientState, layout, failedLayout}))
            this._forgetCockpitPlacement();
        else if (!isShellStartingUp)
            placement = this._cockpitPlacement(layout);
        const {composition} = placement;
        const isHeldBack = isCockpitHeldBack({clientState, layout, failedLayout, composition, isShellStartingUp});
        this._noteCockpitHeldBack(isHeldBack, layout, placement);
        return cockpitLayerChangeForComposition({
            isLayerShown: this._layer !== null, clientState, layout, isLayoutEvent, failedLayout, composition,
            isShellStartingUp,
        });
    }

    /**
     * Forgets what was kept for a layout that is no longer to be drawn: the composition, so the next layout is
     * composed afresh; the count of the Sessions tile's columns held beside that layout, so the next layout's is
     * decided afresh too, as after a teardown that keeps no layout; and that a layout is to be drawn, so the layer's
     * decision is no reader of the measurer and a change of text size reads nothing for a cockpit nobody draws.
     *
     * @returns {void}
     */
    _forgetCockpitPlacement() {
        this._keptCockpitComposition.drop();
        this._heldSessionsColumnCount = null;
        this._isCockpitLayoutToDraw = false;
        this._syncLayerReader();
    }

    /**
     * Tells the measurer whether the layer's decision reads it now (lib/cockpitWiring.js isCockpitLayerReaderShowing):
     * while a layout is to be drawn, and either no layer is shown (held back) or a part of it is seen outside the
     * overview, by the last cover check's record. Only a change is told.
     *
     * @returns {void}
     */
    _syncLayerReader() {
        const {isAnyCockpitPartSeen} = this._surfacesSeen();
        this._setLayerReaderShowing(isCockpitLayerReaderShowing({
            isLayoutToDraw: this._isCockpitLayoutToDraw, isLayerShown: this._layer !== null, isAnyCockpitPartSeen,
            isOverviewVisible: this._isOverviewVisible,
        }));
    }

    /**
     * Records whether the layer's decision reads the measurer, and tells the measurer, if there is one, where that
     * changed.
     *
     * @param {boolean} isShowing - The layer's decision reads it now.
     * @returns {void}
     */
    _setLayerReaderShowing(isShowing) {
        if (isShowing === this._isLayerReaderShowing)
            return;
        this._isLayerReaderShowing = isShowing;
        this._lengthsMeasurer?.setReaderShowing(COCKPIT_LAYER_READER_NAME, isShowing);
    }

    /**
     * At the cockpit's return from wholly unseen: the parts the check found visible are recorded, so the layer's
     * decision reads the measurer again by its rule (_syncLayerReader: a part seen outside the overview) and every
     * decision of the return finds it so; then the measurer reads again where a change while nothing was seen left
     * its read stale, or tells a move a read since gave its asker alone (readAgainIfStale). A change it tells goes the
     * way of any change of text size (_onCockpitLengthsChanged: the indicator told, a placement queued), and the
     * return's decision of the count, right after, reads the moved lengths and is the laid-out moment. A read that
     * throws is one journal line, and nothing is told.
     *
     * @param {string[]} visiblePartIds - The layer's parts the check found visible.
     * @returns {boolean} True where a change of the lengths was told.
     */
    _readLengthsAgainAtReturn(visiblePartIds) {
        this._visiblePartIds = visiblePartIds;
        this._syncLayerReader();
        const lengthsMeasurer = this._lengthsMeasurer;
        if (lengthsMeasurer === null)
            return false;
        // Building the labels throws to its caller (cockpitLengthsMeasurer.js).
        try {
            return lengthsMeasurer.readAgainIfStale();
        } catch (error) {
            this._logLengthsFailure(error, LENGTHS_READ_AGAIN_FAILURE_CONSEQUENCE);
            return false;
        }
    }

    /**
     * Asks DisplayConfig which monitor is which, once for each set of monitors (_askDisplayConfig sets the mark, and
     * only a monitors change clears it: _onMonitorsChanged). The decision asks so, not the layer's add, so the answer
     * also comes where no layer is drawn, as on a work area too small for the cockpit.
     *
     * @returns {void}
     */
    _askDisplayConfigForTheseMonitors() {
        if (!this._isDisplayConfigAsked)
            this._askDisplayConfig();
    }

    /**
     * At a layer's add: asks DisplayConfig again if the last answer kept was a read that failed (handed on as null, and
     * logged by the reader), so a read that failed is tried again at each add, while the monitor rule falls back. Only
     * an add asks so, never a cockpit event, so a read that keeps failing is not asked at every event.
     *
     * @returns {void}
     */
    _askDisplayConfigAgainIfItFailed() {
        if (this._hasDisplayConfigReadFailed)
            this._askDisplayConfig();
    }

    /**
     * Asks DisplayConfig which monitor is which, the one place that asks: marks it asked for these monitors and the
     * failed read, if any, as asked again, before the request, whose answer comes to _onDisplayConfigRead.
     *
     * @returns {void}
     */
    _askDisplayConfig() {
        this._isDisplayConfigAsked = true;
        this._hasDisplayConfigReadFailed = false;
        this._displayConfigReader?.requestState();
    }

    /**
     * The cockpit's placement for a layout: the monitor it is drawn on (lib/cockpitMonitor.js cockpitMonitorIndexFor:
     * the shell's monitors, DisplayConfig's last answer and the layout's rule; the fallback while that answer is
     * awaited), the one read of the lengths (_cockpitLengthsFor), and the composition of the layout on that monitor's
     * work area with them (lib/keptCockpitComposition.js: the kept one where no input changed). The measurer's anchor
     * is put on that monitor first, so the lengths are that monitor's. A placement from another work area, layout or
     * lengths than the kept composition's lays the cockpit out anew, which is a moment the count of the Sessions
     * tile's columns may change at: it is decided before the composition is computed. With no monitor at all there
     * is no placement.
     *
     * @param {object} layout - A layout to draw (lib/cockpitProtocol.js parseLayout's shape).
     * @returns {{monitorIndex: number|null, placementInputs: object|null, composition: object|null,
     *     lengths: object|null}} The monitor, what the composition is placed from (its work area, groups, sizes and
     *     legends), the composition (drawn or not) and the lengths; NO_COCKPIT_PLACEMENT with no monitor.
     */
    _cockpitPlacement(layout) {
        const monitorIndex = cockpitMonitorIndexFor({
            monitors: shellMonitors(), displayConfigState: this._displayConfigState, monitorRule: layout.monitor,
        });
        if (monitorIndex === null)
            return NO_COCKPIT_PLACEMENT;
        this._placeLengthsAnchor(monitorIndex);
        const lengths = this._cockpitLengthsFor(layout.groups);
        const placementInputs = {
            workArea: Main.layoutManager.getWorkAreaForMonitor(monitorIndex), groups: layout.groups,
            sizes: lengths.sheet, plateLegendWidthsPx: lengths.plateLegendWidthsPx,
        };
        if (!this._keptCockpitComposition.isPlacedFrom(placementInputs))
            this._decideHeldSessionsColumnCount(SessionsColumnCountMoment.LAID_OUT, {placementInputs, lengths});
        const composition = this._keptCockpitComposition.compositionFor({
            ...placementInputs, sessionsColumnCount: this._heldSessionsColumnCount,
        });
        return {monitorIndex, placementInputs, composition, lengths};
    }

    /**
     * Decides the count of columns the Sessions tile holds, at one of its moments, by the tile's own rule
     * (lib/keptCockpitComposition.js sessionsColumnCountAtMoment): from the count held, the sessions the cockpit
     * client holds while they can be read (the rows', as the tile lists them; not known before the first answer,
     * while stale or with the service gone), and the cockpit as it is placed. Sessions that are not known keep the
     * count, nothing where none is held, and their first answer is then awaited as a moment
     * (_decideColumnCountAtFirstSessionsAnswer). The one place that holds a new count, and the only writer of the
     * decisions' record, whose count grows by one at every call.
     *
     * @param {string} momentName - A SessionsColumnCountMoment value.
     * @param {object} placement - The cockpit as it is placed.
     * @param {object} placement.placementInputs - Its work area, groups, sizes and legends.
     * @param {object} placement.lengths - The read they came from, for the Sessions tile's lengths.
     * @returns {void}
     */
    _decideHeldSessionsColumnCount(momentName, {placementInputs, lengths}) {
        const sessionCountByState = sessionCountByStateOf(cockpitClientSessionsSource(this._cockpitClient));
        this._heldSessionsColumnCount = sessionsColumnCountAtMoment({
            heldColumnCount: this._heldSessionsColumnCount, sessionCountByState, placementInputs,
            sessionsLengths: lengths.sessionsLengths,
        });
        // Decided without the sessions, the count is decided again at their first answer.
        this._isSessionsFirstAnswerAwaited = sessionCountByState === null;
        this._sessionsColumnCountDecisions = {
            count: this._sessionsColumnCountDecisions.count + 1, lastMomentName: momentName,
        };
    }

    /**
     * Decides the count of the Sessions tile's columns for the layer as it is placed now, at a moment other than
     * its laying out: its return from wholly unseen, or the sessions' first answer after an enable. The count is
     * decided once: where the placement asked for here is itself laid out anew (its work area or lengths changed
     * and no placement has run since), that laying out has decided, and the moment adds no decision. Nothing with
     * no layer, or no monitor to place it on.
     *
     * @param {string} momentName - A SessionsColumnCountMoment value.
     * @returns {boolean} True when the count held changed, so the layer is to be placed by a new composition.
     */
    _decideColumnCountOfShownLayer(momentName) {
        if (this._layer === null)
            return false;
        const countHeldBefore = this._heldSessionsColumnCount;
        const decisionCountBefore = this._sessionsColumnCountDecisions.count;
        const placement = this._cockpitPlacement(this._layer.layout);
        if (placement.composition === null)
            return false;
        if (this._sessionsColumnCountDecisions.count === decisionCountBefore)
            this._decideHeldSessionsColumnCount(momentName, placement);
        return this._heldSessionsColumnCount !== countHeldBefore;
    }

    /**
     * Writes one journal line as the cockpit becomes held back by its work area, once the monitor's choice is
     * settled (lib/cockpitWiring.js cockpitHeldBackLineStep: a fallback monitor too small for the cockpit writes no
     * line while DisplayConfig's answer could still move it, and a read that failed counts as settled): a warning on
     * the client log, under its own template key (so rate-limited too), naming the least work area of each
     * arrangement that draws the layout at the lengths it was composed with, and the work area
     * (lib/cockpitHeldBackLine.js). Whether it was written is remembered across enables, so it is not written again
     * at each unlock while the cockpit stays held back, nor when the layout changes to another that does not fit. It
     * is called on every decision, with no layout too (every user without a cockpit, at each enable), so the layout
     * and the monitors are read only while the cockpit is held back, which it never is without a layout.
     *
     * @param {boolean} isHeldBack - The cockpit is held back by its work area now (lib/cockpitWiring.js
     *     isCockpitHeldBack).
     * @param {{monitor: object, groups: Array<object>}|null} layout - The client's layout: never null while held
     *     back.
     * @param {{placementInputs: object|null}} placement - The cockpit's placement (_cockpitPlacement): its inputs
     *     are never null while held back.
     * @returns {void}
     */
    _noteCockpitHeldBack(isHeldBack, layout, {placementInputs}) {
        const isMonitorChoiceSettled = isHeldBack && isCockpitMonitorChoiceSettled({
            monitorCount: Main.layoutManager.monitors.length, displayConfigState: this._displayConfigState,
            monitorRule: layout.monitor,
        });
        const {isLineToWrite, isLineWritten} = cockpitHeldBackLineStep({
            isHeldBack, isMonitorChoiceSettled, hasDisplayConfigReadFailed: this._hasDisplayConfigReadFailed,
            isLineWritten: this._isCockpitHeldBackLineWritten,
        });
        if (isLineToWrite)
            this._clientLog.log(cockpitHeldBackLine(placementInputs), COCKPIT_HELD_BACK_LOG_KEY);
        this._isCockpitHeldBackLineWritten = isLineWritten;
    }

    /**
     * Adds the layer, or rebuilds the shown one from the client's layout, or neither (a shown layer placed again),
     * then, with the layer shown, holds the v2 card frozen, since it is drawn nowhere, and places the layer, which
     * checks the cover over its tiles. A layer that cannot be built, rebuilt or placed never takes the extension down,
     * at enable(), on an event or on a placement: any of those steps failing is a failed build, so the v2
     * card goes back top right (_fallBackToTopRightCard), and then the hold and the placement run once more for it,
     * outside this guard, as with no cockpit: a failure of the core there (the v2 card, the cover, the watches) is
     * still thrown.
     *
     * @param {string} layerChange - CockpitLayerChange.ADD, CockpitLayerChange.REBUILD, or CockpitLayerChange.NONE to
     *     place the shown layer again.
     * @returns {void}
     */
    _drawCockpitLayer(layerChange) {
        try {
            if (layerChange === CockpitLayerChange.ADD)
                this._addCockpitLayer();
            else if (layerChange === CockpitLayerChange.REBUILD)
                this._layer.setLayout(this._cockpitLayoutToDraw());
            this._placeAfterLayerChange();
        } catch (error) {
            this._fallBackToTopRightCard(error);
            this._placeAfterLayerChange();
        }
    }

    /**
     * After the layer changed: holds the v2 card frozen while a layer is shown, then places
     * what is drawn, which checks the cover.
     *
     * @returns {void}
     */
    _placeAfterLayerChange() {
        this._holdHiddenPulseCardFrozen();
        this._placeCard();
    }

    /**
     * The layer could not be built, rebuilt or placed: remembers the client's layout as the one that failed in this
     * enable (lib/cockpitWiring.js: not drawn again while the client holds it, nor kept for the next enable), logs the
     * failure (an error of the extension's own, rate-limited by its template key), destroys a layer that was built or
     * half-rebuilt (a layer that failed to build has destroyed itself already) and puts
     * the v2 card back top right, as with no cockpit; the caller places it there. The layer's destroy runs each of its
     * steps under its own guard, so it throws nothing here.
     *
     * @param {*} error - What the build, the rebuild or the placement threw.
     * @returns {void}
     */
    _fallBackToTopRightCard(error) {
        this._failedCockpitLayout = this._cockpitLayoutToDraw();
        const errorText = describeErrorWithStack(error);
        this._errorLog.log(`could not draw the cockpit layer, so the card is drawn top right: ${errorText}`,
            COCKPIT_LAYER_FAILURE_LOG_KEY);
        const layer = this._layer;
        this._layer = null;
        layer?.destroy();
        this._putCardTopRight();
    }

    /**
     * Keeps the v2 card frozen while it is drawn nowhere (lib/cockpitWiring.js isPulseCardHeldHidden: a layer is
     * shown, whose monitor tile draws the machine in its place), so it does no work for nobody; no cover check counts
     * it then.
     *
     * @returns {void}
     */
    _holdHiddenPulseCardFrozen() {
        if (isPulseCardHeldHidden({isCockpitLayerShown: this._layer !== null}))
            this._card.setFrozen(true);
    }

    /**
     * Freezes the v2 card and takes it out of the background group, to be drawn nowhere while the layer is shown
     * (its width no longer places it), and makes the layer, handed the agents track's recorder and the Sessions
     * tile's side padding from the sizes the cockpit is composed with; then tells it whether the cockpit is seen,
     * what is lit (the indicator's one answer) and the sessions working now. DisplayConfig was asked as the layer was
     * decided (_cockpitLayerChangeNow), so the add asks again only after a read that failed
     * (_askDisplayConfigAgainIfItFailed).
     *
     * @returns {void}
     * @throws {Error} What the layer threw while building, having destroyed what it built (_drawCockpitLayer puts
     *     the card back top right, where the next cover check unfreezes it).
     */
    _addCockpitLayer() {
        this._card.disconnectObject(this);
        // Frozen while it is still on the stage: a freeze repaints the card once, and a card off the stage asks St
        // for a theme node it cannot give.
        this._card.setFrozen(true);
        this._card.get_parent()?.remove_child(this._card);
        const layout = this._cockpitLayoutToDraw();
        const {sheet} = this._cockpitLengthsFor(layout.groups);
        this._layer = new CockpitLayer({
            cockpitClient: this._cockpitClient, pulseClient: this._client, agentsRecorder: this._agentsRecorder,
            errorLog: this._errorLog, onSessionActivated: sessionId => this._activateSession(sessionId),
            onWaitingActivated: () => this._activateLongestWait(),
            captionTooltipLinesNow: (plateCaption, standsForSourceIds) =>
                this._captionTooltipLinesNow(plateCaption, standsForSourceIds),
            litCaptionDestinationNow: plateCaption => this._litCaptionDestinationNow(plateCaption),
            destinationOpener: this._destinationOpener,
            sessionsSidePaddingPx: sheet.sessions.sidePaddingPx, layout,
            checksSourceNow: () => this._checksSource,
        });
        this._layer.setSeen(this._isCockpitSeen);
        this._layer.setLights(this._indicator?.litCaptions ?? null, {mayFade: false});
        this._showAgentsWorkingCount();
        this._askDisplayConfigAgainIfItFailed();
    }

    /**
     * Destroys the layer and puts the v2 card back top right.
     *
     * @returns {void}
     */
    _removeCockpitLayer() {
        const layer = this._layer;
        this._layer = null;
        layer.destroy();
        this._putCardTopRight();
    }

    /**
     * DisplayConfig answered (or failed: null). An answer that comes while it is not marked asked was asked for before
     * the monitors last changed, so it describes the old ones and is dropped (a later ask for the new monitors
     * supersedes it in the reader). Any other is kept, a null one marked as a read that failed (the next layer add asks
     * again), and the cards are placed again whether or not a layer is shown: the placement decides the layer again, on
     * the monitor the answer identifies.
     *
     * @param {*} displayConfigState - The unpacked GetCurrentState reply, or null.
     * @returns {void}
     */
    _onDisplayConfigRead(displayConfigState) {
        if (!this._isDisplayConfigAsked)
            return;
        this._displayConfigState = displayConfigState;
        this._hasDisplayConfigReadFailed = displayConfigState === null;
        this._queueCardPlacement();
    }

    /**
     * A click on a session row of the cockpit, on the layer's Sessions tile (which calls this unguarded) or the
     * dropdown's (which has closed the menu first): takes the user to the session (_focusSessionThenActivateWindow),
     * one at a time. A click while an activation is in flight does nothing; otherwise the activation is marked in
     * flight and started, and this returns at once, with nothing: the activation is asynchronous and never throws, so
     * no click handler waits for it or sees it fail.
     *
     * @param {string} sessionId - The clicked session's id.
     * @returns {void}
     */
    _activateSession(sessionId) {
        if (this._isActivationInFlight)
            return;
        this._isActivationInFlight = true;
        this._focusSessionThenActivateWindow(sessionId);
    }

    /**
     * A click on a lit "Waiting on you": takes the user to the session that has waited longest, as the waiting bay
     * lists it (lib/sessionOrder.js longestWaitingSessionOf), resolved from the sessions the client holds now, not
     * from what was drawn, through a row's own path (_activateSession), so one at a time with the rows' clicks. With
     * none waiting by then (the count fell between the draw and the click), or no sessions, nothing happens and
     * nothing is logged.
     *
     * @returns {void}
     */
    _activateLongestWait() {
        const sessionRows = this._cockpitClient?.sourcesByName?.sessions?.rows;
        const longestWaitingSession = Array.isArray(sessionRows) ? longestWaitingSessionOf(sessionRows) : null;
        if (longestWaitingSession !== null)
            this._activateSession(longestWaitingSession.id);
    }

    /**
     * A caption's tooltip lines now, for a caption hovered: read from what the indicator lights and both clients hold
     * at the call (lib/captionTooltipReadings.js), in the words of lib/cockpitTooltipLines.js. It is called only while
     * a caption is hovered, never per Sample. Its callers are an enter-event, a plate's refresh and the dropdown's
     * Sample, so it never throws: lines that cannot be built are none, and one journal line on the error log,
     * rate-limited by its template key.
     *
     * @param {string} caption - The caption: a PlateCaption value, or a caption's id.
     * @param {string[]} [standsForSourceIds] - The sources a plate's Stale stands for, by CaptionSource id.
     * @returns {string[]} The lines; none for a caption with no words of its own, or none that could be built.
     */
    _captionTooltipLinesNow(caption, standsForSourceIds = []) {
        try {
            const readings = captionTooltipReadingsOf({
                litCaptions: this._indicator?.litCaptions ?? null, pulseClient: this._client,
                cockpitClient: this._cockpitClient, formatClockLabel,
                destinationOpenerNameOf: destination => this._destinationOpenerNameOf(destination),
            });
            return plateCaptionTooltipLines(caption, readings, standsForSourceIds) ?? [];
        } catch (error) {
            const errorText = describeErrorWithStack(error);
            this._errorLog.log(`${CAPTION_TOOLTIP_FAILURE_LOG_KEY}, so it shows none: ${errorText}`,
                CAPTION_TOOLTIP_FAILURE_LOG_KEY);
            return [];
        }
    }

    /**
     * Where a click on a lit caption goes now, other than "Waiting on you": its place, Offline's by the live uplink
     * (lib/captionTooltipReadings.js litCaptionReachableDestinationOf), where an installed app opens it. Read at the
     * draw, at an enter and at the click, so a click goes where the caption's tooltip says.
     *
     * @param {string} caption - The caption: a PlateCaption value, or a caption's id.
     * @returns {import('./lib/clickDestinations.js').ReachableDestination|null} The place and its words; null for a
     *     caption that goes nowhere, or whose app is not installed.
     */
    _litCaptionDestinationNow(caption) {
        return litCaptionReachableDestinationOf(caption, {
            cockpitClient: this._cockpitClient,
            destinationOpenerNameOf: destination => this._destinationOpenerNameOf(destination),
        });
    }

    /**
     * Names the installed app that opens a place, through the opener of this enable.
     *
     * @param {import('./lib/clickDestinations.js').Destination} destination - The place.
     * @returns {string|null} The app's name; null where none opens it, and with no opener (before enable, after
     *     disable).
     */
    _destinationOpenerNameOf(destination) {
        return this._destinationOpener?.openerNameOf(destination) ?? null;
    }

    /**
     * Takes the user to a session, the click's one action: asks the service whose sessions are drawn to focus the
     * session's herdr pane (FocusSession, through the cockpit client, whose promise never rejects), then brings forward
     * the window that shows it (_activateWindowForFocusReply). Nothing else is asked of the service, and nothing is
     * drawn from its answer. An answer that comes after disable(), or after a later enable(), finds another cockpit
     * client than the one asked (or none) and does nothing: no window is read, none is activated. Everything from the
     * call on runs inside the try: a failure is one journal line on the error log, rate-limited by its template key.
     * The activation is no longer in flight once it ends, unless teardown has already cleared that (the client it asked
     * is gone), so an earlier activation never clears a later one's mark.
     *
     * @param {string} sessionId - The clicked session's id.
     * @returns {Promise<void>} Settles once the activation is done; never rejects.
     */
    async _focusSessionThenActivateWindow(sessionId) {
        const cockpitClient = this._cockpitClient;
        try {
            const focusReply = await cockpitClient.focusSession(sessionId);
            if (cockpitClient !== this._cockpitClient)
                return;
            this._activateWindowForFocusReply(focusReply);
        } catch (error) {
            const errorText = describeErrorWithStack(error);
            this._errorLog.log(`could not activate a session: ${errorText}`, SESSION_ACTIVATION_FAILURE_LOG_KEY);
        } finally {
            if (cockpitClient === this._cockpitClient)
                this._isActivationInFlight = false;
        }
    }

    /**
     * Brings forward the window that shows the focused session's herdr pane: reads the windows now
     * (activatableWindowsByStacking), lets lib/cockpitInteraction.js pickWindowToActivate pick one among the reply's
     * candidate pids and focusSessionOutcome decide, then activates the picked window as a dock click does
     * (Main.activateWindow: it switches to the window's workspace, unminimizes and raises it, which ends show-desktop,
     * and closes the overview), or logs the outcome's line, which names only the reply's error code or its candidate
     * pids, as a warning under the template key the outcome gives, one per reason: so a line comes at most once per
     * ERROR_LOG_REPEAT_INTERVAL_USEC (10 minutes) for each reason however often rows are clicked, and a new reason is
     * logged at once. No match, no action: herdr inside tmux, or in a terminal whose process is none of the candidates,
     * has its pane focused and nothing more.
     *
     * @param {{focused: boolean|null, error: string|null, windowPidCandidates: number[]}} focusReply - The cockpit
     *     client's FocusSession reply.
     * @returns {void}
     */
    _activateWindowForFocusReply(focusReply) {
        const {metaWindows, windows} = activatableWindowsByStacking();
        const pickedStackIndex = pickWindowToActivate({windows, candidatePids: focusReply.windowPidCandidates});
        const focusOutcome = focusSessionOutcome({reply: focusReply, pickedStackIndex});
        if (focusOutcome.activateWindow)
            Main.activateWindow(metaWindows[pickedStackIndex]);
        else
            this._clientLog.log(focusOutcome.logLine, focusOutcome.logTemplateKey);
    }

    /**
     * Undoes enable(), whatever it got to, and never throws: keeps the client's last good clock label and the
     * cockpit's layout for the next enable (getter reads, before anything is destroyed, guarded as each step is: on a
     * failure what is already kept stays; never a layout that failed to draw), drops the count of the Sessions tile's
     * columns where no layout is kept, and leaves whether the held-back line was written, and the count's decisions,
     * as they are; clears every other field (the failed layout too, so each enable tries the
     * layout it is sent, the kept composition, and the activation in flight, whose answer is then ignored);
     * then disconnects from the overview, the layout manager, the display, the window manager, the workspace manager,
     * the card, the dropdown menu and the covering windows, removes the three client listeners (the covered check's
     * and the agents track's on the pulse client, the extension's own on the cockpit client), holds the agents track's
     * recorder across the disable (it is kept, not cleared), removes the pending cover check, the fallback timeout and
     * a pending placement, and cancels the DisplayConfig read; then destroys the layer, the card (which also takes it
     * out of the background group), the indicator, the measurer (after the indicator, which reads it), the
     * measurer's anchor (after the measurer, which follows its destroy), the destination opener (after the layer and
     * the indicator, whose clicks call it), the checks queue's source and the clients. Each step runs under its own
     * guard
     * (lib/teardown.js runEveryStep): one that throws is logged, rate-limited, and the rest still run.
     *
     * @returns {void}
     */
    _tearDown() {
        const card = this._card;
        const layer = this._layer;
        const indicator = this._indicator;
        const destinationOpener = this._destinationOpener;
        const lengthsMeasurer = this._lengthsMeasurer;
        const lengthsAnchor = this._lengthsAnchor;
        const client = this._client;
        const cockpitClient = this._cockpitClient;
        const checksSource = this._checksSource;
        const displayConfigReader = this._displayConfigReader;
        const cardCoverListenerId = this._cardCoverListenerId;
        const cockpitListenerId = this._cockpitListenerId;
        const agentsHistoryListenerId = this._agentsHistoryListenerId;
        const dropdownMenu = this._dropdownMenu;
        // The getter parses a Sample still unread, so it can throw: the label already held is kept then.
        try {
            this._lastGoodClockLabel = client?.lastGoodClockLabel ?? this._lastGoodClockLabel;
        } catch (error) {
            this._logTearDownFailure('read the client\'s last good clock label', error);
        }
        // The layout the layer was drawn from (none once SKIPPED, nor one that failed to draw in this enable); with no
        // client the layout already kept stays.
        // Judged as it was drawn, it is kept as the client names its cards, the checks queue's included where it does:
        // the next enable decides again whether to draw that card.
        try {
            if (cockpitClient !== null) {
                const drawnLayoutToKeep = cockpitLayoutToKeep({
                    clientState: cockpitClient.state, layout: this._cockpitLayoutToDraw(),
                    failedLayout: this._failedCockpitLayout,
                });
                this._lastCockpitLayout = drawnLayoutToKeep === null ? null : cockpitClient.layout;
            }
        } catch (error) {
            this._logTearDownFailure('read the cockpit client\'s layout', error);
        }
        // The count is kept beside the layout, and dropped with it: with none kept, the next layout decides afresh.
        if (this._lastCockpitLayout === null)
            this._heldSessionsColumnCount = null;
        // Cleared first: whatever a step below throws, no later enable() or disable() finds a half-destroyed part.
        this._card = null;
        this._layer = null;
        this._indicator = null;
        this._destinationOpener = null;
        this._lengthsMeasurer = null;
        this._lengthsAnchor = null;
        this._measuredGroups = null;
        this._isCockpitLayoutToDraw = false;
        this._isLayerReaderShowing = false;
        this._keptCockpitComposition.drop();
        this._isSessionsFirstAnswerAwaited = false;
        this._placementsOwedAfterStartup = 0;
        this._lastCockpitSeen = NOTHING_OF_THE_COCKPIT_SEEN;
        this._isChecksAbsentKept = checksSource?.isAbsent ?? this._isChecksAbsentKept;
        this._client = null;
        this._cockpitClient = null;
        this._checksSource = null;
        this._displayConfigReader = null;
        this._displayConfigState = null;
        this._isDisplayConfigAsked = false;
        this._hasDisplayConfigReadFailed = false;
        this._failedCockpitLayout = null;
        this._cardCoverListenerId = null;
        this._cockpitListenerId = null;
        this._agentsHistoryListenerId = null;
        this._dropdownMenu = null;
        this._isDropdownOpen = false;
        this._isOverviewVisible = false;
        this._isAnyPartVisible = IS_ANY_PART_VISIBLE_BEFORE_COVER_CHECK;
        this._visiblePartIds = VISIBLE_PART_IDS_BEFORE_COVER_CHECK;
        this._frozenPaintedAtUsecByPartId = {};
        this._isCockpitSeen = false;
        this._ticksSinceCoverCheck = 0;
        this._isActivationInFlight = false;
        runEveryStep([
            {name: 'disconnect from the overview', run: () => Main.overview.disconnectObject(this)},
            {name: 'disconnect from the layout manager', run: () => Main.layoutManager.disconnectObject(this)},
            {name: 'disconnect from the display', run: () => global.display.disconnectObject(this)},
            {name: 'disconnect from the window manager', run: () => global.window_manager.disconnectObject(this)},
            {name: 'disconnect from the workspace manager', run: () => global.workspace_manager.disconnectObject(this)},
            {name: 'disconnect from the card', run: () => card?.disconnectObject(this)},
            {name: 'disconnect from the lengths anchor', run: () => lengthsAnchor?.disconnectObject(this)},
            {name: 'disconnect from the dropdown menu', run: () => dropdownMenu?.disconnectObject(this)},
            {name: 'disconnect from the covering windows', run: () => this._disconnectCoveringWindows()},
            {name: 'remove the covered check\'s client listener', run: () => {
                if (cardCoverListenerId !== null)
                    client?.removeHistoryListener(cardCoverListenerId);
            }},
            {name: 'remove the cockpit client listener', run: () => {
                if (cockpitListenerId !== null)
                    cockpitClient?.removeListener(cockpitListenerId);
            }},
            {name: 'remove the agents track\'s history listener', run: () => {
                if (agentsHistoryListenerId !== null)
                    client?.removeHistoryListener(agentsHistoryListenerId);
            }},
            {name: 'hold the agents track across the disable', run: () => this._agentsRecorder.holdAcrossDisable()},
            {name: 'cancel the pending cover check', run: () => this._cancelCardCoverCheck()},
            {name: 'remove the cover fallback timeout', run: () => this._removeCoverFallbackTimer()},
            {name: 'cancel the pending card placement', run: () => this._cancelCardPlacement()},
            {name: 'cancel the display config read', run: () => displayConfigReader?.destroy()},
            // The layer first: the most visible part; then the card, since one left behind would show frozen numbers
            // as live.
            {name: 'destroy the cockpit layer', run: () => layer?.destroy()},
            {name: 'destroy the card', run: () => card?.destroy()},
            {name: 'destroy the indicator', run: () => indicator?.destroy()},
            {name: 'destroy the lengths measurer', run: () => lengthsMeasurer?.destroy()},
            {name: 'destroy the lengths anchor', run: () => lengthsAnchor?.destroy()},
            {name: 'destroy the destination opener', run: () => destinationOpener?.destroy()},
            {name: 'destroy the checks queue\'s source', run: () => checksSource?.destroy()},
            {name: 'destroy the cockpit client', run: () => cockpitClient?.destroy()},
            {name: 'destroy the client', run: () => client?.destroy()},
        ], (stepName, error) => this._logTearDownFailure(stepName, error));
    }

    /**
     * Logs a teardown step that threw, rate-limited.
     *
     * @param {string} stepName - What the step does, for example 'destroy the card'.
     * @param {*} error - What it threw.
     * @returns {void}
     */
    _logTearDownFailure(stepName, error) {
        const errorText = describeErrorWithStack(error);
        this._errorLog.log(`teardown could not ${stepName}: ${errorText}`);
    }
}
