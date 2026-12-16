// The cockpit's layer: one actor in the layout manager's background group, above the wallpaper and below every window
// (ding's DESKTOP window included), holding the cockpit on its monitor: a caption plate (cockpitCaptionPlate.js) for
// each group of the layout that draws a card, and a tile for each card this release draws (the monitor, Heaviest,
// Connections, Sessions and the checks queue), each at the rectangle one composition gives it
// (lib/cockpitComposition.js). Shell glue
// only: which parts a layout has and what each is handed is decided in lib/ (cockpitLayerParts.js, cockpitWiring.js);
// this file reads the two clients, calls those rules and assigns.
//
// - It is built from the cockpit client's layout. setLayout() keeps the tiles a new layout still names (placed again,
//   never remade), destroys those it no longer names and makes the new ones. The plates are built anew, since a
//   plate's captions are fixed by its group; a plate keeps its id where its group keeps its place in the layout. A
//   card id this release does not know has no tile and takes no room.
// - placeComposition() puts each plate and tile at its rectangle of a composition and hands each its form and its
//   lengths, all from the one read of the cockpit's text the composition was computed with. The layer composes
//   nothing itself: whoever places it decided from that same composition that the cockpit is drawn at all. A
//   placement it has already made is not made again, so asking twice lays the tiles out once.
// - Its parts are kept in one map by id, a tile under its card id and a plate under its plate id
//   (lib/cockpitWiring.js cockpitPlateId), with one set of the ids frozen. The extension's cover check reads the
//   tiles' rectangles (tileRects) and the plates' (plateRects), and freezes each part on its own (setPartFrozen): a
//   plate by its own cover, never with its group's tiles, so a plate left showing between windows stays live.
// - What the tiles draw: the monitor and Heaviest the pulse client's snapshots (a snapshot listener), the monitor
//   its agents track from the recorder it is handed and the count the layer is told (showAgentsWorkingCount);
//   Connections and Sessions the cockpit client's sources, paced by the CockpitSourcePacing the layer shares with
//   the dropdown (cockpitSourceDrawing.js): a read's at once; a Changed's or a pull's on the next Sample
//   (onSampleTick, from the extension's tick) or, with the sampler silent, by a one-shot timeout of
//   COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS; each drawn by drawCockpitDataCard, so the service gone, or a source
//   stale, draws "no data since HH:MM". A tile revealed is first given what the clients hold now, so the reveal
//   draws the latest at once; what the pacing held while nothing of the cockpit was seen (the overview open) is drawn
//   as it is seen again, never live, so it shows at once; each Sample while the cockpit is seen pulls its suspect
//   sources (pullIfSuspicious).
//   The checks queue's tile draws the checks the extension's source holds (cockpitChecksSource.js, read through
//   checksSourceNow): at each Sample, so its ages move with no message, and at each answer the source tells
//   (onChecksChanged); a change the sampler sends just after a Sample is not told, so the next Sample draws it, in the
//   frame that Sample draws and none of its own; never while its checks are not watched (its tile and plate covered,
//   or the overview open: the source then holds none) nor while the read that begins as they are watched again is on
//   its way, so coming back into view it keeps what it drew, and a frozen tile records nothing to show at its reveal.
//   Held long enough to be amber, it lights "Checks held" on its group's plate (lib/plateCells.js
//   plateLightsWithChecksHeld), which keeps its light by the same rule, and the layer answers that caption's tooltip
//   itself, as the indicator does not show the queue. A tile the composition leaves out (the checks queue's, where
//   its group has no room for it) is hidden, its plate carries no "Checks held" (lib/cockpitLayerParts.js
//   cockpitLayerPlatesAsPlaced: the one plate whose captions change is built again as a placement leaves the tile
//   out or places it again), and no part of it asks for a watch.
//   The plates show what is lit, as the layer is told it (setLights), and whether its change may fade "Waiting on
//   you" in; a plate built at a layout change is given what is lit with no fade.
// - A click on the monitor, or on a plate's wait or Swapping lit, opens the system monitor on the page that shows more
//   of it; one on a plate's Offline lit, or on a Connections link, its settings panel, its VPN app or its folder
//   (lib/clickDestinations.js); one on a Heaviest row goes to its app's window, or with none to the system monitor
//   (groupWindows.js). Each opens through the extension's opener (destinations.js), which also says which of them an
//   installed app opens: a part whose app is not installed takes no click. The VPN's app is the layout's (vpnAppId).
//   A click on a "+N more" line of Sessions or Connections opens the layer's one menu (moreMenu.js) of what the line
//   stands for, which stops at once when the desktop stops taking the pointer or the layer goes.
//   All only while the tiles and the plates take the pointer (setInteractive, which follows ding's DESKTOP window, as
//   the extension reads it). Each plate shares the tiles' tooltip, asks the extension for a
//   caption's lines (captionTooltipLinesNow) only while a cell is hovered, and passes a click on "Waiting on you" lit
//   to the extension (onWaitingActivated); each Sample refreshes the tooltip of a plate whose caption is hovered, and
//   reads one flag of each other plate.
// - It draws through no texture of its own (each tile and plate draws through its own) and paints nothing itself.
// - Each part's draw runs under its own guard (_guardPartDraw), its layout at a placement among them, since a
//   part's setLayout draws its latest render at once: a part that throws is logged, rate-limited, and holds up
//   neither the other parts nor the extension's cover check or placement that called the layer. The draws share
//   one journal line; a layout at a placement has a line of that part's own, which names it
//   (lib/cockpitLayerParts.js cockpitPartLayoutFailureContext), so a part that cannot be laid out is written
//   whatever was written before it.
//
// destroy() removes everything the layer added outside itself, each step guarded: any "+N more" menu open, both
// client listeners and the pacing (its fallback timeout) first, so nothing runs against a half-destroyed tile; then
// the tiles, the plates, and last the tooltip, which a tile hides as it goes.
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ChecksTile} from './checksTile.js';
import {CockpitCaptionPlate} from './cockpitCaptionPlate.js';
import {CockpitSourcePacing, drawCockpitDataCard} from './cockpitSourceDrawing.js';
import {CockpitTooltip} from './cockpitTooltip.js';
import {ConnectionsTile} from './connectionsTile.js';
import {goToGroup, hasWindowOfGroup} from './groupWindows.js';
import {HeaviestTile} from './heaviestTile.js';
import {CHECKS_CARD_ID} from './lib/checksPresence.js';
import {isResourcesOpenable} from './lib/clickDestinations.js';
import {checksHeldCaptionTooltipLines, isChecksQueueHeld} from './lib/checksTileWords.js';
import {COCKPIT_SYSTEM_CARD_ID} from './lib/constants.js';
import {appsNoDataSinceClockLabel} from './lib/cockpitFormat.js';
import {
    cockpitLayerPartsOf, cockpitLayerPlatesAsPlaced, cockpitPartLayoutFailureContext, cockpitPlacementOf,
    cockpitPlateLayout, cockpitTileLayout, isSameCockpitPlacement,
} from './lib/cockpitLayerParts.js';
import {cockpitPlateId} from './lib/cockpitWiring.js';
import {describeErrorWithStack, runLoggingFailure} from './lib/errorLog.js';
import {isSameAsJson} from './lib/jsonFields.js';
import {PlateCaption} from './lib/plateCaptions.js';
import {plateLightsWithChecksHeld} from './lib/plateCells.js';
import {runEveryStep} from './lib/teardown.js';
import {MonitorTile} from './monitorTile.js';
import {MoreMenu} from './moreMenu.js';
import {SessionsTile} from './sessionsTile.js';

const LAYER_STYLE_CLASS = 'rp-cockpit-layer';
/** The layer, as its pacing's journal line names it (cockpitSourceDrawing.js). */
const PACING_SURFACE_NAME = 'the cockpit layer';
/**
 * The context of the journal line for a part whose draw threw: one template key for every part's draw
 * (lib/errorLog.js). A layout at a placement has a context of its part's own
 * (lib/cockpitLayerParts.js cockpitPartLayoutFailureContext).
 */
const PART_DRAW_FAILURE_CONTEXT = 'cockpit layer could not draw a part';

/**
 * Makes the tile of each card this release draws (lib/constants.js COCKPIT_DRAWN_CARD_IDS), by the card's id. A tile
 * that takes a click is handed the opener's two calls (destinations.js), never the opener itself.
 */
const TILE_MAKERS_BY_ID = Object.freeze({
    system: ({tooltip, pulseClient, agentsRecorder, destinationOpener}) => new MonitorTile({
        tooltip, client: pulseClient, agentsRecorder, onActivated: destination => destinationOpener.open(destination),
        openerNameOf: destination => destinationOpener.openerNameOf(destination),
    }),
    apps: ({tooltip, errorLog, destinationOpener}) => new HeaviestTile({
        tooltip, hasWindowOfGroup: groupKey => hasWindowOfGroup(groupKey, errorLog),
        onGroupActivated: groupKey => goToGroup(groupKey, errorLog,
            (destination, clickTimeMs) => destinationOpener.open(destination, clickTimeMs)),
        isResourcesOpenableNow: () =>
            isResourcesOpenable(destination => destinationOpener.openerNameOf(destination)),
    }),
    connections: ({tooltip, destinationOpener, vpnAppIdNow, openMoreMenu}) => new ConnectionsTile({
        tooltip, vpnAppIdNow, openerNameOf: destination => destinationOpener.openerNameOf(destination),
        onDestinationActivated: destination => destinationOpener.open(destination), openMoreMenu,
    }),
    sessions: ({tooltip, onSessionActivated, sessionsSidePaddingPx, openMoreMenu}) =>
        new SessionsTile({tooltip, onSessionActivated, sidePaddingPx: sessionsSidePaddingPx, openMoreMenu}),
    checks: ({tooltip, onSessionActivated}) => new ChecksTile({tooltip, onSessionActivated}),
});

/**
 * Gives each tile that draws the sampler's snapshot a snapshot, through its update, with the client's last good
 * clock label, so either with no data says since when: Heaviest only while the snapshot carries no numbers, as the
 * monitor does (lib/cockpitFormat.js appsNoDataSinceClockLabel).
 */
const SNAPSHOT_TILE_DRAWERS_BY_ID = Object.freeze({
    system: (tile, snapshot, lastGoodClockLabel) => tile.update(snapshot, lastGoodClockLabel),
    apps: (tile, snapshot, lastGoodClockLabel) =>
        tile.update(snapshot?.apps ?? null, appsNoDataSinceClockLabel(snapshot, lastGoodClockLabel)),
});

/**
 * A part's rectangle as the cover check reads it.
 *
 * @param {{x: number, y: number, width: number, height: number}} part - A composition's tile or plate.
 * @returns {{x: number, y: number, width: number, height: number}} Its rectangle alone, in stage pixels.
 */
function rectOf({x, y, width, height}) {
    return {x, y, width, height};
}

export const CockpitLayer = GObject.registerClass(
class CockpitLayer extends St.Widget {
    /**
     * Builds the layer: adds itself to the background group, then builds the plates and tiles of the cockpit client's
     * layout, draws each tile and follows both clients. It is on the stage before any tile draws, so no tile asks St
     * for the theme node of a tree off the stage. It places nothing until placeComposition(), which the extension
     * calls in the same turn of the main loop. A failure destroys whatever was built (which takes the layer out of
     * the background group) and rethrows.
     *
     * @param {object} options - The layer's parts.
     * @param {import('./cockpitClient.js').CockpitClient} options.cockpitClient - The cockpit client: the layout and
     *     the sources.
     * @param {import('./pulseClient.js').PulseClient} options.pulseClient - The pulse client: the monitor's and
     *     Heaviest's snapshots, and the monitor's histories.
     * @param {import('./lib/agentsTrack.js').AgentsTrackRecorder} options.agentsRecorder - The recorder whose cells
     *     the monitor's agents track draws; the extension tells it each Sample and each sessions reading.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} options.errorLog - Where the layer's own failures go.
     * @param {function(string): void} options.onSessionActivated - Called with a session's id when its row is clicked.
     * @param {function(): void} options.onWaitingActivated - Called at a click on a plate's "Waiting on you" lit.
     * @param {function(string, string[]): string[]} options.captionTooltipLinesNow - A plate caption's tooltip lines
     *     now, given its PlateCaption value and the sources its plate's Stale stands for.
     * @param {function(string): (import('./lib/clickDestinations.js').ReachableDestination|null)}
     *     options.litCaptionDestinationNow - Where a click on a lit plate caption goes now, given its PlateCaption
     *     value, where an installed app opens it; null for none.
     * @param {import('./destinations.js').DestinationOpener} options.destinationOpener - The extension's opener: what
     *     an installed app opens, and opening it.
     * @param {number} options.sessionsSidePaddingPx - The Sessions tile's side padding, the composition's sizes'
     *     own, so the tile and the composition hold one figure.
     * @param {object} options.layout - The layout to build: the cockpit client's, without the checks queue's
     *     card where the sampler serves no queue (cockpitChecksSource.js layoutToDraw).
     * @param {function(): (import('./cockpitChecksSource.js').CockpitChecksSource|null)} options.checksSourceNow - The
     *     checks queue's source as it is now; null while the layout names no checks queue.
     * @returns {void}
     */
    _init({
        cockpitClient, pulseClient, agentsRecorder, errorLog, onSessionActivated, onWaitingActivated,
        captionTooltipLinesNow, litCaptionDestinationNow, destinationOpener, sessionsSidePaddingPx, layout,
        checksSourceNow,
    }) {
        super._init({style_class: LAYER_STYLE_CLASS, reactive: false});
        // Every field _onDestroy reads is set before anything below can throw.
        this._cockpitClient = cockpitClient;
        this._pulseClient = pulseClient;
        this._agentsRecorder = agentsRecorder;
        this._errorLog = errorLog;
        this._onSessionActivated = onSessionActivated;
        this._onWaitingActivated = onWaitingActivated;
        this._litCaptionDestinationNow = litCaptionDestinationNow;
        this._destinationOpener = destinationOpener;
        this._checksSourceNow = checksSourceNow;
        // "Checks held"'s lines are the layer's own, from the checks queue; every other caption's the extension's.
        this._captionTooltipLinesNow = (plateCaption, standsForSourceIds) => this._checksHeldTooltipLinesOr(
            plateCaption, () => captionTooltipLinesNow(plateCaption, standsForSourceIds));
        this._sessionsSidePaddingPx = sessionsSidePaddingPx;
        this._tooltip = null;
        // Holds no menu until a "+N more" is clicked: its constructor only assigns, so it cannot throw.
        this._moreMenu = new MoreMenu();
        /**
         * @type {Map<string, Clutter.Actor>} The parts by id: each tile under its card id, each plate under its
         *     plate id.
         */
        this._partsById = new Map();
        /** @type {string[]} The card ids of the tiles drawn, in the layout's order. */
        this._tileCardIds = [];
        /** @type {import('./lib/cockpitLayerParts.js').CockpitLayerPlate[]} The plates held, in the layout's order. */
        this._plates = [];
        this._layout = null;
        this._monitorIndex = null;
        // The composition of the last placement; none until placeComposition(), and none after a new layout.
        this._placedComposition = null;
        // The last placement made whole (lib/cockpitLayerParts.js CockpitPlacement), which is not made again.
        this._madePlacement = null;
        /** @type {Set<string>} The ids of the parts frozen, tiles and plates alike. */
        this._frozenPartIds = new Set();
        this._isInteractive = false;
        // What is lit, as the plates are handed it, and the sessions working now, as last told: a part made later is
        // handed them. What is lit is the indicator's answer, as last told, with "Checks held" beside it while the
        // checks queue is held long enough to be amber: one object until either changes.
        this._lights = null;
        this._agentsWorkingCount = null;
        this._indicatorLights = null;
        this._isChecksHeld = false;
        // Whether the last placement left the checks queue's tile out, so its plate carries no "Checks held"; none
        // before the first, and a layout's plates are built as the last placement placed it.
        this._isChecksTileLeftOut = false;
        // When the sampler was last heard, for the checks tile's "no data since"; none before its first Sample.
        this._samplerHeardAtUsec = null;
        // What the data tiles are given and when: its constructor only assigns, so it cannot throw.
        this._pacing = new CockpitSourcePacing({
            cockpitClient, drawnCardIds: () => this.drawnCardIds,
            drawCard: (cardId, draw) => this._drawTile(cardId, draw), errorLog, surfaceName: PACING_SURFACE_NAME,
        });
        this._cockpitListenerId = null;
        this._snapshotListenerId = null;
        this.connect('destroy', () => this._onDestroy());
        try {
            this._tooltip = new CockpitTooltip();
            // On the stage before setLayout() draws: a tile drawn off it asks St for a theme node it cannot give.
            Main.layoutManager._backgroundGroup.add_child(this);
            this.setLayout(layout);
            this._cockpitListenerId = cockpitClient.addListener(event => this._pacing.onCockpitEvent(event));
            this._snapshotListenerId = pulseClient.addListener(snapshot => this._onSnapshot(snapshot));
        } catch (error) {
            this.destroy();
            throw error;
        }
    }

    /** @returns {object} The layout the layer's parts are built from (lib/cockpitProtocol.js parseLayout's shape). */
    get layout() {
        return this._layout;
    }

    /** @returns {number|null} The monitor of the last placement, or null before the first. */
    get monitorIndex() {
        return this._monitorIndex;
    }

    /** @returns {string[]} The ids of the cards the layer draws a tile for. */
    get drawnCardIds() {
        return [...this._tileCardIds];
    }

    /**
     * Takes a layout: keeps the tiles it still names, destroys the others and makes the missing ones, builds its
     * plates anew, and draws every tile from what the clients hold. Nothing is placed until the next
     * placeComposition(), which the extension calls next; until then the layer has no rectangle to give.
     *
     * @param {object} layout - The layout (lib/cockpitProtocol.js parseLayout's shape).
     * @returns {void}
     */
    setLayout(layout) {
        this._layout = layout;
        this._placedComposition = null;
        this._madePlacement = null;
        const {tileCardIds} = cockpitLayerPartsOf(layout.groups);
        this._syncTiles(tileCardIds);
        this._rebuildPlates(cockpitLayerPlatesAsPlaced(layout.groups, this._isChecksTileLeftOut));
        for (const cardId of this._tileCardIds)
            this._drawTile(cardId);
    }

    /**
     * Places the layer by a composition of its layout: each tile and plate at its rectangle (in the layer's
     * coordinates, which are the stage's: the layer sits at the background group's origin), each handed its form and
     * its lengths (lib/cockpitLayerParts.js) from the read the composition was computed with. A placement already
     * made (isSameCockpitPlacement: the same monitor, composition and lengths' values) places nothing again, so the
     * placements an enable asks for one after another lay the tiles out once. Each part is laid out under its own
     * guard (_guardPartDraw), with a journal line of its own that names it: one that throws is logged, the others
     * are laid out, and the placement is not taken as made, so the next one asked asks every part again. The part
     * that threw has already been moved to its place, and a tile sizes itself before the draw that can throw, so it
     * stands at its new rectangle with what it drew before; a plate keeps a layout before it draws it and touches
     * nothing when handed the same one again, so a plate that threw draws that layout at its next lights or reveal.
     *
     * @param {number} monitorIndex - The cockpit monitor, whose work area the composition is for.
     * @param {object} composition - A composition that draws the cockpit (lib/cockpitComposition.js), of the layer's
     *     layout.
     * @param {import('./lib/cockpitLayerParts.js').CockpitLengths} lengths - The read it was computed with.
     * @returns {void}
     */
    placeComposition(monitorIndex, composition, lengths) {
        const askedPlacement = cockpitPlacementOf(monitorIndex, composition, lengths);
        if (isSameCockpitPlacement(this._madePlacement, askedPlacement))
            return;
        // Forgotten until every part is laid out, so that a part that could not be is laid out again when asked.
        this._madePlacement = null;
        this._monitorIndex = monitorIndex;
        this._placedComposition = composition;
        const hasSessionsTile = composition.sessions !== null;
        // Every part's layout is worked out before any part moves, so a layout that cannot be worked out moves
        // nothing. That, and a composition naming a part the layer does not hold (which throws below, after the
        // parts before it have moved), is a placement that failed, which the extension answers by destroying the
        // layer and falling back to the desktop card.
        const tilePlacements = composition.tiles.map(tile =>
            ({partId: tile.cardId, place: tile, layout: cockpitTileLayout({tile, lengths, hasSessionsTile})}));
        const platePlacements = composition.plates.map(plate => ({
            partId: cockpitPlateId(plate.groupIndex), place: plate, layout: cockpitPlateLayout({plate, lengths}),
        }));
        // A tile the composition leaves out (the checks queue's, where its group has no room for it) is hidden, so it
        // never stands at a place no composition gave it, and its plate carries no "Checks held".
        const placedCardIds = new Set(composition.tiles.map(tile => tile.cardId));
        for (const cardId of this._tileCardIds)
            this._partsById.get(cardId).visible = placedCardIds.has(cardId);
        const isChecksTileLeftOut = this._tileCardIds.includes(CHECKS_CARD_ID) && !placedCardIds.has(CHECKS_CARD_ID);
        this._followChecksTilePlacement(isChecksTileLeftOut);
        let isEveryPartLaidOut = true;
        for (const {partId, place, layout} of [...tilePlacements, ...platePlacements]) {
            const part = this._partsById.get(partId);
            part.set_position(place.x, place.y);
            // A part's setLayout draws its latest render at once, so it runs under the part's guard as every
            // draw does: a render that throws on the data at hand stops that part's layout and no other's.
            const isLaidOut =
                this._guardPartDraw(() => part.setLayout(layout), cockpitPartLayoutFailureContext(partId));
            isEveryPartLaidOut = isEveryPartLaidOut && isLaidOut;
        }
        if (isEveryPartLaidOut)
            this._madePlacement = askedPlacement;
        this._syncChecksHeld();
    }

    /**
     * Follows whether a placement leaves the checks queue's tile out: where that changed, the plates whose captions
     * change (the one whose group names the tile: "Checks held" comes or goes) are built again, each once
     * (lib/cockpitLayerParts.js cockpitLayerPlatesAsPlaced), and every other plate is kept.
     *
     * @param {boolean} isChecksTileLeftOut - The layer holds the checks queue's tile and the composition places none.
     * @returns {void}
     */
    _followChecksTilePlacement(isChecksTileLeftOut) {
        if (isChecksTileLeftOut === this._isChecksTileLeftOut)
            return;
        this._isChecksTileLeftOut = isChecksTileLeftOut;
        const platesAsPlaced = cockpitLayerPlatesAsPlaced(this._layout.groups, isChecksTileLeftOut);
        const changedPlates = platesAsPlaced.filter(layerPlate => !isSameAsJson(layerPlate.plateCaptions,
            this._plates.find(({plateId}) => plateId === layerPlate.plateId)?.plateCaptions));
        for (const layerPlate of changedPlates)
            this._replacePlate(layerPlate);
    }

    /**
     * The parts that draw the checks queue: its tile and the plate that carries its "Checks held", where the layer
     * holds them, for the extension's watch of the checks (lib/checksPresence.js isChecksWatchWanted).
     *
     * @returns {string[]} Their ids; none while the layer draws no checks queue, nor while the last placement left
     *     its tile out (no plate then carries "Checks held").
     */
    get checksPartIds() {
        const isTileDrawn = this._tileCardIds.includes(CHECKS_CARD_ID) && !this._isChecksTileLeftOut;
        const tileIds = isTileDrawn ? [CHECKS_CARD_ID] : [];
        const plateIds = this._plates
            .filter(({plateCaptions}) => plateCaptions.captions.includes(PlateCaption.CHECKS_HELD))
            .map(({plateId}) => plateId);
        return [...tileIds, ...plateIds];
    }

    /**
     * The checks queue's source told of the answer to a read, whatever came of it: the tile draws it, and the plates'
     * "Checks held" follows. A change the sampler sends beside a Sample is not told here: the next Sample draws it.
     *
     * @returns {void}
     */
    onChecksChanged() {
        this._drawTile(CHECKS_CARD_ID);
        this._syncChecksHeld();
    }

    /**
     * Each tile's rectangle, for the extension's cover check: the last placement's, in stage pixels (where the tile
     * is placed, whatever its last allocation). The tiles alone: no plate is among them.
     *
     * @returns {Array<{cardId: string, rect: {x: number, y: number, width: number, height: number}}>} One per tile;
     *     none before the first placement of a layout.
     */
    tileRects() {
        const placedTiles = this._placedComposition?.tiles ?? [];
        return placedTiles.map(tile => ({cardId: tile.cardId, rect: rectOf(tile)}));
    }

    /**
     * Each plate's rectangle from the same placement, in stage pixels, under its plate id, for the extension's cover
     * check, which judges each plate as it judges a tile.
     *
     * @returns {Array<{plateId: string, rect: {x: number, y: number, width: number, height: number}}>} One per plate;
     *     none before the first placement of a layout.
     */
    plateRects() {
        const placedPlates = this._placedComposition?.plates ?? [];
        return placedPlates.map(plate => ({plateId: cockpitPlateId(plate.groupIndex), rect: rectOf(plate)}));
    }

    /**
     * Lets every tile and every plate take the pointer, or not (ding's DESKTOP window over the cockpit monitor takes
     * it), and closes a "+N more" menu as they stop. Only a change reaches them.
     *
     * @param {boolean} isInteractive - True while no DESKTOP window shows on the cockpit monitor.
     * @returns {void}
     */
    setInteractive(isInteractive) {
        if (isInteractive === this._isInteractive)
            return;
        this._isInteractive = isInteractive;
        if (!isInteractive)
            this._moreMenu.destroy();
        for (const cardId of this._tileCardIds)
            this._partsById.get(cardId).setInteractive(isInteractive);
        for (const {plateId} of this._plates)
            this._partsById.get(plateId).setInteractive(isInteractive);
    }

    /**
     * Freezes one part while a window covers it, or unfreezes it on its reveal, and only that part. A tile revealed is
     * first drawn from what the clients hold now (still frozen, so only recorded), so the reveal draws the latest at
     * once rather than what it knew when it was covered. A plate is frozen or shown as told, by its own cover: it
     * records what is lit and draws it at its reveal. An id the layer holds no part for is ignored. The frozen state is
     * recorded first and each draw is guarded (_guardPartDraw), so this never throws for a part's draw.
     *
     * @param {string} partId - A tile's card id, or a plate's id.
     * @param {boolean} isFrozen - True while covered.
     * @returns {void}
     */
    setPartFrozen(partId, isFrozen) {
        const part = this._partsById.get(partId);
        if (part === undefined)
            return;
        const isTile = this._tileCardIds.includes(partId);
        const isRevealed = !isFrozen && this._frozenPartIds.has(partId);
        if (isFrozen)
            this._frozenPartIds.add(partId);
        else
            this._frozenPartIds.delete(partId);
        if (isRevealed && isTile)
            this._drawTile(partId);
        this._guardPartDraw(() => part.setFrozen(isFrozen));
    }

    /**
     * A frozen part's dimmed repaint: a tile is first drawn from what the clients hold now; then the part repaints,
     * still dimmed, each draw guarded (_guardPartDraw). The extension decides when (lib/cockpitWiring.js
     * frozenCardsDueRepaint). An id the layer holds no part for is ignored.
     *
     * @param {string} partId - A tile's card id, or a plate's id.
     * @returns {void}
     */
    repaintFrozenPart(partId) {
        const part = this._partsById.get(partId);
        if (part === undefined)
            return;
        if (this._tileCardIds.includes(partId))
            this._drawTile(partId);
        this._guardPartDraw(() => part.repaintFrozen());
    }

    /**
     * Says whether something of the cockpit can be seen, handed to the pacing: unseen, it holds what the service
     * sends; seen again, it draws what it holds at once.
     *
     * @param {boolean} isSeen - A part of the cockpit, a tile or a caption plate, can be seen outside the overview,
     *     or the dropdown is open.
     * @returns {void}
     */
    setSeen(isSeen) {
        this._pacing.setSeen(isSeen);
    }

    /**
     * One Sample of the pulse client (the extension's tick), handed to the pacing: while the cockpit is seen, it draws
     * the sources a Changed or a pull left pending, then pulls on suspicion each source a drawn tile draws. Then the
     * checks queue's tile draws its checks at this clock, and its "Checks held" follows; last a hovered caption's
     * tooltip follows what it reads.
     *
     * @returns {void}
     */
    onSampleTick() {
        this._pacing.onSample();
        this._drawChecksAtSample();
        this._refreshHoveredCaptions();
    }

    /**
     * One Sample for the checks queue: the sampler was heard now where it is live, its tile draws at this clock, and
     * "Checks held" follows.
     *
     * @returns {void}
     */
    _drawChecksAtSample() {
        if (this._pulseClient.isLive)
            this._samplerHeardAtUsec = GLib.get_real_time();
        this._drawTile(CHECKS_CARD_ID);
        this._syncChecksHeld();
    }

    /**
     * Refreshes the tooltip of each plate whose caption is hovered, each guarded (_guardPartDraw); a plate with none
     * hovered is read once and asked nothing.
     *
     * @returns {void}
     */
    _refreshHoveredCaptions() {
        for (const {plateId} of this._plates) {
            const plate = this._partsById.get(plateId);
            if (plate.isCaptionHovered)
                this._guardPartDraw(() => plate.refreshHoveredCaption());
        }
    }

    /**
     * Takes what is lit and hands it to every plate, with whether its change may fade, each guarded (_guardPartDraw).
     * A plate given the same object again draws nothing, so the caller hands out one object until something lights or
     * unlights.
     *
     * @param {import('./lib/cockpitCaptions.js').CaptionsLit|null} lights - What is lit; null for nothing known.
     * @param {object} [change] - How the lights changed.
     * @param {boolean} [change.mayFade] - The change may fade "Waiting on you" in (the indicator's
     *     lib/markFace.js mayMarkFade); false, the default, for the layer's first lights.
     * @returns {void}
     */
    setLights(lights, {mayFade = false} = {}) {
        this._indicatorLights = lights;
        this._handPlateLights({mayFade});
    }

    /**
     * Hands every plate what is lit, the indicator's answer with "Checks held" beside it (lib/plateCells.js
     * plateLightsWithChecksHeld), each guarded (_guardPartDraw). Made anew only here, so a plate is handed one object
     * until something lights or unlights.
     *
     * @param {{mayFade: boolean}} change - Whether the change may fade "Waiting on you" in.
     * @returns {void}
     */
    _handPlateLights({mayFade}) {
        this._lights = plateLightsWithChecksHeld(this._indicatorLights, this._isChecksHeld);
        for (const {plateId} of this._plates)
            this._guardPartDraw(() => this._partsById.get(plateId).setLights(this._lights, {mayFade}));
    }

    /**
     * Follows whether the checks queue is held long enough to be amber (lib/checksTileWords.js isChecksQueueHeld),
     * while its tile is placed: false at once where it is not, and otherwise kept while what the tile drew is kept
     * (_isChecksDrawingKept); false with no queue. Only a change is handed to the plates.
     *
     * @returns {void}
     */
    _syncChecksHeld() {
        const isTilePlaced = this._placedComposition?.tiles.some(tile => tile.cardId === CHECKS_CARD_ID) ?? false;
        if (isTilePlaced && this._isChecksDrawingKept())
            return;
        const checks = this._checksSourceNow()?.checks ?? null;
        const isChecksHeld = isTilePlaced && isChecksQueueHeld(checks, GLib.get_real_time());
        if (isChecksHeld === this._isChecksHeld)
            return;
        this._isChecksHeld = isChecksHeld;
        this._handPlateLights({mayFade: false});
    }

    /**
     * A plate caption's tooltip lines now: "Checks held"'s from the checks queue, which the layer reads, and any other
     * caption's from the extension.
     *
     * @param {string} plateCaption - A PlateCaption value.
     * @param {function(): string[]} otherCaptionLines - Gives any other caption's lines.
     * @returns {string[]} The lines.
     */
    _checksHeldTooltipLinesOr(plateCaption, otherCaptionLines) {
        if (plateCaption !== PlateCaption.CHECKS_HELD)
            return otherCaptionLines();
        const checks = this._checksSourceNow()?.checks ?? null;
        return checksHeldCaptionTooltipLines(checks, GLib.get_real_time());
    }

    /**
     * Takes the count of sessions working now, for the monitor's agents track, and hands it to the monitor tile,
     * guarded (_guardPartDraw). The caller tells the recorder the reading first: the track is drawn from it.
     *
     * @param {number|null} workingCount - Sessions working now; null while not known.
     * @returns {void}
     */
    showAgentsWorkingCount(workingCount) {
        this._agentsWorkingCount = workingCount;
        const monitorTile = this._partsById.get(COCKPIT_SYSTEM_CARD_ID);
        this._guardPartDraw(() => monitorTile?.showAgentsWorkingCount(workingCount));
    }

    /**
     * Destroys the tiles a layout no longer names, keeps the others, and makes the missing ones; the tiles are then
     * held in the layout's order.
     *
     * @param {string[]} tileCardIds - The cards the layout draws (lib/cockpitLayerParts.js cockpitLayerPartsOf).
     * @returns {void}
     */
    _syncTiles(tileCardIds) {
        for (const cardId of [...this._tileCardIds]) {
            if (tileCardIds.includes(cardId))
                continue;
            // A tile destroyed is forgotten (so drawnCardIds never names it) before it is destroyed.
            const tile = this._partsById.get(cardId);
            this._tileCardIds = this._tileCardIds.filter(heldCardId => heldCardId !== cardId);
            this._partsById.delete(cardId);
            this._frozenPartIds.delete(cardId);
            tile.destroy();
        }
        for (const cardId of tileCardIds) {
            if (!this._partsById.has(cardId))
                this._addTile(cardId);
        }
        this._tileCardIds = [...tileCardIds];
    }

    /**
     * Makes one tile, records it, adds it to the layer, and gives it the layer's interactivity; the monitor is told
     * the sessions working now, as the layer was last told.
     *
     * @param {string} cardId - One of COCKPIT_DRAWN_CARD_IDS.
     * @returns {void}
     */
    _addTile(cardId) {
        const tile = TILE_MAKERS_BY_ID[cardId]({
            tooltip: this._tooltip, pulseClient: this._pulseClient, agentsRecorder: this._agentsRecorder,
            onSessionActivated: sessionId => this._onSessionActivated(sessionId),
            sessionsSidePaddingPx: this._sessionsSidePaddingPx, errorLog: this._errorLog,
            destinationOpener: this._destinationOpener, vpnAppIdNow: () => this._layout?.vpnAppId ?? null,
            openMoreMenu: click => this._moreMenu.open(click),
        });
        this._partsById.set(cardId, tile);
        this._tileCardIds.push(cardId);
        this.add_child(tile);
        tile.setInteractive(this._isInteractive);
        if (cardId === COCKPIT_SYSTEM_CARD_ID)
            tile.showAgentsWorkingCount(this._agentsWorkingCount);
    }

    /**
     * Destroys the plates held and builds a layout's: each shares the tiles' tooltip, asks the extension for its
     * captions' lines and passes on the waiting click, and is told what is lit and given the layer's interactivity
     * before it is added. None is frozen here: the cover check every layout change ends with
     * (extension.js _placeAfterLayerChange) runs in the same turn, so before any frame, and freezes each plate a window
     * covers by its own rectangle.
     *
     * @param {import('./lib/cockpitLayerParts.js').CockpitLayerPlate[]} plates - The layout's plates.
     * @returns {void}
     */
    _rebuildPlates(plates) {
        this._destroyPlates();
        for (const layerPlate of plates)
            this._addPlate(layerPlate, this._plates.length);
    }

    /**
     * Destroys the plate held by a plate's id and builds it again with its new captions, in its place among the
     * plates, as _rebuildPlates builds one: not frozen, since the cover check that ends every placement
     * (extension.js _placeCard) runs in the same turn and freezes it where a window covers it.
     *
     * @param {import('./lib/cockpitLayerParts.js').CockpitLayerPlate} layerPlate - The plate as it is now.
     * @returns {void}
     */
    _replacePlate(layerPlate) {
        const plateIndex = this._plates.findIndex(({plateId}) => plateId === layerPlate.plateId);
        if (plateIndex < 0)
            return;
        // Forgotten before it is destroyed, as _destroyPlates forgets each.
        const heldPlate = this._partsById.get(layerPlate.plateId);
        this._partsById.delete(layerPlate.plateId);
        this._frozenPartIds.delete(layerPlate.plateId);
        this._plates.splice(plateIndex, 1);
        runEveryStep([{name: 'destroy a plate', run: () => heldPlate.destroy()}],
            (stepName, error) => this._logFailure(`cockpit layer could not ${stepName}`, error));
        this._addPlate(layerPlate, plateIndex);
    }

    /**
     * Builds one plate, records it by its id and at its place among the plates held, tells it what is lit, gives it
     * the layer's interactivity and adds it. A plate whose constructor throws is recorded nowhere.
     *
     * @param {import('./lib/cockpitLayerParts.js').CockpitLayerPlate} layerPlate - The plate.
     * @param {number} plateIndex - Its place among the plates held.
     * @returns {void}
     */
    _addPlate(layerPlate, plateIndex) {
        const plate = new CockpitCaptionPlate({
            plateCaptions: layerPlate.plateCaptions, tooltip: this._tooltip,
            captionTooltipLinesNow: (plateCaption, standsForSourceIds) =>
                this._captionTooltipLinesNow(plateCaption, standsForSourceIds),
            onWaitingActivated: () => this._onWaitingActivated(),
            litCaptionDestinationNow: plateCaption => this._litCaptionDestinationNow(plateCaption),
            onDestinationActivated: destination => this._destinationOpener.open(destination),
        });
        this._partsById.set(layerPlate.plateId, plate);
        this._plates.splice(plateIndex, 0, layerPlate);
        plate.setLights(this._lights);
        plate.setInteractive(this._isInteractive);
        this.add_child(plate);
    }

    /**
     * Draws one tile from what the clients hold now, guarded (_guardPartDraw): a tile of the sampler's snapshot from
     * the pulse client's latest, the checks queue's from its source (_drawChecksTile), a data tile from the cockpit
     * client's sources (cockpitSourceDrawing.js drawCockpitDataCard), told whether the pacing held them while the
     * cockpit was unseen. A frozen tile only records it.
     *
     * @param {string} cardId - A drawn tile's card id.
     * @param {{wasHeld: boolean}} [draw] - The pacing held its sources while the cockpit was unseen; false, the
     *     default, for any other draw.
     * @returns {void}
     */
    _drawTile(cardId, {wasHeld = false} = {}) {
        const tile = this._partsById.get(cardId);
        const drawSnapshotTile = SNAPSHOT_TILE_DRAWERS_BY_ID[cardId];
        if (cardId === CHECKS_CARD_ID) {
            this._drawChecksTile(tile);
        } else if (drawSnapshotTile) {
            this._guardPartDraw(() =>
                drawSnapshotTile(tile, this._pulseClient.latestSnapshot, this._pulseClient.lastGoodClockLabel));
        } else {
            this._guardPartDraw(() =>
                drawCockpitDataCard({cardId, card: tile, cockpitClient: this._cockpitClient, wasHeld}));
        }
    }

    /**
     * Draws the checks queue's tile from the source's checks at the wall clock, guarded (_guardPartDraw): nothing
     * where the layer holds no such tile, nor while what it drew is kept (_isChecksDrawingKept), so it stays.
     *
     * @param {import('./checksTile.js').ChecksTile|undefined} tile - The tile, if the layer holds it.
     * @returns {void}
     */
    _drawChecksTile(tile) {
        if (tile === undefined || this._isChecksDrawingKept())
            return;
        const reading = {
            nowUsec: GLib.get_real_time(), isSamplerSilent: !this._pulseClient.isLive,
            samplerHeardAtUsec: this._samplerHeardAtUsec,
        };
        const checks = this._checksSourceNow()?.checks ?? null;
        this._guardPartDraw(() => tile.update(checks, reading));
    }

    /**
     * Whether what the checks queue's tile drew is to stay as it is: while its checks are not watched (nothing that
     * draws them is seen, and the source holds none, which would draw as "no data" and be shown at the reveal), and
     * while the read that begins as they are watched again is on its way. With the sampler gone the checks are still
     * watched, so the tile says "no data".
     *
     * @returns {boolean} True while it is kept; false with no source.
     */
    _isChecksDrawingKept() {
        const source = this._checksSourceNow();
        return source !== null && (!source.isWatched || source.isReadPending);
    }

    /**
     * Gives each tile that draws the sampler's snapshot a pulse snapshot (SNAPSHOT_TILE_DRAWERS_BY_ID), each guarded
     * (_guardPartDraw; the client tells snapshot listeners only while the detail watch is wanted, and the latest once
     * when it becomes wanted).
     *
     * @param {import('./pulseClient.js').Snapshot|null} snapshot - The latest snapshot.
     * @returns {void}
     */
    _onSnapshot(snapshot) {
        for (const [cardId, drawSnapshotTile] of Object.entries(SNAPSHOT_TILE_DRAWERS_BY_ID)) {
            const tile = this._partsById.get(cardId);
            if (tile !== undefined)
                this._guardPartDraw(() => drawSnapshotTile(tile, snapshot, this._pulseClient.lastGoodClockLabel));
        }
    }

    /**
     * Runs one part's draw under its own guard (lib/errorLog.js runLoggingFailure): a part whose draw, unfreeze,
     * frozen repaint or layout at a placement throws holds up neither the other parts nor what called the layer,
     * such as the extension's cover
     * check, which records what is visible, updates the watches and follows the covering windows after it. The
     * failure is the layer's own, logged on its error log under its context, so once per interval however often
     * it repeats: one context for every part's draw, and one of the part's own for a layout at a placement.
     *
     * @param {function(): void} drawStep - The draw.
     * @param {string} [context] - What the journal line says failed, which is also the key its rate limit is kept
     *     by: the draws' one context unless the caller names another.
     * @returns {boolean} True when the draw ran to its end, false when it threw and was logged.
     */
    _guardPartDraw(drawStep, context = PART_DRAW_FAILURE_CONTEXT) {
        return runLoggingFailure({run: drawStep, errorLog: this._errorLog, context});
    }

    /**
     * Removes the cockpit client listener, if added; the id is forgotten first.
     *
     * @returns {void}
     */
    _removeCockpitListener() {
        if (this._cockpitListenerId === null)
            return;
        const listenerId = this._cockpitListenerId;
        this._cockpitListenerId = null;
        this._cockpitClient.removeListener(listenerId);
    }

    /**
     * Removes the pulse client's snapshot listener, if added; the id is forgotten first.
     *
     * @returns {void}
     */
    _removeSnapshotListener() {
        if (this._snapshotListenerId === null)
            return;
        const listenerId = this._snapshotListenerId;
        this._snapshotListenerId = null;
        this._pulseClient.removeListener(listenerId);
    }

    /**
     * Destroys every tile, each under its own guard; the records are emptied first.
     *
     * @returns {void}
     */
    _destroyTiles() {
        const tiles = this._tileCardIds.map(cardId => this._partsById.get(cardId));
        for (const cardId of this._tileCardIds) {
            this._partsById.delete(cardId);
            this._frozenPartIds.delete(cardId);
        }
        this._tileCardIds = [];
        this._placedComposition = null;
        this._madePlacement = null;
        runEveryStep(tiles.map(tile => ({name: 'destroy a tile', run: () => tile.destroy()})),
            (stepName, error) => this._logFailure(`cockpit layer teardown could not ${stepName}`, error));
    }

    /**
     * Destroys every plate, each under its own guard; the records are emptied first.
     *
     * @returns {void}
     */
    _destroyPlates() {
        const plateActors = this._plates.map(({plateId}) => this._partsById.get(plateId));
        for (const {plateId} of this._plates) {
            this._partsById.delete(plateId);
            this._frozenPartIds.delete(plateId);
        }
        this._plates = [];
        runEveryStep(plateActors.map(plate => ({name: 'destroy a plate', run: () => plate.destroy()})),
            (stepName, error) => this._logFailure(`cockpit layer teardown could not ${stepName}`, error));
    }

    /**
     * Logs a failure of the layer's own, rate-limited by its context (the template key), so one failure repeating with
     * another error text or stack is still written once per interval.
     *
     * @param {string} context - What failed, without the error.
     * @param {*} error - What it threw.
     * @returns {void}
     */
    _logFailure(context, error) {
        const errorText = describeErrorWithStack(error);
        this._errorLog.log(`${context}: ${errorText}`, context);
    }

    /**
     * Removes everything the layer added outside itself, each step guarded (lib/teardown.js runEveryStep): any
     * "+N more" menu open, then both client listeners and the pacing (its pending sources and its fallback timeout),
     * then the tiles, the plates and last the tooltip. Runs on 'destroy', before Clutter destroys the children, however
     * the layer is destroyed.
     *
     * @returns {void}
     */
    _onDestroy() {
        runEveryStep([
            {name: 'destroy the "+N more" menu', run: () => this._moreMenu.destroy()},
            {name: 'remove the cockpit client listener', run: () => this._removeCockpitListener()},
            {name: 'remove the snapshot listener', run: () => this._removeSnapshotListener()},
            {name: 'destroy the pacing', run: () => this._pacing.destroy()},
            {name: 'destroy the tiles', run: () => this._destroyTiles()},
            {name: 'destroy the plates', run: () => this._destroyPlates()},
            {name: 'destroy the tooltip', run: () => this._tooltip?.destroy()},
        ], (stepName, error) => this._logFailure(`cockpit layer teardown could not ${stepName}`, error));
    }
});
