// The extension's client of the checks queue the sampler serves (io.github.zvibaratz.ResourcePulse.Checks1, under the
// sampler's own bus name, on its own object: lib/checksProtocol.js). Whoever draws the checks makes one, says when the
// drawing can be seen (setWatchWanted) and reads the checks from it; what they say is lib/checksTileWords.js's. It
// holds the checks while they are watched and says whether there is anything to draw at all; it does no sampling, no
// file IO and no subprocess. Gio and GLib only (no Shell, St, Clutter or Meta), so it runs under plain gjs, and its
// link is injectable.
//
// It runs inside gnome-shell, as samplerSessionsClient.js does, and by the same rules: every D-Bus call is
// asynchronous, with DBUS_CALL_TIMEOUT_MS (serviceLink.js); every callback checks for destroy() before it touches
// anything; nothing a link callback runs can throw out of it; and it adds no timeout of any kind.
//
// How it follows the sampler:
// - Through serviceLink.js: a name watch on the sampler's bus name and a ChecksChanged subscription, both held from
//   creation until destroy(), and plain calls to the owner's unique name. The sampler sends ChecksChanged only while
//   somebody holds a watch, so the subscription costs nothing while the checks are covered.
// - An owner appearing is asked GetChecks, after a WatchChecks where the watch is wanted. Each time the watch becomes
//   wanted again the two go out again, in that order, so no change falls between them. Only the answer to the latest
//   GetChecks is applied, and a ChecksChanged only while the watch is held.
// - `checks` is held only while it is known to be so: from an answer read under the watch now held, for as long as that
//   watch is. A watch let go, a new owner, a read that failed and checks the sampler could not read (null) each leave
//   none, because ages are worked out from the clock: checks kept past their watch would grow old by themselves, and a
//   pause of seconds read hours later would look like a queue that had stopped.
// - So a drawing asks isAbsent first (with nothing to draw `checks` is null too), and draws again at onChecksChanged
//   and at each Sample, but not while isReadPending, nor while the watch is not wanted (isWatchWanted): coming back
//   into view it keeps what it last drew until the read that begins there ends, and it is told of that end whatever
//   came of it. Covered, it is told only of isAbsent changing.
// - Each telling says whether it is of a ChecksChanged (isBesideASample). The sampler sends one only at a tick, just
//   after that tick's Sample (a tick that failed sends no Sample, and a drawing leaves its change to the next
//   tick's), so a drawing that draws at each Sample can leave it to the next one rather than draw a frame of its own
//   for it. The answer to a read, whatever came of it, comes at no Sample's time.
// - isAbsent says there is nothing to draw at all: the sampler refused Checks1 (it is from before it:
//   lib/checksProtocol.js CHECKS_REFUSAL_ERROR_NAMES, read in silence), or said its machine has no checks gate. Then
//   nothing more is asked, and no watch is held, until the sampler's name gets a new owner, or by the next client: each
//   enable makes one, so a gate installed later is found at the next login or unlock. It is kept when the owner leaves,
//   so a restarted sampler does not make the drawing come and go; whatever else the next owner answers clears it, a
//   failure and checks it could not read included.
// - A read that failed otherwise (a timeout, an unreadable reply) is logged, at most once per 10 minutes by the shared
//   logger. The next ChecksChanged, owner or wanted watch asks again, and so does readAgainIfFailed, which a drawing
//   calls at each Sample it draws at: a queue where nothing happens sends no change, and would stay unknown without it.
// - destroy() sends UnwatchChecks, uncancellable and best-effort, while a watch is held: the shell's bus connection
//   outlives the extension, and the sampler drops a caller's watches only when the caller's name vanishes.
import Gio from 'gi://Gio';

import {isCancelledError, isRemoteErrorNamed, stringOfVariant} from './busReplies.js';
import {
    CHECKS_BUS_NAME, CHECKS_CHANGED_SIGNAL_NAME, CHECKS_CHANGED_SIGNAL_SIGNATURE, CHECKS_INTERFACE_NAME,
    CHECKS_OBJECT_PATH, CHECKS_REFUSAL_ERROR_NAMES, GET_CHECKS_METHOD_NAME, UNWATCH_CHECKS_METHOD_NAME,
    WATCH_CHECKS_METHOD_NAME, parseChecksChangedPayload, parseChecksStatePayload,
} from './lib/checksProtocol.js';
import {describeError} from './lib/errorLog.js';
import {runEveryStep} from './lib/teardown.js';
import {createServiceLink} from './serviceLink.js';

/** GetChecks → (s checks). */
const CHECKS_REPLY_SIGNATURE = '(s)';
/** None of Checks1's methods takes a parameter. */
const NO_PARAMETERS = null;
/** The sampler's checks as their link follows them (serviceLink.js): every ChecksChanged, until destroy(). */
const SAMPLER_CHECKS_LINK_DESCRIPTOR = Object.freeze({
    busName: CHECKS_BUS_NAME,
    objectPath: CHECKS_OBJECT_PATH,
    interfaceName: CHECKS_INTERFACE_NAME,
    signalName: CHECKS_CHANGED_SIGNAL_NAME,
    isSubscribedFromCreation: true,
});

// Template keys of the rate-limited journal lines whose text varies (lib/errorLog.js).
const CALL_FAILURE_LOG_KEY_PREFIX = 'sampler checks call failed: ';
const UNREADABLE_CHECKS_LOG_KEY = 'unreadable sampler checks';
const UNREADABLE_CHANGED_LOG_KEY = 'unreadable sampler ChecksChanged';
const STEP_FAILURE_LOG_KEY = 'sampler checks client step failed';
const TEARDOWN_FAILURE_LOG_KEY = 'sampler checks client teardown step failed';
// What a telling says of when it came (onChecksChanged): a ChecksChanged leaves just after its tick's Sample.
const TELLING_BESIDE_A_SAMPLE = Object.freeze({isBesideASample: true});
const TELLING_AT_NO_SAMPLE = Object.freeze({isBesideASample: false});

/**
 * Starts following the sampler's checks on a connection (serviceLink.js's createServiceLink): watching the sampler's
 * bus name, and subscribed to ChecksChanged, from now until destroy().
 *
 * @param {Gio.DBusConnection} connection - The session bus.
 * @param {object} callbacks - Where the link delivers.
 * @param {(nameOwner: string|null) => void} callbacks.onOwnerChanged - The unique name owning the sampler's bus name
 *     when it appears, null when it vanishes; reported once soon after creation, null when nobody owns the name.
 * @param {(parameters: GLib.Variant) => void} callbacks.onSignal - Each ChecksChanged's parameters.
 * @returns {object} The link: call(methodName, parameters, cancellable, onAnswered) and destroy().
 */
export function createSamplerChecksLink(connection, {onOwnerChanged, onSignal}) {
    return createServiceLink(connection, SAMPLER_CHECKS_LINK_DESCRIPTOR, {onOwnerChanged, onSignal});
}

/** Follows the checks queue the sampler serves. */
export class SamplerChecksClient {
    /**
     * Makes the link at once. With no watch wanted it asks for the checks once of each owner: whether there is
     * anything to draw decides the layout, seen or not.
     *
     * @param {Gio.DBusConnection} connection - The session bus connection, handed to createLink.
     * @param {object} options - The link's maker, the logger and the callback.
     * @param {(connection: Gio.DBusConnection, callbacks: {onOwnerChanged: (nameOwner: string|null) => void,
     *     onSignal: (parameters: GLib.Variant) => void}) => object} [options.createLink] - Starts following the
     *     sampler: createSamplerChecksLink.
     * @param {import('./lib/errorLog.js').RateLimitedLogger} options.errorLog - Where failures go; it outlives every
     *     client.
     * @param {(telling: {isBesideASample: boolean}) => void} options.onChecksChanged - Called with `checks` and
     *     `isAbsent` already as they say: while the watch is wanted, after each read, whatever came of it, and each
     *     change that was applied; while it is not, only when isAbsent changed. isBesideASample is true for a change
     *     the sampler sent (a ChecksChanged, which leaves just after that tick's Sample), false for anything else.
     */
    constructor(connection, {createLink = createSamplerChecksLink, errorLog, onChecksChanged}) {
        this._errorLog = errorLog;
        this._onChecksChanged = onChecksChanged;
        // Cancels every call in flight at destroy(); the best-effort UnwatchChecks uses none.
        this._cancellable = new Gio.Cancellable();
        this._isDestroyed = false;
        // The unique name owning the sampler's bus name, as last seen; null while nobody does.
        this._nameOwner = null;
        this._checks = null;
        this._isAbsent = false;
        // True once the current owner said there is nothing to draw: it is asked nothing more.
        this._isOwnerAbsent = false;
        // True once a GetChecks of the current owner was read; until then a ChecksChanged asks for one instead.
        this._hasChecksFromOwner = false;
        // Each GetChecks sent takes the next number; only the answer to the latest one is applied.
        this._checksRequestNumber = 0;
        this._isChecksRequestInFlight = false;
        // True once the latest GetChecks failed, until another is sent.
        this._hasLatestReadFailed = false;
        this._isWatchWanted = false;
        // True from a WatchChecks sent to the current owner until an UnwatchChecks follows, the owner refuses the
        // interface or it leaves (its watches leave with it).
        this._isWatchHeld = false;
        this._link = createLink(connection, {
            onOwnerChanged: nameOwner =>
                this._runWithoutThrowing('follow the sampler\'s owner', () => this._followNameOwner(nameOwner)),
            onSignal: parameters => this._onChangedSignal(parameters),
        });
    }

    /**
     * @returns {import('./lib/checksProtocol.js').Checks|null} The checks, while they are watched and known (see the
     *     file header); null otherwise.
     */
    get checks() {
        return this._checks;
    }

    /**
     * @returns {boolean} True once the sampler said there is nothing to draw (see the file header); false before any
     *     has answered.
     */
    get isAbsent() {
        return this._isAbsent;
    }

    /**
     * @returns {boolean} True once the current owner has answered whether there is anything to draw: checks read, or
     *     nothing to draw. False before any owner, after it leaves and after a read that failed, when isAbsent is only
     *     what the last owner said.
     */
    get hasOwnerAnswered() {
        return this._hasChecksFromOwner || this._isOwnerAbsent;
    }

    /**
     * @returns {boolean} True while something that draws the checks is seen, as setWatchWanted was last told: with no
     *     owner too, when no watch can be held, so a drawing tells a sampler that is gone from checks that are covered.
     */
    get isWatchWanted() {
        return this._isWatchWanted;
    }

    /** @returns {boolean} True while the current owner holds a WatchChecks of this client's. */
    get isWatchHeld() {
        return this._isWatchHeld;
    }

    /**
     * @returns {boolean} True while the checks are watched, none are held and a read of them is on its way: what is
     *     drawn is then to be left as it is, until onChecksChanged.
     */
    get isReadPending() {
        return this._isWatchHeld && this._isChecksRequestInFlight && this._checks === null;
    }

    /**
     * Says whether something that draws the checks is seen. Becoming so watches the checks and then reads them afresh
     * (once there is an owner, and unless it said there is nothing to draw); no longer so lets the watch go. Only a
     * change acts, and nothing once destroyed.
     *
     * @param {boolean} isWanted - True while something that draws the checks is seen.
     * @returns {void}
     */
    setWatchWanted(isWanted) {
        if (this._isDestroyed || isWanted === this._isWatchWanted)
            return;
        this._isWatchWanted = isWanted;
        this._checks = null;
        if (!isWanted)
            this._sendUnwatch(this._cancellable);
        else if (this._nameOwner !== null && !this._isOwnerAbsent)
            this._watchAndRead();
    }

    /**
     * Asks for the checks again if the latest read of them failed, they are watched and none is on its way. For a
     * drawing to call at each Sample it draws at: nothing is sent otherwise.
     *
     * @returns {void}
     */
    readAgainIfFailed() {
        if (!this._isDestroyed && this._isWatchHeld && this._hasLatestReadFailed)
            this._requestChecks();
    }

    /**
     * Stops everything for good: releases a held watch (an UnwatchChecks no cancel can stop), cancels every call in
     * flight and destroys the link. Each step runs whatever the others throw. No callback is called after it. Safe
     * twice.
     *
     * @returns {void}
     */
    destroy() {
        if (this._isDestroyed)
            return;
        this._isDestroyed = true;
        runEveryStep([
            {name: 'release the checks watch', run: () => this._sendUnwatch(null)},
            {name: 'cancel the calls in flight', run: () => this._cancellable.cancel()},
            {name: 'destroy the link', run: () => this._link.destroy()},
        ], (stepName, error) => {
            const errorText = describeError(error);
            this._errorLog.log(`sampler checks client teardown: ${stepName} failed: ${errorText}`,
                TEARDOWN_FAILURE_LOG_KEY);
        });
    }

    /**
     * Acts on the owner the link reports. What belonged to the last one goes with it: its watch, its checks, its
     * answers still on their way and what it said of the interface; isAbsent is kept until the next one answers.
     *
     * @param {string|null} nameOwner - The unique name owning the sampler's bus name now, or null for none.
     * @returns {void}
     */
    _followNameOwner(nameOwner) {
        if (this._isDestroyed || nameOwner === this._nameOwner)
            return;
        this._nameOwner = nameOwner;
        this._checks = null;
        this._isWatchHeld = false;
        this._isOwnerAbsent = false;
        this._hasChecksFromOwner = false;
        this._checksRequestNumber++;
        this._isChecksRequestInFlight = false;
        this._hasLatestReadFailed = false;
        if (nameOwner === null)
            return;
        if (this._isWatchWanted)
            this._watchAndRead();
        else
            this._requestChecks();
    }

    /**
     * Sends WatchChecks, then GetChecks: the sampler takes them in that order, so whatever changes after the answer is
     * sent as a ChecksChanged.
     *
     * @returns {void}
     */
    _watchAndRead() {
        this._isWatchHeld = true;
        this._callWatchMethod(WATCH_CHECKS_METHOD_NAME, this._cancellable);
        this._requestChecks();
    }

    /**
     * Calls GetChecks. Only the answer to the latest call is applied.
     *
     * @returns {void}
     */
    _requestChecks() {
        this._checksRequestNumber++;
        const checksRequestNumber = this._checksRequestNumber;
        this._isChecksRequestInFlight = true;
        this._hasLatestReadFailed = false;
        this._link.call(GET_CHECKS_METHOD_NAME, NO_PARAMETERS, this._cancellable, (error, reply) => {
            if (this._isDestroyed || checksRequestNumber !== this._checksRequestNumber)
                return;
            this._isChecksRequestInFlight = false;
            this._runWithoutThrowing('take the sampler\'s checks', () => this._readChecksAnswer(error, reply));
        });
    }

    /**
     * Reads GetChecks's answer: a refusal says there is nothing to draw, another failure or an unreadable reply is
     * logged and leaves nothing known, and readable checks are applied.
     *
     * @param {Error|null} error - Why the call failed, or null.
     * @param {GLib.Variant|null} reply - The reply.
     * @returns {void}
     */
    _readChecksAnswer(error, reply) {
        if (isRemoteErrorNamed(error, CHECKS_REFUSAL_ERROR_NAMES)) {
            // The WatchChecks sent before it was refused as well: there is no watch to let go.
            this._isWatchHeld = false;
            this._applyOutcome(null, true);
            return;
        }
        if (error !== null) {
            this._logCallFailure(GET_CHECKS_METHOD_NAME, error);
            this._applyFailedRead();
            return;
        }
        const state = parseChecksStatePayload(stringOfVariant(reply, CHECKS_REPLY_SIGNATURE));
        if (state === null) {
            this._errorLog.log(`sampler ${GET_CHECKS_METHOD_NAME} answered something that is not a checks state`,
                UNREADABLE_CHECKS_LOG_KEY);
            this._applyFailedRead();
            return;
        }
        this._hasChecksFromOwner = true;
        this._applyChecks(state.checks);
    }

    /**
     * Records that a read failed: nothing is known of the checks, nor whether there are any.
     *
     * @returns {void}
     */
    _applyFailedRead() {
        this._hasChecksFromOwner = false;
        this._hasLatestReadFailed = true;
        this._applyOutcome(null, false);
    }

    /**
     * Reads a ChecksChanged the link delivered, unless destroyed or no watch is held (one another caller's watch
     * brought, or sent before the sampler took the unwatch: the next read covers it).
     *
     * @param {GLib.Variant} parameters - The ChecksChanged's parameters.
     * @returns {void}
     */
    _onChangedSignal(parameters) {
        if (!this._isDestroyed && this._isWatchHeld)
            this._runWithoutThrowing('take a sampler ChecksChanged', () => this._readChecksChanged(parameters));
    }

    /**
     * Applies one ChecksChanged. A malformed one is logged and dropped. Before any GetChecks of this owner was read it
     * asks for one instead (unless one is on its way): the answer holds this change.
     *
     * @param {GLib.Variant} parameters - The ChecksChanged's parameters.
     * @returns {void}
     */
    _readChecksChanged(parameters) {
        const change = parseChecksChangedPayload(stringOfVariant(parameters, CHECKS_CHANGED_SIGNAL_SIGNATURE));
        if (change === null) {
            this._errorLog.log(`dropped a sampler ${CHECKS_CHANGED_SIGNAL_NAME} that is not one JSON object`,
                UNREADABLE_CHANGED_LOG_KEY);
            return;
        }
        if (this._hasChecksFromOwner)
            this._applyChecks(change.checks, TELLING_BESIDE_A_SAMPLE);
        else if (!this._isChecksRequestInFlight)
            this._requestChecks();
    }

    /**
     * Takes checks the sampler sent.
     *
     * @param {import('./lib/checksProtocol.js').Checks|null} checks - The checks read; null when the sampler could not
     *     read them, which says nothing of whether there is a gate.
     * @param {{isBesideASample: boolean}} [telling] - Whether they came in a ChecksChanged; false, the default, for an
     *     answer to a read.
     * @returns {void}
     */
    _applyChecks(checks, telling = TELLING_AT_NO_SAMPLE) {
        this._applyOutcome(checks, checks?.isGateInstalled === false, telling);
    }

    /**
     * Applies what came of a read or a change, and tells of it (the constructor's onChecksChanged says when): whether
     * there is anything to draw, whose watch is let go where there is not, and the checks while they are watched.
     *
     * @param {import('./lib/checksProtocol.js').Checks|null} checks - The checks; null for none known.
     * @param {boolean} isAbsent - Whether the current owner said there is nothing to draw.
     * @param {{isBesideASample: boolean}} [telling] - What the telling says of when it came: a ChecksChanged's is
     *     beside a Sample; the default, anything else's, is not.
     * @returns {void}
     */
    _applyOutcome(checks, isAbsent, telling = TELLING_AT_NO_SAMPLE) {
        const wasAbsent = this._isAbsent;
        this._isAbsent = isAbsent;
        this._isOwnerAbsent = isAbsent;
        if (isAbsent)
            this._sendUnwatch(this._cancellable);
        this._checks = this._isWatchHeld ? checks : null;
        if (this._isWatchWanted || isAbsent !== wasAbsent)
            this._onChecksChanged(telling);
    }

    /**
     * Sends UnwatchChecks, if the current owner holds a watch of this client's. destroy() passes no cancellable: its
     * cancel must not stop the one call that releases the watch.
     *
     * @param {Gio.Cancellable|null} cancellable - The call's cancellable.
     * @returns {void}
     */
    _sendUnwatch(cancellable) {
        if (!this._isWatchHeld)
            return;
        this._isWatchHeld = false;
        this._callWatchMethod(UNWATCH_CHECKS_METHOD_NAME, cancellable);
    }

    /**
     * Calls WatchChecks or UnwatchChecks, and logs a failure other than the client's own cancel or a refusal of the
     * interface, which the GetChecks beside it acts on.
     *
     * @param {string} methodName - The method.
     * @param {Gio.Cancellable|null} cancellable - The call's cancellable.
     * @returns {void}
     */
    _callWatchMethod(methodName, cancellable) {
        this._link.call(methodName, NO_PARAMETERS, cancellable, error => {
            if (error !== null && !isRemoteErrorNamed(error, CHECKS_REFUSAL_ERROR_NAMES))
                this._logCallFailure(methodName, error);
        });
    }

    /**
     * Logs a call that failed, other than by the client's own cancel. Touches nothing else, so it is safe after
     * destroy().
     *
     * @param {string} methodName - The method.
     * @param {Error} error - The failure.
     * @returns {void}
     */
    _logCallFailure(methodName, error) {
        if (isCancelledError(error))
            return;
        const errorText = describeError(error);
        this._errorLog.log(`sampler ${methodName} failed: ${errorText}`, `${CALL_FAILURE_LOG_KEY_PREFIX}${methodName}`);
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
            this._errorLog.log(`sampler checks client could not ${failedStepName}: ${errorText}`,
                STEP_FAILURE_LOG_KEY);
        });
    }
}
