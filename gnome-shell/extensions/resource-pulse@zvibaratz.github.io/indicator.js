// The top-bar indicator: two mini area graphs, CPU then memory, with no text, and left of them the mark
// (machineMark.js): a disc with the count while a session waits on you, else a ring while any other caption, the
// machine's or the cockpit's, is lit. The numbers, and the lit captions after them, appear in a label below it once
// the pointer has rested on it for HOVER_LABEL_DELAY_MS (never while the menu is open).
// A click opens a dropdown: the lit captions (machineCaptionsRow.js) above a second card (card.js), in one item, the
// card unfrozen exactly while the menu is open; under it, once the cockpit has answered, the cockpit's Sessions tile,
// live exactly while the menu is open (dropdownSessions.js, which this indicator makes last and hands the menu's open
// state, each Sample of its history listener and each change of the measurer's lengths); and an "Open Resources" item
// (resourcesApp.js finds and opens the app, as a click on the cockpit's monitor tile does).
// Each lit caption of the dropdown explains itself on hover, in a tooltip of the line's own that the indicator makes
// and destroys, and a lit "N waiting on you" takes a click: the menu closes, as a session row's click closes it, then
// the extension takes the user to the session that has waited longest (_onWaitingCaptionActivated).
//
// The mark and the captions join the machine's lit captions (lib/machineCaptions.js), which the client judges from
// every Sample, and the cockpit's (lib/cockpitCaptions.js CockpitCaptionsFollower), judged at each cockpit client
// event through a listener of their own and, at a Sample, only once a source's stale verdict moved with the clock.
// This history listener joins them only when either half changed, and each touches an actor only when a caption
// lights or unlights, or the count changes. Following the cockpit's half is guarded like the rest of the cockpit's
// part, so it never stops the graphs. The mark fades in what starts needing you, but never as it is first drawn after
// an enable: the indicator notes when each half has given its first state (the client a Sample or a state, the
// cockpit client an event), and a change from a half that had given none shows at once (lib/markFace.js mayMarkFade).
//
// Shell glue only: every number comes from the client, every string from lib/format.js, every shape from graph.js
// and every column from lib/topbarColumns.js. A graph asks for a repaint only when its columns, in whole device
// pixels, differ from the ones it last drew, and only while the indicator is mapped: a repaint is neither cheap nor
// lazy, and on an idle machine nearly every one would redraw the same pixels. A graph skipped while unmapped draws
// once when it is mapped again. It runs inside gnome-shell, so destroying it removes everything it added outside
// itself (the hover label, which lives in the layout manager's chrome, its timeout, and its client listener), and
// nothing it schedules can outlive it. The menu is registered with the panel's menu manager by
// Main.panel.addToStatusArea and destroyed with the button, which destroys the dropdown card inside it.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {PulseCard} from './card.js';
import {CockpitTooltip} from './cockpitTooltip.js';
import {DropdownSessions} from './dropdownSessions.js';
import {drawAreaGraph, padWithLeadingGaps} from './graph.js';
import {
    CockpitClientEventType, HOVER_LABEL_DELAY_MS, HOVER_LABEL_FADE_IN_MS, HOVER_LABEL_FADE_OUT_MS,
    TOPBAR_HISTORY_SAMPLES,
} from './lib/constants.js';
import {
    BASELINE_RGBA, CPU_GRAPH_RGBA, MEMORY_GRAPH_RGBA, TOPBAR_GRAPH_HEIGHT_PX, TOPBAR_GRAPH_WIDTH_PX,
} from './lib/drawingConstants.js';
import {CockpitCaptionsFollower, keptCaptionsLit, litCaptionsOf} from './lib/cockpitCaptions.js';
import {describeErrorWithStack} from './lib/errorLog.js';
import {hoverLabel} from './lib/format.js';
import {hoverLabelPosition} from './lib/layout.js';
import {mayMarkFade} from './lib/markFace.js';
import {isDataHistoryChange} from './lib/pulseSnapshots.js';
import {columnFractions, deviceLevelCount, isGraphRepaintNeeded, quantisedColumns} from './lib/topbarColumns.js';
import {MachineCaptionsRow} from './machineCaptionsRow.js';
import {MachineMarkSlot} from './machineMark.js';
import {findResourcesApp, openResourcesApp} from './resourcesApp.js';

const ACCESSIBLE_NAME = 'Resource Pulse';
/** PanelMenu.Button's menu alignment: 0.5 puts the dropdown's arrow under the middle of the graphs. */
const MENU_ALIGNMENT = 0.5;
const OPEN_RESOURCES_LABEL = 'Open Resources';
/** The dropdown's card item: the stylesheet gives it its padding. */
const CARD_ITEM_STYLE_CLASS = 'resource-pulse-menu-card-item';
/** The card item is display-only: it takes neither focus nor clicks. */
const CARD_ITEM_PROPERTIES = {reactive: false, can_focus: false, style_class: CARD_ITEM_STYLE_CLASS};
/** The card item holds the lit captions above the card: the stylesheet gives the two their gap. */
const CARD_ITEM_CAPTIONS_STYLE_CLASS = 'rp-menu-card-item-captions';
/** The error log's context for a failure following the cockpit's half of the captions. */
const COCKPIT_CAPTIONS_FAILURE_CONTEXT = 'the top bar\'s captions could not follow the cockpit';
/** What a failed step of a click on one of the dropdown's captions is logged under, before "could not <step>". */
const WAITING_CLICK_FAILURE_PREFIX = 'the dropdown\'s "waiting on you" click';
const DESTINATION_CLICK_FAILURE_PREFIX = 'the dropdown\'s click on a lit caption';
const GRAPH_BOX_STYLE_CLASS = 'resource-pulse-graphs';
const HOVER_LABEL_STYLE_CLASS = 'resource-pulse-hover-label';
/** The stylesheet's gap between the indicator's bottom edge and the label's top, as the dash's labels use. */
const HOVER_LABEL_Y_OFFSET_PROPERTY = '-y-offset';
const HOVER_LABEL_TIMEOUT_NAME = '[resource-pulse] show the hover label';
const GRAPH_WIDTH_STYLE = `width: ${TOPBAR_GRAPH_WIDTH_PX}px;`;
const GRAPH_HEIGHT_STYLE = `height: ${TOPBAR_GRAPH_HEIGHT_PX}px;`;
// St scales CSS lengths by the theme's scale factor, so sizing the graphs in CSS keeps them right at any scale.
const GRAPH_SIZE_STYLE = `${GRAPH_WIDTH_STYLE} ${GRAPH_HEIGHT_STYLE}`;
const TRANSPARENT_OPACITY = 0;
const OPAQUE_OPACITY = 255;
/** Clutter's for_height of -1: an actor's width for its own height, with no height constraint (the hover label's). */
const UNCONSTRAINED_HEIGHT = -1;
/** The stage's left edge, for the fallback when the indicator is on no monitor. */
const STAGE_LEFT_EDGE_PX = 0;

/**
 * The columns a graph last drew (a GraphColumns of lib/topbarColumns.js), with the height it drew them at.
 *
 * @typedef {object} DrawnColumns
 * @property {number[]} columns - One level per slot, or GAP_COLUMN for a gap.
 * @property {number} levelCount - deviceLevelCount() of heightPx and the resource scale they were drawn at.
 * @property {number} heightPx - The graph's height in logical pixels at that repaint. St reports a drawing area's
 *     size only inside its repaint handler (anywhere else it logs a CRITICAL and the size reads 0), and repaints by
 *     itself on any change of size, so this is the height the comparison quantises at between repaints.
 */

/**
 * One top-bar graph: its drawing area, what it draws, and the columns it last drew.
 *
 * @typedef {object} TopbarGraph
 * @property {St.DrawingArea} drawingArea - The graph's actor.
 * @property {import('./lib/history.js').RingBuffer} history - The fractions it draws.
 * @property {number[]} fillRgba - Its colour, as [red, green, blue, alpha], each 0–1.
 * @property {DrawnColumns|null} drawnColumns - What its repaint handler last drew; null until it first draws.
 */

export const PulseIndicator = GObject.registerClass(
class PulseIndicator extends PanelMenu.Button {
    /**
     * Builds the graphs, the dropdown and the hover label, and starts listening to the client and to the display
     * scale. The hover label is added to the chrome, and the outside signals connected, only after everything
     * that could throw, so a failed construction leaves nothing in the shell. Last it makes the dropdown's cockpit
     * part (dropdownSessions.js) and has it follow the cockpit's state, which builds the dropdown's Sessions tile once
     * the cockpit has answered (it adds to the chrome too, its tooltip), under its own guard: it never throws, and its
     * failure leaves v2's dropdown.
     *
     * @param {import('./pulseClient.js').PulseClient} client - The one client; the indicator draws its histories.
     * @param {object} cockpit - The cockpit's part of the dropdown.
     * @param {import('./cockpitClient.js').CockpitClient} cockpit.cockpitClient - The cockpit client: the Sessions
     *     tile's source, its state and its events.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} cockpit.errorLog - The extension's shared error log, where
     *     the cockpit part's failures go.
     * @param {function(string): void} cockpit.onSessionActivated - Called with a session's id when its row is clicked,
     *     once the menu is closed: the extension's activation path.
     * @param {import('./cockpitLengthsMeasurer.js').CockpitLengthsMeasurer|null} cockpit.lengthsMeasurer - The
     *     extension's measurer, whose lengths, line boxes and text widths the Sessions tile is drawn at; null where it
     *     could not be made, and the tile is drawn at the defaults.
     * @param {function(object, {mayFade: boolean}): void} [cockpit.onLitCaptionsChanged] - Called with the lit
     *     captions (litCaptions) and whether their change may fade (the mark's own), each time a caption lights or
     *     unlights, or the waiting count changes: the cockpit's caption plates light from the same answer. It must not
     *     throw.
     * @param {function(): void} cockpit.onWaitingActivated - Called when the dropdown's lit "N waiting on you" is
     *     clicked, once the menu is closed: the extension's path to the session that has waited longest.
     * @param {function(string): string[]} cockpit.captionTooltipLinesNow - A dropdown caption's tooltip lines now,
     *     given its id: the extension's, read from what the clients hold at the call.
     * @param {function(string): (import('./lib/clickDestinations.js').ReachableDestination|null)}
     *     cockpit.litCaptionDestinationNow - Where a click on a lit caption goes now, given its id, where an installed
     *     app opens it: the extension's.
     * @param {function(import('./lib/clickDestinations.js').Destination): void} cockpit.onDestinationActivated -
     *     Opens where a lit caption goes, once the menu is closed: the extension's opener.
     * @returns {void}
     */
    _init(client, {
        cockpitClient, errorLog, onSessionActivated, lengthsMeasurer, onLitCaptionsChanged = () => {},
        onWaitingActivated, captionTooltipLinesNow, litCaptionDestinationNow, onDestinationActivated,
    }) {
        super._init(MENU_ALIGNMENT, ACCESSIBLE_NAME);
        // Every field _onDestroy reads is set before anything below can throw.
        this._client = client;
        this._onLitCaptionsChanged = onLitCaptionsChanged;
        // The dropdown's caption line is built with these: its waiting click, its tooltips' lines, and where any other
        // lit caption's click goes.
        this._onWaitingActivated = onWaitingActivated;
        this._captionTooltipLinesNow = captionTooltipLinesNow;
        this._litCaptionDestinationNow = litCaptionDestinationNow;
        this._openDestination = onDestinationActivated;
        // The captions' follower reads the cockpit client and logs to the error log; the dropdown's cockpit part
        // is handed both too.
        this._cockpitClient = cockpitClient;
        this._errorLog = errorLog;
        this._hoverLabel = null;
        this._isHoverLabelShown = false;
        this._showHoverLabelTimeoutId = null;
        this._placeHoverLabelLaterId = null;
        this._historyListenerId = null;
        this._dropdownCard = null;
        this._machineMark = null;
        this._captionsRow = null;
        // The caption line's tooltip, made once the hover label is in the chrome; null until then.
        this._captionsTooltip = null;
        // The lit captions, the machine's and the cockpit's, as last handed out (lib/cockpitCaptions.js); null
        // before the first.
        this._litCaptions = null;
        // The cockpit's half of them, followed at its client's events (its own listener) and at the Samples; and the
        // two halves last joined, so a Sample with neither changed joins nothing.
        this._cockpitCaptionsFollower = new CockpitCaptionsFollower(cockpitClient);
        this._cockpitCaptionsListenerId = null;
        this._joinedMachineCaptions = null;
        this._joinedCockpitCaptions = null;
        // Whether each half has given its first state since this enable: the client a Sample or a state, the cockpit
        // client an event. Until a half has, a change of the mark from it shows at once (lib/markFace.js mayMarkFade).
        this._hasMachineHalfReported = false;
        this._hasCockpitHalfReported = false;
        // The dropdown's cockpit part, null until it is made, last.
        this._dropdownSessions = null;
        this._openResourcesItem = null;

        const graphBox = new St.BoxLayout({style_class: GRAPH_BOX_STYLE_CLASS});
        this._machineMark = new MachineMarkSlot();
        graphBox.add_child(this._machineMark);
        this._cpuGraph = this._addGraph(graphBox, client.cpuHistory, CPU_GRAPH_RGBA);
        this._memoryGraph = this._addGraph(graphBox, client.memoryHistory, MEMORY_GRAPH_RGBA);
        this.add_child(graphBox);

        // PanelMenu.Button toggles the menu on a click. The card is frozen until the menu opens: a closed menu
        // draws nothing, and the first unfreeze repaints it at once from the client's latest state.
        this._buildDropdown();
        this._dropdownCard.setFrozen(true);
        this._followCockpitCaptions(() => {
            this._cockpitCaptionsListenerId = cockpitClient.addListener(event => this._onCockpitCaptionsEvent(event));
            this._cockpitCaptionsFollower.judge();
        });
        this._showCaptions();
        // Disconnected first in _onDestroy: destroying an open menu closes it, which emits this again.
        this.menu.connectObject('open-state-changed', (_menu, isOpen) => this._onMenuOpenStateChanged(isOpen),
            this);

        this.connect('notify::hover', () => this._syncHoverLabel());
        // Hidden while hovered (say, a fullscreen window hides the panel): the label must not stay up above it.
        // Mapped again, a graph whose columns changed while it was hidden draws once.
        this.connect('notify::mapped', () => this._onMappedChanged());

        this._hoverLabel = new St.Label({style_class: HOVER_LABEL_STYLE_CLASS, visible: false});
        // The label's first width after it is shown can be stale: one hidden across a display-scale change
        // measures at the old scale until it is allocated again. Placing it again once its width settles (and
        // when the scale changes while it is up) keeps it centred. The label is destroyed with the indicator,
        // and its handlers with it.
        this._hoverLabel.connect('notify::width', () => this._queuePlaceShownHoverLabel());
        Main.layoutManager.addTopChrome(this._hoverLabel);
        this._captionsTooltip = new CockpitTooltip();
        this._captionsRow.setTooltip(this._captionsTooltip);
        this._historyListenerId = client.addHistoryListener(() => this._onHistoriesChanged());
        St.ThemeContext.get_for_stage(global.stage).connectObject(
            'notify::scale-factor', () => this._queuePlaceShownHoverLabel(), this);
        this._dropdownSessions = new DropdownSessions({
            menu: this.menu, dropdownCard: this._dropdownCard, cockpitClient, errorLog, onSessionActivated,
            lengthsMeasurer,
        });
        this._dropdownSessions.followCockpitState();
    }

    /**
     * Fills the menu: the lit captions above a second card, in one non-reactive item (it takes neither focus nor the
     * menu's clicks; the captions' cells take the pointer themselves, machineCaptionsRow.js), and the "Open Resources"
     * item; the sessions item goes between them, once the cockpit
     * has answered (dropdownSessions.js). The card is not placed on a monitor: the menu lays it out.
     *
     * @returns {void}
     */
    _buildDropdown() {
        const cardItem = new PopupMenu.PopupBaseMenuItem(CARD_ITEM_PROPERTIES);
        cardItem.orientation = Clutter.Orientation.VERTICAL;
        cardItem.add_style_class_name(CARD_ITEM_CAPTIONS_STYLE_CLASS);
        this._captionsRow = new MachineCaptionsRow({
            captionTooltipLinesNow: this._captionTooltipLinesNow,
            onWaitingActivated: () => this._onWaitingCaptionActivated(),
            litCaptionDestinationNow: caption => this._litCaptionDestinationNow(caption),
            onDestinationActivated: destination => this._onCaptionDestinationActivated(destination),
        });
        cardItem.add_child(this._captionsRow);
        this._dropdownCard = new PulseCard(this._client);
        cardItem.add_child(this._dropdownCard);
        this.menu.addMenuItem(cardItem);

        this._openResourcesItem = new PopupMenu.PopupMenuItem(OPEN_RESOURCES_LABEL);
        this._openResourcesItem.connect('activate', () => openResourcesApp());
        this.menu.addMenuItem(this._openResourcesItem);
        this._syncOpenResourcesVisibility();
    }

    /**
     * A cockpit client event, for the captions: a state or sources event judges the cockpit's half again and shows
     * the captions, open or closed, seen or not, so they follow the cockpit at once, and once they are shown notes
     * that the cockpit's half has given its first state, so its later changes of the mark may fade. The note is in
     * the guarded step, after the show: a judge or a show that throws leaves it unnoted, so a half never shown is
     * never taken as given and its first show after an enable is at once. Its own listener, so they follow it whether
     * or not the dropdown's sessions item was built. Never thrown into the client's listener loop.
     *
     * @param {object} event - The client's event.
     * @returns {void}
     */
    _onCockpitCaptionsEvent(event) {
        if (event.type === CockpitClientEventType.LAYOUT)
            return;
        this._followCockpitCaptions(() => {
            this._cockpitCaptionsFollower.judge();
            this._showCaptions();
            this._hasCockpitHalfReported = true;
        });
    }

    /**
     * Runs one step of following the cockpit's half of the captions, so a failure never stops the indicator's tick or
     * reaches the client's listener loop: it is logged on the shared error log under the captions' own context,
     * rate-limited, and the captions keep the cockpit's half last judged.
     *
     * @param {() => void} step - What to run.
     * @returns {void}
     */
    _followCockpitCaptions(step) {
        try {
            step();
        } catch (error) {
            const errorText = describeErrorWithStack(error);
            this._errorLog.log(`${COCKPIT_CAPTIONS_FAILURE_CONTEXT}: ${errorText}`, COCKPIT_CAPTIONS_FAILURE_CONTEXT);
        }
    }

    /**
     * Reacts to the menu opening or closing: the dropdown card is unfrozen (and repaints at once) while the menu
     * is open and frozen while it is closed, and so is the Sessions tile; "Open Resources" is shown only if an app is
     * installed (checked at every change, since apps come and go), before the tile is laid out, since the tile takes
     * the room the rest of the menu leaves; and the hover label is hidden on open and may come back on close.
     *
     * @param {boolean} isOpen - True once the menu is open, false once it is closed.
     * @returns {void}
     */
    _onMenuOpenStateChanged(isOpen) {
        this._dropdownCard.setFrozen(!isOpen);
        this._syncOpenResourcesVisibility();
        this._dropdownSessions?.followMenu(isOpen);
        if (!isOpen)
            this._captionsRow.forgetHoveredCaption();
        this._syncHoverLabel();
    }

    /**
     * The dropdown's lit "N waiting on you" was clicked: the menu closes first, as a session row's click closes it
     * (dropdownSessions.js _onSessionActivated: itemActivated, the stock fade, with the menu's state and its grab
     * changed at once), then the extension takes the user to the session that has waited longest. Neither step throws
     * into the cell's release handler: each failure is logged, and a failed close still activates.
     *
     * @returns {void}
     */
    _onWaitingCaptionActivated() {
        this._runCaptionClickStep(WAITING_CLICK_FAILURE_PREFIX, 'close the menu', () => this.menu.itemActivated());
        this._runCaptionClickStep(WAITING_CLICK_FAILURE_PREFIX, 'go to the longest wait',
            () => this._onWaitingActivated());
    }

    /**
     * A wait, Swapping or Offline lit in the dropdown was clicked: the menu closes first, as for "N waiting on you",
     * then where it goes opens (Resources on the page that shows more of it, or a settings panel), through the
     * extension's opener (destinations.js). Neither step throws into the cell's release handler.
     *
     * @param {import('./lib/clickDestinations.js').Destination} destination - Where it goes.
     * @returns {void}
     */
    _onCaptionDestinationActivated(destination) {
        this._runCaptionClickStep(DESTINATION_CLICK_FAILURE_PREFIX, 'close the menu', () => this.menu.itemActivated());
        this._runCaptionClickStep(DESTINATION_CLICK_FAILURE_PREFIX, 'open where it goes',
            () => this._openDestination(destination));
    }

    /**
     * Runs one step of a click on one of the dropdown's captions, logging a failure on the shared error log,
     * rate-limited by its context, so one failure repeating with another error text or stack is written once per
     * interval.
     *
     * @param {string} failurePrefix - Which click it is, as the journal line starts.
     * @param {string} stepName - What the step does, as "could not ..." words it.
     * @param {function(): void} step - The step.
     * @returns {void}
     */
    _runCaptionClickStep(failurePrefix, stepName, step) {
        try {
            step();
        } catch (error) {
            const context = `${failurePrefix} could not ${stepName}`;
            const errorText = describeErrorWithStack(error);
            this._errorLog.log(`${context}: ${errorText}`, context);
        }
    }

    /**
     * @returns {import('./lib/cockpitCaptions.js').CaptionsLit|null} The lit captions, the machine's and the
     *     cockpit's in the one order, as last judged: the same object until a caption lights or unlights or the
     *     waiting count changes; null only before the first.
     */
    get litCaptions() {
        return this._litCaptions;
    }

    /**
     * The measurer's lengths changed (the extension forwards its onLengthsChanged): the dropdown's cockpit part lays
     * its Sessions tile out again if the menu is open (dropdownSessions.js onLengthsChanged).
     *
     * @returns {void}
     */
    onLengthsChanged() {
        this._dropdownSessions?.onLengthsChanged();
    }

    /**
     * Reacts to the indicator being mapped or unmapped: the hover label follows, and once the indicator is mapped
     * again each graph whose columns changed while it was not draws once, now (the repaint owed).
     *
     * @returns {void}
     */
    _onMappedChanged() {
        this._syncHoverLabel();
        this._queueRepaintsOfChangedGraphs();
    }

    /**
     * Adds one mini graph, which draws its history on every repaint.
     *
     * @param {St.BoxLayout} graphBox - Where the graph goes.
     * @param {import('./lib/history.js').RingBuffer} history - The fractions it draws.
     * @param {number[]} fillRgba - The graph's colour, as [red, green, blue, alpha], each 0–1.
     * @returns {TopbarGraph} The graph, which has drawn nothing yet.
     */
    _addGraph(graphBox, history, fillRgba) {
        const drawingArea = new St.DrawingArea({style: GRAPH_SIZE_STYLE, y_align: Clutter.ActorAlign.CENTER});
        const topbarGraph = {drawingArea, history, fillRgba, drawnColumns: null};
        drawingArea.connect('repaint', () => this._paintGraph(topbarGraph));
        graphBox.add_child(drawingArea);
        return topbarGraph;
    }

    /**
     * The columns a graph's history gives now: its newest TOPBAR_HISTORY_SAMPLES, right-aligned, quantised to whole
     * device pixels of the given height and resource scale.
     *
     * @param {TopbarGraph} topbarGraph - The graph.
     * @param {number} heightPx - Its height in logical pixels.
     * @param {number} resourceScale - Its resource scale.
     * @returns {import('./lib/topbarColumns.js').GraphColumns} The columns, with the level count they were quantised
     *     to.
     */
    _currentColumns(topbarGraph, heightPx, resourceScale) {
        const newestFractions = topbarGraph.history.lastValues(TOPBAR_HISTORY_SAMPLES);
        const slotFractions = padWithLeadingGaps(newestFractions, TOPBAR_HISTORY_SAMPLES);
        return {
            columns: quantisedColumns(slotFractions, heightPx, resourceScale),
            levelCount: deviceLevelCount(heightPx, resourceScale),
        };
    }

    /**
     * Draws a graph's current columns (columnFractions, so the levels drawn are the levels compared), records them as
     * the columns it last drew with the height it drew them at, and frees the context whatever happens (as the
     * shell's own drawing areas do). The repaint handler is the one place the graph's size and cairo context may be
     * read: St allows both only while it repaints. St emits repaint on its own too (at the first allocation, on a
     * style or a scale change), so the columns are always computed here, from the history at the size and scale
     * being drawn: it never draws stale levels, and the next comparison is against what is on screen.
     *
     * @param {TopbarGraph} topbarGraph - The graph being repainted.
     * @returns {void}
     */
    _paintGraph(topbarGraph) {
        const {drawingArea, fillRgba} = topbarGraph;
        const [widthPx, heightPx] = drawingArea.get_surface_size();
        const resourceScale = drawingArea.get_resource_scale();
        const columnsToDraw = this._currentColumns(topbarGraph, heightPx, resourceScale);
        const slotFractions = columnFractions(columnsToDraw.columns, heightPx, resourceScale);
        const cr = drawingArea.get_context();
        try {
            drawAreaGraph(cr, widthPx, heightPx, slotFractions, fillRgba, BASELINE_RGBA);
            topbarGraph.drawnColumns = {...columnsToDraw, heightPx};
        } finally {
            cr.$dispose();
        }
    }

    /**
     * Says whether a graph must draw again (lib/topbarColumns.js isGraphRepaintNeeded): only while the indicator is
     * mapped, and only when it has drawn nothing yet or the columns its history gives now differ from the ones it
     * last drew, or were quantised to another number of device pixels. The current columns are quantised at the
     * height recorded by the last repaint and the live resource scale: St reports a drawing area's size only inside
     * its repaint handler, and repaints by itself on any change of size, so the size is never read here. Unmapped it
     * computes nothing and answers false, and the columns last drawn stay as they are: the repaint is owed, and the
     * first comparison once the indicator is mapped again (notify::mapped) draws it. False once destroyed.
     *
     * @param {TopbarGraph} topbarGraph - The graph.
     * @returns {boolean} True when a repaint would change what the graph shows.
     */
    _isRepaintNeeded(topbarGraph) {
        if (this._client === null || !this.mapped)
            return false;
        const {drawingArea, drawnColumns} = topbarGraph;
        // Nothing drawn yet means no height to quantise at; isGraphRepaintNeeded answers true without one.
        const currentColumns = drawnColumns === null ? null
            : this._currentColumns(topbarGraph, drawnColumns.heightPx, drawingArea.get_resource_scale());
        return isGraphRepaintNeeded({drawnColumns, currentColumns});
    }

    /**
     * Asks each graph that must draw again for a repaint: the one place the indicator asks, since St.DrawingArea's
     * repaint is neither cheap nor lazy. Both graphs are asked in the same notification, so a tick costs one frame at
     * most, and none when no column changed or the indicator is unmapped.
     *
     * @returns {void}
     */
    _queueRepaintsOfChangedGraphs() {
        for (const topbarGraph of [this._cpuGraph, this._memoryGraph]) {
            if (this._isRepaintNeeded(topbarGraph))
                topbarGraph.drawingArea.queue_repaint();
        }
    }

    /**
     * Shows the lit captions (the cockpit's half first followed, guarded, for a stale verdict the clock alone moved,
     * and only while the cockpit client is live, so with none nothing is made or run for it), and then, at a Sample
     * or a state, notes that the machine's half has given its first state, so its later changes of the mark may fade;
     * redraws the graphs whose columns changed once the client's histories have changed (a Sample, a state, or no
     * data), refreshes the hover label while it is up, from the latest snapshot, so it never shows an older sample
     * than the graphs do, gives the dropdown's Sessions tile its Sample (dropdownSessions.js onSample), after the
     * captions, whose line the tile's room is made of, and last refreshes the tooltip of a hovered caption of the
     * dropdown (nothing with none hovered), so a refresh can never cost the tile its Sample.
     *
     * @returns {void}
     */
    _onHistoriesChanged() {
        if (this._cockpitCaptionsFollower.isClockFollowed)
            this._followCockpitCaptions(() => this._cockpitCaptionsFollower.followClock());
        this._showCaptions();
        if (isDataHistoryChange(this._client.newestHistoryChange))
            this._hasMachineHalfReported = true;
        this._queueRepaintsOfChangedGraphs();
        if (this._isHoverLabelShown) {
            this._updateHoverLabelText();
            this._placeHoverLabel();
        }
        this._dropdownSessions?.onSample();
        this._captionsRow.refreshHoveredCaption();
    }

    /**
     * Shows the hover label after the delay while the pointer is on the indicator and the menu is closed, and hides
     * it at once when the pointer leaves, the indicator is hidden or the menu opens. A no-op once destroyed.
     *
     * @returns {void}
     */
    _syncHoverLabel() {
        if (this._hoverLabel === null)
            return;
        if (this.hover && this.mapped && !this.menu.isOpen) {
            this._scheduleHoverLabel();
        } else {
            this._cancelHoverLabelTimeout();
            this._hideHoverLabel();
        }
    }

    /**
     * Starts the delay before the hover label shows, unless it is already pending or shown.
     *
     * @returns {void}
     */
    _scheduleHoverLabel() {
        if (this._showHoverLabelTimeoutId !== null || this._isHoverLabelShown)
            return;
        this._showHoverLabelTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_LABEL_DELAY_MS, () => {
            this._showHoverLabelTimeoutId = null;
            this._showHoverLabel();
            return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(this._showHoverLabelTimeoutId, HOVER_LABEL_TIMEOUT_NAME);
    }

    /**
     * Removes the pending show of the hover label, if any.
     *
     * @returns {void}
     */
    _cancelHoverLabelTimeout() {
        if (this._showHoverLabelTimeoutId === null)
            return;
        GLib.source_remove(this._showHoverLabelTimeoutId);
        this._showHoverLabelTimeoutId = null;
    }

    /**
     * Fades the hover label in below the indicator, with the latest numbers.
     *
     * @returns {void}
     */
    _showHoverLabel() {
        const label = this._hoverLabel;
        this._isHoverLabelShown = true;
        this._updateHoverLabelText();
        label.opacity = TRANSPARENT_OPACITY;
        label.show();
        this._placeHoverLabel();
        label.ease({
            opacity: OPAQUE_OPACITY,
            duration: HOVER_LABEL_FADE_IN_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    /**
     * Fades the hover label out. A show that starts meanwhile replaces the fade, and the label then stays up.
     *
     * @returns {void}
     */
    _hideHoverLabel() {
        if (!this._isHoverLabelShown)
            return;
        this._isHoverLabelShown = false;
        const label = this._hoverLabel;
        label.ease({
            opacity: TRANSPARENT_OPACITY,
            duration: HOVER_LABEL_FADE_OUT_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            // Runs only when the fade finishes, never when a show or a destroy stops it first.
            onComplete: () => label.hide(),
        });
    }

    /**
     * Sets the hover label's text from the client's latest snapshot and the lit captions' words as last handed out;
     * lib/format.js says "no data since HH:MM" rather than show a stale number as live.
     *
     * @returns {void}
     */
    _updateHoverLabelText() {
        const client = this._client;
        this._hoverLabel.text = hoverLabel(client.latestSnapshot, client.lastGoodClockLabel, this._litCaptions.words);
    }

    /**
     * Joins the machine's lit captions and the cockpit's half as last followed, in the one order
     * (lib/cockpitCaptions.js litCaptionsOf), keeps the answer held while the next lights the same (keptCaptionsLit),
     * and hands it to the mark (the disc with the waiting count, else the ring) and the dropdown's caption line; each
     * touches an actor only when a caption lit or unlit, or the count changed. The mark's change, and the caption
     * line's, may fade only when each half that changed had given its first state before this join (lib/markFace.js
     * mayMarkFade). Then, where the answer held is a new one, it tells whoever asked to follow it
     * (onLitCaptionsChanged: the cockpit's caption plates), with the mark's own mayFade. With neither half changed
     * since the last join (each keeps its object while unchanged) it does nothing.
     *
     * @returns {void}
     */
    _showCaptions() {
        const machineCaptions = this._client.litMachineCaptions;
        const cockpitCaptions = this._cockpitCaptionsFollower.captions;
        const isMachineHalfChanged = machineCaptions !== this._joinedMachineCaptions;
        const isCockpitHalfChanged = cockpitCaptions !== this._joinedCockpitCaptions;
        if (!isMachineHalfChanged && !isCockpitHalfChanged)
            return;
        this._joinedMachineCaptions = machineCaptions;
        this._joinedCockpitCaptions = cockpitCaptions;
        const judgedCaptions = litCaptionsOf({machineCaptions, cockpitCaptions});
        const previousLitCaptions = this._litCaptions;
        this._litCaptions = keptCaptionsLit(previousLitCaptions, judgedCaptions);
        const mayFade = mayMarkFade({
            isMachineHalfChanged, hasMachineHalfReported: this._hasMachineHalfReported,
            isCockpitHalfChanged, hasCockpitHalfReported: this._hasCockpitHalfReported,
        });
        this._machineMark.setMark({
            isRingLit: this._litCaptions.captions.length > 0, waitingCount: this._litCaptions.waitingCount, mayFade,
        });
        this._captionsRow.setCaptions(this._litCaptions, {mayFade});
        if (this._litCaptions !== previousLitCaptions)
            this._onLitCaptionsChanged(this._litCaptions, {mayFade});
    }

    /**
     * Places the hover label again before the next frame, if it is up. notify::width comes during allocation, and
     * moving an actor then leaves it needing an allocation, which Clutter warns about; a BEFORE_REDRAW later moves
     * it before the next frame instead, as the shell's own layout.js does. Several calls before then queue one.
     *
     * @returns {void}
     */
    _queuePlaceShownHoverLabel() {
        if (this._placeHoverLabelLaterId !== null || !this._isHoverLabelShown)
            return;
        this._placeHoverLabelLaterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._placeHoverLabelLaterId = null;
            this._placeShownHoverLabel();
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Places the hover label again if it is up; a no-op while it is hidden or once the indicator is destroyed.
     *
     * @returns {void}
     */
    _placeShownHoverLabel() {
        if (this._isHoverLabelShown && this._hoverLabel !== null)
            this._placeHoverLabel();
    }

    /**
     * Centres the hover label below the indicator, kept inside the indicator's monitor (lib/layout.js
     * hoverLabelPosition). Called only after the label's text is set, and it measures the label's natural width
     * for that text: get_width() can still answer with the allocation of the previous text, which put the label
     * off-centre by a pixel or two.
     *
     * @returns {void}
     */
    _placeHoverLabel() {
        const label = this._hoverLabel;
        const [indicatorX, indicatorY] = this.get_transformed_position();
        const indicatorRect = {
            x: indicatorX,
            y: indicatorY,
            width: this.allocation.get_width(),
            height: this.allocation.get_height(),
        };
        const [, labelNaturalWidthPx] = label.get_preferred_width(UNCONSTRAINED_HEIGHT);
        // findMonitorForActor answers null only for an actor on no monitor; the whole stage is the fallback then.
        const monitorRect = Main.layoutManager.findMonitorForActor(this) ??
            {x: STAGE_LEFT_EDGE_PX, width: global.stage.width};
        const gapPx = label.get_theme_node().get_length(HOVER_LABEL_Y_OFFSET_PROPERTY);
        const {x, y} = hoverLabelPosition(indicatorRect, labelNaturalWidthPx, gapPx, monitorRect);
        label.set_position(x, y);
    }

    /**
     * Shows "Open Resources" only while a system monitor is installed.
     *
     * @returns {void}
     */
    _syncOpenResourcesVisibility() {
        this._openResourcesItem.visible = findResourcesApp() !== undefined;
    }

    /**
     * Removes everything the indicator added outside itself: the display-scale handler, the hover label's pending
     * placement and pending show, its client listener, the captions' cockpit client listener, the dropdown's cockpit
     * part (dropdownSessions.js destroy: its cockpit client listener, its pacing, its tile and its tooltip), the
     * dropdown card (its own listener goes with it), the caption line's tooltip and the hover label itself
     * (destroying each also takes it out of the chrome, with its own handlers). Runs on the 'destroy' signal, which
     * PanelMenu.Button connects, so it runs however the indicator is destroyed.
     *
     * @returns {void}
     */
    _onDestroy() {
        this.menu.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        if (this._placeHoverLabelLaterId !== null) {
            global.compositor.get_laters().remove(this._placeHoverLabelLaterId);
            this._placeHoverLabelLaterId = null;
        }
        this._cancelHoverLabelTimeout();
        if (this._historyListenerId !== null) {
            this._client.removeHistoryListener(this._historyListenerId);
            this._historyListenerId = null;
        }
        if (this._cockpitCaptionsListenerId !== null) {
            this._cockpitClient.removeListener(this._cockpitCaptionsListenerId);
            this._cockpitCaptionsListenerId = null;
        }
        this._dropdownSessions?.destroy();
        this._dropdownSessions = null;
        this._dropdownCard?.destroy();
        this._dropdownCard = null;
        this._openResourcesItem = null;
        this._machineMark = null;
        this._captionsRow = null;
        this._captionsTooltip?.destroy();
        this._captionsTooltip = null;
        this._hoverLabel?.destroy();
        this._hoverLabel = null;
        this._isHoverLabelShown = false;
        this._client = null;
        this._cockpitClient = null;
        super._onDestroy();
    }
});
