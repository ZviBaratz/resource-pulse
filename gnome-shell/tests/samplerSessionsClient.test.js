// samplerSessionsClient.js with a fake link to the sampler (in place of serviceLink.js's), so every row runs under
// plain gjs, on no bus at all, in a fixed order: the link answers only when a row tells it to. The payloads are built
// with lib/sessionsProtocol.js's builders, as the sampler builds them. The fake link is a trimmed copy of
// cockpitClient.test.js's, as the repo copies a few classes rather than share them between test files. How the cockpit
// client routes the sessions it reads is pinned by cockpitClient.test.js, and the real link, against the tests' double
// of the sampler, by sessions-link-dbus.test.js on a private bus.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as samplerSessionsClientModule from
    '../extensions/resource-pulse@zvibaratz.github.io/samplerSessionsClient.js';
import {RateLimitedLogger} from '../extensions/resource-pulse@zvibaratz.github.io/lib/errorLog.js';
import {
    buildSessionsChangedPayload, buildSessionsStatePayload,
} from '../extensions/resource-pulse@zvibaratz.github.io/lib/sessionsProtocol.js';

const START_USEC = 1_000_000_000;
const OWNER = ':1.90';
const NEXT_OWNER = ':1.91';
/** Stands in for the session bus connection: the client only hands it to createLink. */
const FAKE_CONNECTION = {isFakeConnection: true};
const SERVICE_STARTED_AT_USEC = 1_794_000_000_000_000;
const SAMPLED_AT_USEC = 1_794_000_001_000_000;
const RESAMPLED_AT_USEC = 1_794_000_031_000_000;
const PUBLISHED_AT_USEC = 1_794_000_002_000_000;
const GET_SESSIONS = 'GetSessions';
const WATCH_SESSIONS = 'WatchSessions';
const UNWATCH_SESSIONS = 'UnwatchSessions';
const FOCUS_SESSION = 'FocusSession';
const SESSIONS_CHANGED_SIGNAL = 'SessionsChanged';
const SINGLE_STRING_SIGNATURE = '(s)';
/** FakeLink.actions' entries for a subscription change. */
const SUBSCRIBE = 'subscribe';
const UNSUBSCRIBE = 'unsubscribe';
/** CockpitSourcesCause's values, written out. */
const READ = 'read';
const CHANGED = 'changed';
const PULL = 'pull';
const UNKNOWN_METHOD_ERROR_NAME = 'org.freedesktop.DBus.Error.UnknownMethod';
const UNKNOWN_INTERFACE_ERROR_NAME = 'org.freedesktop.DBus.Error.UnknownInterface';
const NO_SESSIONS_INTERFACE_MESSAGE = 'No such interface “io.github.zvibaratz.ResourcePulse.Sessions1”';
/** What a pending read promise reads as in valueOnceSettled. */
const UNSETTLED = 'unsettled';

/** The sampler's sessions, their fields in the reader's order so a round trip compares equal. */
const SESSIONS = {
    sampledAtUsec: SAMPLED_AT_USEC,
    intervalSeconds: 60,
    herdrRunning: true,
    totalMemoryBytes: 500_000_000,
    counts: {working: 1, blocked: 0, idle: 0, done: 0, unknown: 0},
    waitingCount: 0,
    rows: [{
        id: 'wS:p1', name: 'sampler-desk', state: 'working', idleSeconds: 12, idleFromProcessAge: false,
        memoryBytes: 500_000_000, workspaceId: 'wS', paneId: 'p1', account: 'account-a', contextPercent: 21,
        stateHistory: 'iiiwww', isWaitingOnYou: false, waitedSeconds: null, ask: null,
    }],
};
/** The same sessions sampled again, nothing else changed. */
const RESAMPLED_SESSIONS = {...SESSIONS, sampledAtUsec: RESAMPLED_AT_USEC};

/**
 * A fake link to the sampler (serviceLink.js's link, as createSamplerSessionsLink makes it): a row reports the owner,
 * emits SessionsChanged and answers each call. It starts unsubscribed, as the real one does, and records every
 * subscribe, unsubscribe and call in one ordered list.
 */
class FakeLink {
    /**
     * @param {{onOwnerChanged: (nameOwner: string|null) => void, onSignal: (parameters: GLib.Variant) => void}}
     *     callbacks - The client's.
     */
    constructor({onOwnerChanged, onSignal}) {
        this._onOwnerChanged = onOwnerChanged;
        this._onSignal = onSignal;
        this._isSubscribed = false;
        this.isDestroyed = false;
        /** @type {Array<{methodName: string, parameters: GLib.Variant|null, cancellable: Gio.Cancellable|null,
         *     onAnswered: Function, isAnswered: boolean}>} Every call, in order. */
        this.calls = [];
        /** @type {string[]} SUBSCRIBE, UNSUBSCRIBE, or a call's method name, for each in order. */
        this.actions = [];
    }

    /**
     * Subscribes or unsubscribes, as the real link does: a change only, and nothing after destroy().
     *
     * @param {boolean} isSubscribed - True to deliver SessionsChanged from now on.
     * @returns {void}
     */
    setSubscribed(isSubscribed) {
        if (this.isDestroyed || isSubscribed === this._isSubscribed)
            return;
        this._isSubscribed = isSubscribed;
        this.actions.push(isSubscribed ? SUBSCRIBE : UNSUBSCRIBE);
    }

    /**
     * Records a call; a row answers it with answer() or fail().
     *
     * @param {string} methodName - The method.
     * @param {GLib.Variant|null} parameters - Its parameters.
     * @param {Gio.Cancellable|null} cancellable - Its cancellable.
     * @param {(error: Error|null, reply: GLib.Variant|null) => void} onAnswered - Called with the answer.
     * @returns {void}
     */
    call(methodName, parameters, cancellable, onAnswered) {
        this.calls.push({methodName, parameters, cancellable, onAnswered, isAnswered: false});
        this.actions.push(methodName);
    }

    /**
     * Records the destroy and drops the subscription, as the real link does.
     *
     * @returns {void}
     */
    destroy() {
        this.isDestroyed = true;
        this._isSubscribed = false;
    }

    /** @returns {string[]} The method of every call, in order. */
    get calledMethodNames() {
        return this.calls.map(call => call.methodName);
    }

    /**
     * Answers the oldest unanswered call of a method.
     *
     * @param {string} methodName - The method.
     * @param {GLib.Variant|null} reply - The reply.
     * @returns {void}
     */
    answer(methodName, reply) {
        this._settleOldestCall(methodName, {reply, error: null});
    }

    /**
     * Fails the oldest unanswered call of a method.
     *
     * @param {string} methodName - The method.
     * @param {Error} error - The failure.
     * @returns {void}
     */
    fail(methodName, error) {
        this._settleOldestCall(methodName, {reply: null, error});
    }

    /**
     * Reports the sampler's bus name's owner, as the name watch does; after destroy() too, so a row sees the client
     * ignore a late report.
     *
     * @param {string|null} nameOwner - The unique name owning the name, or null for none.
     * @returns {void}
     */
    setNameOwner(nameOwner) {
        this._onOwnerChanged(nameOwner);
    }

    /**
     * Delivers a SessionsChanged's parameters as the subscription does: only while subscribed.
     *
     * @param {GLib.Variant} parameters - The signal's parameters.
     * @returns {void}
     */
    emitSessionsChanged(parameters) {
        if (this._isSubscribed)
            this._onSignal(parameters);
    }

    /**
     * @param {string} methodName - The method.
     * @param {{reply: GLib.Variant|null, error: Error|null}} result - The answer.
     * @returns {void}
     * @throws {Error} When no call of that method is waiting.
     */
    _settleOldestCall(methodName, {reply, error}) {
        const call = this.calls.find(pendingCall => pendingCall.methodName === methodName && !pendingCall.isAnswered);
        if (call === undefined)
            throw new Error(`no unanswered ${methodName} call`);
        call.isAnswered = true;
        call.onAnswered(error, reply);
    }
}

/**
 * Lets every promise callback run: resolves on the next idle of the main loop, which runs only after the job queue is
 * empty.
 *
 * @returns {Promise<void>}
 */
function settlePromiseCallbacks() {
    return new Promise(resolve => {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

/**
 * Whether a promise has settled once every promise callback has run, without waiting on it.
 *
 * @param {Promise<*>} promise - A promise the client returned.
 * @returns {Promise<string>} 'settled', or UNSETTLED.
 */
async function settlementOf(promise) {
    let settlement = UNSETTLED;
    promise.then(() => {
        settlement = 'settled';
    });
    await settlePromiseCallbacks();
    return settlement;
}

/**
 * Builds a client on a fake link, recording what it tells and logs.
 *
 * @param {object} [options] - The fixture's shape.
 * @param {string|null} [options.nameOwner] - The sampler's owner, reported at once; undefined to report none yet.
 * @param {boolean} [options.isSubscriptionWanted] - True to want the SessionsChanged subscription from the start.
 * @returns {object} {client, link, told, logged}: told lists each callback, in order, as {servingChanged} (isServing
 *     after it) or {sessions, cause}.
 */
function makeSessionsClientFixture({nameOwner = OWNER, isSubscriptionWanted = true} = {}) {
    let link = null;
    const told = [];
    const logged = [];
    const client = new samplerSessionsClientModule.SamplerSessionsClient(FAKE_CONNECTION, {
        createLink: (connection, callbacks) => {
            link = new FakeLink(callbacks);
            return link;
        },
        errorLog: new RateLimitedLogger({nowUsec: () => START_USEC, write: line => logged.push(line)}),
        onServingChanged: () => told.push({servingChanged: client.isServing}),
        onSessions: (sessions, cause) => told.push({sessions, cause}),
    });
    client.setSubscriptionWanted(isSubscriptionWanted);
    if (nameOwner !== undefined)
        link.setNameOwner(nameOwner);
    return {client, link, told, logged};
}

/**
 * Answers the link's oldest GetSessions with a sessions state.
 *
 * @param {FakeLink} link - The fixture's link.
 * @param {object|null} [sessions] - The sessions object; SESSIONS by default.
 * @returns {void}
 */
function answerSessions(link, sessions = SESSIONS) {
    const sessionsPayload = buildSessionsStatePayload({
        serviceStartedAtUsec: SERVICE_STARTED_AT_USEC, latestPublishedAtUsec: PUBLISHED_AT_USEC, sessions,
    });
    link.answer(GET_SESSIONS, new GLib.Variant(SINGLE_STRING_SIGNATURE, [sessionsPayload]));
}

/**
 * Fails the link's oldest GetSessions with a remote D-Bus error.
 *
 * @param {FakeLink} link - The fixture's link.
 * @param {string} errorName - The remote error's name.
 * @returns {void}
 */
function failSessionsWithRemoteError(link, errorName) {
    link.fail(GET_SESSIONS, Gio.DBusError.new_for_dbus_error(errorName, NO_SESSIONS_INTERFACE_MESSAGE));
}

/**
 * A SessionsChanged's parameters, as the sampler sends them.
 *
 * @param {object|null} sessions - The new sessions object.
 * @returns {GLib.Variant} The '(s)' tuple holding the payload.
 */
function sessionsChangedParameters(sessions) {
    const changedPayload = buildSessionsChangedPayload({publishedAtUsec: PUBLISHED_AT_USEC, sessions});
    return new GLib.Variant(SINGLE_STRING_SIGNATURE, [changedPayload]);
}

test('samplerSessionsClient: before setConfigured() nothing is sent, whatever is wanted or delivered: no subscribe, ' +
    'no GetSessions, no watch; a read settles at once', async () => {
    const {client, link, told} = makeSessionsClientFixture();
    client.setWatchWanted(true);
    client.setSubscriptionWanted(false);
    client.setSubscriptionWanted(true);
    link.emitSessionsChanged(sessionsChangedParameters(SESSIONS));
    const readSettlement = await settlementOf(client.readSessions(PULL));
    assertEqual({actions: link.actions, readSettlement, told, isServing: client.isServing, hasOwner: client.hasOwner},
        {actions: [], readSettlement: 'settled', told: [], isServing: false, hasOwner: true});
});

test('samplerSessionsClient: setConfigured() with an owner subscribes, then asks GetSessions; its answer makes it ' +
    'serving, told first, then the sessions (cause read), and a wanted watch goes out only then', () => {
    const {client, link, told} = makeSessionsClientFixture();
    client.setWatchWanted(true);
    client.setConfigured();
    const actionsBeforeAnswer = [...link.actions];
    answerSessions(link);
    assertEqual({
        actionsBeforeAnswer, actions: link.actions, told, isServing: client.isServing, sessions: client.sessions,
        isWatchHeld: client.isWatchHeld,
    }, {
        actionsBeforeAnswer: [SUBSCRIBE, GET_SESSIONS], actions: [SUBSCRIBE, GET_SESSIONS, WATCH_SESSIONS],
        told: [{servingChanged: true}, {sessions: SESSIONS, cause: READ}], isServing: true, sessions: SESSIONS,
        isWatchHeld: true,
    });
});

test('samplerSessionsClient: a GetSessions refused with UnknownMethod or UnknownInterface leaves it not serving, ' +
    'silently, and sends no watch; any other failure is logged and changes nothing', () => {
    const refusals = [UNKNOWN_METHOD_ERROR_NAME, UNKNOWN_INTERFACE_ERROR_NAME].map(errorName => {
        const {client, link, told, logged} = makeSessionsClientFixture();
        client.setWatchWanted(true);
        client.setConfigured();
        failSessionsWithRemoteError(link, errorName);
        return {isServing: client.isServing, told, logged, calls: link.calledMethodNames};
    });
    const {client, link, told, logged} = makeSessionsClientFixture();
    client.setConfigured();
    answerSessions(link);
    link.setNameOwner(NEXT_OWNER);
    link.fail(GET_SESSIONS, new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.TIMED_OUT, 'Timeout was reached'));
    const expectedRefusal = {isServing: false, told: [], logged: [], calls: [GET_SESSIONS]};
    assertEqual({
        refusals, isServingAfterTimeout: client.isServing, sessionsAfterTimeout: client.sessions, told,
        loggedTimeout: logged.length === 1 && logged[0].includes(GET_SESSIONS),
    }, {
        refusals: [expectedRefusal, expectedRefusal], isServingAfterTimeout: true, sessionsAfterTimeout: SESSIONS,
        told: [{servingChanged: true}, {sessions: SESSIONS, cause: READ}], loggedTimeout: true,
    });
});

test('samplerSessionsClient: a later setConfigured() (the cockpit service\'s name got a new owner) asks again only ' +
    'when nothing of the sampler\'s owner was read: after a refusal or a failure, never after a read', () => {
    const {client, link} = makeSessionsClientFixture();
    client.setConfigured();
    failSessionsWithRemoteError(link, UNKNOWN_METHOD_ERROR_NAME);
    client.setConfigured();
    const callsAfterRefusalReask = [...link.calledMethodNames];
    client.setConfigured();
    answerSessions(link);
    client.setConfigured();
    assertEqual({callsAfterRefusalReask, calls: link.calledMethodNames, isServing: client.isServing}, {
        callsAfterRefusalReask: [GET_SESSIONS, GET_SESSIONS], calls: [GET_SESSIONS, GET_SESSIONS],
        isServing: true,
    });
});

test('samplerSessionsClient: the owner leaving keeps isServing and the sessions, drops the held watch, settles a ' +
    'read and ignores the answer still on its way; the next owner is asked afresh and only its answer applies',
async () => {
    const {client, link, told} = makeSessionsClientFixture();
    client.setWatchWanted(true);
    client.setConfigured();
    answerSessions(link);
    const readPromise = client.readSessions(PULL);
    link.setNameOwner(null);
    const stateWhileGone = {isServing: client.isServing, sessions: client.sessions, isWatchHeld: client.isWatchHeld};
    const readSettlement = await settlementOf(readPromise);
    link.setNameOwner(NEXT_OWNER);
    answerSessions(link, RESAMPLED_SESSIONS);
    answerSessions(link, RESAMPLED_SESSIONS);
    assertEqual({stateWhileGone, readSettlement, told, calls: link.calledMethodNames}, {
        stateWhileGone: {isServing: true, sessions: SESSIONS, isWatchHeld: false}, readSettlement: 'settled',
        told: [
            {servingChanged: true}, {sessions: SESSIONS, cause: READ}, {sessions: RESAMPLED_SESSIONS, cause: READ},
        ],
        calls: [GET_SESSIONS, WATCH_SESSIONS, GET_SESSIONS, GET_SESSIONS, WATCH_SESSIONS],
    });
});

test('samplerSessionsClient: a SessionsChanged before any read of this owner asks GetSessions instead (none while one ' +
    'is on its way); once read, one is applied (cause changed); one of another signature or not JSON is logged and ' +
    'dropped', () => {
    const {client, link, told, logged} = makeSessionsClientFixture({nameOwner: undefined});
    client.setConfigured();
    link.setNameOwner(OWNER);
    link.emitSessionsChanged(sessionsChangedParameters(RESAMPLED_SESSIONS));
    const callsWhileAsking = [...link.calledMethodNames];
    link.fail(GET_SESSIONS, new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.TIMED_OUT, 'Timeout was reached'));
    link.emitSessionsChanged(sessionsChangedParameters(RESAMPLED_SESSIONS));
    const callsBeforeAnswer = [...link.calledMethodNames];
    answerSessions(link);
    link.emitSessionsChanged(sessionsChangedParameters(RESAMPLED_SESSIONS));
    link.emitSessionsChanged(new GLib.Variant('(i)', [7]));
    link.emitSessionsChanged(new GLib.Variant(SINGLE_STRING_SIGNATURE, ['{"sessions": {']));
    assertEqual({
        callsWhileAsking, callsBeforeAnswer, told, sessions: client.sessions,
        changedLogLines: logged.filter(line => line.includes(SESSIONS_CHANGED_SIGNAL)).length,
    }, {
        callsWhileAsking: [GET_SESSIONS], callsBeforeAnswer: [GET_SESSIONS, GET_SESSIONS],
        told: [
            {servingChanged: true}, {sessions: SESSIONS, cause: READ}, {sessions: RESAMPLED_SESSIONS, cause: CHANGED},
        ],
        sessions: RESAMPLED_SESSIONS, changedLogLines: 2,
    });
});

test('samplerSessionsClient: wanting the subscription again once read unsubscribes and resubscribes, then asks ' +
    'GetSessions afresh; a read joins that GetSessions and settles with its answer, told with its cause (read)',
async () => {
    const {client, link, told} = makeSessionsClientFixture();
    client.setConfigured();
    answerSessions(link);
    client.setSubscriptionWanted(false);
    client.setSubscriptionWanted(true);
    const readPromise = client.readSessions(PULL);
    const settlementBeforeAnswer = await settlementOf(readPromise);
    answerSessions(link, RESAMPLED_SESSIONS);
    assertEqual({
        actions: link.actions, settlementBeforeAnswer, settlementAfterAnswer: await settlementOf(readPromise),
        lastTold: told.at(-1),
    }, {
        actions: [SUBSCRIBE, GET_SESSIONS, UNSUBSCRIBE, SUBSCRIBE, GET_SESSIONS],
        settlementBeforeAnswer: UNSETTLED, settlementAfterAnswer: 'settled',
        lastTold: {sessions: RESAMPLED_SESSIONS, cause: READ},
    });
});

test('samplerSessionsClient: a null sessions object (none sampled yet), answered or in a SessionsChanged, leaves the ' +
    'object held as it is: null before any, the latest one after, from this owner or one before it (a restart); the ' +
    'sampler serves all the same', () => {
    const {client, link, told} = makeSessionsClientFixture();
    client.setConfigured();
    answerSessions(link, null);
    const afterNullAnswer = {isServing: client.isServing, sessions: client.sessions};
    link.emitSessionsChanged(sessionsChangedParameters(SESSIONS));
    link.emitSessionsChanged(sessionsChangedParameters(null));
    const afterNullChange = client.sessions;
    link.setNameOwner(NEXT_OWNER);
    answerSessions(link, null);
    assertEqual({afterNullAnswer, afterNullChange, afterRestart: client.sessions, told}, {
        afterNullAnswer: {isServing: true, sessions: null}, afterNullChange: SESSIONS, afterRestart: SESSIONS,
        told: [
            {servingChanged: true}, {sessions: null, cause: READ}, {sessions: SESSIONS, cause: CHANGED},
            {sessions: SESSIONS, cause: CHANGED}, {sessions: SESSIONS, cause: READ},
        ],
    });
});

test('samplerSessionsClient: a SessionsChanged from an owner that was read from and then refused Sessions1 is dropped: ' +
    'nothing held or told while the sampler does not serve', () => {
    const {client, link, told} = makeSessionsClientFixture();
    client.setConfigured();
    answerSessions(link);
    client.setSubscriptionWanted(false);
    client.setSubscriptionWanted(true);
    failSessionsWithRemoteError(link, UNKNOWN_METHOD_ERROR_NAME);
    const toldCountAfterRefusal = told.length;
    link.emitSessionsChanged(sessionsChangedParameters(RESAMPLED_SESSIONS));
    assertEqual({
        isServing: client.isServing, sessions: client.sessions, toldAfterRefusal: told.slice(toldCountAfterRefusal - 1),
        calls: link.calledMethodNames,
    }, {
        isServing: false, sessions: SESSIONS, toldAfterRefusal: [{servingChanged: false}],
        calls: [GET_SESSIONS, GET_SESSIONS],
    });
});

test('samplerSessionsClient: destroy() releases a held watch uncancellable, cancels the calls in flight, destroys the ' +
    'link and settles reads; after it nothing is sent or told, focusSession answers a cancel at once, and a second ' +
    'destroy() does nothing', async () => {
    const {client, link, told, logged} = makeSessionsClientFixture();
    client.setWatchWanted(true);
    client.setConfigured();
    answerSessions(link);
    const readPromise = client.readSessions(PULL);
    const pendingReadCall = link.calls.at(-1);
    client.destroy();
    const callsAtDestroy = [...link.calledMethodNames];
    const unwatchCall = link.calls.at(-1);
    answerSessions(link, RESAMPLED_SESSIONS);
    link.setNameOwner(NEXT_OWNER);
    client.setConfigured();
    client.setWatchWanted(false);
    let focusError = null;
    client.focusSession(new GLib.Variant(SINGLE_STRING_SIGNATURE, ['wS:p1']), null, error => {
        focusError = error;
    });
    client.destroy();
    assertEqual({
        callsAtDestroy, calls: link.calledMethodNames, isUnwatchUncancellable: unwatchCall.cancellable === null,
        isReadCallCancelled: pendingReadCall.cancellable.is_cancelled(), isLinkDestroyed: link.isDestroyed,
        readSettlement: await settlementOf(readPromise), toldCount: told.length,
        isFocusCancelled: focusError?.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? false,
        focusCalls: link.calls.filter(call => call.methodName === FOCUS_SESSION).length, logged,
    }, {
        callsAtDestroy: [GET_SESSIONS, WATCH_SESSIONS, GET_SESSIONS, UNWATCH_SESSIONS],
        calls: [GET_SESSIONS, WATCH_SESSIONS, GET_SESSIONS, UNWATCH_SESSIONS], isUnwatchUncancellable: true,
        isReadCallCancelled: true, isLinkDestroyed: true, readSettlement: 'settled', toldCount: 2,
        isFocusCancelled: true, focusCalls: 0, logged: [],
    });
});
