// When and how a surface of the cockpit draws the cockpit service's sources: the one pacing and the one
// data-card drawing that the cockpit's layer (cockpitLayer.js) and the top-bar dropdown's Sessions tile
// (dropdownSessions.js) share. GLib and lib/ only (no Shell, St, Clutter or Meta): the cards and the client are reached
// through the methods they offer, so it runs under plain gjs, with its timeouts injectable.
//
// - CockpitSourcePacing acts on each cockpit client event as lib/cockpitWiring.js cockpitEventEffect says:
//   a read's sources are drawn at once; a Changed's or a pull's wait for the surface's next Sample (onSample), one tick
//   and one frame, or, with the sampler silent, for a one-shot timeout of COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS, armed
//   once however many events wait and removed by each Sample. A Sample then pulls on suspicion the sources its cards
//   draw. While its surface is not seen (setSeen) it holds every event's sources, drawing, arming and pulling nothing,
//   and draws what it holds at once when the surface is seen again, telling the card's draw it was held: nobody saw
//   those sources change, so the Sessions tile draws them with no fade. reset() forgets what waits and removes the
//   timeout (the dropdown closing); destroy() does the same for good, and nothing is drawn, armed or pulled after it.
// - drawCockpitDataCard draws a data card (connections or sessions) from the cockpit client: "no data since HH:MM" (the
//   oldest stamp of its sources, local time) while the service is gone or one of its sources is stale, else its
//   sources, through the tile's own update, which the Sessions tile is told whether they were held. A frozen tile only
//   records it (cockpitTileBase.js).
//
// It runs inside gnome-shell: the timeout's callback never throws out (a failure is logged, rate-limited by the
// surface), and nothing it arms outlives reset() or destroy().
import GLib from 'gi://GLib';

import {
    COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS, COCKPIT_CLOCK_LABEL_FORMAT, COCKPIT_SOURCE_NAMES_BY_CARD_ID,
    MICROSECONDS_PER_SECOND,
} from './lib/constants.js';
import {noDataText} from './lib/cockpitFormat.js';
import {
    CockpitApplyTiming, cockpitCardIdsDrawing, cockpitDataCardDrawing, cockpitEventEffect, cockpitSourceNamesToPull,
} from './lib/cockpitWiring.js';
import {describeErrorWithStack} from './lib/errorLog.js';

const FALLBACK_TIMEOUT_NAME = '[resource-pulse] draw the pending cockpit sources';
/** What "no data since" names for a stamp GLib cannot place as a local time (out of GLib.DateTime's range). */
const UNPLACEABLE_CLOCK_LABEL = '';

/** GLib's one-shot timeouts at the default priority, each named at its use: the pacing's fallback. */
const GLIB_TIMEOUTS = Object.freeze({
    addSeconds: (intervalSeconds, timeoutName, callback) => {
        const sourceId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, intervalSeconds, callback);
        GLib.Source.set_name_by_id(sourceId, timeoutName);
        return sourceId;
    },
    remove: sourceId => GLib.source_remove(sourceId),
});

/**
 * Gives each card that draws cockpit sources its sources, through its update; the Sessions tile, which fades its
 * waiting bay in, is also told whether they were held while unseen.
 */
const DATA_CARD_UPDATERS_BY_ID = Object.freeze({
    connections: (card, sourcesByName) => card.update(sourcesByName.network, sourcesByName.mounts),
    sessions: (card, sourcesByName, draw) => card.update(sourcesByName.sessions, draw),
});

/**
 * Writes a wall-clock stamp as a local time of day, for "no data since HH:MM".
 *
 * @param {number} realUsec - Wall-clock microseconds (a source's sampledAtUsec).
 * @returns {string} 'HH:MM', or UNPLACEABLE_CLOCK_LABEL for a stamp GLib cannot place.
 */
export function formatClockLabel(realUsec) {
    const unixSeconds = Math.floor(realUsec / MICROSECONDS_PER_SECOND);
    const localTime = GLib.DateTime.new_from_unix_local(unixSeconds);
    return localTime?.format(COCKPIT_CLOCK_LABEL_FORMAT) ?? UNPLACEABLE_CLOCK_LABEL;
}

/**
 * Draws a data card from the cockpit client: "no data since" the oldest stamp of its sources while the service is gone
 * or one of them is stale (lib/cockpitWiring.js cockpitDataCardDrawing), else its sources.
 *
 * @param {object} drawing - The card and the client.
 * @param {string} drawing.cardId - The card's id: connections or sessions.
 * @param {import('./cockpitTileBase.js').CockpitTileBase} drawing.card - The tile that draws it; a frozen one only
 *     records it.
 * @param {import('./cockpitClient.js').CockpitClient} drawing.cockpitClient - Its state, sources and their freshness.
 * @param {boolean} [drawing.wasHeld] - The sources were held while the surface was unseen (CockpitSourcePacing), so
 *     the draw is not live; false, the default, for any other draw.
 * @returns {void}
 */
export function drawCockpitDataCard({cardId, card, cockpitClient, wasHeld = false}) {
    const sourcesByName = cockpitClient.sourcesByName;
    const sources = COCKPIT_SOURCE_NAMES_BY_CARD_ID[cardId].map(sourceName => ({
        sampledAtUsec: sourcesByName[sourceName]?.sampledAtUsec ?? null,
        isStale: cockpitClient.sourceFreshness(sourceName).isStale,
    }));
    const drawing = cockpitDataCardDrawing({clientState: cockpitClient.state, sources});
    if (drawing.isNoData)
        card.showNoData(noDataText(drawing.noDataSinceUsec, formatClockLabel));
    else
        DATA_CARD_UPDATERS_BY_ID[cardId](card, sourcesByName, {wasHeld});
}

/** One surface's pacing of what the cockpit client's events bring, shared by every surface. */
export class CockpitSourcePacing {
    /**
     * @param {object} options - The surface's parts, and the timeouts (injectable, so the rows run on fakes).
     * @param {{pullIfSuspicious: (sourceName: string) => Promise}} options.cockpitClient - Asked to pull on suspicion.
     * @param {() => string[]} options.drawnCardIds - The ids of the cards the surface draws now.
     * @param {(cardId: string, draw: {wasHeld: boolean}) => void} options.drawCard - Draws one of them from what the
     *     clients hold now, told whether its sources were held while the surface was unseen.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} options.errorLog - Where the fallback's failure goes.
     * @param {string} options.surfaceName - The surface, as the fallback's journal line names it ('the cockpit
     *     layer'); it keys the line's rate limit, so one surface's failure never silences another's.
     * @param {{addSeconds: (intervalSeconds: number, timeoutName: string, callback: () => boolean) => number,
     *     remove: (sourceId: number) => void}} [options.timeouts] - Adds a named one-shot timeout, and removes one.
     */
    constructor({cockpitClient, drawnCardIds, drawCard, errorLog, surfaceName, timeouts = GLIB_TIMEOUTS}) {
        this._cockpitClient = cockpitClient;
        this._drawnCardIds = drawnCardIds;
        this._drawCard = drawCard;
        this._errorLog = errorLog;
        this._fallbackFailureContext = `could not draw the pending cockpit sources of ${surfaceName}`;
        this._timeouts = timeouts;
        // The sources a Changed, a pull or a VANISHED brought, drawn on the next Sample or by the fallback; and, while
        // the surface is not seen, every event's sources, drawn once it is seen again.
        this._pendingSourceNames = new Set();
        this._fallbackSourceId = null;
        // A surface is seen until it says otherwise: the dropdown's pacing is only ever told anything while it is open.
        this._isSeen = true;
        this._isDestroyed = false;
    }

    /**
     * Says whether the surface can be seen. Unseen, every event's sources are held (nothing drawn, armed or pulled),
     * and a fallback armed while seen is removed; seen again, what is held is drawn at once, so a revealed card shows
     * the latest without waiting for a Sample, each card told its sources were held (none changed where it could be
     * seen). Only a change acts; nothing once destroyed.
     *
     * @param {boolean} isSeen - Something the pacing draws can be seen.
     * @returns {void}
     */
    setSeen(isSeen) {
        if (this._isDestroyed || isSeen === this._isSeen)
            return;
        this._isSeen = isSeen;
        if (isSeen)
            this._drawPendingSources({wasHeld: true});
        else
            this._removeFallback();
    }

    /**
     * Acts on a cockpit client event as lib/cockpitWiring.js cockpitEventEffect says: draws its sources at
     * once, or leaves them pending for the next Sample, arming the fallback when it says to. While the surface is not
     * seen, its sources are held whatever the effect, and nothing is armed. Nothing once destroyed.
     *
     * @param {object} event - The client's event.
     * @returns {void}
     */
    onCockpitEvent(event) {
        if (this._isDestroyed)
            return;
        const isFallbackArmed = this._fallbackSourceId !== null;
        const {timing, sourceNames} = cockpitEventEffect({event, isFallbackArmed});
        if (timing === CockpitApplyTiming.NEVER)
            return;
        if (!this._isSeen) {
            for (const sourceName of sourceNames)
                this._pendingSourceNames.add(sourceName);
            return;
        }
        if (timing === CockpitApplyTiming.NOW) {
            this._drawSources(sourceNames);
            return;
        }
        for (const sourceName of sourceNames)
            this._pendingSourceNames.add(sourceName);
        if (timing === CockpitApplyTiming.NEXT_TICK_WITH_FALLBACK)
            this._armFallback();
    }

    /**
     * One Sample of the pulse client (the surface's tick): draws the pending sources, then pulls on suspicion each
     * source a drawn card draws (lib/cockpitWiring.js cockpitSourceNamesToPull). Nothing while the surface is not
     * seen, so nothing is pulled then, or once destroyed.
     *
     * @returns {void}
     */
    onSample() {
        if (this._isDestroyed || !this._isSeen)
            return;
        this._drawPendingSources();
        const drawnCardIds = this._drawnCardIds();
        const sourceNamesToPull = cockpitSourceNamesToPull({drawnCardIds});
        for (const sourceName of sourceNamesToPull)
            this._cockpitClient.pullIfSuspicious(sourceName);
    }

    /**
     * Forgets the pending sources and removes the fallback, if armed: the surface stops drawing them (the dropdown
     * closing), and its next draw reads what the client holds then.
     *
     * @returns {void}
     */
    reset() {
        this._pendingSourceNames.clear();
        this._removeFallback();
    }

    /**
     * Resets for good: no event or Sample draws, arms or pulls after it. Safe twice.
     *
     * @returns {void}
     */
    destroy() {
        this._isDestroyed = true;
        this.reset();
    }

    /**
     * Draws the drawn cards that draw some sources (lib/cockpitWiring.js cockpitCardIdsDrawing), from what the client
     * holds now; those sources are pending no longer.
     *
     * @param {string[]} sourceNames - The sources.
     * @param {{wasHeld: boolean}} [draw] - They were held while the surface was unseen; false, the default, for a
     *     draw as they come.
     * @returns {void}
     */
    _drawSources(sourceNames, {wasHeld = false} = {}) {
        for (const sourceName of sourceNames)
            this._pendingSourceNames.delete(sourceName);
        const cardIds = cockpitCardIdsDrawing({drawnCardIds: this._drawnCardIds(), sourceNames});
        for (const cardId of cardIds)
            this._drawCard(cardId, {wasHeld});
    }

    /**
     * Draws the pending sources, removing the fallback first: each Sample, the fallback itself, and the surface seen
     * again, which draws what it held.
     *
     * @param {{wasHeld: boolean}} [draw] - They were held while the surface was unseen; false, the default, for a
     *     Sample's or the fallback's draw.
     * @returns {void}
     */
    _drawPendingSources({wasHeld = false} = {}) {
        this._removeFallback();
        if (this._pendingSourceNames.size === 0)
            return;
        this._drawSources([...this._pendingSourceNames], {wasHeld});
    }

    /**
     * Arms the one-shot fallback that draws the pending sources when no Sample comes within
     * COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS (the sampler silent).
     *
     * @returns {void}
     */
    _armFallback() {
        this._fallbackSourceId = this._timeouts.addSeconds(COCKPIT_CHANGED_APPLY_FALLBACK_SECONDS,
            FALLBACK_TIMEOUT_NAME, () => this._onFallbackTimeout());
    }

    /**
     * The fallback: forgets its id first (it ends here, so nothing removes it again), draws the pending sources, and
     * never throws out of the callback, which runs in the compositor's main loop: a failure is logged, rate-limited by
     * the surface's context (the template key), whatever its error text and stack.
     *
     * @returns {boolean} GLib.SOURCE_REMOVE: it runs once.
     */
    _onFallbackTimeout() {
        this._fallbackSourceId = null;
        try {
            this._drawPendingSources();
        } catch (error) {
            const errorText = describeErrorWithStack(error);
            this._errorLog.log(`${this._fallbackFailureContext}: ${errorText}`, this._fallbackFailureContext);
        }
        return GLib.SOURCE_REMOVE;
    }

    /**
     * Removes the fallback, if armed; the id is forgotten first.
     *
     * @returns {void}
     */
    _removeFallback() {
        if (this._fallbackSourceId === null)
            return;
        const sourceId = this._fallbackSourceId;
        this._fallbackSourceId = null;
        this._timeouts.remove(sourceId);
    }
}
