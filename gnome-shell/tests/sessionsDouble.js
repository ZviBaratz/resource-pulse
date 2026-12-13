// A test double for the sessions the sampler program (resource-pulse-sampler/) serves on the session bus:
// lib/sessionsProtocol.js's Sessions1, exported for one fake sessions sampler (FakeSessionsSampler, below) that a row
// drives, on the sampler's own object, beside ResourcePulse1 (serviceDouble.js) where a row exports both. Its answers
// define the surface the program serves:
// - GetSessions() answers the latest sessions object, the start time and the real time of the latest SessionsChanged
//   (null before the first), the protocol written first.
// - Every publish whose sessions object, as its reader reads it and its sampledAtUsec left out, differs from the one
//   before becomes one SessionsChanged. Every sample has a time of its own, so one that changes nothing else sends
//   none, as Cockpit1 sends none (service/cockpitSources.js); GetSessions still carries the new time.
// - WatchSessions() / UnwatchSessions() are counted per caller (its unique bus name). A caller's watches all drop when
//   its name vanishes, so a client that crashes or is destroyed cannot leave a watch held. The sampler hears
//   setSessionsWatched only when "any watch held" changes.
// - FocusSession(id) hands the id to the sampler and answers its reply JSON; a sampler that rejects is answered as a
//   reply with focused false and the code internal, never as a D-Bus error.
// Every call is recorded, its method and its caller, in the order it arrived, so a row can see that nothing was asked.
// It never owns the bus name: a row that needs the name owns it once this object is exported. A module of its own,
// registering no rows, so that each private-bus test file can import it.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {RateLimitedLogger, describeError} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {isSameAsJson} from '../extensions/resource-pulse@zvibaratz.github.io/lib/jsonFields.js';
import {
    COCKPIT_FOCUS_ERROR, buildFocusSessionReply, parseSessionsSource,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import {
    GET_SESSIONS_METHOD_NAME, SESSIONS_CHANGED_SIGNAL_NAME, SESSIONS_CHANGED_SIGNAL_SIGNATURE,
    SESSIONS_FOCUS_SESSION_METHOD_NAME, SESSIONS_INTERFACE_XML, SESSIONS_OBJECT_PATH, UNWATCH_SESSIONS_METHOD_NAME,
    WATCH_SESSIONS_METHOD_NAME, buildSessionsChangedPayload, buildSessionsStatePayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';
import {runEveryStep} from '../extensions/resource-pulse@zvibaratz.github.io/lib/teardown.js';

/** wrapJSObject calls <Method><suffix>(parameters, invocation) for a method it finds no plain handler for. */
const INVOCATION_HANDLER_SUFFIX = 'Async';
/** The standard D-Bus error a watch call answers with when it could not be applied. */
const DBUS_FAILED_ERROR_NAME = 'org.freedesktop.DBus.Error.Failed';
/** GetSessions's and FocusSession's replies as a GLib.Variant type: one string, the JSON. */
const ONE_STRING_REPLY_SIGNATURE = '(s)';
/** The windows a fake sessions sampler names for a session it focuses: a herdr client, then its terminal. */
export const FAKE_SAMPLER_WINDOW_PID_CANDIDATES = Object.freeze([5151, 5000]);
const WATCH_CALL_FAILURE_LOG_KEY = 'sessions watch call failed';
const VANISHED_SENDER_FAILURE_LOG_KEY = 'dropping a vanished sessions caller failed';
const FOCUS_SESSION_FAILURE_LOG_KEY = 'sessions FocusSession failed';
const TEARDOWN_FAILURE_LOG_KEY = 'sessions D-Bus teardown step failed';

/** A sampler of sessions for the double to serve: what SessionsServiceDouble uses, plus a publish() a row drives. */
export class FakeSessionsSampler {
    /**
     * @param {object} [options] - The sampler's first sessions.
     * @param {object|null} [options.sessions] - The sessions object before any publish; null (none sampled) by default.
     */
    constructor({sessions = null} = {}) {
        this.sessions = sessions;
        /** @type {boolean[]} Every setSessionsWatched argument, in order. */
        this.sessionsWatchedCalls = [];
        /** @type {string[]} Every id focusSession was asked for, in order. */
        this.focusSessionCalls = [];
        /** @type {number[]} The windows it names for a session it focuses, which a row may change. */
        this.windowPidCandidates = [...FAKE_SAMPLER_WINDOW_PID_CANDIDATES];
        this._listeners = new Map();
        this._nextListenerId = 1;
    }

    /** @returns {number} How many listeners are attached. */
    get listenerCount() {
        return this._listeners.size;
    }

    /**
     * @param {(sessions: object|null) => void} callback - Called on each publish.
     * @returns {number} An id for removeListener.
     */
    addListener(callback) {
        const listenerId = this._nextListenerId++;
        this._listeners.set(listenerId, callback);
        return listenerId;
    }

    /**
     * @param {number} listenerId - The id addListener returned.
     * @returns {void}
     */
    removeListener(listenerId) {
        this._listeners.delete(listenerId);
    }

    /**
     * Records the call.
     *
     * @param {boolean} isWatched - True while any client holds a sessions watch.
     * @returns {void}
     */
    setSessionsWatched(isWatched) {
        this.sessionsWatchedCalls.push(isWatched);
    }

    /**
     * Answers as a sampler that focuses a row it knows, and names the code unknown-session for any other id.
     *
     * @param {string} sessionId - The session row's id.
     * @returns {Promise<{focused: boolean, windowPid: null, error: string|null, windowPidCandidates: number[]}>} The
     *     reply.
     */
    focusSession(sessionId) {
        this.focusSessionCalls.push(sessionId);
        const isKnownSession = this.sessions?.rows?.some(row => row.id === sessionId) ?? false;
        const reply = isKnownSession
            ? {focused: true, windowPid: null, error: null, windowPidCandidates: [...this.windowPidCandidates]}
            : {focused: false, windowPid: null, error: COCKPIT_FOCUS_ERROR.UNKNOWN_SESSION, windowPidCandidates: []};
        return Promise.resolve(reply);
    }

    /**
     * Takes a new sessions sample and tells every listener, as the sampler does after each sessions sample.
     *
     * @param {object|null} sessions - The new sessions object.
     * @returns {void}
     */
    publish(sessions) {
        this.sessions = sessions;
        for (const listener of [...this._listeners.values()])
            listener(sessions);
    }
}

/**
 * What of a sessions object tells one publish from the next: all its reader reads of it but the time of its sample.
 *
 * @param {object|null} sessions - The sessions object, as the sampler holds it; null for none.
 * @returns {object|null} Those fields, or null for no sessions object.
 */
function comparedSessionsOf(sessions) {
    const readSessions = parseSessionsSource(sessions);
    if (readSessions === null)
        return null;
    const {sampledAtUsec: _sampledAtUsec, ...comparedFields} = readSessions;
    return comparedFields;
}

/** Exports the Sessions1 interface on one bus connection for one sessions sampler, as the program serves it. */
export class SessionsServiceDouble {
    /**
     * Exports the object at SESSIONS_OBJECT_PATH and starts forwarding the sampler's publishes.
     *
     * @param {FakeSessionsSampler} sampler - The sessions sampler served.
     * @param {Gio.DBusConnection} connection - A message bus connection: callers are told apart by unique name.
     * @param {object} [options] - Injectable for tests; each has a real default.
     * @param {number} [options.serviceStartedAtUsec] - Real time the double started, in microseconds.
     * @param {() => number} [options.nowRealUsec] - Real time now, in microseconds: each SessionsChanged's
     *     publishedAtUsec.
     * @param {(line: string) => void} [options.logWriter] - Where rate-limited journal lines go.
     * @throws {GLib.Error} When the object cannot be exported (the interface is already exported at the path).
     */
    constructor(sampler, connection, {
        serviceStartedAtUsec = GLib.get_real_time(),
        nowRealUsec = () => GLib.get_real_time(),
        logWriter = line => console.warn(line),
    } = {}) {
        this._sampler = sampler;
        this._connection = connection;
        this._serviceStartedAtUsec = serviceStartedAtUsec;
        this._nowRealUsec = nowRealUsec;
        this._errorLog = new RateLimitedLogger({nowUsec: () => GLib.get_monotonic_time(), write: logWriter});
        /** Real time of the latest SessionsChanged, in microseconds; null before the first. */
        this._latestPublishedAtUsec = null;
        /** What a publish is compared with: the latest sessions object's (comparedSessionsOf). */
        this._latestComparedSessions = comparedSessionsOf(sampler.sessions);
        /** @type {Array<{methodName: string, sender: string|null}>} Every call, in the order it arrived. */
        this.calls = [];
        this._watchCountBySender = new Map();
        this._nameWatcherIdBySender = new Map();
        this._isSessionsWatchedForSampler = false;
        this._isDestroyed = false;

        // Every method is taken as <Name>Async, whose invocation carries the caller's unique name, so each call is
        // recorded with its caller.
        this._exportedObject = Gio.DBusExportedObject.wrapJSObject(SESSIONS_INTERFACE_XML, {
            [`${GET_SESSIONS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answerGetSessions(invocation),
            [`${WATCH_SESSIONS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answerWatchCall(invocation, sender => this._addWatch(sender)),
            [`${UNWATCH_SESSIONS_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: (_parameters, invocation) =>
                this._answerWatchCall(invocation, sender => this._removeWatch(sender)),
            [`${SESSIONS_FOCUS_SESSION_METHOD_NAME}${INVOCATION_HANDLER_SUFFIX}`]: ([sessionId], invocation) =>
                this._answerFocusSession(sessionId, invocation),
        });
        this._exportedObject.export(connection, SESSIONS_OBJECT_PATH);
        this._samplerListenerId = sampler.addListener(sessions => this._emitSessionsChangedIfChanged(sessions));
    }

    /** @returns {number} Sessions watches held now, across every caller. */
    get watchCount() {
        let watchCount = 0;
        for (const senderWatchCount of this._watchCountBySender.values())
            watchCount += senderWatchCount;
        return watchCount;
    }

    /** @returns {string[]} The method of every call, in the order it arrived. */
    get calledMethodNames() {
        return this.calls.map(call => call.methodName);
    }

    /**
     * Unexports the object, stops forwarding publishes and stops following callers' names. Each step runs whatever the
     * others throw. The sampler is left as it is: the row that made it owns it.
     *
     * @returns {void}
     */
    destroy() {
        if (this._isDestroyed)
            return;
        this._isDestroyed = true;
        runEveryStep([
            {name: 'stop forwarding publishes', run: () => this._sampler.removeListener(this._samplerListenerId)},
            {name: 'unexport the object', run: () => this._exportedObject.unexport()},
            {name: 'stop following callers', run: () => this._unwatchEverySender()},
        ], (stepName, error) => {
            const errorText = describeError(error);
            this._errorLog.log(`sessions D-Bus teardown: ${stepName} failed: ${errorText}`, TEARDOWN_FAILURE_LOG_KEY);
        });
    }

    /**
     * Records a call, its method and its caller.
     *
     * @param {Gio.DBusMethodInvocation} invocation - The call.
     * @returns {void}
     */
    _recordCall(invocation) {
        this.calls.push({methodName: invocation.get_method_name(), sender: invocation.get_sender()});
    }

    /**
     * Answers GetSessions from the sampler's sessions now.
     *
     * @param {Gio.DBusMethodInvocation} invocation - The call.
     * @returns {void}
     */
    _answerGetSessions(invocation) {
        this._recordCall(invocation);
        const sessionsPayload = buildSessionsStatePayload({
            serviceStartedAtUsec: this._serviceStartedAtUsec,
            latestPublishedAtUsec: this._latestPublishedAtUsec,
            sessions: this._sampler.sessions,
        });
        invocation.return_value(new GLib.Variant(ONE_STRING_REPLY_SIGNATURE, [sessionsPayload]));
    }

    /**
     * Sends one SessionsChanged for a publish that changes more of the sessions object than the time of its sample, and
     * records its real time for GetSessions; any other publish sends none.
     *
     * @param {object|null} sessions - The sessions object published.
     * @returns {void}
     */
    _emitSessionsChangedIfChanged(sessions) {
        const comparedSessions = comparedSessionsOf(sessions);
        if (isSameAsJson(comparedSessions, this._latestComparedSessions))
            return;
        this._latestComparedSessions = comparedSessions;
        const publishedAtUsec = this._nowRealUsec();
        this._latestPublishedAtUsec = publishedAtUsec;
        const changedPayload = buildSessionsChangedPayload({publishedAtUsec, sessions});
        const changedParameters = new GLib.Variant(SESSIONS_CHANGED_SIGNAL_SIGNATURE, [changedPayload]);
        this._exportedObject.emit_signal(SESSIONS_CHANGED_SIGNAL_NAME, changedParameters);
    }

    /**
     * Answers a FocusSession call once the sampler has: with its reply, or with focused false and the code internal
     * when it rejected. The call is always answered, so the caller never waits out its timeout.
     *
     * @param {string} sessionId - The session row's id, as the caller sent it.
     * @param {Gio.DBusMethodInvocation} invocation - The call.
     * @returns {void}
     */
    _answerFocusSession(sessionId, invocation) {
        this._recordCall(invocation);
        Promise.resolve()
            .then(() => this._sampler.focusSession(sessionId))
            .catch(error => {
                const errorText = describeError(error);
                this._errorLog.log(`FocusSession failed: ${errorText}`, FOCUS_SESSION_FAILURE_LOG_KEY);
                return {focused: false, windowPid: null, error: COCKPIT_FOCUS_ERROR.INTERNAL};
            })
            .then(reply => {
                const replyText = buildFocusSessionReply(reply);
                invocation.return_value(new GLib.Variant(ONE_STRING_REPLY_SIGNATURE, [replyText]));
            })
            .catch(error => {
                const errorText = describeError(error);
                this._errorLog.log(`FocusSession: cannot answer: ${errorText}`, FOCUS_SESSION_FAILURE_LOG_KEY);
            });
    }

    /**
     * Applies a watch change for the caller and answers the call: an empty reply, or a D-Bus error when the change
     * threw, so the caller never waits out its timeout.
     *
     * @param {Gio.DBusMethodInvocation} invocation - The call.
     * @param {(sender: string) => void} changeWatch - Adds or removes one of the sender's watches.
     * @returns {void}
     */
    _answerWatchCall(invocation, changeWatch) {
        this._recordCall(invocation);
        const sender = invocation.get_sender();
        try {
            if (sender === null)
                throw new Error('the call has no sender (not a message bus connection)');
            changeWatch(sender);
        } catch (error) {
            const methodName = invocation.get_method_name();
            const errorText = describeError(error);
            const failureMessage = `${methodName} from ${sender} failed: ${errorText}`;
            this._errorLog.log(failureMessage, WATCH_CALL_FAILURE_LOG_KEY);
            invocation.return_dbus_error(DBUS_FAILED_ERROR_NAME, failureMessage);
            return;
        }
        invocation.return_value(null);
    }

    /**
     * Counts one more watch for a caller, following its name from its first watch on.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _addWatch(sender) {
        const senderWatchCount = this._watchCountBySender.get(sender) ?? 0;
        if (senderWatchCount === 0)
            this._followSender(sender);
        this._watchCountBySender.set(sender, senderWatchCount + 1);
        this._tellSamplerIfWatchedChanged();
    }

    /**
     * Counts one watch fewer for a caller. A caller holding none is left alone: not an error.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _removeWatch(sender) {
        const senderWatchCount = this._watchCountBySender.get(sender) ?? 0;
        if (senderWatchCount === 0)
            return;
        if (senderWatchCount === 1)
            this._forgetSender(sender);
        else
            this._watchCountBySender.set(sender, senderWatchCount - 1);
        this._tellSamplerIfWatchedChanged();
    }

    /**
     * Follows a caller's unique name, to drop its watches when it vanishes. A name already gone by the time the
     * watcher asks is reported vanished at once, so a caller that left right after its call is dropped too.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _followSender(sender) {
        const nameWatcherId = Gio.bus_watch_name_on_connection(this._connection, sender,
            Gio.BusNameWatcherFlags.NONE, null, () => this._onSenderVanished(sender));
        this._nameWatcherIdBySender.set(sender, nameWatcherId);
    }

    /**
     * Drops every watch of a caller whose name vanished. It runs as a GLib callback, where a throw would only be
     * printed, so a sampler that throws is logged here instead.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _onSenderVanished(sender) {
        if (!this._watchCountBySender.has(sender))
            return;
        this._forgetSender(sender);
        try {
            this._tellSamplerIfWatchedChanged();
        } catch (error) {
            const errorText = describeError(error);
            this._errorLog.log(`dropping the sessions watches of ${sender} failed: ${errorText}`,
                VANISHED_SENDER_FAILURE_LOG_KEY);
        }
    }

    /**
     * Forgets a caller's watches and stops following its name.
     *
     * @param {string} sender - The caller's unique name.
     * @returns {void}
     */
    _forgetSender(sender) {
        this._watchCountBySender.delete(sender);
        const nameWatcherId = this._nameWatcherIdBySender.get(sender);
        this._nameWatcherIdBySender.delete(sender);
        if (nameWatcherId !== undefined)
            Gio.bus_unwatch_name(nameWatcherId);
    }

    /**
     * Stops following every caller's name and forgets every watch.
     *
     * @returns {void}
     */
    _unwatchEverySender() {
        const nameWatcherIds = [...this._nameWatcherIdBySender.values()];
        this._nameWatcherIdBySender.clear();
        this._watchCountBySender.clear();
        for (const nameWatcherId of nameWatcherIds)
            Gio.bus_unwatch_name(nameWatcherId);
    }

    /**
     * Tells the sampler whether any watch is held, but only when that changed. It is recorded only once the sampler
     * took it, so a call that threw is made again at the next change of a count.
     *
     * @returns {void}
     */
    _tellSamplerIfWatchedChanged() {
        const isSessionsWatched = this._watchCountBySender.size > 0;
        if (isSessionsWatched === this._isSessionsWatchedForSampler)
            return;
        this._sampler.setSessionsWatched(isSessionsWatched);
        this._isSessionsWatchedForSampler = isSessionsWatched;
    }
}
