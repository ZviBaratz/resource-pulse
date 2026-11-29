// The top-bar dropdown's cockpit part: once the cockpit has answered, the cockpit's Sessions tile (sessionsTile.js) in
// the indicator's menu (indicator.js), right under the system card's item, live exactly while the menu is open, whose
// row click closes the menu and takes the user to the session.
//
// The Sessions tile is one column as wide as the card above it, no taller than what it lists and never more than the
// room the panel's monitor leaves the menu, between a floor and a cap (lib/dropdownSessionsLayout.js), drawn at the
// lengths the extension's measurer reads (cockpitLengthsMeasurer.js), or at the defaults where it has none. It is laid
// out at every draw, for what it drew, and again while the menu is open when those lengths change or the rest of the
// menu changes height. It is built when the cockpit first answers, not with the indicator: an install with no cockpit
// service never builds it.
//
// The tile is paced as the cockpit layer's own tiles are, by the one CockpitSourcePacing and data-card drawing they
// share (cockpitSourceDrawing.js): opening the menu draws it at once from what the cockpit client holds; while it is
// open a read is drawn at once and a Changed on the next Sample (the indicator's history listener); closed, it is
// frozen and nothing waits. The cockpit's part never takes the indicator down: it is built under a guard (a failure
// leaves v2's dropdown), and its every lay-out, draw, event and click logs a failure on the shared error log rather
// than throw it into a menu signal handler, a client's listener loop, the theme's signal handler or a row's click
// handler.
//
// The indicator makes it last in its _init and hands it the menu's open state, each Sample and each change of the
// measurer's lengths; destroying the indicator destroys it, and with it everything it added.
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {CockpitSourcePacing, drawCockpitDataCard} from './cockpitSourceDrawing.js';
import {CockpitTooltip} from './cockpitTooltip.js';
import {COCKPIT_SESSIONS_CARD_ID, CockpitClientEventType} from './lib/constants.js';
import {isDropdownSessionsItemShown} from './lib/cockpitWiring.js';
import {dropdownSessionsHeightPx, dropdownSessionsLayout} from './lib/dropdownSessionsLayout.js';
import {describeErrorWithStack} from './lib/errorLog.js';
import {DEFAULT_SESSIONS_TILE_LENGTHS} from './lib/sessionsFlow.js';
import {runEveryStep} from './lib/teardown.js';
import {SessionsTile} from './sessionsTile.js';

/** The dropdown's sessions item: the stylesheet gives it its padding. */
const SESSIONS_ITEM_STYLE_CLASS = 'rp-cockpit-menu-sessions-item';
/** The sessions item takes neither focus nor clicks itself: its tile's rows take the pointer. */
const SESSIONS_ITEM_PROPERTIES = {reactive: false, can_focus: false, style_class: SESSIONS_ITEM_STYLE_CLASS};
/** The sessions item's place in the menu: right under the card item (the first), above "Open Resources". */
const SESSIONS_ITEM_MENU_POSITION = 1;
/** The one cockpit tile the dropdown draws, by its card id: its pacing's drawn card ids. */
const DROPDOWN_COCKPIT_CARD_IDS = Object.freeze([COCKPIT_SESSIONS_CARD_ID]);
/**
 * The dropdown, as its pacing's journal line names it (cockpitSourceDrawing.js) and as the measurer knows it among its
 * readers (cockpitLengthsMeasurer.js setReaderShowing).
 */
const DROPDOWN_SURFACE_NAME = 'the dropdown';
/**
 * Clutter's for_height of -1: an actor's width for its own height, with no height constraint (the system card's, and
 * the menu's content's).
 */
const UNCONSTRAINED_HEIGHT = -1;
/** Clutter's for_width of -1: an actor's height for its own width (the dropdown's menu and its Sessions tile's). */
const UNCONSTRAINED_WIDTH = -1;

export class DropdownSessions {
    /**
     * Holds what the dropdown's Sessions tile is built, placed and drawn with. It builds nothing and connects nothing,
     * so it cannot throw: followCockpitState starts it.
     *
     * @param {object} params - The menu and its system card, and the cockpit's part of the dropdown.
     * @param {import('resource:///org/gnome/shell/ui/popupMenu.js').PopupMenu} params.menu - The indicator's menu:
     *     the item goes into it, and its open state, its max-height and its box pointer's sizes are read.
     * @param {import('./card.js').PulseCard} params.dropdownCard - The dropdown's system card, whose width the tile
     *     takes.
     * @param {import('./cockpitClient.js').CockpitClient} params.cockpitClient - The cockpit client: the Sessions
     *     tile's source, its state and its events.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} params.errorLog - The extension's shared error log, where
     *     the cockpit part's failures go.
     * @param {function(string): void} params.onSessionActivated - Called with a session's id when its row is clicked,
     *     once the menu is closed: the extension's activation path.
     * @param {import('./cockpitLengthsMeasurer.js').CockpitLengthsMeasurer|null} params.lengthsMeasurer - The
     *     extension's measurer, whose lengths, line boxes and text widths the Sessions tile is drawn at; null where it
     *     could not be made, and the tile is drawn at the defaults.
     */
    constructor({menu, dropdownCard, cockpitClient, errorLog, onSessionActivated, lengthsMeasurer}) {
        this._menu = menu;
        this._dropdownCard = dropdownCard;
        this._cockpitClient = cockpitClient;
        this._errorLog = errorLog;
        this._activateSessionInExtension = onSessionActivated;
        this._lengthsMeasurer = lengthsMeasurer;
        // The dropdown's Sessions tile, its item, its own tooltip and its pacing, all null while it is not built (or
        // its build failed); the cockpit client listener, null once removed; the placement last handed to the tile,
        // as text, null until it is laid out.
        this._sessionsItem = null;
        this._sessionsTile = null;
        this._sessionsTooltip = null;
        this._sessionsPacing = null;
        this._cockpitListenerId = null;
        this._sessionsTileLayoutText = null;
    }

    /**
     * Follows the cockpit's state: adds the cockpit client listener, then shows the sessions item if the cockpit has
     * already answered, which builds it (_syncSessionsItem). The indicator calls it last in its _init, after every
     * step that can throw, as everything that adds to the shell does; the build is under its own guard
     * (_addSessionsItem).
     *
     * @returns {void}
     */
    followCockpitState() {
        this._cockpitListenerId = this._cockpitClient.addListener(event => this._onCockpitEvent(event));
        this._syncSessionsItem();
    }

    /**
     * Adds the sessions item under the card item, under a guard (the cockpit never takes the indicator
     * down): on a failure whatever was half-built is destroyed first, with the cockpit client listener (so a throw
     * from the log cannot leave the tooltip's label in the chrome, and nothing builds again), then the failure is
     * logged, and the item is left out, so the dropdown is v2's. It runs when the cockpit first answers, from the
     * cockpit client's listener or from followCockpitState, never from a menu signal.
     *
     * @returns {void}
     */
    _addSessionsItem() {
        try {
            this._buildSessionsItem();
        } catch (error) {
            this.destroy();
            this._logCockpitFailure('be built, so the dropdown shows the system card alone', error);
        }
    }

    /**
     * Builds the sessions item: a SessionsTile with its own tooltip, whose row click reaches _onSessionActivated, in
     * a non-reactive, unfocusable item, put in the menu right under the card item. The tile always takes the pointer
     * (the open menu is above every window) and is frozen until it is shown with the menu open, as the system card
     * is; its own CockpitSourcePacing paces it. Last it is handed the sessions the client holds and laid out
     * (_drawSessionsTile), frozen and not mapped, so it draws nothing: with no layout to draw that is the measurer's
     * first read, and the tile builds the rows its list shows (sessionsTile.js), both as the cockpit service first
     * answers with the menu closed. That step is guarded: a failure is logged, and the item stays. Each open lays it
     * out again to the room the menu leaves then, and draws it.
     *
     * @returns {void}
     * @throws {Error} Whatever a step threw; _addSessionsItem destroys what was built.
     */
    _buildSessionsItem() {
        this._sessionsTooltip = new CockpitTooltip();
        this._sessionsTile = new SessionsTile({
            tooltip: this._sessionsTooltip, onSessionActivated: sessionId => this._onSessionActivated(sessionId),
        });
        this._sessionsTile.setInteractive(true);
        this._sessionsTile.setFrozen(true);
        this._sessionsItem = new PopupMenu.PopupBaseMenuItem(SESSIONS_ITEM_PROPERTIES);
        this._sessionsItem.add_child(this._sessionsTile);
        this._menu.addMenuItem(this._sessionsItem, SESSIONS_ITEM_MENU_POSITION);
        this._sessionsPacing = new CockpitSourcePacing({
            cockpitClient: this._cockpitClient, drawnCardIds: () => DROPDOWN_COCKPIT_CARD_IDS,
            drawCard: () => this._drawSessionsTile(), errorLog: this._errorLog, surfaceName: DROPDOWN_SURFACE_NAME,
        });
        // Its own step, so a draw or layout that throws leaves the item built, to be drawn at the next open.
        this._runCockpitStep('be drawn as it is built', () => this._drawSessionsTile());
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
        if (isShown && !wasShown && this._menu.isOpen)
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
            if (this._sessionsPacing !== null && this._menu.isOpen)
                this._sessionsPacing.onCockpitEvent(event);
        });
    }

    /**
     * The Sessions tile follows the menu: opening shows the latest at once (_showLatestSessions); closing first tells
     * the measurer the dropdown no longer shows its lengths, so a change while the menu is closed is read at the next
     * open, not at once, then freezes the tile (_freezeSessionsTile). Each its own step, so a freeze that throws still
     * leaves the measurer told. Nothing when it was not built; never thrown into the menu's signal handler.
     *
     * @param {boolean} isOpen - True once the menu is open, false once it is closed.
     * @returns {void}
     */
    followMenu(isOpen) {
        if (this._sessionsTile === null)
            return;
        if (isOpen) {
            this._runCockpitStep('be drawn as the menu opens', () => this._showLatestSessions());
            return;
        }
        this._runCockpitStep('stop showing the lengths', () => this._setShowingLengths(false));
        this._runCockpitStep('be frozen as the menu closes', () => this._freezeSessionsTile());
    }

    /**
     * Tells the measurer the dropdown shows its lengths (so a change while the menu is open is read at once), then
     * draws the Sessions tile from what the cockpit client holds now, while it is still frozen (so it only records
     * it), which lays it out for that record (_drawSessionsTile; the lengths are read again first where a change came
     * while the menu was closed), then unfreezes it, which draws the record: the latest at once, at its list's height
     * in the menu's room, drawn once, waiting for no event (the layer's reveal, setPartFrozen, does the same). What
     * the watch, wanted while the menu is open, brings comes as a Changed, drawn on the next Sample.
     *
     * @returns {void}
     */
    _showLatestSessions() {
        this._setShowingLengths(true);
        this._drawSessionsTile();
        this._sessionsTile.setFrozen(false);
    }

    /**
     * The measurer's lengths changed (the extension forwards its onLengthsChanged through the indicator): while the
     * menu is open the tile is laid out again at once; while it is closed nothing, since every open lays it out from
     * the figures of then.
     * Never thrown into the theme's signal handler.
     *
     * @returns {void}
     */
    onLengthsChanged() {
        if (!this._menu.isOpen)
            return;
        this._runCockpitStep('be laid out again at new lengths', () => this._layOutSessionsTile());
    }

    /**
     * Places the Sessions tile in the open menu (lib/dropdownSessionsLayout.js): one column at the system card's
     * width, as tall as the list the tile last drew or recorded (its drawnSessionCountByState) and no taller than the
     * room the menu's max-height leaves under the rest of the menu, between the tile's floor and its cap, at the
     * lengths of now (_sessionsTileLengths). The system card's width comes from the stylesheet, so its
     * preferred (natural) width is known as the menu opens; its allocated width is not, until the open menu is laid
     * out on the next frame. The shell sets the menu's max-height as it opens (PanelMenu.Button, whose handler runs
     * before the indicator's), from the panel's monitor's work area, so it is read back from the menu's theme node:
     * the shell's own figure. At the item's build, with the menu closed, it reads the max-height the menu last had:
     * none before its first open, which leaves the cap, so the rows built then are no fewer than the first open lists
     * of the same sessions. Every figure is a preferred size or a style, read outside any allocation and any paint.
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
            menuMostHeightPx: this._menu.actor.get_theme_node().get_max_height(),
            restOfMenuHeightPx: this._restOfMenuHeightPx(cardWidthPx), lengths,
            sessionCountByState: this._sessionsTile.drawnSessionCountByState(),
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
     * The content's natural height is asked at the width it is laid out at once the tile is placed (the shell gives
     * the menu its natural size): asked at no width, the captions' line (wrappedRowsLayout.js) counts its rows at its
     * widest cell's width, a row for each cell that does not fit beside it, so two captions on one line would be read
     * as two lines and the tile left that much shorter. That width is the content's natural width less what the tile
     * still stands past the card's width: at the first open after a smaller text size made while the menu was closed,
     * the tile keeps the wider card's width until this placement, and would widen the content the line is read at.
     * The card's item and the tile's have the same padding, so this is the width the placed tile leaves. The frame
     * takes both its heights at no width, so they agree.
     *
     * @param {number} cardWidthPx - The system card's natural width, which the tile is placed at.
     * @returns {number} The height, in px.
     */
    _restOfMenuHeightPx(cardWidthPx) {
        const boxPointer = this._menu.actor;
        const [boxPointerLeastPx] = boxPointer.get_preferred_height(UNCONSTRAINED_WIDTH);
        const boxPointerMarginsPx = boxPointer.margin_top + boxPointer.margin_bottom;
        const [contentLeastPx] = boxPointer.bin.get_preferred_height(UNCONSTRAINED_WIDTH);
        const [, contentNaturalWidthPx] = boxPointer.bin.get_preferred_width(UNCONSTRAINED_HEIGHT);
        const [, tileNaturalWidthPx] = this._sessionsTile.get_preferred_width(UNCONSTRAINED_HEIGHT);
        const contentWidthPx = contentNaturalWidthPx - Math.max(0, tileNaturalWidthPx - cardWidthPx);
        const [, contentNaturalPx] = boxPointer.bin.get_preferred_height(contentWidthPx);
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
     * Tells the measurer whether the dropdown shows its lengths now (cockpitLengthsMeasurer.js setReaderShowing):
     * while it does, a change is read at once and told; while it does not, it is read at the next open. Nothing
     * without a measurer.
     *
     * @param {boolean} isShowing - True from the open, false from the close or the teardown.
     * @returns {void}
     */
    _setShowingLengths(isShowing) {
        this._lengthsMeasurer?.setReaderShowing(DROPDOWN_SURFACE_NAME, isShowing);
    }

    /**
     * Draws the Sessions tile from the cockpit client (cockpitSourceDrawing.js drawCockpitDataCard: its sessions, or
     * "no data since HH:MM" while the service is gone or the source is stale), then lays it out for what it drew
     * (_layOutSessionsTile), so it is as tall as its list: a list that grows or shrinks takes its height in the same
     * draw. A frozen tile only records it; a height that changes draws the list again at the new one. It runs while
     * the menu is open (from the open, from an item shown while open, and from the pacing), and once with it closed,
     * as the item is built, where the tile only records it.
     *
     * @returns {void}
     */
    _drawSessionsTile() {
        drawCockpitDataCard({
            cardId: COCKPIT_SESSIONS_CARD_ID, card: this._sessionsTile, cockpitClient: this._cockpitClient,
        });
        this._layOutSessionsTile();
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
        this._runCockpitStep('close the menu for a session', () => this._menu.itemActivated());
        this._runCockpitStep('activate a session', () => this._activateSessionInExtension(sessionId));
    }

    /**
     * The dropdown's share of a Sample (the indicator's history listener is the dropdown's tick, as the extension's
     * own is the layer's), while the menu is open. First the tile follows the rest of the menu (_layOutSessionsTile):
     * a caption lit or a line of the system card's that comes or goes changes the room the tile has, and a Sample that
     * changes nothing hands the tile nothing. Then the pacing draws what a Changed or a pull left pending (each draw
     * lays the tile out for its list), then pulls the Sessions tile's suspect sources (with no layer, or a layout
     * without a Sessions tile, nothing else pulls them; the client refuses a second ask about the same source within
     * its interval, so the layer's ask in the same Sample makes no second GetState). Nothing while the menu is closed
     * or the tile was not built; never thrown into the client's listener loop.
     *
     * @returns {void}
     */
    onSample() {
        if (this._sessionsPacing === null || !this._menu.isOpen)
            return;
        this._runCockpitStep('follow the rest of the menu', () => this._layOutSessionsTile());
        this._runCockpitStep('take its Sample', () => this._sessionsPacing.onSample());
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
     * calls into a destroyed actor: the cockpit client listener first, so no event reaches what follows; the
     * dropdown no longer one of the measurer's readers; the pacing (its fallback timeout); the tile (which hides the
     * tooltip as it goes, and leaves the item); the item (which leaves the menu); last the tooltip (its label leaves
     * the chrome). The fields are cleared first, the placement last handed with them; what the indicator handed in
     * (the cockpit client, the activation path, the measurer) is let go once the steps have run. What was never built
     * is skipped, so it also undoes a build that failed half-way, and a second call does nothing. The indicator calls
     * it as it is destroyed.
     *
     * @returns {void}
     */
    destroy() {
        const cockpitClient = this._cockpitClient;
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
            {name: 'remove the cockpit listener', run: () => cockpitClient?.removeListener(cockpitListenerId)},
            {name: 'stop showing the lengths', run: () => this._setShowingLengths(false)},
            {name: 'destroy the pacing', run: () => sessionsPacing?.destroy()},
            {name: 'destroy the tile', run: () => sessionsTile?.destroy()},
            {name: 'destroy the item', run: () => sessionsItem?.destroy()},
            {name: 'destroy the tooltip', run: () => sessionsTooltip?.destroy()},
        ], (stepName, error) => this._logCockpitFailure(stepName, error));
        this._cockpitClient = null;
        this._activateSessionInExtension = null;
        this._lengthsMeasurer = null;
    }
}
