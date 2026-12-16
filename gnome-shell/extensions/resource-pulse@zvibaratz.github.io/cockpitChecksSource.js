// Where the cockpit's checks queue comes from: the one client of the sampler's checks (samplerChecksClient.js) while
// the layout names the checks queue's card, and whether the card is drawn at all. Gio and GLib only (no Shell, St,
// Clutter or Meta), so it runs under plain gjs, and its client is injectable.
//
// - The client is made only while the layout names `checks` (followLayout), and destroyed as soon as a layout no
//   longer does: a cockpit without the card asks the sampler nothing.
// - Whether the card is drawn is asked first (isAbsent): where the sampler says there is nothing to draw (no gate, or
//   a sampler from before the queue) the cockpit is drawn from the layout without the card (layoutToDraw), exactly as
//   one that never named it, and nothing is logged. Until the current owner of the sampler's name has answered, the
//   last answer stands: the one kept from the last enable at first, so a lock and an unlock do not make the tile come
//   and go. A change of it is told once (onPresenceChanged), and the extension composes the cockpit once more.
// - What the tile draws is the client's: `checks`, and isReadPending, while which the tile keeps what it drew; and
//   isWatched, false while nothing that draws the checks is seen, when the client holds none and the tile keeps what
//   it drew too, so it is seen again as it was left. A new answer is told (onChecksChanged); readAgainIfFailed is
//   asked at each Sample (onSample), which also reads the presence again, since the client tells an answer while the
//   checks are covered only where isAbsent changed.
// - A change the sampler sends is not told: it leaves at a tick, just after that tick's Sample where there is one, and
//   the drawing draws the checks at each Sample, so the next one draws it in that Sample's frame. Told at once, it
//   would show nearly one Sample interval sooner, but in a frame of its own. Whether the card is drawn follows it at
//   once all the same.
// - It adds no timeout, poll or animation. destroy() destroys the client, whose own destroy lets its watch go.
import Gio from 'gi://Gio';

import {layoutNamesTheChecksCard, layoutWithoutTheChecksCard} from './lib/checksPresence.js';
import {SamplerChecksClient} from './samplerChecksClient.js';

/**
 * The client of the shell's session bus, as the extension makes it.
 *
 * @param {object} callbacks - The client's.
 * @param {import('./lib/errorLog.js').RateLimitedLogger} callbacks.errorLog - Where its failures go.
 * @param {function({isBesideASample: boolean}): void} callbacks.onChecksChanged - Called at each change it tells,
 *     with whether the change came beside a Sample.
 * @returns {SamplerChecksClient} The client.
 */
function createSessionBusChecksClient({errorLog, onChecksChanged}) {
    return new SamplerChecksClient(Gio.DBus.session, {errorLog, onChecksChanged});
}

export class CockpitChecksSource {
    /**
     * Holds no client until a layout naming the card is followed.
     *
     * @param {object} options - The source's parts.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} options.errorLog - Where the client's failures go.
     * @param {boolean} options.isAbsentAtStart - What the last enable last knew: true where it drew no card.
     * @param {function(): void} options.onPresenceChanged - Called once each time whether the card is drawn changes.
     * @param {function(): void} options.onChecksChanged - Called at each answer the client tells; never for a change
     *     the sampler sent beside a Sample, which the drawing's next Sample draws.
     * @param {Function} [options.createClient] - Makes the client, given {errorLog, onChecksChanged}: one of the
     *     session bus unless a row passes a fake.
     */
    constructor({
        errorLog, isAbsentAtStart, onPresenceChanged, onChecksChanged, createClient = createSessionBusChecksClient,
    }) {
        this._errorLog = errorLog;
        this._onPresenceChanged = onPresenceChanged;
        this._onChecksChanged = onChecksChanged;
        this._createClient = createClient;
        this._client = null;
        this._isDestroyed = false;
        // Whether the card is drawn, as last decided; a new owner that has not answered keeps it.
        this._isAbsent = isAbsentAtStart;
        // The last layout handed out without the card, and the layout it was made from, so one object stands for it.
        this._layoutWithoutCardFrom = null;
        this._layoutWithoutCard = null;
    }

    /** @returns {boolean} True while a client is held: the layout names the card. */
    get isFollowing() {
        return this._client !== null;
    }

    /** @returns {boolean} True where the card is not drawn: the sampler says there is nothing to draw. */
    get isAbsent() {
        return this._isAbsent;
    }

    /** @returns {import('./lib/checksProtocol.js').Checks|null} The checks while known and watched; null otherwise. */
    get checks() {
        return this._client?.checks ?? null;
    }

    /**
     * @returns {boolean} True while the client is told that something that draws the checks is seen (its
     *     isWatchWanted), the sampler there or not; false with no client.
     */
    get isWatched() {
        return this._client?.isWatchWanted ?? false;
    }

    /** @returns {boolean} True while a read the tile is to wait for is on its way. */
    get isReadPending() {
        return this._client?.isReadPending ?? false;
    }

    /**
     * Follows a layout: makes the client where it names the card and none is held, and destroys the one held where it
     * does not. Nothing once destroyed.
     *
     * @param {object|null} layout - The cockpit client's layout, as it names its cards.
     * @returns {void}
     */
    followLayout(layout) {
        if (this._isDestroyed)
            return;
        const isNamed = layoutNamesTheChecksCard(layout);
        if (isNamed && this._client === null) {
            this._client = this._createClient({
                errorLog: this._errorLog, onChecksChanged: telling => this._onClientChanged(telling),
            });
        } else if (!isNamed && this._client !== null) {
            this._destroyClient();
        }
    }

    /**
     * The layout the cockpit is drawn from: the one given, without the card where it is absent.
     *
     * @param {object|null} layout - The cockpit client's layout.
     * @returns {object|null} The layout itself, or one copy of it without the card, the same object while the layout
     *     and the answer stay.
     */
    layoutToDraw(layout) {
        if (layout === null || !this._isAbsent || !layoutNamesTheChecksCard(layout))
            return layout;
        if (this._layoutWithoutCardFrom !== layout) {
            this._layoutWithoutCardFrom = layout;
            this._layoutWithoutCard = layoutWithoutTheChecksCard(layout);
        }
        return this._layoutWithoutCard;
    }

    /**
     * Says whether the tile or its plate is seen, for the client's watch.
     *
     * @param {boolean} isWanted - True while something that draws the checks is seen.
     * @returns {void}
     */
    setWatchWanted(isWanted) {
        this._client?.setWatchWanted(isWanted);
    }

    /**
     * One Sample: the client asks again after a read that failed, and the presence is read again.
     *
     * @returns {void}
     */
    onSample() {
        if (this._isDestroyed || this._client === null)
            return;
        this._client.readAgainIfFailed();
        this._followPresence();
    }

    /**
     * Stops everything for good: destroys the client. Safe twice.
     *
     * @returns {void}
     */
    destroy() {
        if (this._isDestroyed)
            return;
        this._isDestroyed = true;
        this._destroyClient();
    }

    /**
     * The client told of an answer or a change: the presence first, so a card that comes or goes is composed before
     * it draws, then the checks, unless the sampler sent them beside a Sample: the drawing's next Sample draws those.
     *
     * @param {{isBesideASample: boolean}} telling - Whether the client's telling is of a change sent beside a Sample.
     * @returns {void}
     */
    _onClientChanged({isBesideASample}) {
        if (this._isDestroyed)
            return;
        this._followPresence();
        if (!isBesideASample)
            this._onChecksChanged();
    }

    /**
     * Takes the client's answer on whether the card is drawn, where the current owner has given one, and tells of a
     * change.
     *
     * @returns {void}
     */
    _followPresence() {
        if (!this._client.hasOwnerAnswered || this._client.isAbsent === this._isAbsent)
            return;
        this._isAbsent = this._client.isAbsent;
        this._onPresenceChanged();
    }

    /**
     * Destroys the client held, if any; it is forgotten first.
     *
     * @returns {void}
     */
    _destroyClient() {
        const client = this._client;
        this._client = null;
        client?.destroy();
    }
}
