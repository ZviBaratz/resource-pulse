// The extension's client of the sessions the sampler serves (io.github.zvibaratz.ResourcePulse.Sessions1, under the
// sampler's own bus name, on its own object: lib/sessionsProtocol.js). The cockpit client (cockpitClient.js) owns one,
// forwards its own wants to it and draws the sessions from it while it says the sampler serves them; this file holds
// the policy, so the cockpit client only routes. It keeps the latest sessions object it read that is not null (a sampler
// answers null until its first sessions sample, so a null leaves the object held as it is) and says whether the
// sampler serves them; it does no sampling, no file IO and no subprocess. Gio and GLib only (no Shell, St, Clutter or
// Meta), so it runs under plain gjs, and its link is injectable.
//
// It runs inside gnome-shell, as the cockpit client does:
// - every D-Bus call is asynchronous, with DBUS_CALL_TIMEOUT_MS (serviceLink.js), and none is ever synchronous;
// - every callback checks for destroy() before it touches anything, and destroy() cancels every call in flight and
//   ends the link's name watch and subscription;
// - nothing a link callback runs can throw out of it, and it adds no timeout of any kind.
//
// How it follows the sampler:
// - Through serviceLink.js, as the cockpit client follows the cockpit service: a name watch on the sampler's bus name,
//   a SessionsChanged subscription, and plain calls to the owner's unique name. The name watch is held from creation
//   until destroy().
// - Nothing is sent before setConfigured(): the cockpit client calls it once the cockpit service is on the bus, so the
//   cockpit is configured and running. The sampler starts sampling the sessions at the first GetSessions or
//   WatchSessions it is sent, so a desktop without the cockpit never asks, and the sampler never samples sessions there.
// - isServing starts false. It turns true once a GetSessions of the current owner is read, and false once one is
//   refused (lib/sessionsProtocol.js SESSIONS_REFUSAL_ERROR_NAMES: a sampler from before Sessions1). It is kept as it is
//   when the owner leaves (its sessions are kept too, so they read stale at the next pull, as the cockpit client keeps
//   its sources) and when a call fails otherwise (a timeout, an unreadable reply: logged, at most once per 10 minutes
//   by the shared logger).
// - Configured, an owner appearing is asked GetSessions, after the SessionsChanged subscription where it is wanted
//   (serviceLink.js's setSubscribed says why that order). Only the answer to the latest GetSessions is applied. A
//   SessionsChanged before a GetSessions of this owner was read asks for one instead, and one is applied only while
//   the sampler serves.
// - A read that failed, or was refused, is asked again only when either name gets a new owner (the sampler's, or the
//   cockpit service's, which calls setConfigured again), or by the next client (each enable makes one); besides, by the
//   cockpit client's pull (readSessions) while the sessions are drawn from the sampler, and by a SessionsChanged, which
//   only a sampler that serves them sends. There is no timeout and no poll.
// - The subscription is held while it is wanted (setSubscriptionWanted) and the client is configured. Becoming wanted
//   with an owner already read from asks GetSessions again, which covers every SessionsChanged missed while
//   unsubscribed.
// - The watch: WatchSessions goes out only while it is wanted (setWatchWanted), the sampler serves, and a GetSessions
//   of the current owner was read; UnwatchSessions when it stops being wanted. destroy() sends UnwatchSessions,
//   uncancellable and best-effort, while one is held: the shell's bus connection outlives the extension, and the
//   sampler drops a caller's watches only when the caller's name vanishes.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {CockpitSourcesCause} from './lib/constants.js';
import {describeError} from './lib/errorLog.js';
import {
    GET_SESSIONS_METHOD_NAME, SESSIONS_BUS_NAME, SESSIONS_CHANGED_SIGNAL_NAME, SESSIONS_CHANGED_SIGNAL_SIGNATURE,
    SESSIONS_FOCUS_SESSION_METHOD_NAME, SESSIONS_INTERFACE_NAME, SESSIONS_OBJECT_PATH, SESSIONS_REFUSAL_ERROR_NAMES,
    UNWATCH_SESSIONS_METHOD_NAME, WATCH_SESSIONS_METHOD_NAME, parseSessionsChangedPayload, parseSessionsStatePayload,
} from './lib/sessionsProtocol.js';
import {runEveryStep} from './lib/teardown.js';
import {createServiceLink} from './serviceLink.js';

/** GetSessions → (s sessions). */
const SESSIONS_REPLY_SIGNATURE = '(s)';
/** GetSessions, WatchSessions and UnwatchSessions take no parameters. */
const NO_PARAMETERS = null;
/**
 * The sampler's sessions as their link follows them (serviceLink.js): the SessionsChanged signal, unsubscribed at
 * creation, since the client subscribes only while the subscription is wanted and it is configured.
 */
const SAMPLER_SESSIONS_LINK_DESCRIPTOR = Object.freeze({
    busName: SESSIONS_BUS_NAME,
    objectPath: SESSIONS_OBJECT_PATH,
    interfaceName: SESSIONS_INTERFACE_NAME,
    signalName: SESSIONS_CHANGED_SIGNAL_NAME,
    isSubscribedFromCreation: false,
});

// Template keys of the rate-limited journal lines whose text varies (lib/errorLog.js). Each names the sampler's
// sessions, so the logger the cockpit client shares keeps their limits apart from its own.
const SESSIONS_FAILURE_LOG_KEY = 'sampler GetSessions failed';
const UNREADABLE_SESSIONS_LOG_KEY = 'unreadable sampler sessions';
const WRONG_CHANGED_SIGNATURE_LOG_KEY = 'sampler SessionsChanged of another signature';
const UNREADABLE_CHANGED_LOG_KEY = 'unreadable sampler SessionsChanged';
const WATCH_CALL_FAILURE_LOG_KEY = 'sampler sessions watch call failed';
const STEP_FAILURE_LOG_KEY = 'sampler sessions client step failed';
const TEARDOWN_FAILURE_LOG_KEY = 'sampler sessions client teardown step failed';
/** What a call made after destroy() is answered with, at once: a cancel, which nobody logs. */
const DESTROYED_CLIENT_MESSAGE = 'the sampler sessions client is destroyed';

/**
 * Starts following the sampler's sessions on a connection (serviceLink.js's createServiceLink): watching the sampler's
 * bus name from now until destroy(), and not subscribed to SessionsChanged until setSubscribed(true).
 *
 * @param {Gio.DBusConnection} connection - The session bus.
 * @param {object} callbacks - Where the link delivers.
 * @param {(nameOwner: string|null) => void} callbacks.onOwnerChanged - The unique name owning the sampler's bus name
 *     when it appears, null when it vanishes; reported once soon after creation, null when nobody owns the name.
 * @param {(parameters: GLib.Variant) => void} callbacks.onSignal - Each SessionsChanged's parameters, while subscribed.
 * @returns {object} The link: isSubscribed, setSubscribed(isSubscribed), call(methodName, parameters, cancellable,
 *     onAnswered) and destroy().
 */
export function createSamplerSessionsLink(connection, {onOwnerChanged, onSignal}) {
    return createServiceLink(connection, SAMPLER_SESSIONS_LINK_DESCRIPTOR, {onOwnerChanged, onSignal});
}

/**
 * The one string a reply or a signal carries, when it is of the signature expected.
 *
 * @param {*} variant - A GLib.Variant, or anything else.
 * @param {string} signature - The signature expected: '(s)'.
 * @returns {string|null} The string; null for anything else.
 */
function stringOfVariant(variant, signature) {
    if (!(variant instanceof GLib.Variant) || variant.get_type_string() !== signature)
        return null;
    const [text] = variant.deepUnpack();
    return text;
}

/**
 * Says whether a call failed only because it was cancelled (destroy()).
 *
 * @param {*} error - The failure.
 * @returns {boolean} True for Gio's CANCELLED.
 */
function isCancelledError(error) {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

/**
 * Says whether a call failed because the sampler serves no Sessions1: a remote D-Bus error whose name is one of
 * SESSIONS_REFUSAL_ERROR_NAMES, read from the error's name, never from its text.
 *
 * @param {*} error - The failure.
 * @returns {boolean} True for a refusal.
 */
function isSessionsRefusal(error) {
    if (!(error instanceof GLib.Error) || !Gio.DBusError.is_remote_error(error))
        return false;
    return SESSIONS_REFUSAL_ERROR_NAMES.includes(Gio.DBusError.get_remote_error(error));
}

/** Follows the sessions the sampler serves, for the cockpit client. */
export class SamplerSessionsClient {
    /**
     * Makes the link at once; it sends nothing until setConfigured().
     *
     * @param {Gio.DBusConnection} connection - The session bus connection, handed to createLink.
     * @param {object} options - The link's maker, the logger and the callbacks.
     * @param {(connection: Gio.DBusConnection, callbacks: {onOwnerChanged: (nameOwner: string|null) => void,
     *     onSignal: (parameters: GLib.Variant) => void}) => object} [options.createLink] - Starts following the
     *     sampler: createSamplerSessionsLink, whose link reports the owner, delivers each SessionsChanged while
     *     subscribed and makes the calls.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} options.errorLog - Where failures go: the cockpit
     *     client's, which outlives every client.
     * @param {() => void} options.onServingChanged - Called each time isServing changes, after the sessions it read are
     *     held.
     * @param {(sessions: object|null, cause: string) => void} options.onSessions - Called after each GetSessions answer
     *     and each applied SessionsChanged, while the sampler serves, with the sessions object then held (unchanged by
     *     a null); cause is the CockpitSourcesCause that brought it (READ, CHANGED, or PULL for a GetSessions
     *     readSessions asked for).
     */
    constructor(connection, {createLink = createSamplerSessionsLink, errorLog, onServingChanged, onSessions}) {
        this._errorLog = errorLog;
        this._onServingChanged = onServingChanged;
        this._onSessions = onSessions;
        // Cancels every call in flight at destroy(); the best-effort UnwatchSessions uses none.
        this._cancellable = new Gio.Cancellable();
        this._isDestroyed = false;
        // True once the cockpit service was seen on the bus (setConfigured); until then nothing is sent.
        this._isConfigured = false;
        // The unique name owning the sampler's bus name, as last seen; null while nobody does.
        this._nameOwner = null;
        this._isServing = false;
        // The latest sessions object read from the sampler that is not null; null before any.
        this._sessions = null;
        // True once a GetSessions of the current owner was read; until then a SessionsChanged asks for one instead.
        this._hasSessionsFromOwner = false;
        // Each GetSessions sent takes the next number; only the answer to the latest one is applied.
        this._sessionsRequestNumber = 0;
        this._isSessionsRequestInFlight = false;
        // The readSessions promises waiting for the GetSessions in flight: their resolve functions.
        this._pendingReadResolvers = [];
        this._isSubscriptionWanted = false;
        this._isWatchWanted = false;
        // True from a WatchSessions sent to the current owner until an UnwatchSessions follows or that owner leaves
        // (its watches leave with it).
        this._isWatchHeld = false;
        this._link = createLink(connection, {
            onOwnerChanged: nameOwner =>
                this._runWithoutThrowing('follow the sampler\'s owner', () => this._followNameOwner(nameOwner)),
            onSignal: parameters => this._onSessionsChangedSignal(parameters),
        });
    }

    /** @returns {boolean} True while the sampler serves the sessions (see the file header). */
    get isServing() {
        return this._isServing;
    }

    /**
     * @returns {object|null} The latest sessions object read from the sampler that is not null, from this owner or an
     *     earlier one; null before any.
     */
    get sessions() {
        return this._sessions;
    }

    /** @returns {boolean} True while somebody owns the sampler's bus name, as the link last reported it. */
    get hasOwner() {
        return this._nameOwner !== null;
    }

    /** @returns {boolean} True while the current owner holds a WatchSessions of this client's. */
    get isWatchHeld() {
        return this._isWatchHeld;
    }

    /**
     * Says the cockpit service is on the bus: the cockpit is configured and running, so the sessions may be asked
     * for. The first call subscribes, where the subscription is wanted, and then, with an owner, asks GetSessions.
     * Each later one (the cockpit service's name got a new owner) asks GetSessions again only when nothing of the
     * current owner has been read and no GetSessions is on its way: a read that failed, or was refused, is asked again
     * then. Does nothing once destroyed.
     *
     * @returns {void}
     */
    setConfigured() {
        if (this._isDestroyed)
            return;
        if (!this._isConfigured) {
            this._isConfigured = true;
            this._followSubscriptionWanted();
        }
        if (this._nameOwner !== null && !this._hasSessionsFromOwner && !this._isSessionsRequestInFlight)
            this._requestSessions(CockpitSourcesCause.READ);
    }

    /**
     * Says whether the SessionsChanged subscription is wanted; the cockpit client forwards its own. The subscription
     * follows wanted and configured. Becoming wanted with an owner already read from, or being read, asks GetSessions
     * again after subscribing, so every SessionsChanged missed while unsubscribed is covered. Only a change acts, and
     * nothing once destroyed.
     *
     * @param {boolean} isWanted - True while the client should hear every SessionsChanged.
     * @returns {void}
     */
    setSubscriptionWanted(isWanted) {
        if (this._isDestroyed || isWanted === this._isSubscriptionWanted)
            return;
        this._isSubscriptionWanted = isWanted;
        this._followSubscriptionWanted();
        const isOwnerBeingRead = this._hasSessionsFromOwner || this._isSessionsRequestInFlight;
        if (isWanted && this._isConfigured && this._nameOwner !== null && isOwnerBeingRead)
            this._requestSessions(CockpitSourcesCause.READ);
    }

    /**
     * Says whether a sessions watch is wanted; the cockpit client forwards its own. WatchSessions goes out when it
     * becomes wanted while the sampler serves and the current owner was read from (else once that is so), and
     * UnwatchSessions when it stops being wanted while one is held. Only a change acts, and nothing once destroyed.
     *
     * @param {boolean} isWanted - True while something that draws the sessions is seen.
     * @returns {void}
     */
    setWatchWanted(isWanted) {
        if (this._isDestroyed || isWanted === this._isWatchWanted)
            return;
        this._isWatchWanted = isWanted;
        if (isWanted)
            this._sendWatchSessionsIfDue();
        else
            this._sendUnwatchSessions(this._cancellable);
    }

    /**
     * Reads the sessions afresh: asks GetSessions, joining one already on its way. Its answer is applied as any is,
     * and onSessions told with this cause.
     *
     * @param {string} cause - Why: a CockpitSourcesCause (PULL for the cockpit client's pull).
     * @returns {Promise<void>} Settles once the GetSessions is answered or failed, or the owner left; at once, with
     *     nothing asked, when there is no owner, before setConfigured(), or once destroyed. Never rejects.
     */
    readSessions(cause) {
        if (this._isDestroyed || !this._isConfigured || this._nameOwner === null)
            return Promise.resolve();
        return new Promise(resolve => {
            this._pendingReadResolvers.push(resolve);
            if (!this._isSessionsRequestInFlight)
                this._requestSessions(cause);
        });
    }

    /**
     * Calls the sampler's FocusSession on its current owner: the plain call on the link. With no owner the link answers
     * an error at once; once destroyed this answers a cancel at once.
     *
     * @param {GLib.Variant} parameters - (s sessionId).
     * @param {Gio.Cancellable|null} cancellable - The call's cancellable.
     * @param {(error: Error|null, reply: GLib.Variant|null) => void} onAnswered - Called once, with the reply or the
     *     failure.
     * @returns {void}
     */
    focusSession(parameters, cancellable, onAnswered) {
        if (this._isDestroyed) {
            onAnswered(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, DESTROYED_CLIENT_MESSAGE), null);
            return;
        }
        this._link.call(SESSIONS_FOCUS_SESSION_METHOD_NAME, parameters, cancellable, onAnswered);
    }

    /**
     * Stops everything for good: releases a held watch (an UnwatchSessions no cancel can stop), cancels every call in
     * flight, destroys the link (its name watch and any subscription) and settles every read. Each step runs whatever
     * the others throw. No callback is called after it. Safe twice.
     *
     * @returns {void}
     */
    destroy() {
        if (this._isDestroyed)
            return;
        this._isDestroyed = true;
        runEveryStep([
            {name: 'release the sessions watch', run: () => this._sendUnwatchSessions(null)},
            {name: 'cancel the calls in flight', run: () => this._cancellable.cancel()},
            {name: 'destroy the link', run: () => this._link.destroy()},
            {name: 'settle the reads in flight', run: () => this._settleReads(this._takePendingReadResolvers())},
        ], (stepName, error) => {
            const errorText = describeError(error);
            this._errorLog.log(`sampler sessions client teardown: ${stepName} failed: ${errorText}`,
                TEARDOWN_FAILURE_LOG_KEY);
        });
    }

    /**
     * Holds the SessionsChanged subscription while it is wanted and the client is configured, and drops it otherwise.
     *
     * @returns {void}
     */
    _followSubscriptionWanted() {
        this._link.setSubscribed(this._isSubscriptionWanted && this._isConfigured);
    }

    /**
     * Acts on the owner the link reports: an owner that left vanished, a new one appeared (both, for a direct change
     * from one to another). The same owner again, nobody after nobody included, changes nothing.
     *
     * @param {string|null} nameOwner - The unique name owning the sampler's bus name now, or null for none.
     * @returns {void}
     */
    _followNameOwner(nameOwner) {
        if (this._isDestroyed || nameOwner === this._nameOwner)
            return;
        if (this._nameOwner !== null)
            this._onOwnerVanished();
        if (nameOwner !== null)
            this._onOwnerAppeared(nameOwner);
    }

    /**
     * The sampler left the bus: its watch gone with it, nothing of a next owner read yet, an answer still on its way
     * ignored, and the reads waiting on it settled. isServing and the sessions are kept: they read stale at the next
     * pull, and the next owner's answer replaces them.
     *
     * @returns {void}
     */
    _onOwnerVanished() {
        this._nameOwner = null;
        this._isWatchHeld = false;
        this._hasSessionsFromOwner = false;
        // An answer still on its way comes from the owner that left.
        this._sessionsRequestNumber++;
        this._isSessionsRequestInFlight = false;
        this._settleReads(this._takePendingReadResolvers());
    }

    /**
     * A sampler is on the bus: once configured it is asked GetSessions (the subscription, where wanted, is already
     * held: it is to the well-known name, so it carries on to each owner).
     *
     * @param {string} nameOwner - Its unique name.
     * @returns {void}
     */
    _onOwnerAppeared(nameOwner) {
        this._nameOwner = nameOwner;
        if (this._isConfigured)
            this._requestSessions(CockpitSourcesCause.READ);
    }

    /**
     * Calls GetSessions. Only the answer to the latest call is applied, with that call's cause: reads that join a call
     * already in flight take its cause, and a call made since supersedes it, cause and all.
     *
     * @param {string} cause - Why the sessions are asked for: a CockpitSourcesCause.
     * @returns {void}
     */
    _requestSessions(cause) {
        this._sessionsRequestNumber++;
        const sessionsRequestNumber = this._sessionsRequestNumber;
        this._isSessionsRequestInFlight = true;
        this._link.call(GET_SESSIONS_METHOD_NAME, NO_PARAMETERS, this._cancellable,
            (error, reply) => this._onSessionsAnswered(sessionsRequestNumber, cause, error, reply));
    }

    /**
     * Takes GetSessions's answer, if it answers the latest call, and settles the reads that waited for it.
     *
     * @param {number} sessionsRequestNumber - The call's number.
     * @param {string} cause - Why it was called: a CockpitSourcesCause.
     * @param {Error|null} error - Why the call failed, or null.
     * @param {GLib.Variant|null} reply - The reply.
     * @returns {void}
     */
    _onSessionsAnswered(sessionsRequestNumber, cause, error, reply) {
        if (this._isDestroyed || sessionsRequestNumber !== this._sessionsRequestNumber)
            return;
        this._isSessionsRequestInFlight = false;
        const pendingReadResolvers = this._takePendingReadResolvers();
        this._runWithoutThrowing('take the sampler\'s sessions', () => this._readSessionsAnswer(cause, error, reply));
        this._settleReads(pendingReadResolvers);
    }

    /**
     * Reads GetSessions's answer: a refusal says the sampler serves no sessions, another failure or an unreadable reply
     * is logged and changes nothing, and readable sessions are applied.
     *
     * @param {string} cause - Why it was called: a CockpitSourcesCause.
     * @param {Error|null} error - Why the call failed, or null.
     * @param {GLib.Variant|null} reply - The reply.
     * @returns {void}
     */
    _readSessionsAnswer(cause, error, reply) {
        if (error !== null) {
            this._onSessionsReadFailed(error);
            return;
        }
        const state = parseSessionsStatePayload(stringOfVariant(reply, SESSIONS_REPLY_SIGNATURE));
        if (state === null) {
            this._errorLog.log(`sampler ${GET_SESSIONS_METHOD_NAME} answered something that is not a sessions state`,
                UNREADABLE_SESSIONS_LOG_KEY);
            return;
        }
        this._applySessions(state.sessions, cause);
    }

    /**
     * Handles a GetSessions that failed: refused (a sampler from before Sessions1), the sampler serves no sessions;
     * cancelled (destroy()), nothing; anything else is logged, and isServing kept.
     *
     * @param {Error} error - The failure.
     * @returns {void}
     */
    _onSessionsReadFailed(error) {
        if (isSessionsRefusal(error)) {
            this._setServing(false);
            return;
        }
        if (isCancelledError(error))
            return;
        const errorText = describeError(error);
        this._errorLog.log(`sampler ${GET_SESSIONS_METHOD_NAME} failed: ${errorText}`, SESSIONS_FAILURE_LOG_KEY);
    }

    /**
     * Takes a GetSessions answer whole: the current owner was read from, its sessions are held unless null, the
     * sampler serves (onServingChanged told if that is new), onSessions is told, and a wanted watch goes out.
     *
     * @param {object|null} sessions - The sessions object; null before the sampler's first sessions sample.
     * @param {string} cause - Why the GetSessions was called (a CockpitSourcesCause).
     * @returns {void}
     */
    _applySessions(sessions, cause) {
        this._hasSessionsFromOwner = true;
        this._holdSessions(sessions);
        this._setServing(true);
        // A callback may have destroyed the client.
        if (this._isDestroyed)
            return;
        this._onSessions(this._sessions, cause);
        if (!this._isDestroyed)
            this._sendWatchSessionsIfDue();
    }

    /**
     * Holds a sessions object the sampler sent, unless it is null: a null (none sampled yet, as from a sampler that
     * has only just started) leaves the object held as it is.
     *
     * @param {object|null} sessions - The sessions object read.
     * @returns {void}
     */
    _holdSessions(sessions) {
        if (sessions !== null)
            this._sessions = sessions;
    }

    /**
     * Records whether the sampler serves the sessions, and tells onServingChanged when that changed.
     *
     * @param {boolean} isServing - True when it serves them.
     * @returns {void}
     */
    _setServing(isServing) {
        if (isServing === this._isServing)
            return;
        this._isServing = isServing;
        this._onServingChanged();
    }

    /**
     * Reads a SessionsChanged the link delivered, unless destroyed or the subscription is not wanted (none should
     * reach it then: the GetSessions that follows the next subscribe reads what it carried).
     *
     * @param {GLib.Variant} parameters - The SessionsChanged's parameters.
     * @returns {void}
     */
    _onSessionsChangedSignal(parameters) {
        if (this._isDestroyed || !this._isSubscriptionWanted || !this._isConfigured)
            return;
        this._runWithoutThrowing('take a sampler SessionsChanged', () => this._readSessionsChanged(parameters));
    }

    /**
     * Applies one SessionsChanged: one of signature '(s)' holding a JSON object replaces the sessions held (a null
     * leaves them as they are) and is told as CockpitSourcesCause.CHANGED, but only while the sampler serves: after a
     * refusal it is dropped, so no sessions are held or told that would not be drawn. A malformed one is logged and
     * dropped. Before any GetSessions of this owner was read it asks for one instead (unless one is on its way): the
     * answer holds this change.
     *
     * @param {GLib.Variant} parameters - The SessionsChanged's parameters.
     * @returns {void}
     */
    _readSessionsChanged(parameters) {
        const changedText = stringOfVariant(parameters, SESSIONS_CHANGED_SIGNAL_SIGNATURE);
        if (changedText === null) {
            this._errorLog.log(`dropped a sampler ${SESSIONS_CHANGED_SIGNAL_NAME} whose parameters are not ` +
                `${SESSIONS_CHANGED_SIGNAL_SIGNATURE}`, WRONG_CHANGED_SIGNATURE_LOG_KEY);
            return;
        }
        const change = parseSessionsChangedPayload(changedText);
        if (change === null) {
            this._errorLog.log(`dropped a sampler ${SESSIONS_CHANGED_SIGNAL_NAME} that is not a JSON object`,
                UNREADABLE_CHANGED_LOG_KEY);
            return;
        }
        if (!this._hasSessionsFromOwner) {
            if (!this._isSessionsRequestInFlight && this._nameOwner !== null)
                this._requestSessions(CockpitSourcesCause.READ);
            return;
        }
        if (!this._isServing)
            return;
        this._holdSessions(change.sessions);
        this._onSessions(this._sessions, CockpitSourcesCause.CHANGED);
    }

    /**
     * Sends WatchSessions to the current owner, and records that it holds the watch, when the watch is wanted, not
     * held, the sampler serves and the current owner was read from.
     *
     * @returns {void}
     */
    _sendWatchSessionsIfDue() {
        const isDue = this._isWatchWanted && !this._isWatchHeld && this._isServing && this._hasSessionsFromOwner;
        if (!isDue)
            return;
        this._isWatchHeld = true;
        this._link.call(WATCH_SESSIONS_METHOD_NAME, NO_PARAMETERS, this._cancellable,
            error => this._logWatchCallFailure(WATCH_SESSIONS_METHOD_NAME, error));
    }

    /**
     * Sends UnwatchSessions, if the current owner holds a watch of this client's. destroy() passes no cancellable: its
     * cancel must not stop the one call that releases the watch.
     *
     * @param {Gio.Cancellable|null} cancellable - The call's cancellable.
     * @returns {void}
     */
    _sendUnwatchSessions(cancellable) {
        if (!this._isWatchHeld)
            return;
        this._isWatchHeld = false;
        this._link.call(UNWATCH_SESSIONS_METHOD_NAME, NO_PARAMETERS, cancellable,
            error => this._logWatchCallFailure(UNWATCH_SESSIONS_METHOD_NAME, error));
    }

    /**
     * Logs a watch call that failed, other than by the client's own cancel. Touches nothing else, so it is safe after
     * destroy().
     *
     * @param {string} methodName - WatchSessions or UnwatchSessions.
     * @param {Error|null} error - The failure, or null.
     * @returns {void}
     */
    _logWatchCallFailure(methodName, error) {
        if (error === null || isCancelledError(error))
            return;
        const errorText = describeError(error);
        this._errorLog.log(`sampler ${methodName} failed: ${errorText}`, WATCH_CALL_FAILURE_LOG_KEY);
    }

    /**
     * Takes the reads waiting for the GetSessions in flight.
     *
     * @returns {Array<() => void>} Their resolve functions; none wait afterwards.
     */
    _takePendingReadResolvers() {
        const pendingReadResolvers = this._pendingReadResolvers;
        this._pendingReadResolvers = [];
        return pendingReadResolvers;
    }

    /**
     * Settles reads: each was answered, whatever its GetSessions answered.
     *
     * @param {Array<() => void>} readResolvers - The reads' resolve functions.
     * @returns {void}
     */
    _settleReads(readResolvers) {
        for (const resolveRead of readResolvers)
            resolveRead();
    }

    /**
     * Runs one step of a link callback, logging (never throwing) what it throws, even should the logging throw.
     *
     * @param {string} stepName - What the step does, for the journal.
     * @param {() => void} step - The step.
     * @returns {void}
     */
    _runWithoutThrowing(stepName, step) {
        runEveryStep([{name: stepName, run: step}], (failedStepName, error) => {
            const errorText = describeError(error);
            this._errorLog.log(`sampler sessions client could not ${failedStepName}: ${errorText}`,
                STEP_FAILURE_LOG_KEY);
        });
    }
}
