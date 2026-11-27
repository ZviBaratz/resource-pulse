// The top-bar indicator: two mini area graphs, CPU then memory, with no text, and left of them the mark
// (machineMark.js): a disc with the count while a session waits on you, else a ring while any other caption, the
// machine's or the cockpit's, is lit. The numbers, and the lit captions after them, appear in a label below it once
// the pointer has rested on it for HOVER_LABEL_DELAY_MS (never while the menu is open).
// A click opens a dropdown: the lit captions (machineCaptionsRow.js) above a second card (card.js), in one item, the
// card unfrozen exactly while the menu is open; under it, once the cockpit has answered, the cockpit's Sessions tile
// (sessionsTile.js), live exactly while the menu is open, whose row click closes the menu and takes the user to the
// session; and an "Open Resources" item (cockpitCards.js finds and opens the app, as the cockpit's system card does).
//
// The Sessions tile is one column as wide as the card above it and as tall as the room the panel's monitor leaves the
// menu, between a floor and a cap (lib/dropdownSessionsLayout.js), drawn at the lengths the extension's measurer reads
// (cockpitLengthsMeasurer.js), or at the defaults where it has none. It is laid out at every open, and again while the
// menu is open when those lengths change or the rest of the menu changes height. It is built when the cockpit first
// answers, not with the indicator: an install with no cockpit service never builds it.
//
// The tile is paced as the cockpit layer's own tiles are, by the one CockpitSourcePacing and data-card drawing they
// share (cockpitSourceDrawing.js): opening the menu draws it at once from what the cockpit client holds; while it is
// open a read is drawn at once and a Changed on the next Sample (this indicator's history listener); closed, it is
// frozen and nothing waits. The cockpit's part never takes the indicator down: it is built under a guard (a failure
// leaves v2's dropdown), and its every lay-out, draw, event and click logs a failure on the shared error log rather
// than throw it into a menu signal handler, a client's listener loop, the theme's signal handler or a row's click
// handler.
//
// The mark and the captions join the machine's lit captions (lib/machineCaptions.js), which the client judges from
// every Sample, and the cockpit's (lib/cockpitCaptions.js CockpitCaptionsFollower), judged at each cockpit client
// event through a listener of their own and, at a Sample, only once a source's stale verdict moved with the clock.
// This history listener joins them only when either half changed, and each touches an actor only when a caption
// lights or unlights, or the count changes. Following the cockpit's half is guarded like the rest of the cockpit's
// part, so it never stops the graphs.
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
import {findResourcesApp, openResourcesApp} from './cockpitCards.js';
import {CockpitSourcePacing, drawCockpitDataCard} from './cockpitSourceDrawing.js';
import {CockpitTooltip} from './cockpitTooltip.js';
import {drawAreaGraph, padWithLeadingGaps} from './graph.js';
import {
    COCKPIT_SESSIONS_CARD_ID, CockpitClientEventType, HOVER_LABEL_DELAY_MS, HOVER_LABEL_FADE_IN_MS,
    HOVER_LABEL_FADE_OUT_MS, TOPBAR_HISTORY_SAMPLES,
} from './lib/constants.js';
import {
    BASELINE_RGBA, CPU_GRAPH_RGBA, MEMORY_GRAPH_RGBA, TOPBAR_GRAPH_HEIGHT_PX, TOPBAR_GRAPH_WIDTH_PX,
} from './lib/drawingConstants.js';
import {CockpitCaptionsFollower, keptCaptionsLit, litCaptionsOf} from './lib/cockpitCaptions.js';
import {isDropdownSessionsItemShown} from './lib/cockpitWiring.js';
import {
    dropdownSessionsFirstRowCount, dropdownSessionsHeightPx, dropdownSessionsLayout,
} from './lib/dropdownSessionsLayout.js';
import {describeErrorWithStack} from './lib/errorLog.js';
import {hoverLabel} from './lib/format.js';
import {hoverLabelPosition} from './lib/layout.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from './lib/sessionsFlow.js';
import {runEveryStep} from './lib/teardown.js';
import {columnFractions, deviceLevelCount, isGraphRepaintNeeded, quantisedColumns} from './lib/topbarColumns.js';
import {MachineCaptionsRow} from './machineCaptionsRow.js';
import {MachineMarkSlot} from './machineMark.js';
import {SessionsTile} from './sessionsTile.js';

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
/** The dropdown's sessions item: the stylesheet gives it its padding. */
const SESSIONS_ITEM_STYLE_CLASS = 'rp-cockpit-menu-sessions-item';
/** The sessions item takes neither focus nor clicks itself: its tile's rows take the pointer. */
const SESSIONS_ITEM_PROPERTIES = {reactive: false, can_focus: false, style_class: SESSIONS_ITEM_STYLE_CLASS};
/** The sessions item's place in the menu: right under the card item (the first), above "Open Resources". */
const SESSIONS_ITEM_MENU_POSITION = 1;
/** The one cockpit tile the dropdown draws, by its card id: its pacing's drawn card ids. */
const DROPDOWN_COCKPIT_CARD_IDS = Object.freeze([COCKPIT_SESSIONS_CARD_ID]);
/** The dropdown, as its pacing's journal line names it (cockpitSourceDrawing.js). */
const PACING_SURFACE_NAME = 'the dropdown';
/** The error log's context for a failure following the cockpit's half of the captions. */
const COCKPIT_CAPTIONS_FAILURE_CONTEXT = 'the top bar\'s captions could not follow the cockpit';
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
/**
 * Clutter's for_height of -1: an actor's width for its own height, with no height constraint (the hover label's, and
 * the dropdown's system card's).
 */
const UNCONSTRAINED_HEIGHT = -1;
/** Clutter's for_width of -1: an actor's height for its own width (the dropdown's menu and its Sessions tile's). */
const UNCONSTRAINED_WIDTH = -1;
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
     * that could throw, so a failed construction leaves nothing in the shell. Last it follows the cockpit's state,
     * which builds the dropdown's Sessions tile once the cockpit has answered (it adds to the chrome too, its
     * tooltip), under its own guard: it never throws, and its failure leaves v2's dropdown.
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
     * @returns {void}
     */
    _init(client, {cockpitClient, errorLog, onSessionActivated, lengthsMeasurer}) {
        super._init(MENU_ALIGNMENT, ACCESSIBLE_NAME);
        // Every field _onDestroy reads is set before anything below can throw.
        this._client = client;
        this._cockpitClient = cockpitClient;
        this._errorLog = errorLog;
        this._activateSessionInExtension = onSessionActivated;
        this._lengthsMeasurer = lengthsMeasurer;
        this._hoverLabel = null;
        this._isHoverLabelShown = false;
        this._showHoverLabelTimeoutId = null;
        this._placeHoverLabelLaterId = null;
        this._historyListenerId = null;
        this._dropdownCard = null;
        this._machineMark = null;
        this._captionsRow = null;
        // The lit captions, the machine's and the cockpit's, as last handed out (lib/cockpitCaptions.js); null
        // before the first.
        this._litCaptions = null;
        // The cockpit's half of them, followed at its client's events (its own listener) and at the Samples; and the
        // two halves last joined, so a Sample with neither changed joins nothing.
        this._cockpitCaptionsFollower = new CockpitCaptionsFollower(cockpitClient);
        this._cockpitCaptionsListenerId = null;
        this._joinedMachineCaptions = null;
        this._joinedCockpitCaptions = null;
        // The dropdown's Sessions tile, its item, its own tooltip and its pacing, all null while it is not built (or
        // its build failed); the cockpit client listener, null once removed; the placement last handed to the tile,
        // as text, null until it is laid out.
        this._sessionsItem = null;
        this._sessionsTile = null;
        this._sessionsTooltip = null;
        this._sessionsPacing = null;
        this._cockpitListenerId = null;
        this._sessionsTileLayoutText = null;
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
        this._historyListenerId = client.addHistoryListener(() => this._onHistoriesChanged());
        St.ThemeContext.get_for_stage(global.stage).connectObject(
            'notify::scale-factor', () => this._queuePlaceShownHoverLabel(), this);
        this._followCockpitState();
    }

    /**
     * Fills the menu: the lit captions above a second card, in one non-reactive item (it is display-only, and takes
     * neither focus nor clicks), and the "Open Resources" item; the sessions item goes between them, once the cockpit
     * has answered (_addSessionsItem). The card is not placed on a monitor: the menu lays it out.
     *
     * @returns {void}
     */
    _buildDropdown() {
        const cardItem = new PopupMenu.PopupBaseMenuItem(CARD_ITEM_PROPERTIES);
        cardItem.orientation = Clutter.Orientation.VERTICAL;
        cardItem.add_style_class_name(CARD_ITEM_CAPTIONS_STYLE_CLASS);
        this._captionsRow = new MachineCaptionsRow();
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
     * Follows the cockpit's state: adds the cockpit client listener, then shows the sessions item if the cockpit has
     * already answered, which builds it (_syncSessionsItem). It runs last in _init, after every step that can throw,
     * as everything that adds to the shell does; the build is under its own guard (_addSessionsItem).
     *
     * @returns {void}
     */
    _followCockpitState() {
        this._cockpitListenerId = this._cockpitClient.addListener(event => this._onCockpitEvent(event));
        this._syncSessionsItem();
    }

    /**
     * Adds the sessions item under the card item, under a guard (the cockpit never takes the indicator
     * down): on a failure whatever was half-built is destroyed first, with the cockpit client listener (so a throw
     * from the log cannot leave the tooltip's label in the chrome, and nothing builds again), then the failure is
     * logged, and the item is left out, so the dropdown is v2's. It runs when the cockpit first answers, from the
     * cockpit client's listener or from _init, never from a menu signal.
     *
     * @returns {void}
     */
    _addSessionsItem() {
        try {
            this._buildSessionsItem();
        } catch (error) {
            this._destroySessionsItem();
            this._logCockpitFailure('be built, so the dropdown shows the system card alone', error);
        }
    }

    /**
     * Builds the sessions item: a SessionsTile with its own tooltip, whose row click reaches _onSessionActivated,
     * with the rows one column at the tile's cap lists at the lengths of now (lib/dropdownSessionsLayout.js
     * dropdownSessionsFirstRowCount: fewer than the cockpit's tile builds), in a non-reactive, unfocusable item, put
     * in the menu right under the card item. The tile always takes the pointer (the open menu is above every window)
     * and is frozen until it is shown with the menu open, as the system card is; its own CockpitSourcePacing paces it.
     * It is placed when it is shown (_showLatestSessions), never here: the menu's room is read only as it opens.
     *
     * @returns {void}
     * @throws {Error} Whatever a step threw; _addSessionsItem destroys what was built.
     */
    _buildSessionsItem() {
        this._sessionsTooltip = new CockpitTooltip();
        this._sessionsTile = new SessionsTile({
            tooltip: this._sessionsTooltip, onSessionActivated: sessionId => this._onSessionActivated(sessionId),
            firstRowCount: dropdownSessionsFirstRowCount(this._sessionsTileLengths().lengths),
        });
        this._sessionsTile.setInteractive(true);
        this._sessionsTile.setFrozen(true);
        this._sessionsItem = new PopupMenu.PopupBaseMenuItem(SESSIONS_ITEM_PROPERTIES);
        this._sessionsItem.add_child(this._sessionsTile);
        this.menu.addMenuItem(this._sessionsItem, SESSIONS_ITEM_MENU_POSITION);
        this._sessionsPacing = new CockpitSourcePacing({
            cockpitClient: this._cockpitClient, drawnCardIds: () => DROPDOWN_COCKPIT_CARD_IDS,
            drawCard: () => this._drawSessionsTile(), errorLog: this._errorLog, surfaceName: PACING_SURFACE_NAME,
        });
    }

    /**
     * Shows the sessions item only once the cockpit has answered (lib/cockpitWiring.js isDropdownSessionsItemShown),
     * building it the first time (_addSessionsItem). An item that comes to be shown while the menu is open shows the
     * latest at once (_showLatestSessions), as an open does: a new tile is frozen and unplaced, and one placed while
     * hidden was placed against a menu without it. Nothing once its build has failed.
     *
     * @returns {void}
     */
    _syncSessionsItem() {
        const isShown = isDropdownSessionsItemShown(this._cockpitClient.state);
        const wasShown = this._sessionsItem?.visible === true;
        if (isShown && this._sessionsItem === null)
            this._addSessionsItem();
        if (this._sessionsItem === null)
            return;
        this._sessionsItem.visible = isShown;
        if (isShown && !wasShown && this.menu.isOpen)
            this._showLatestSessions();
    }

    /**
     * A cockpit client event: a state event shows or hides the sessions item; while the menu is open, the pacing acts
     * on every event (a read drawn at once, a Changed or a pull on the next Sample); closed, nothing else. Never
     * thrown into the client's listener loop.
     *
     * @param {object} event - The client's event.
     * @returns {void}
     */
    _onCockpitEvent(event) {
        this._runCockpitStep('follow a cockpit event', () => {
            if (event.type === CockpitClientEventType.STATE)
                this._syncSessionsItem();
            if (this._sessionsPacing !== null && this.menu.isOpen)
                this._sessionsPacing.onCockpitEvent(event);
        });
    }

    /**
     * A cockpit client event, for the captions: a state or sources event judges the cockpit's half again and shows
     * the captions, open or closed, seen or not, so they follow the cockpit at once. Its own listener, so they follow
     * it whether or not the dropdown's sessions item was built. Never thrown into the client's listener loop.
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
        this._followMenuWithSessionsTile(isOpen);
        this._syncHoverLabel();
    }

    /**
     * The Sessions tile follows the menu: opening shows the latest at once (_showLatestSessions), closing freezes it
     * (_freezeSessionsTile). Nothing when it was not built; never thrown into the menu's signal handler.
     *
     * @param {boolean} isOpen - True once the menu is open, false once it is closed.
     * @returns {void}
     */
    _followMenuWithSessionsTile(isOpen) {
        if (this._sessionsTile === null)
            return;
        if (isOpen)
            this._runCockpitStep('be drawn as the menu opens', () => this._showLatestSessions());
        else
            this._runCockpitStep('be frozen as the menu closes', () => this._freezeSessionsTile());
    }

    /**
     * Lays the Sessions tile out (_layOutSessionsTile), then draws it from what the cockpit client holds now, while it
     * is still frozen (so it only records it), then unfreezes it, which draws that record: the latest at once, at the
     * menu's room, drawn once, waiting for no event (the layer's reveal, setCardFrozen, does the same). What the
     * watch, wanted while the menu is open, brings comes as a Changed, drawn on the next Sample.
     *
     * @returns {void}
     */
    _showLatestSessions() {
        this._layOutSessionsTile();
        this._drawSessionsTile();
        this._sessionsTile.setFrozen(false);
    }

    /**
     * The measurer's lengths changed (the extension forwards its onLengthsChanged): while the menu is open the tile is
     * laid out again at once; while it is closed nothing, since every open lays it out from the figures of then.
     * Never thrown into the theme's signal handler.
     *
     * @returns {void}
     */
    onLengthsChanged() {
        if (!this.menu.isOpen)
            return;
        this._runCockpitStep('be laid out again at new lengths', () => this._layOutSessionsTile());
    }

    /**
     * Places the Sessions tile in the open menu (lib/dropdownSessionsLayout.js): one column at the system card's
     * width, as tall as the room the menu's max-height leaves under the rest of the menu, between the tile's floor and
     * its cap, at the lengths of now (_sessionsTileLengths). The system card's width comes from the stylesheet, so its
     * preferred (natural) width is known as the menu opens; its allocated width is not, until the open menu is laid
     * out on the next frame. The shell sets the menu's max-height as it opens (PanelMenu.Button, whose handler runs
     * before this indicator's), from the panel's monitor's work area, so it is read back from the menu's theme node:
     * the shell's own figure. Every figure is a preferred size or a style, read outside any allocation and any paint.
     * A placement the same as the last one handed is not handed again, so a Sample that changes nothing draws
     * nothing. Nothing while the tile is not built or its item is hidden: an item shown while the menu is open is laid
     * out then (_syncSessionsItem).
     *
     * @returns {void}
     */
    _layOutSessionsTile() {
        if (this._sessionsTile === null || !this._sessionsItem.visible)
            return;
        const {lengths, lineBoxesPx, textWidthsPx} = this._sessionsTileLengths();
        const [, cardWidthPx] = this._dropdownCard.get_preferred_width(UNCONSTRAINED_HEIGHT);
        const heightPx = dropdownSessionsHeightPx({
            menuMostHeightPx: this.menu.actor.get_theme_node().get_max_height(),
            restOfMenuHeightPx: this._restOfMenuHeightPx(), lengths,
        });
        const layout = dropdownSessionsLayout({cardWidthPx, heightPx, lengths, lineBoxesPx, textWidthsPx});
        const layoutText = JSON.stringify(layout);
        if (layoutText === this._sessionsTileLayoutText)
            return;
        this._sessionsTileLayoutText = layoutText;
        this._sessionsTile.setLayout(layout);
        // The tile's new size must reach the menu's sizes, or the next placement reads them with the tile's old
        // height in them. Clutter passes an actor's size change up only when that actor has no relayout pending,
        // and the tile, a fixed size, still has one at the first open after a text-size change made while the
        // menu was closed: its parents would keep its old height until its next change. Its item, not a fixed
        // size, passes it up.
        this._sessionsItem.queue_relayout();
    }

    /**
     * The Sessions tile's lengths, line boxes and text widths, from the measurer's one stored read, so they are always
     * a matched set; with no measurer, the tile's default lengths, and no line boxes or text widths, which the tile
     * reads as its defaults.
     *
     * @returns {{lengths: object, lineBoxesPx: object|null, textWidthsPx: object|null}} What the tile is drawn at.
     */
    _sessionsTileLengths() {
        const lengthsMeasurer = this._lengthsMeasurer;
        if (lengthsMeasurer === null)
            return {lengths: DEFAULT_SESSIONS_TILE_LENGTHS, lineBoxesPx: null, textWidthsPx: null};
        return {
            lengths: lengthsMeasurer.sessionsLengths, lineBoxesPx: lengthsMeasurer.lineBoxesPx,
            textWidthsPx: lengthsMeasurer.textWidthsPx.sessions,
        };
    }

    /**
     * Everything the open menu draws but the Sessions tile: its other items, the sessions item's own padding, and the
     * menu's frame (its box pointer's border and arrow). The box pointer's natural height is not read: St holds it to
     * the menu's max-height, so a tile left too tall by an earlier open would hide what it overflows by. Its frame is
     * its least height less its margins and its content's least height, which nothing holds. Clutter counts an actor's
     * margins in its preferred height, and a panel menu's margins lie outside its max-height (PanelMenu.Button takes
     * them off the work area before it sets it; the theme gives a panel menu a bottom margin of 1.75em), so they are
     * not the menu's to fill. Were a theme to give the box pointer padding of its own, it would be counted here though
     * the max-height does not hold it, which only makes the tile that much shorter.
     *
     * @returns {number} The height, in px.
     */
    _restOfMenuHeightPx() {
        const boxPointer = this.menu.actor;
        const [boxPointerLeastPx] = boxPointer.get_preferred_height(UNCONSTRAINED_WIDTH);
        const boxPointerMarginsPx = boxPointer.margin_top + boxPointer.margin_bottom;
        const [contentLeastPx, contentNaturalPx] = boxPointer.bin.get_preferred_height(UNCONSTRAINED_WIDTH);
        const [, tileNaturalPx] = this._sessionsTile.get_preferred_height(UNCONSTRAINED_WIDTH);
        const menuFramePx = boxPointerLeastPx - boxPointerMarginsPx - contentLeastPx;
        return menuFramePx + contentNaturalPx - tileNaturalPx;
    }

    /**
     * Forgets what the pacing holds (the pending sources and the fallback timeout), freezes the Sessions tile and hides
     * its tooltip: no leave-event reaches a row whose menu closed under the pointer, and a pending show would bring the
     * tooltip up over a closed menu.
     *
     * @returns {void}
     */
    _freezeSessionsTile() {
        this._sessionsPacing.reset();
        this._sessionsTile.setFrozen(true);
        this._sessionsTooltip.hide();
    }

    /**
     * Draws the Sessions tile from the cockpit client (cockpitSourceDrawing.js drawCockpitDataCard: its sessions, or
     * "no data since HH:MM" while the service is gone or the source is stale). A frozen tile only records it.
     *
     * @returns {void}
     */
    _drawSessionsTile() {
        drawCockpitDataCard({
            cardId: COCKPIT_SESSIONS_CARD_ID, card: this._sessionsTile, cockpitClient: this._cockpitClient,
        });
    }

    /**
     * A session row of the dropdown's Sessions tile was clicked: the menu closes first, whatever the activation then
     * does, then the extension's activation path takes the user to the session. It closes as an activated
     * menu item closes it (itemActivated): with the stock fade, while the menu's state, its
     * open-state-changed and the release of its grab all happen at once (GNOME Shell 50's popupMenu.js), so the
     * activation runs with the menu closed and the grab gone. Neither step throws into the row's click handler: each
     * failure is logged, and a failed close still activates.
     *
     * @param {string} sessionId - The clicked session's id.
     * @returns {void}
     */
    _onSessionActivated(sessionId) {
        this._runCockpitStep('close the menu for a session', () => this.menu.itemActivated());
        this._runCockpitStep('activate a session', () => this._activateSessionInExtension(sessionId));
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
     * and only while the cockpit client is live, so with none nothing is made or run for it),
     * redraws the graphs whose columns changed once the client's histories have changed (a Sample, a state, or no
     * data), refreshes the hover label while it is up, from the latest snapshot, so it never shows an older sample
     * than the graphs do, and last gives the dropdown's Sessions tile its Sample (_onCockpitSample), after the
     * captions, whose line the tile's room is made of.
     *
     * @returns {void}
     */
    _onHistoriesChanged() {
        if (this._cockpitCaptionsFollower.isClockFollowed)
            this._followCockpitCaptions(() => this._cockpitCaptionsFollower.followClock());
        this._showCaptions();
        this._queueRepaintsOfChangedGraphs();
        if (this._isHoverLabelShown) {
            this._updateHoverLabelText();
            this._placeHoverLabel();
        }
        this._onCockpitSample();
    }

    /**
     * The dropdown's share of a Sample (this history listener is the dropdown's tick, as the extension's own is the
     * layer's), while the menu is open. First the tile follows the rest of the menu (_layOutSessionsTile): a caption
     * lit or a line of the system card's that comes or goes changes the room the tile has, and a Sample that changes
     * nothing hands the tile nothing. Then the pacing draws what a Changed or a pull left pending, then pulls the
     * Sessions tile's suspect sources (with no layer, or a layout without a Sessions tile, nothing else pulls them;
     * the client refuses a second ask about the same source within its interval, so the layer's ask in the same Sample
     * makes no second GetState). Nothing while the menu is closed or the tile was not built; never thrown into the
     * client's listener loop.
     *
     * @returns {void}
     */
    _onCockpitSample() {
        if (this._sessionsPacing === null || !this.menu.isOpen)
            return;
        this._runCockpitStep('follow the rest of the menu', () => this._layOutSessionsTile());
        this._runCockpitStep('take its Sample', () => this._sessionsPacing.onSample());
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
     * touches an actor only when a caption lit or unlit, or the count changed. With neither half changed since the
     * last join (each keeps its object while unchanged) it does nothing.
     *
     * @returns {void}
     */
    _showCaptions() {
        const machineCaptions = this._client.litMachineCaptions;
        const cockpitCaptions = this._cockpitCaptionsFollower.captions;
        if (machineCaptions === this._joinedMachineCaptions && cockpitCaptions === this._joinedCockpitCaptions)
            return;
        this._joinedMachineCaptions = machineCaptions;
        this._joinedCockpitCaptions = cockpitCaptions;
        const judgedCaptions = litCaptionsOf({machineCaptions, cockpitCaptions});
        this._litCaptions = keptCaptionsLit(this._litCaptions, judgedCaptions);
        this._machineMark.setMark({
            isRingLit: this._litCaptions.captions.length > 0, waitingCount: this._litCaptions.waitingCount,
        });
        this._captionsRow.setCaptions(this._litCaptions);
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
     * Runs one step of the dropdown's cockpit part and logs its failure instead of throwing it (the
     * cockpit never takes the indicator down, and no menu signal handler, client listener loop or row click handler
     * is thrown into).
     *
     * @param {string} stepName - What the step does, as "could not ..." words it, for example 'take its Sample'.
     * @param {function(): void} step - The step.
     * @returns {void}
     */
    _runCockpitStep(stepName, step) {
        try {
            step();
        } catch (error) {
            this._logCockpitFailure(stepName, error);
        }
    }

    /**
     * Logs a failure of the dropdown's cockpit part on the shared error log, rate-limited by its context (the template
     * key), so one failure repeating with another error text or stack is still written once per interval.
     *
     * @param {string} stepName - What failed, as "could not ..." words it.
     * @param {*} error - What it threw.
     * @returns {void}
     */
    _logCockpitFailure(stepName, error) {
        const context = `the dropdown's Sessions tile could not ${stepName}`;
        const errorText = describeErrorWithStack(error);
        this._errorLog.log(`${context}: ${errorText}`, context);
    }

    /**
     * Removes the dropdown's cockpit part, each step guarded (lib/teardown.js runEveryStep), in an order that never
     * calls into a destroyed actor: the cockpit client listener first, so no event reaches what follows; the pacing
     * (its fallback timeout); the tile (which hides the tooltip as it goes, and leaves the item); the item (which
     * leaves the menu); last the tooltip (its label leaves the chrome). The fields are cleared first, the placement
     * last handed with them. What was never built is skipped, so it also undoes a build that failed half-way.
     *
     * @returns {void}
     */
    _destroySessionsItem() {
        const cockpitListenerId = this._cockpitListenerId;
        const sessionsPacing = this._sessionsPacing;
        const sessionsTile = this._sessionsTile;
        const sessionsItem = this._sessionsItem;
        const sessionsTooltip = this._sessionsTooltip;
        this._cockpitListenerId = null;
        this._sessionsPacing = null;
        this._sessionsTile = null;
        this._sessionsItem = null;
        this._sessionsTooltip = null;
        this._sessionsTileLayoutText = null;
        runEveryStep([
            {name: 'remove the cockpit listener', run: () => this._cockpitClient.removeListener(cockpitListenerId)},
            {name: 'destroy the pacing', run: () => sessionsPacing?.destroy()},
            {name: 'destroy the tile', run: () => sessionsTile?.destroy()},
            {name: 'destroy the item', run: () => sessionsItem?.destroy()},
            {name: 'destroy the tooltip', run: () => sessionsTooltip?.destroy()},
        ], (stepName, error) => this._logCockpitFailure(stepName, error));
    }

    /**
     * Removes everything the indicator added outside itself: the display-scale handler, the hover label's pending
     * placement and pending show, its client listener, the captions' cockpit client listener, the dropdown's cockpit
     * part (_destroySessionsItem: its cockpit client listener, its pacing, its tile and its tooltip), the dropdown
     * card (its own listener goes with it) and the hover label itself (destroying it also takes it out of the chrome,
     * with its own handlers). Runs on the 'destroy' signal, which PanelMenu.Button connects, so it runs however the
     * indicator is destroyed.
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
        this._destroySessionsItem();
        this._dropdownCard?.destroy();
        this._dropdownCard = null;
        this._openResourcesItem = null;
        this._machineMark = null;
        this._captionsRow = null;
        this._hoverLabel?.destroy();
        this._hoverLabel = null;
        this._isHoverLabelShown = false;
        this._client = null;
        this._cockpitClient = null;
        this._activateSessionInExtension = null;
        super._onDestroy();
    }
});
